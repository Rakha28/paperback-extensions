import {
    BasicRateLimiter,
    CloudflareError,
    CookieStorageInterceptor,
    DiscoverSectionType,
    Form,
    type AdvancedSearchForm,
    type Chapter,
    type ChapterDetails,
    type Cookie,
    type DiscoverSection,
    type DiscoverSectionItem,
    type ExtensionImpl,
    type Metadata,
    type PagedResults,
    type Request,
    type SearchQuery,
    type SearchResultItem,
    type SimpleCarouselItem,
    type SortingOption,
    type SourceManga,
} from "@paperback/types";
import type WebtoonXYZConfig from "./pbconfig";
import { WebtoonXYZSearchForm } from "./forms";
import { WebtoonXYZSettingsForm } from "./settings";
import { BypassCookieJar } from "./bypassCookies";
import { getWebViewUserAgent, solveCloudflareChallenge } from "./bypassWebView";
import {
    DIRECTORY_PATH,
    DISCOVER_INITIAL_PAGE_SIZE,
    DISCOVER_PAGE_SIZE,
    DISCOVER_SECTIONS,
    DOMAIN,
    REQUESTS_PER_INTERVAL,
    completedMetadata,
    discoverSectionConfig,
    pageMetadata,
    readPagingMetadata,
    readSearchMetadata,
    type RawArchiveItem,
    type RawSearchItem,
} from "./models";
import {
    buildChapterListUrl,
    buildChapterUrl,
    buildDetailUrl,
    buildGenreUrl,
    buildSearchUrl,
    loadGenres,
    rememberMangaPath,
    requestDiscoverPage,
    requestFormHtml,
    requestHtml,
    resolveMangaPath,
    resolvePostId,
    setChallengeSolver,
    WebtoonXYZInterceptor,
} from "./network";
import {
    hasNextPage,
    parseArchiveItems,
    parseChapterDetails,
    parseChapters,
    parseMangaDetails,
    parseSearchItems,
} from "./parsers";

/** A parsed card before its numeric post id is resolved (search + archive cards share this shape). */
type RawListItem = RawArchiveItem | RawSearchItem;

/** 0.9 asks for each discover section separately; this keeps a home refresh at 4 requests. */
const DISCOVER_CACHE_TTL_MS = 60_000;

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    // WKWebView bridge failures arrive as NSError-shaped objects, not Error instances.
    if (typeof error === "object" && error !== null) {
        const detail = error as { name?: unknown; code?: unknown; message?: unknown; localizedDescription?: unknown };
        const parts: string[] = [];
        if (typeof detail.name === "string" && detail.name !== "") parts.push(detail.name);
        if (typeof detail.code === "number" || typeof detail.code === "string") parts.push("code " + String(detail.code));
        if (typeof detail.message === "string" && detail.message !== "") parts.push(detail.message);
        else if (typeof detail.localizedDescription === "string" && detail.localizedDescription !== "") parts.push(detail.localizedDescription);
        if (parts.length > 0) return parts.join(": ");
        try {
            const json = JSON.stringify(error);
            if (json && json !== "{}") return json;
        } catch {
            // fall through to String(error)
        }
    }
    return String(error);
}

/** Session cookies have no expiry; anything that is not a valid Date is kept, not crashed on. */
function isExpiredCookie(cookie: Cookie, now: number): boolean {
    return cookie.expires instanceof Date && cookie.expires.getTime() <= now;
}

/**
 * WebtoonXYZ 0.9 extension (port of the 0.8 Madara source: usePostIds, directoryPath "read",
 * chapterEndpoint 1, list-style chapter pages, Cloudflare bypass).
 */
export class WebtoonXYZExtension implements ExtensionImpl<typeof WebtoonXYZConfig> {
    private readonly rateLimiter = new BasicRateLimiter("main", {
        numberOfRequests: REQUESTS_PER_INTERVAL,
        bufferInterval: 1,
        ignoreImages: true,
    });
    private readonly cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });
    private readonly jar = new BypassCookieJar("WebtoonXYZ:bypassCookies");
    private readonly interceptor = new WebtoonXYZInterceptor("main", this.jar);

    private readonly discoverCache = new Map<
        string,
        { fetchedAt: number; items: DiscoverSectionItem[]; metadata: Metadata }
    >();
    private homeFallbackItems?: RawArchiveItem[];
    private homeFallbackPromise?: Promise<RawArchiveItem[]>;

    async initialise(): Promise<void> {
        this.cookieStorage.registerInterceptor();
        this.rateLimiter.registerInterceptor();
        this.interceptor.registerInterceptor();
        // A challenged page is first solved inside the extension; only a failed solve reaches the
        // app's bypass prompt (Settings row).
        setChallengeSolver((url, html) => this.solveBypassChallenge(url, html));
    }

    // -----------------------------------------------------------------------
    // Manga details / chapters
    // -----------------------------------------------------------------------

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const trimmedId = mangaId.trim();
        if (trimmedId === "") {
            throw new Error("getMangaDetails was called without a mangaId.");
        }

        // 0.8 usePostIds: GET /?p=<postId>; a slug id still works for migrated library entries.
        const url = /^\d+$/.test(trimmedId)
            ? DOMAIN + "/?p=" + encodeURIComponent(trimmedId)
            : DOMAIN + "/" + DIRECTORY_PATH + "/" + encodeURIComponent(trimmedId) + "/";
        const $ = await requestHtml(url);
        // Store the post-id -> slug mapping the chapter requests need (0.8 cached this too).
        rememberMangaPath($, trimmedId);
        return parseMangaDetails($, trimmedId);
    }

    async getChapters(sourceManga: SourceManga, sinceDate?: Date): Promise<Chapter[]> {
        void sinceDate; // The app diffs chapters itself; 0.8 parsed the whole list.
        const mangaId = sourceManga.mangaId;
        if (mangaId === "") {
            throw new Error("getChapters was called without a mangaId.");
        }
        const path = await resolveMangaPath(mangaId);

        // 0.8 chapterEndpoint = 1: POST /read/<slug>/ajax/chapters (returns the complete list).
        let ajaxError: unknown;
        try {
            const $ = await requestFormHtml(buildChapterListUrl(path), "");
            return parseChapters($, sourceManga);
        } catch (error) {
            if (error instanceof CloudflareError) throw error;
            ajaxError = error;
        }

        // 0.8 fallback: the server-rendered li.wp-manga-chapter list on the detail page.
        console.log(
            "WebtoonXYZ: chapter AJAX endpoint failed for mangaId " +
                mangaId +
                " (" +
                errorMessage(ajaxError) +
                "); falling back to the server-rendered chapter list.",
        );
        const $ = await requestHtml(buildDetailUrl(path));
        return parseChapters($, sourceManga);
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const mangaId = chapter.sourceManga.mangaId;
        const chapterId = chapter.chapterId;
        if (mangaId === "" || chapterId === "") {
            throw new Error("Invalid chapter details request: mangaId: " + mangaId + " chapterId: " + chapterId);
        }
        const path = await resolveMangaPath(mangaId);
        const $ = await requestHtml(buildChapterUrl(path, chapterId));
        return parseChapterDetails($, mangaId, chapterId);
    }

    // -----------------------------------------------------------------------
    // Discover
    // -----------------------------------------------------------------------

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        // NOTE: no I/O here - 0.9 asks for the items separately; 0.8 fetched the 4 sections in
        // parallel when the home page opened.
        return DISCOVER_SECTIONS.map((config) => ({
            id: config.id,
            title: config.title,
            type: DiscoverSectionType.simpleCarousel,
        }));
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        const config = discoverSectionConfig(section.id);
        if (config === undefined) return { items: [] };

        const paging = readPagingMetadata(metadata);
        if (paging.completed === true) return { items: [] };

        // 0.8 getViewMoreItems(): 50-post madara_load_more pages, starting after the first page.
        if (paging.page !== undefined) {
            const raw = parseArchiveItems(await requestDiscoverPage(config, paging.page, DISCOVER_PAGE_SIZE));
            const items = await this.toDiscoverItems(raw);
            if (items.length === 0) return { items: [], metadata: completedMetadata() };
            const hasMorePages = raw.length >= DISCOVER_PAGE_SIZE;
            return { items, metadata: hasMorePages ? pageMetadata(paging.page + 1) : completedMetadata() };
        }

        const cached = this.discoverCache.get(section.id);
        if (cached !== undefined && Date.now() - cached.fetchedAt < DISCOVER_CACHE_TTL_MS) {
            return { items: cached.items, metadata: cached.metadata };
        }

        let raw: RawArchiveItem[] = [];
        try {
            raw = parseArchiveItems(await requestDiscoverPage(config, 0, DISCOVER_INITIAL_PAGE_SIZE));
        } catch (error) {
            if (error instanceof CloudflareError) throw error;
            console.log("WebtoonXYZ: madara_load_more failed for section " + section.id + ": " + errorMessage(error));
        }

        let degraded = false;
        if (raw.length === 0) {
            // 0.9 degradation requested by the port brief: the 2026 home page renders the archive
            // cards server-side (div.page-item-detail), so use them when the AJAX returns nothing.
            raw = await this.loadHomeFallback();
            degraded = true;
        }

        const items = await this.toDiscoverItems(raw);
        if (items.length === 0) return { items: [], metadata: completedMetadata() };
        const nextMetadata = degraded ? completedMetadata() : pageMetadata(1);
        this.discoverCache.set(section.id, { fetchedAt: Date.now(), items, metadata: nextMetadata });
        return { items, metadata: nextMetadata };
    }

    /** Cache the server-rendered home fallback so all four sections share one request. */
    private async loadHomeFallback(): Promise<RawArchiveItem[]> {
        if (this.homeFallbackItems !== undefined) return this.homeFallbackItems;

        let pending = this.homeFallbackPromise;
        if (pending === undefined) {
            pending = (async () => {
                const $ = await requestHtml(DOMAIN + "/");
                const items = parseArchiveItems($);
                this.homeFallbackItems = items;
                return items;
            })();
            this.homeFallbackPromise = pending;
        }

        try {
            return await pending;
        } finally {
            if (this.homeFallbackPromise === pending) this.homeFallbackPromise = undefined;
        }
    }

    /** Raw archive cards -> carousel items, resolving a post id only if the card did not carry one. */
    private async toDiscoverItems(raw: RawArchiveItem[]): Promise<DiscoverSectionItem[]> {
        const resolved = await Promise.all(
            raw.map(async (item): Promise<SimpleCarouselItem | undefined> => {
                let mangaId = item.postId;
                if (mangaId === undefined) {
                    if (item.slug === "") return undefined;
                    try {
                        mangaId = await resolvePostId(item.slug, item.path);
                    } catch (error) {
                        console.log("WebtoonXYZ: failed to resolve a discover item post id: " + errorMessage(error));
                        return undefined;
                    }
                }
                return {
                    type: "simpleCarouselItem",
                    mangaId,
                    imageUrl: item.imageUrl,
                    title: item.title,
                    ...(item.subtitle !== undefined ? { subtitle: item.subtitle } : {}),
                };
            }),
        );

        const items: DiscoverSectionItem[] = [];
        const seen = new Set<string>();
        for (const entry of resolved) {
            if (entry === undefined || seen.has(entry.mangaId)) continue;
            seen.add(entry.mangaId);
            items.push(entry);
        }
        return items;
    }

    // -----------------------------------------------------------------------
    // Search
    // -----------------------------------------------------------------------

    async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<AdvancedSearchForm> {
        const genres = await loadGenres();
        return new WebtoonXYZSearchForm(genres, query);
    }

    async getSearchResults(
        query: SearchQuery<Metadata>,
        metadata?: Metadata,
        sortingOption?: SortingOption,
    ): Promise<PagedResults<SearchResultItem>> {
        void sortingOption; // 0.8 did not expose Madara's m_orderby sorting.

        const paging = readPagingMetadata(metadata);
        if (paging.completed === true) return { items: [] };
        const page = paging.page ?? 1;
        const title = query.title.trim();
        const genre = readSearchMetadata(query.metadata).genre ?? "";

        // NOTE: genre-only browsing uses the site's genre archive (div.page-item-detail cards that
        // carry data-post-id) instead of 0.8's ?s=&genre[]=<id> search URL; this avoids one
        // post-id lookup per result while keeping the same results.
        if (title === "" && genre !== "") {
            const url = buildGenreUrl(genre, page);
            const $ = await requestHtml(url);
            const items = await this.toSearchResults(parseArchiveItems($), url);
            return {
                items,
                metadata: items.length > 0 && hasNextPage($) ? pageMetadata(page + 1) : completedMetadata(),
            };
        }

        // 0.8 constructSearchRequest(): /page/<n>/?s=<q>&post_type=wp-manga[&genre[]=<id>].
        const url = buildSearchUrl(title, genre, page);
        const $ = await requestHtml(url);
        const items = await this.toSearchResults(parseSearchItems($), url);
        return {
            items,
            metadata: items.length > 0 && hasNextPage($) ? pageMetadata(page + 1) : completedMetadata(),
        };
    }

    /**
     * Raw search/archive cards -> SearchResultItem[], resolving 0.8's numeric post ids.
     *
     * NOTE: 0.8 resolved every search result slug to a post id with a HEAD/GET detail request.
     * The mapping is cached in application state, so only the first search page pays that cost.
     */
    private async toSearchResults(raw: RawListItem[], sourceUrl: string): Promise<SearchResultItem[]> {
        const failures: unknown[] = [];
        const resolved = await Promise.all(
            raw.map(async (item) => {
                const postId = "postId" in item ? item.postId : undefined;
                if (postId !== undefined) return { mangaId: postId, item };
                try {
                    return { mangaId: await resolvePostId(item.slug, item.path), item };
                } catch (error) {
                    failures.push(error);
                    return undefined;
                }
            }),
        );

        const items: SearchResultItem[] = [];
        const seen = new Set<string>();
        for (const entry of resolved) {
            if (entry === undefined || seen.has(entry.mangaId)) continue;
            seen.add(entry.mangaId);
            items.push({
                mangaId: entry.mangaId,
                title: entry.item.title,
                imageUrl: entry.item.imageUrl,
                ...(entry.item.subtitle !== undefined ? { subtitle: entry.item.subtitle } : {}),
            });
        }

        if (items.length === 0 && failures.length > 0) {
            const cloudflareFailure = failures.find((failure) => failure instanceof CloudflareError);
            if (cloudflareFailure !== undefined) throw cloudflareFailure;
            throw new Error(
                "Failed to resolve any of the " +
                    raw.length +
                    " results from " +
                    sourceUrl +
                    " (" +
                    errorMessage(failures[0]) +
                    ").",
            );
        }
        return items;
    }

    // -----------------------------------------------------------------------
    // Cloudflare bypass
    // -----------------------------------------------------------------------

    /** 0.9 entry point: Settings > Extensions > WebtoonXYZ > "Pass the check now". */
    async getSettingsForm(): Promise<Form> {
        return new WebtoonXYZSettingsForm({
            siteUrl: DOMAIN,
            storedCookies: () => Object.keys(this.jar.values()),
            passCheck: () => this.passBypassCheck(),
        });
    }

    /**
     * Settings button: run the challenged homepage in the extension's own web view. The app's
     * WebViewRow cannot be used here - its injected script throws on device, so it never returns
     * cookies.
     */
    private async passBypassCheck(): Promise<boolean> {
        return this.solveBypassChallenge(`${DOMAIN}/`, "");
    }

    /** Persist the cookies the bypass web view collected and keep the extension's own copy. */
    private async storeBypassCookies(cookies: Cookie[]): Promise<void> {
        this.jar.record(cookies);
        const now = Date.now();
        for (const cookie of cookies) {
            if (isExpiredCookie(cookie, now)) continue;
            this.cookieStorage.setCookie(cookie);
        }
    }

    /**
     * Best-effort solve before the app's bypass prompt. The app's own sheet injects a script that
     * throws on device, so the clearance never comes back; this runs the challenged page in
     * `executeInWebView` with our own inject instead. Returns false when the challenge needs a
     * human tap, which lets the normal CloudflareError prompt appear.
     */
    private async solveBypassChallenge(url: string, _html: string): Promise<boolean> {
        void _html; // The web view loads the live page, not a snapshot of the challenge document.
        try {
            // The clearance belongs to the web view's own UA, so the web view and every later
            // native request must present the same one (probed once, falls back to the app UA).
            const userAgent = await getWebViewUserAgent(DOMAIN);
            const result = await solveCloudflareChallenge({
                pageUrl: url,
                cookies: this.bypassSeedCookies(),
                userAgent,
            });
            console.log("WebtoonXYZ bypass: " + result.detail);
            if (result.cookies.length > 0) await this.storeBypassCookies(result.cookies);
            return result.solved;
        } catch (error) {
            console.log("WebtoonXYZ bypass: web view failed: " + errorMessage(error));
            return false;
        }
    }

    /** Cookies the extension already holds, in the shape `executeInWebView` expects. */
    private bypassSeedCookies(): Cookie[] {
        const cookies: Cookie[] = [];
        const seen = new Set<string>();
        const domain = DOMAIN.replace(/^https?:\/\//, "");
        for (const [name, value] of Object.entries(this.jar.values())) {
            if (name === "" || value === "" || seen.has(name)) continue;
            seen.add(name);
            cookies.push({ name, value, domain, path: "/" });
        }
        for (const cookie of this.cookieStorage.cookies) {
            if (cookie.name === "" || cookie.value === "" || seen.has(cookie.name)) continue;
            seen.add(cookie.name);
            cookies.push({ ...cookie, domain: cookie.domain === "" ? domain : cookie.domain });
        }
        return cookies;
    }

    async cloudflareBypassCompleted(
        request: Request,
        cookies: Cookie[],
        localStorage: Record<string, string>,
    ): Promise<void> {
        void request;
        void localStorage; // 0.8 had no localStorage-backed state to restore on this site.
        // Keep our own copy: the app's cookie store can drop a clearance that still works.
        this.jar.record(cookies);
        const now = Date.now();
        for (const cookie of cookies) {
            if (isExpiredCookie(cookie, now)) continue;
            this.cookieStorage.setCookie(cookie);
        }
    }
}

export const WebtoonXYZ = new WebtoonXYZExtension();
