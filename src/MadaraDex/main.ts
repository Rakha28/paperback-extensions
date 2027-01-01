/**
 * MadaraDex 0.9 extension.
 *
 * The site is WordPress with the custom `madaradex-reader` theme: title pages live at
 * /title/<slug>/, chapter pages at /title/<slug>/<chapterId>/ and the index/search use
 * the theme's `mdxr_*` query parameters. Transport lives in network.ts, parsing in
 * parsers.ts, the advanced search form in forms.ts; this file wires them to the 0.9 API.
 *
 * NOTE (chapter images): new chapter pages have no usable image URLs. readerAccess.ts reads
 * the site's reader config and claim, performs the signed challenge/grant exchange in a
 * web view when needed for Turnstile, and keeps the per-chapter grant. network.ts serves
 * scheme 8 same-origin cached cipher pages with a signed key POST and AES-GCM decryption,
 * falling back to a signed direct image when cached delivery is unavailable. Everything
 * else (metadata, chapters, search, home) is unaffected.
 */

import {
  BasicRateLimiter,
  CloudflareError,
  CookieStorageInterceptor,
  DiscoverSectionType,
  type Chapter,
  type ChapterDetails,
  type Cookie,
  type DiscoverSection,
  type DiscoverSectionItem,
  type ExtensionImpl,
  type Form,
  type Metadata,
  type PagedResults,
  type Request,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
} from "@paperback/types";
import type { CheerioAPI } from "cheerio";
import type MadaraDexConfig from "./pbconfig";
import { MadaraDexSearchForm } from "./forms";
import { MadaraDexSettingsForm } from "./settings";
import { solveCloudflareChallenge } from "./bypassWebView";
import { BypassCookieJar } from "./bypassCookies";
import { authorizeChapter } from "./readerAccess";
import {
  DISCOVER_SECTIONS,
  DOMAIN,
  GENRES_STATE_KEY,
  GENRES_STATE_TTL_MS,
  HOME_CACHE_TTL_MS,
  LAST_CHAPTER_URL_STATE_KEY,
  LEGACY_MANGA_IDS_MAX,
  LEGACY_MANGA_ID_STATE_KEY,
  MAX_CHAPTER_PAGES,
  MAX_LISTING_PAGES,
  chapterListPageUrl,
  chapterPageUrl,
  completedMetadata,
  discoverSectionSpec,
  homeUrl,
  isLegacyNumericMangaId,
  isPlainRecord,
  legacyMangaIdUrl,
  listingUrl,
  normalizeChapterId,
  normalizeMangaId,
  pageMetadata,
  readDiscoverMetadata,
  readSearchMetadata,
  readSearchPagingMetadata,
  searchUrl,
  titleUrl,
  type MadaraDexGenre,
  type MadaraDexGenreCache,
  type MadaraDexLegacyMangaIdCache,
} from "./models";
import {
  MadaraDexInterceptor,
  requestHtml,
  requestHtmlDocument,
  requestHtmlOrUndefined,
  slugFromResolvedPage,
} from "./network";
import {
  buildChapters,
  parseChapterPages,
  parseChapterRows,
  parseGenres,
  parseHomeSectionItems,
  parseListingItems,
  parseMangaDetails,
  readChapterPagination,
  readListingPagination,
  toChapterUpdateItems,
  toProminentItems,
  toSearchResults,
  toSimpleItems,
} from "./parsers";

/** A mangaId resolved for requests while keeping the id the app should keep storing. */
type ResolvedManga = {
  /** Slug used in every request URL (numeric legacy ids are resolved to it). */
  slug: string;
  /** Id returned in SourceManga/ChapterDetails: the numeric input when there was one. */
  mangaId: string;
};

export class MadaraDexExtension implements ExtensionImpl<typeof MadaraDexConfig> {
  private readonly rateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 3,
    bufferInterval: 1,
    ignoreImages: true,
  });
  /** Bypass session kept by the extension itself (see bypassCookies.ts). */
  private readonly jar = new BypassCookieJar("MadaraDex:bypassCookies");
  private readonly cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });
  private readonly interceptor = new MadaraDexInterceptor("main", this.jar);

  /** Cached home document so the three discover sections share one request. */
  private homeCache?: { fetchedAt: number; $: CheerioAPI };
  private homeFetch?: Promise<CheerioAPI>;

  /** Instance cache of legacy numeric post id -> slug (Application state is the durable one). */
  private readonly legacyMangaIdCache = new Map<string, string>();

  async initialise(): Promise<void> {
    this.cookieStorage.registerInterceptor();
    this.rateLimiter.registerInterceptor();
    this.interceptor.registerInterceptor();
  }

  // ---------------------------------------------------------------------------
  // Settings (0.9 Cloudflare bypass web view)
  // ---------------------------------------------------------------------------

  /** 0.9 entry point: Settings > Extensions > MadaraDex > "Pass the check now". */
  async getSettingsForm(): Promise<Form> {
    return new MadaraDexSettingsForm({
      siteUrl: DOMAIN,
      storedCookies: () => Object.keys(this.jar.values()),
      passCheck: () => this.passBypassCheck(),
    });
  }

  /** URL the bypass web view opens: the last chapter read, or the site root. */
  private bypassPageUrl(): string {
    const lastChapterUrl = Application.getState(LAST_CHAPTER_URL_STATE_KEY);
    return typeof lastChapterUrl === "string" && lastChapterUrl.trim() !== ""
      ? lastChapterUrl.trim()
      : `${DOMAIN}/`;
  }

  /**
   * Settings button: run the site in the extension's own web view. The app's WebViewRow
   * cannot be used - its injected script throws on device, so it never returns cookies.
   */
  private async passBypassCheck(): Promise<boolean> {
    try {
      const userAgent = await Application.getDefaultUserAgent();
      const result = await solveCloudflareChallenge({
        pageUrl: this.bypassPageUrl(),
        cookies: this.bypassSeedCookies(),
        userAgent,
      });
      console.log("MadaraDex bypass: " + result.detail);
      if (result.cookies.length > 0) await this.storeBypassCookies(result.cookies);
      return result.solved;
    } catch (error) {
      console.log("MadaraDex bypass: web view failed: " + (error instanceof Error ? error.message : String(error)));
      return false;
    }
  }

  /**
   * Persist the cookies a bypass web view collected. The interceptor forwards the site
   * `mdx_ready` grant (and any Cloudflare cookie) on later requests.
   */
  private storeBypassCookies(cookies: Cookie[]): void {
    this.jar.record(cookies);
    for (const cookie of cookies) {
      if (typeof cookie?.name !== "string" || cookie.name === "") continue;
      if (typeof cookie.value !== "string") continue;
      this.cookieStorage.setCookie({
        name: cookie.name,
        value: cookie.value,
        domain: cookie.domain,
        path: cookie.path,
        expires: cookie.expires,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // mangaId resolution: slug as today, legacy numeric WordPress post id otherwise
  // ---------------------------------------------------------------------------

  /**
   * Turn whatever the app stored into the slug used by the site.
   *
   * A slug (or /title/<slug>/ URL) behaves exactly as before. A legacy numeric
   * WordPress post id (stored by 0.8-era extensions) is resolved to its slug once
   * via `GET /?p=<id>` and then cached in Application state; the id the app gets
   * back in SourceManga/ChapterDetails stays the original numeric one, so the
   * stored chapter/progress graph keeps pointing at the same library entry.
   */
  private async resolveMangaId(mangaId: string, method: string): Promise<ResolvedManga> {
    const raw = String(mangaId ?? "").trim();
    if (!raw) throw new Error(`MadaraDex: ${method} was called without a mangaId.`);
    if (!isLegacyNumericMangaId(raw)) {
      const slug = normalizeMangaId(raw);
      return { slug, mangaId: slug };
    }
    return { slug: await this.resolveLegacyMangaId(raw), mangaId: raw };
  }

  /** Resolve a legacy numeric post id to its /title/<slug>/ slug (one request, then cached). */
  private async resolveLegacyMangaId(postId: string): Promise<string> {
    const fromInstance = this.legacyMangaIdCache.get(postId);
    if (fromInstance !== undefined) return fromInstance;

    const fromState = this.readLegacyMangaIdCache()[postId];
    if (fromState !== undefined) {
      this.legacyMangaIdCache.set(postId, fromState);
      return fromState;
    }

    const url = legacyMangaIdUrl(postId);
    let slug = "";
    try {
      slug = slugFromResolvedPage(await requestHtmlDocument(url));
    } catch (error) {
      throw new Error(
        `MadaraDex could not resolve the saved numeric mangaId "${postId}" (a WordPress post id) to a title page: the request to ${url} failed (${error instanceof Error ? error.message : String(error)}). Re-add this title from search to refresh the saved id.`,
      );
    }
    if (!slug) {
      throw new Error(
        `MadaraDex resolved the saved numeric mangaId "${postId}" at ${url}, but that page exposed no /title/<slug>/ URL (checked the final response URL, <link rel="canonical">, og:url and the page's title links). Re-add this title from search to refresh the saved id.`,
      );
    }

    this.legacyMangaIdCache.set(postId, slug);
    this.rememberLegacyMangaId(postId, slug);
    return slug;
  }

  private readLegacyMangaIdCache(): MadaraDexLegacyMangaIdCache {
    const state = Application.getState(LEGACY_MANGA_ID_STATE_KEY);
    if (!isPlainRecord(state)) return {};
    const cache: MadaraDexLegacyMangaIdCache = {};
    for (const [postId, slug] of Object.entries(state)) {
      if (!isLegacyNumericMangaId(postId)) continue;
      if (typeof slug !== "string" || slug.trim() === "") continue;
      cache[postId] = slug.trim();
    }
    return cache;
  }

  private rememberLegacyMangaId(postId: string, slug: string): void {
    const cache = this.readLegacyMangaIdCache();
    cache[postId] = slug;
    // Keep the cache bounded: a huge legacy library must not grow Application state forever.
    const keys = Object.keys(cache);
    const bounded: MadaraDexLegacyMangaIdCache = {};
    for (const key of keys.slice(Math.max(0, keys.length - LEGACY_MANGA_IDS_MAX))) {
      bounded[key] = cache[key] ?? "";
    }
    Application.setState(bounded, LEGACY_MANGA_ID_STATE_KEY);
  }

  // ---------------------------------------------------------------------------
  // Manga details
  // ---------------------------------------------------------------------------

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const resolved = await this.resolveMangaId(mangaId, "getMangaDetails");
    const $ = await requestHtml(titleUrl(resolved.slug));
    const details = parseMangaDetails($, resolved.slug);
    // A legacy numeric post id is kept in the returned SourceManga so the app's stored
    // ids stay stable; every request above still used the resolved slug.
    return resolved.mangaId === resolved.slug ? details : { ...details, mangaId: resolved.mangaId };
  }

  // ---------------------------------------------------------------------------
  // Chapters
  // ---------------------------------------------------------------------------

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const resolved = await this.resolveMangaId(sourceManga.mangaId, "getChapters");
    const detailUrl = titleUrl(resolved.slug);
    const $ = await requestHtml(detailUrl);

    const rows = parseChapterRows($);
    const seen = new Set(rows.map((row) => row.chapterId));
    const pagination = readChapterPagination($);
    let continuePaging = rows.length === 0 || pagination.hasNext;

    const mergePage = (pageDocument: Awaited<ReturnType<typeof requestHtmlOrUndefined>>): boolean => {
      if (pageDocument === undefined) return false;
      const fresh = parseChapterRows(pageDocument).filter((row) => !seen.has(row.chapterId));
      // A page beyond the range is clamped to the last one, so no fresh rows means "done".
      if (fresh.length === 0) return false;
      for (const row of fresh) {
        seen.add(row.chapterId);
        rows.push(row);
      }
      return true;
    };

    // The site paginates the chapter list server-side behind the same mdxr_chapter_page
    // parameter: past the last page the AJAX endpoint answers 404 (keiyoushi relies on that).
    // When the toolbar exposes "Page 1 of N", fetch all remaining AJAX pages together;
    // they are independent, so sequential RTTs only made long series slower to open.
    const firstAjaxPage = rows.length > 0 ? 2 : 1;
    const lastPage = Math.min(pagination.totalPages ?? 0, MAX_CHAPTER_PAGES);
    if (continuePaging && pagination.totalPages !== undefined && lastPage >= firstAjaxPage) {
      const pageNumbers: number[] = [];
      for (let page = firstAjaxPage; page <= lastPage; page++) pageNumbers.push(page);
      const documents = await Promise.all(
        pageNumbers.map((page) => requestHtmlOrUndefined(chapterListPageUrl(resolved.slug, page))),
      );
      for (const pageDocument of documents) {
        if (pageDocument === undefined || !mergePage(pageDocument)) break;
        continuePaging = readChapterPagination(pageDocument).hasNext;
        if (!continuePaging) break;
      }
    } else if (continuePaging) {
      let nextPage = firstAjaxPage;
      for (let guard = 0; continuePaging && guard < MAX_CHAPTER_PAGES; guard++) {
        const pageDocument = await requestHtmlOrUndefined(chapterListPageUrl(resolved.slug, nextPage));
        if (pageDocument === undefined || !mergePage(pageDocument)) break;
        continuePaging = readChapterPagination(pageDocument).hasNext;
        nextPage += 1;
      }
    }

    if (rows.length === 0) {
      throw new Error(
        `MadaraDex couldn't find any chapters for mangaId "${sourceManga.mangaId}" at ${detailUrl} (empty chapter list or changed layout).`,
      );
    }
    // NOTE: the original sourceManga is attached unchanged, so a legacy numeric mangaId
    // survives in every Chapter the app stores.
    return buildChapters(rows, sourceManga);
  }

  // ---------------------------------------------------------------------------
  // Chapter details (pages)
  // ---------------------------------------------------------------------------

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const resolved = await this.resolveMangaId(chapter.sourceManga.mangaId, "getChapterDetails");
    const chapterId = normalizeChapterId(chapter.chapterId);
    if (!chapterId) {
      throw new Error(
        `MadaraDex: getChapterDetails received an empty chapterId (mangaId "${chapter.sourceManga.mangaId}").`,
      );
    }

    const url = chapterPageUrl(resolved.slug, chapterId);
    const $ = await requestHtml(url);

    // Remember the chapter page: network.ts signs the reader's page requests against it.
    Application.setState(url, LAST_CHAPTER_URL_STATE_KEY);

    // Older chapter pages still list plain image URLs; the 2026-12 reader pages do not,
    // so those go through the site's signed access exchange (readerAccess.ts). The pages
    // returned there may be cached cipher URLs or signed direct image URLs; network.ts
    // decrypts the former and falls back to the latter for the app's image loader.
    const legacyPages = parseChapterPages($);
    if (legacyPages.length > 0) {
      return { id: chapterId, mangaId: resolved.mangaId, pages: legacyPages };
    }

    // The same cookies the bypass stored: the exchange's web view must load the chapter
    // inside the cleared session or Cloudflare challenges its POST.
    const access = await authorizeChapter($, url, this.bypassSeedCookies());
    console.log(`MadaraDex reader: ${access.pages.length} page(s) ready for ${url}`);
    return { id: chapterId, mangaId: resolved.mangaId, pages: access.pages.map((page) => page.url) };
  }

  /** Cookies the extension already holds, in the shape `executeInWebView` expects. */
  private bypassSeedCookies(): Cookie[] {
    const cookies: Cookie[] = [];
    const seen = new Set<string>();
    const domain = DOMAIN.replace(/^https?:\/\//, "");
    for (const [name, value] of Object.entries(this.jar.values())) {
      if (name === "" || value === "" || seen.has(name)) continue;
      seen.add(name);
      cookies.push({ name, value, domain, path: "/", expires: seedExpiry(this.jar.expiresAt(name)) });
    }
    for (const cookie of this.cookieStorage.cookies) {
      if (cookie.name === "" || cookie.value === "" || seen.has(cookie.name)) continue;
      seen.add(cookie.name);
      cookies.push({
        ...cookie,
        domain: cookie.domain === "" ? domain : cookie.domain,
        expires: seedExpiry(cookie.expires),
      });
    }
    return cookies;
  }

  // ---------------------------------------------------------------------------
  // Discover sections
  // ---------------------------------------------------------------------------

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return DISCOVER_SECTIONS.map((section) => ({
      id: section.id,
      title: section.title,
      subtitle: section.subtitle,
      type: section.type,
    }));
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata?: Metadata,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const spec = discoverSectionSpec(section.id);
    if (spec === undefined) return { items: [] };

    const paging = readDiscoverMetadata(metadata);
    if (paging.completed) return { items: [] };

    if (paging.page === undefined) {
      // First page = the site's own home shelf for this section.
      const $ = await this.getHomePage();
      const items = parseHomeSectionItems($, spec.id);
      if (items.length === 0) return { items: [] };
      // "View more" continues on the index right after the last item already shown.
      const metadata: Metadata = { page: 2, skip: items.length };
      const lastItem = items[items.length - 1];
      if (lastItem !== undefined && "mangaId" in lastItem) metadata["afterMangaId"] = lastItem.mangaId;
      return { items, metadata };
    }

    if (paging.page > MAX_LISTING_PAGES) return { items: [] };
    const $ = await requestHtml(listingUrl({ page: paging.page - 1, order: spec.order || undefined }));
    let cards = parseListingItems($);
    if (paging.afterMangaId !== undefined) {
      const lastShownIndex = cards.findIndex((card) => card.mangaId === paging.afterMangaId);
      cards = lastShownIndex >= 0 ? cards.slice(lastShownIndex + 1) : cards.slice(paging.skip ?? 0);
    } else if (paging.skip !== undefined && paging.skip > 0) {
      cards = cards.slice(paging.skip);
    }

    const items = this.mapListingItems(spec.type, cards);
    if (items.length === 0) return { items: [], metadata: completedMetadata() };
    if (!readListingPagination($).hasNext) return { items, metadata: completedMetadata() };
    return { items, metadata: pageMetadata(paging.page + 1) };
  }

  /** Map index cards to the item type the section advertises. */
  private mapListingItems(
    sectionType: DiscoverSectionType,
    cards: ReturnType<typeof parseListingItems>,
  ): DiscoverSectionItem[] {
    switch (sectionType) {
      case DiscoverSectionType.prominentCarousel:
        return toProminentItems(cards);
      case DiscoverSectionType.chapterUpdates:
        return toChapterUpdateItems(cards);
      default:
        return toSimpleItems(cards);
    }
  }

  /** One request for all three discover sections, cached for a short while. */
  private async getHomePage(): Promise<CheerioAPI> {
    const cache = this.homeCache;
    if (cache !== undefined && Date.now() - cache.fetchedAt < HOME_CACHE_TTL_MS) return cache.$;

    let pending = this.homeFetch;
    if (pending === undefined) {
      pending = (async () => {
        const $ = await requestHtml(homeUrl());
        this.homeCache = { fetchedAt: Date.now(), $ };
        return $;
      })();
      this.homeFetch = pending;
    }

    try {
      return await pending;
    } finally {
      if (this.homeFetch === pending) this.homeFetch = undefined;
    }
  }

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------

  async getSearchResults(
    query: SearchQuery<Metadata>,
    metadata?: Metadata,
    sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    void sortingOption;

    const paging = readSearchPagingMetadata(metadata);
    if (paging.completed) return { items: [] };
    const page = paging.page ?? 1;
    if (page > MAX_LISTING_PAGES) return { items: [] };

    const title = query.title.trim();
    const genre = readSearchMetadata(query.metadata).genre ?? "";
    if (!title && !genre) return { items: [] };

    // NOTE: a plain title search uses the WordPress search from the site brief
    // (/?s=<q>&post_type=wp-manga, paged with &paged=N). A genre filter (or title+genre)
    // only exists on the theme's own index filter, which takes genre_state[<id>]=include.
    const url =
      title && !genre
        ? searchUrl(title, page)
        : listingUrl({ page, query: title || undefined, genreIds: genre ? [genre] : undefined });

    const $ = await requestHtml(url);
    const items = toSearchResults(parseListingItems($));
    if (items.length === 0) return { items: [], metadata: completedMetadata() };
    if (!readListingPagination($).hasNext) return { items, metadata: completedMetadata() };
    return { items, metadata: pageMetadata(page + 1) };
  }

  async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<MadaraDexSearchForm> {
    const genres = await this.getGenres();
    return new MadaraDexSearchForm(genres, query);
  }

  // ---------------------------------------------------------------------------
  // Advanced search form data + Cloudflare bypass
  // ---------------------------------------------------------------------------

  /** Genre list for the advanced search form, cached in application state for a day. */
  private async getGenres(): Promise<MadaraDexGenre[]> {
    const cached = this.readGenresFromState();
    if (cached !== undefined) return cached;

    try {
      const $ = await requestHtml(`${DOMAIN}/all/`);
      const genres = parseGenres($);
      if (genres.length > 0) {
        const cache: MadaraDexGenreCache = { fetchedAt: Date.now(), genres };
        Application.setState(cache, GENRES_STATE_KEY);
      }
      return genres;
    } catch (error) {
      // A Cloudflare challenge must reach the app so it can offer the bypass web view.
      if (error instanceof CloudflareError) throw error;
      // NOTE: 0.8 failed the whole search when the tag page was unavailable; the 0.9 form
      // still works with title search / "Any", so degrade to an empty genre list.
      console.log(
        `[MadaraDex] failed to load the genre list: ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
  }

  private readGenresFromState(): MadaraDexGenre[] | undefined {
    const state = Application.getState(GENRES_STATE_KEY);
    if (!isPlainRecord(state)) return undefined;

    const fetchedAt = state["fetchedAt"];
    const cachedGenres = state["genres"];
    if (typeof fetchedAt !== "number" || Date.now() - fetchedAt > GENRES_STATE_TTL_MS) return undefined;
    if (!Array.isArray(cachedGenres)) return undefined;

    const genres: MadaraDexGenre[] = [];
    for (const entry of cachedGenres as unknown[]) {
      if (!isPlainRecord(entry)) continue;
      const id = entry["id"];
      const title = entry["title"];
      if (typeof id === "string" && id !== "" && typeof title === "string" && title !== "") {
        genres.push({ id, title });
      }
    }
    return genres.length > 0 ? genres : undefined;
  }

  /**
   * Store every cookie the bypass web view produced: that includes the site's
   * `mdx_ready` image-verification cookie and any Cloudflare cookies.
   */
  async cloudflareBypassCompleted(
    _request: Request,
    cookies: Cookie[],
    _localStorage: Record<string, string>,
  ): Promise<void> {
    // The jar is what later requests read; the cookie store keeps the app's own loader covered.
    this.jar.record(cookies);
    const now = Date.now();
    for (const cookie of cookies) {
      if (cookie.expires !== undefined && cookie.expires.getTime() <= now) continue;
      this.cookieStorage.setCookie(cookie);
    }
  }
}

/** A session cookie lifetime for seeds whose expiry was never recorded. */
const SEED_COOKIE_LIFETIME_MS = 24 * 60 * 60 * 1000;

/**
 * `executeInWebView` rejects a cookie without a `Date` expiry, so every seed gets one: the
 * recorded expiry when there is a valid one, otherwise a day from now.
 */
function seedExpiry(expires: Date | number | string | undefined): Date {
  const time = expires instanceof Date ? expires.getTime() : expires === undefined ? NaN : new Date(expires).getTime();
  return Number.isFinite(time) ? new Date(time) : new Date(Date.now() + SEED_COOKIE_LIFETIME_MS);
}

export const MadaraDex = new MadaraDexExtension();
