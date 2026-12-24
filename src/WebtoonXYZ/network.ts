// NOTE: must stay the first import so atob exists before cheerio/entities is evaluated.
import "./polyfills";
import { CloudflareError, PaperbackInterceptor } from "@paperback/types";
import type { Request, Response } from "@paperback/types";
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import {
    DIRECTORY_PATH,
    DOMAIN,
    GENRES_STATE_KEY,
    GENRES_STATE_TTL_MS,
    POST_TO_SLUG_STATE_KEY,
    SLUG_TO_POST_STATE_KEY,
    USE_LIST_PARAMETER,
    isPlainRecord,
    type DiscoverSectionConfig,
    type Genre,
    type MangaPath,
} from "./models";
import { parseCanonicalPath, parseGenres, parsePostId } from "./parsers";
import { BypassCookieJar } from "./bypassCookies";
import { getWebViewUserAgent } from "./bypassWebView";

/**
 * HTTP layer: replaces the 0.8 requestManager interceptor + request helpers and keeps the
 * post-id <-> slug mapping that 0.8 stored in the source state manager (usePostIds=true).
 */

const CLOUDFLARE_MESSAGE =
    "CLOUDFLARE BYPASS ERROR: open Settings > Extensions > WebtoonXYZ > " +
    '"Pass the check now" and try again. ' +
    "The Cloudflare bypass is required to access " +
    DOMAIN +
    ".";

/** The extension's own challenge solve; registered by main.ts so this module owns no app state. */
let challengeSolver: ((url: string, html: string) => Promise<boolean>) | undefined;

export function setChallengeSolver(solver: (url: string, html: string) => Promise<boolean>): void {
    challengeSolver = solver;
}

/**
 * A Cloudflare interstitial can also be served as 200 (managed challenge), so it is detected from
 * the document before cheerio parses it.
 */
function looksLikeChallengePage(html: string): boolean {
    const sample = html.slice(0, 20000).toLowerCase();
    return (
        sample.includes("<title>just a moment") ||
        sample.includes("cf-challenge") ||
        sample.includes("challenge-platform") ||
        sample.includes("attention required")
    );
}

/**
 * GET/POST a page, giving the extension's own web-view solve one chance before the app's bypass
 * prompt: a challenged answer is solved and replayed once. If the replay is challenged too, the
 * normal CloudflareError path runs, so the Settings row stays the manual fallback.
 */
async function fetchPage(
    url: string,
    init?: Partial<Request>,
): Promise<{ response: Response; html: string }> {
    const request: Request = { url, method: "GET", ...(init ?? {}) };
    let [response, data] = await Application.scheduleRequest(request);
    let html = Application.arrayBufferToUTF8String(data);

    const challenged =
        response.status === 403 || response.status === 503 || looksLikeChallengePage(html);
    if (challenged && challengeSolver !== undefined) {
        const solved = await challengeSolver(url, html);
        if (solved) {
            [response, data] = await Application.scheduleRequest(request);
            html = Application.arrayBufferToUTF8String(data);
        }
    }

    return { response, html };
}

/** Every request carries the site referer/origin, the web-view user agent and 0.8's adult cookies. */
export class WebtoonXYZInterceptor extends PaperbackInterceptor {
    private readonly jar: BypassCookieJar;

    constructor(id: string, jar: BypassCookieJar) {
        super(id);
        this.jar = jar;
    }

    override async interceptRequest(request: Request): Promise<Request> {
        request.headers = {
            ...(request.headers ?? {}),
            // cf_clearance is bound to the user agent that earned it. That is the app web view's
            // own UA (probed once; falls back to the app default when the probe is unavailable),
            // not the iPad UA getDefaultUserAgent() reports.
            "user-agent": await getWebViewUserAgent(DOMAIN),
            referer: DOMAIN + "/",
            origin: DOMAIN,
        };
        request.cookies = {
            ...(request.cookies ?? {}),
            // 0.8 interceptor: Madara stores mature-content opt-ins in these cookies.
            "wpmanga-adault": "1",
            "toonily-mature": "1",
        };
        // Merge the bypass jar so a clearance the app's cookie store dropped still applies.
        this.jar.attach(request);
        return request;
    }

    override async interceptResponse(
        _request: Request,
        _response: Response,
        data: ArrayBuffer,
    ): Promise<ArrayBuffer> {
        this.jar.capture(_response);
        return data;
    }
}

/** Case-insensitive response header lookup (the 0.9 runtime does not normalise header names). */
function headerValue(headers: Record<string, string>, name: string): string {
    const wanted = name.toLowerCase();
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === wanted) return headers[key] ?? "";
    }
    return "";
}

/** 0.8 checkResponseError(): 403/503 become a CloudflareError, 404 a descriptive Error. */
export function checkResponse(response: Response, url: string): void {
    if (response.status === 403 || response.status === 503) {
        throw new CloudflareError(
            { url: DOMAIN, method: "GET" },
            CLOUDFLARE_MESSAGE + " (HTTP " + response.status + " for " + url + ")",
        );
    }
    if (response.status === 404) {
        throw new Error("The requested page " + url + " was not found!");
    }
    if (response.status < 200 || response.status >= 300) {
        throw new Error("Request failed with HTTP " + response.status + ": " + url);
    }
}

/**
 * Load a page with cheerio, turning a 200-delivered Cloudflare interstitial into a CloudflareError
 * (Cloudflare normally answers 403/503, but the managed challenge can also be served as 200).
 */
function loadPage(html: string, url: string): CheerioAPI {
    const $ = cheerio.load(html);
    const title = $("title").first().text().trim().toLowerCase();
    if (
        title.includes("just a moment") ||
        $("#challenge-form, #cf-challenge-running, #challenge-error-text").length > 0
    ) {
        throw new CloudflareError(
            { url: DOMAIN, method: "GET" },
            CLOUDFLARE_MESSAGE + " (Cloudflare challenge page for " + url + ")",
        );
    }
    return $;
}

/** GET a page and load it with cheerio. */
export async function requestHtml(url: string): Promise<CheerioAPI> {
    const { response, html } = await fetchPage(url);
    checkResponse(response, url);
    return loadPage(html, url);
}

/** POST a form and load the HTML fragment with cheerio (chapter list + madara_load_more). */
export async function requestFormHtml(url: string, body: string): Promise<CheerioAPI> {
    const { response, html } = await fetchPage(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
    });
    checkResponse(response, url);
    return loadPage(html, url);
}

// ---------------------------------------------------------------------------
// post id <-> slug mapping (0.8 usePostIds)
// ---------------------------------------------------------------------------

const postToSlugCache = new Map<string, MangaPath>();
const slugToPostCache = new Map<string, string>();
let cachesLoaded = false;

function loadCaches(): void {
    if (cachesLoaded) return;
    cachesLoaded = true;

    const storedPaths = Application.getState(POST_TO_SLUG_STATE_KEY);
    if (isPlainRecord(storedPaths)) {
        for (const [postId, value] of Object.entries(storedPaths)) {
            if (!isPlainRecord(value)) continue;
            const path = value["path"];
            const slug = value["slug"];
            if (typeof path === "string" && path !== "" && typeof slug === "string" && slug !== "") {
                postToSlugCache.set(postId, { path, slug });
            }
        }
    }

    const storedPosts = Application.getState(SLUG_TO_POST_STATE_KEY);
    if (isPlainRecord(storedPosts)) {
        for (const [slug, value] of Object.entries(storedPosts)) {
            if (typeof value === "string" && value !== "") slugToPostCache.set(slug, value);
        }
    }
}

function saveCaches(): void {
    Application.setState(Object.fromEntries(postToSlugCache), POST_TO_SLUG_STATE_KEY);
    Application.setState(Object.fromEntries(slugToPostCache), SLUG_TO_POST_STATE_KEY);
}

/**
 * Cache the canonical /read/<slug>/ path of a just-loaded detail page so getChapters and
 * getChapterDetails do not need an extra ?p= request (0.8 cached this mapping in state too).
 */
export function rememberMangaPath($: CheerioAPI, mangaId: string): void {
    if (!/^\d+$/.test(mangaId)) return;
    const path = parseCanonicalPath($);
    if (path === undefined) return;
    loadCaches();
    postToSlugCache.set(mangaId, path);
    slugToPostCache.set(path.slug, mangaId);
    saveCaches();
}

/** post id -> {path, slug}. 0.8 convertPostIdToSlug(): GET /?p=<id> and read og:url. */
export async function resolveMangaPath(mangaId: string): Promise<MangaPath> {
    // NOTE: slug ids are accepted too so a stale/migrated library entry cannot brick the source.
    if (!/^\d+$/.test(mangaId)) return { path: DIRECTORY_PATH, slug: mangaId };

    loadCaches();
    const cached = postToSlugCache.get(mangaId);
    if (cached !== undefined) return cached;

    const url = DOMAIN + "/?p=" + encodeURIComponent(mangaId);
    const $ = await requestHtml(url);
    const path = parseCanonicalPath($);
    if (path === undefined) {
        throw new Error("Unable to resolve the manga slug for post id " + mangaId + " from " + url + ".");
    }
    postToSlugCache.set(mangaId, path);
    slugToPostCache.set(path.slug, mangaId);
    saveCaches();
    return path;
}

/** 0.8 convertSlugToPostId(): HEAD Link rel=shortlink, then the detail page's shortlink/bookmark. */
async function postIdFromHead(path: string, slug: string): Promise<string | undefined> {
    const url = DOMAIN + "/" + path + "/" + slug;
    let response: Response;
    try {
        const [headResponse] = await Application.scheduleRequest({ url, method: "HEAD" });
        response = headResponse;
    } catch (error) {
        // Some runtimes/edge rules reject HEAD; the GET detail page below is the 0.8 fallback.
        if (error instanceof CloudflareError) throw error;
        return undefined;
    }

    if (response.status === 403 || response.status === 503) {
        throw new CloudflareError(
            { url: DOMAIN, method: "GET" },
            CLOUDFLARE_MESSAGE + " (HTTP " + response.status + " for " + url + ")",
        );
    }
    if (response.status < 200 || response.status >= 300) return undefined;

    const match = /[?&]p=(\d+)/.exec(headerValue(response.headers, "link"));
    return match?.[1];
}

/** slug -> numeric post id (0.8 usePostIds): HEAD Link header first, detail page fallback. */
export async function resolvePostId(slug: string, path: string): Promise<string> {
    loadCaches();
    const cached = slugToPostCache.get(slug);
    if (cached !== undefined) return cached;

    let postId = await postIdFromHead(path, slug);
    if (postId === undefined) {
        const url = DOMAIN + "/" + path + "/" + slug;
        const $ = await requestHtml(url);
        postId = parsePostId($);
        if (postId === undefined) {
            throw new Error("Unable to fetch the numeric post id for " + url + ".");
        }
    }

    slugToPostCache.set(slug, postId);
    postToSlugCache.set(postId, { path, slug });
    saveCaches();
    return postId;
}

// ---------------------------------------------------------------------------
// URL builders (0.8 site logic)
// ---------------------------------------------------------------------------

export function buildDetailUrl(path: MangaPath): string {
    return DOMAIN + "/" + path.path + "/" + path.slug + "/";
}

/** 0.8 chapterEndpoint = 1: POST /read/<slug>/ajax/chapters. */
export function buildChapterListUrl(path: MangaPath): string {
    return DOMAIN + "/" + path.path + "/" + path.slug + "/ajax/chapters";
}

/** 0.8 getChapterDetails URL: /read/<slug>/<chapterId>/?style=list. */
export function buildChapterUrl(path: MangaPath, chapterId: string): string {
    const query = USE_LIST_PARAMETER ? "?style=list" : "";
    return DOMAIN + "/" + path.path + "/" + path.slug + "/" + encodeURIComponent(chapterId) + "/" + query;
}

/**
 * 0.8 constructSearchRequest(): /page/<n>/?s=<q>&post_type=wp-manga&genre[]=<id>.
 *
 * NOTE: page 1 is fetched from the canonical "/?s=..." URL (0.8 also sent /page/1/, which
 * WordPress 301-redirects to the canonical URL); later pages keep the /page/<n>/ path.
 */
export function buildSearchUrl(title: string, genre: string, page: number): string {
    const parameters = ["s=" + encodeURIComponent(title), "post_type=wp-manga"];
    if (genre !== "") parameters.push("genre%5B%5D=" + encodeURIComponent(genre));
    const pagePath = page > 1 ? "/page/" + page + "/" : "/";
    return DOMAIN + pagePath + "?" + parameters.join("&");
}

/** Genre archive URL (used for genre-only browsing instead of the search form). */
export function buildGenreUrl(genre: string, page: number): string {
    const base = DOMAIN + "/webtoon-genre/" + encodeURIComponent(genre) + "/";
    return page > 1 ? base + "page/" + page + "/" : base;
}

/** 0.8 constructAjaxHomepageRequest(): madara_load_more with the section's meta key. */
export async function requestDiscoverPage(
    config: DiscoverSectionConfig,
    page: number,
    postsPerPage: number,
): Promise<CheerioAPI> {
    const parameters: Record<string, string> = {
        action: "madara_load_more",
        template: "madara-core/content/content-archive",
        page: String(page),
        "vars[paged]": "1",
        "vars[posts_per_page]": String(postsPerPage),
        "vars[orderby]": "meta_value_num",
        "vars[sidebar]": "right",
        "vars[post_type]": "wp-manga",
        "vars[order]": "desc",
        "vars[meta_key]": config.metaKey,
    };
    if (config.metaValue !== undefined) parameters["vars[meta_value]"] = config.metaValue;
    const body = Object.entries(parameters)
        .map(([key, value]) => encodeURIComponent(key) + "=" + encodeURIComponent(value))
        .join("&");
    return requestFormHtml(DOMAIN + "/wp-admin/admin-ajax.php", body);
}

/** Genre options for the advanced search form, cached in application state for a day. */
export function loadGenres(): Promise<Genre[]> {
    const cached = readGenresFromState();
    if (cached !== undefined) return Promise.resolve(cached);
    return fetchGenres();
}

function readGenresFromState(): Genre[] | undefined {
    const state = Application.getState(GENRES_STATE_KEY);
    if (!isPlainRecord(state)) return undefined;

    const savedAt = state["savedAt"];
    const cachedGenres = state["genres"];
    if (typeof savedAt !== "number" || Date.now() - savedAt > GENRES_STATE_TTL_MS) return undefined;
    if (!Array.isArray(cachedGenres)) return undefined;

    const entries: unknown[] = cachedGenres;
    const genres: Genre[] = [];
    for (const entry of entries) {
        if (!isPlainRecord(entry)) continue;
        const id = entry["id"];
        const title = entry["title"];
        if (typeof id === "string" && id !== "" && typeof title === "string" && title !== "") {
            genres.push({ id, title });
        }
    }
    return genres.length > 0 ? genres : undefined;
}

/** 0.8 getSearchTags(): /?s=the&post_type=wp-manga, parse the advanced-search checkboxes. */
async function fetchGenres(): Promise<Genre[]> {
    try {
        const $ = await requestHtml(DOMAIN + "/?s=the&post_type=wp-manga");
        const genres = parseGenres($);
        if (genres.length > 0) {
            Application.setState({ genres, savedAt: Date.now() }, GENRES_STATE_KEY);
        }
        return genres;
    } catch (error) {
        // A cloudflare challenge must reach the app so it can offer the bypass web view.
        if (error instanceof CloudflareError) throw error;
        // 0.8 failed the whole search when the tag page was unavailable; 0.9 still works without
        // genre options (title search / "Any"), so degrade gracefully.
        console.log("WebtoonXYZ: failed to load genres: " + (error instanceof Error ? error.message : String(error)));
        return [];
    }
}
