/**
 * Mangahub 0.9 extension.
 *
 * Ported from the 0.8 bundle (docs/legacy/Mangahub.legacy.js). Parsing lives in
 * parsers.ts, HTTP and interceptors in network.ts, crypto in crypto.ts and the
 * search form in forms.ts; this file wires them to the 0.9 extension API.
 */

import {
  BasicRateLimiter,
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
  type SortingOption,
  type SourceManga,
} from "@paperback/types";
import type MangahubConfig from "./pbconfig";
import { decryptEncryptedPages } from "./crypto";
import { MangahubSearchForm } from "./forms";
import { MangahubSettingsForm } from "./settings";
import { solveCloudflareChallenge } from "./bypassWebView";
import { BypassCookieJar } from "./bypassCookies";
import {
  API_LIMIT_EXCEEDED_MESSAGE,
  DEFAULT_SORT,
  DISCOVER_PAGE_SIZE,
  DISCOVER_SECTION_MODS,
  GENRES_SECTION_ID,
  LATEST_UPDATES_SECTION_ID,
  MH_DOMAIN,
  MHUB_ACCESS_COOKIE,
  MHUB_KEY_STATE_KEY,
  POPULAR_UPDATE_SECTION_ID,
  SORTING_OPTIONS,
  type MangahubChapterData,
  type MangahubChaptersData,
  type MangahubGraphQLResponse,
  type MangahubLatestData,
  type MangahubLatestPopularData,
  type MangahubMangaDetailsData,
  type MangahubSearchData,
  type MangahubSearchMetadata,
} from "./models";
import {
  assertGraphQLData,
  escapeGraphQLString,
  fetchChapterCrypto,
  getMhubAccess,
  loadGenres,
  MangahubInterceptor,
  refreshApiKey,
  requestGraphQL,
} from "./network";
import {
  parseChapterPages,
  parseChapters,
  parseDiscoverItems,
  parseLatestUpdates,
  parseMangaDetails,
  parseSearchResults,
  readSearchMetadata,
  readSectionMetadata,
} from "./parsers";

export class MangahubExtension implements ExtensionImpl<typeof MangahubConfig> {
  private readonly rateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 2,
    bufferInterval: 1,
    ignoreImages: true,
  });
  private readonly cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });
  private readonly jar = new BypassCookieJar("Mangahub:bypassCookies");
  private readonly interceptor = new MangahubInterceptor("main", this.cookieStorage, this.jar);

  async initialise(): Promise<void> {
    this.cookieStorage.registerInterceptor();
    this.rateLimiter.registerInterceptor();
    this.interceptor.registerInterceptor();
  }

  // ---------------------------------------------------------------------------
  // Manga details / chapters
  // ---------------------------------------------------------------------------

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    if (!mangaId) {
      throw new Error("getMangaDetails was called without a mangaId");
    }
    const query = `query {
      manga(x: m01, slug: "${escapeGraphQLString(mangaId)}") {
        title
        alternativeTitle
        author
        artist
        image
        status
        genres
        description
        isPorn
        isSoftPorn
      }
    }`;
    const response = await requestGraphQL<MangahubMangaDetailsData>(query);
    const data = assertGraphQLData(response, `manga details for mangaId: ${mangaId}`);
    if (!data.manga) {
      throw new Error(`Failed to parse manga property from data object mangaId: ${mangaId}`);
    }
    return parseMangaDetails(data.manga, mangaId);
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const mangaId = sourceManga.mangaId;
    const query = `query {
      manga(x: m01, slug: "${escapeGraphQLString(mangaId)}") {
        title
        chapters {
          number
          title
          slug
          date
        }
      }
    }`;
    const response = await requestGraphQL<MangahubChaptersData>(query);
    const data = assertGraphQLData(response, `chapters for mangaId: ${mangaId}`);
    if (!data.manga) {
      throw new Error(`Failed to parse manga property from data object mangaId: ${mangaId}`);
    }
    return parseChapters(data.manga.chapters, sourceManga);
  }

  // ---------------------------------------------------------------------------
  // Chapter details (incl. enc:v1 AES-GCM pages)
  // ---------------------------------------------------------------------------

  private async requestChapterQuery(
    query: string,
  ): Promise<MangahubGraphQLResponse<MangahubChapterData>> {
    const mhubAccess = getMhubAccess(this.cookieStorage);
    return requestGraphQL<MangahubChapterData>(
      query,
      mhubAccess
        ? { "x-mhub-access": mhubAccess, Cookie: `${MHUB_ACCESS_COOKIE}=${mhubAccess};` }
        : undefined,
    );
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const mangaId = chapter.sourceManga.mangaId;
    const chapterId = chapter.chapterId;
    const chapterNumber = Number(chapterId);
    if (!mangaId || !chapterId || !Number.isFinite(chapterNumber)) {
      throw new Error(
        `Invalid chapter details request: mangaId: "${mangaId}" chapterId: "${chapterId}"`,
      );
    }

    if (!getMhubAccess(this.cookieStorage)) {
      await refreshApiKey(this.cookieStorage, mangaId, chapterId);
    }

    const query = `query {
      chapter(x: m01, slug: "${escapeGraphQLString(mangaId)}", number: ${chapterNumber}) {
        pages
        title
        slug
      }
    }`;

    let response = await this.requestChapterQuery(query);
    if (response.errors && response.errors.length > 0) {
      // 0.8 refreshed the API key and retried the chapter query once.
      await refreshApiKey(this.cookieStorage, mangaId, chapterId);
      response = await this.requestChapterQuery(query);
      if (response.errors && response.errors.length > 0) {
        throw new Error(API_LIMIT_EXCEEDED_MESSAGE);
      }
    }

    const pagesValue = response.data?.chapter?.pages;
    if (typeof pagesValue !== "string" || pagesValue.length === 0) {
      throw new Error(
        `Failed to parse chapter or pages property from data object mangaId:${mangaId} chapterId:${chapterId}`,
      );
    }

    let pagesPayload = pagesValue;
    if (pagesPayload.startsWith("enc:v1")) {
      const cryptoParams = await fetchChapterCrypto(this.cookieStorage);
      pagesPayload = decryptEncryptedPages(pagesPayload, cryptoParams);
    }

    const pages = parseChapterPages(
      pagesPayload,
      `mangaId:${mangaId} chapterId:${chapterId}`,
    );
    return { id: chapterId, mangaId, pages };
  }

  // ---------------------------------------------------------------------------
  // Discover
  // ---------------------------------------------------------------------------

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [
      {
        id: "popular_manga",
        title: "Popular Manga",
        type: DiscoverSectionType.prominentCarousel,
      },
      {
        id: "popular_update",
        title: "Popular Updates",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: "latest_update",
        title: "Latest Updates",
        type: DiscoverSectionType.simpleCarousel,
      },
      { id: "new_manga", title: "New Manga", type: DiscoverSectionType.simpleCarousel },
      {
        id: "completed_manga",
        title: "Completed Manga",
        type: DiscoverSectionType.simpleCarousel,
      },
      {
        id: LATEST_UPDATES_SECTION_ID,
        title: "Latest Updates",
        type: DiscoverSectionType.chapterUpdates,
      },
      { id: GENRES_SECTION_ID, title: "Genres", type: DiscoverSectionType.genres },
    ];
  }

  /** The site's `search(mod:)` values, so 0.9 can offer a sort picker. */
  async getSortingOptions(): Promise<SortingOption[]> {
    return SORTING_OPTIONS;
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata?: Metadata,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const token = readSectionMetadata(metadata);
    if (token.completed === true) {
      return { items: [] };
    }
    const rawOffset = token.offset;
    const offset =
      typeof rawOffset === "number" && Number.isFinite(rawOffset) && rawOffset > 0
        ? Math.floor(rawOffset)
        : 0;

    if (section.id === POPULAR_UPDATE_SECTION_ID) {
      const response = await requestGraphQL<MangahubLatestPopularData>(
        `query { latestPopular(x: m01) { id title slug image latestChapter } }`,
      );
      const data = assertGraphQLData(response, `discover section "${section.id}"`);
      const items = parseDiscoverItems(data.latestPopular, "simpleCarouselItem");
      return { items, metadata: { completed: true } };
    }

    if (section.id === GENRES_SECTION_ID) {
      const genres = await loadGenres();
      return {
        items: genres.map((genre) => ({
          type: "genresCarouselItem" as const,
          name: genre.title,
          searchQuery: { title: "", metadata: { genres: [genre.id] } },
        })),
        metadata: { completed: true },
      };
    }

    if (section.id === LATEST_UPDATES_SECTION_ID) {
      const response = await requestGraphQL<MangahubLatestData>(
        `query { latest(x: m01, limit: ${DISCOVER_PAGE_SIZE}, offset: ${offset}) { id title slug image latestChapter chapters { id number title date } } }`,
      );
      const data = assertGraphQLData(
        response,
        `discover section "${section.id}" (offset: ${offset})`,
      );
      const rows = data.latest ?? [];
      return {
        items: parseLatestUpdates(rows),
        metadata:
          rows.length >= DISCOVER_PAGE_SIZE
            ? { offset: offset + rows.length }
            : { completed: true },
      };
    }

    const mod = DISCOVER_SECTION_MODS[section.id];
    if (!mod) {
      return { items: [] };
    }
    const itemType: "prominentCarouselItem" | "simpleCarouselItem" =
      section.id === "popular_manga" ? "prominentCarouselItem" : "simpleCarouselItem";
    const response = await requestGraphQL<MangahubSearchData>(
      `query { search(x: m01, mod: ${mod}, limit: ${DISCOVER_PAGE_SIZE}, offset: ${offset}) { rows { id title slug image latestChapter } } }`,
    );
    const data = assertGraphQLData(
      response,
      `discover section "${section.id}" (offset: ${offset})`,
    );
    const rows = data.search?.rows ?? [];
    const items = parseDiscoverItems(rows, itemType);
    return {
      items,
      // NOTE: the site gives no total count, so a short page marks the end.
      // 0.8 always continued; the brief asks for {completed:true} at the end.
      metadata:
        rows.length >= DISCOVER_PAGE_SIZE
          ? { offset: offset + DISCOVER_PAGE_SIZE }
          : { completed: true },
    };
  }

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------

  async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<AdvancedSearchForm> {
    // loadGenres() caches the genre list in Application state for 24h.
    const genres = await loadGenres();
    return new MangahubSearchForm(genres, query);
  }

  async getSearchResults(
    query: SearchQuery<Metadata>,
    metadata?: Metadata,
    sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    // The token written by the previous page carries the offset, sort and filters;
    // the form values only matter on the first page.
    const paging = readSearchMetadata(metadata);
    if (paging.completed === true) return { items: [] };

    const form = readSearchMetadata(query.metadata);
    const genres = paging.genres ?? (form.genres ?? (paging.genre !== undefined ? [paging.genre] : form.genre !== undefined ? [form.genre] : []));
    const offset = paging.offset ?? 0;
    const sort = paging.sort ?? sortingOption?.id ?? DEFAULT_SORT;
    const title = query.title.trim();
    const hideNSFW = paging.hideNSFW ?? form.hideNSFW === true;
    const hideYaoi = paging.hideYaoi ?? form.hideYaoi === true;
    const hideLicensed = paging.hideLicensed ?? form.hideLicensed === true;
    // The API ORs the slugs together, and rejects an unknown one, so an empty
    // selection is sent as "all".
    const genreArg = genres.length > 0 ? genres.join(",") : "all";

    const args = [
      "x: m01",
      `q: "${escapeGraphQLString(title)}"`,
      `genre: "${escapeGraphQLString(genreArg)}"`,
      `mod: ${sort}`,
      ...(hideNSFW === true ? ["hideNSFW: true"] : []),
      ...(hideYaoi === true ? ["hideYaoi: true"] : []),
      ...(hideLicensed === true ? ["hideLicensed: true"] : []),
      `limit: ${DISCOVER_PAGE_SIZE}`,
      `offset: ${offset}`,
      "count: true",
    ].join(", ");

    const buildSearchQuery = (useAlternativeTitles: boolean): string => `query {
      search(${args}, alt: ${useAlternativeTitles ? "true" : "false"}) {
        rows {
          id
          title
          slug
          image
          latestChapter
          genres
        }
        count
      }
    }`;

    // The 0.8 source ran the plain and the alternative-title search in parallel and
    // merged them; that still finds titles the site stores under another name. With
    // no title to match, the alternative-title pass would duplicate the first.
    const responses = await Promise.all(
      (title === "" ? [false] : [false, true]).map((alt) =>
        requestGraphQL<MangahubSearchData>(buildSearchQuery(alt)),
      ),
    );

    const items: SearchResultItem[] = [];
    const seen = new Set<string>();
    let returned = 0;
    let total = 0;
    for (const response of responses) {
      const data = assertGraphQLData(
        response,
        `search results (title: "${title}", genres: "${genreArg}", offset: ${offset})`,
      );
      const rows = data.search?.rows ?? [];
      returned = Math.max(returned, rows.length);
      const count = typeof data.search?.count === "number" ? data.search.count : 0;
      total = Math.max(total, count);
      for (const item of parseSearchResults(rows)) {
        if (seen.has(item.mangaId)) continue;
        seen.add(item.mangaId);
        items.push(item);
      }
    }

    const nextOffset = offset + returned;
    // `count` is the exact number of matches; older responses without it fall back
    // to the "full page means there may be more" rule.
    const hasMore = returned > 0 && (total > 0 ? nextOffset < total : returned >= DISCOVER_PAGE_SIZE);

    return {
      items,
      metadata: hasMore
        ? {
            offset: nextOffset,
            sort,
            ...(genres.length > 0 ? { genres } : {}),
            ...(hideNSFW === true ? { hideNSFW: true } : {}),
            ...(hideYaoi === true ? { hideYaoi: true } : {}),
            ...(hideLicensed === true ? { hideLicensed: true } : {}),
          }
        : { completed: true },
    };
  }

  // ---------------------------------------------------------------------------
  // Cloudflare bypass
  // ---------------------------------------------------------------------------

  /** 0.9 entry point: Settings > Extensions > Mangahub > "Pass the check now". */
  async getSettingsForm(): Promise<Form> {
    return new MangahubSettingsForm({
      siteUrl: MH_DOMAIN,
      storedCookies: () => Object.keys(this.jar.values()),
      passCheck: () => this.passBypassCheck(),
    });
  }

  /** URL the bypass web view opens. */
  private bypassPageUrl(): string {
    return `${MH_DOMAIN}/`;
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
      console.log("Mangahub bypass: " + result.detail);
      if (result.cookies.length > 0) await this.storeBypassCookies(result.cookies);
      return result.solved;
    } catch (error) {
      console.log("Mangahub bypass: web view failed: " + (error instanceof Error ? error.message : String(error)));
      return false;
    }
  }

  /** Cookies the extension already holds, in the shape `executeInWebView` expects. */
  private bypassSeedCookies(): Cookie[] {
    const cookies: Cookie[] = [];
    const seen = new Set<string>();
    const domain = MH_DOMAIN.replace(/^https?:\/\//, "");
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

  /** Persist the cookies the bypass web view collected and keep the extension's own copy. */
  private async storeBypassCookies(cookies: Cookie[]): Promise<void> {
    this.jar.record(cookies);
    const now = Date.now();
    for (const cookie of cookies) {
      if (cookie.expires !== undefined && cookie.expires.getTime() <= now) continue;
      this.cookieStorage.setCookie(cookie);
    }
  }

  async cloudflareBypassCompleted(
    request: Request,
    cookies: Cookie[],
    localStorage: Record<string, string>,
  ): Promise<void> {
    void request;
    // Keep our own copy: the app's cookie store can drop a clearance that still works.
    this.jar.record(cookies);
    const now = Date.now();
    for (const cookie of cookies) {
      if (cookie.expires && cookie.expires.getTime() <= now) continue;
      this.cookieStorage.setCookie(cookie);
      if (cookie.name === MHUB_ACCESS_COOKIE && cookie.value) {
        Application.setState(cookie.value, MHUB_KEY_STATE_KEY);
      }
    }
    // Web-view localStorage can carry the mhub_access value too; capture it.
    for (const value of Object.values(localStorage ?? {})) {
      if (typeof value !== "string") continue;
      const match = /mhub_access=([^;]+)/.exec(value);
      if (match && match[1]) {
        Application.setState(match[1], MHUB_KEY_STATE_KEY);
      }
    }
    const mhubAccess = getMhubAccess(this.cookieStorage);
    if (mhubAccess) {
      Application.setState(mhubAccess, MHUB_KEY_STATE_KEY);
    }
  }
}

export const Mangahub = new MangahubExtension();
