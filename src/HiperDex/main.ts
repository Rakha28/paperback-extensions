/**
 * HiperDex 0.9 extension.
 *
 * The relaunched hiperdex.com is a client-rendered SPA (no HTML to scrape); every
 * method here reads the site's own tRPC API as documented in .recon/API-CONTRACT.md.
 * Transport lives in network.ts, payload parsing in parsers.ts and the advanced
 * search form in forms.ts; this file wires them to the 0.9 extension API.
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
import type HiperDexConfig from "./pbconfig";
import { HiperDexSearchForm } from "./forms";
import { HiperDexSettingsForm } from "./settings";
import { solveCloudflareChallenge } from "./bypassWebView";
import { BypassCookieJar } from "./bypassCookies";
import {
  DEFAULT_SORT,
  DOMAIN,
  GENRES_SECTION_ID,
  GENRES_STATE_KEY,
  GENRES_TTL_MS,
  LATEST_PAGE_SIZE,
  LATEST_SECTION_ID,
  LATEST_TYPE_SECTIONS,
  MAX_RATING,
  PROCEDURES,
  SEARCH_PAGE_SIZE,
  SERIES_IDS_MAX,
  SERIES_IDS_STATE_KEY,
  SERIES_IDS_TTL_MS,
  SORTING_OPTIONS,
  TRENDING_PAGE_SIZE,
  TRENDING_SECTIONS,
  type ApiChapter,
  type ApiGenre,
  type ApiLatestItem,
  type ApiPage,
  type ApiSearchResponse,
  type ApiSeries,
  type ApiTrendingItem,
  type HiperDexGenre,
  type HiperDexSeriesIdCache,
} from "./models";
import { HiperDexApi, HiperDexInterceptor } from "./network";
import {
  decodeChapterId,
  isRecord,
  parseChapterPages,
  parseChapters,
  parseGenres,
  parseLatestItems,
  parseMangaDetails,
  parseSearchItems,
  parseTrendingItems,
  readSearchMetadata,
  readSearchPagingMetadata,
  readSectionMetadata,
  resolveGenreNames,
} from "./parsers";

function requireMangaId(mangaId: string, method: string): string {
  const slug = String(mangaId ?? "").trim();
  if (!slug) throw new Error(`HiperDex: ${method} was called without a mangaId.`);
  return slug;
}

/** `series.chapters` is documented as an array; accept a wrapped list too. */
function chapterRows(value: unknown): ApiChapter[] {
  if (Array.isArray(value)) return value as ApiChapter[];
  if (isRecord(value)) {
    for (const key of ["items", "chapters", "results", "data"]) {
      const nested = value[key];
      if (Array.isArray(nested)) return nested as ApiChapter[];
    }
  }
  return [];
}

export class HiperDexExtension implements ExtensionImpl<typeof HiperDexConfig> {
  private readonly rateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 2,
    bufferInterval: 1,
    ignoreImages: true,
  });
  private readonly cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });
  /** Bypass session kept by the extension itself (see bypassCookies.ts). */
  private readonly jar = new BypassCookieJar("HiperDex:bypassCookies");
  private readonly interceptor = new HiperDexInterceptor("main", this.jar);
  private readonly api = new HiperDexApi();

  async initialise(): Promise<void> {
    this.cookieStorage.registerInterceptor();
    this.rateLimiter.registerInterceptor();
    this.interceptor.registerInterceptor();
  }

  // ---------------------------------------------------------------------------
  // Settings (0.9 Cloudflare bypass web view)
  // ---------------------------------------------------------------------------

  /** 0.9 entry point: Settings > Extensions > HiperDex > "Pass the check now". */
  async getSettingsForm(): Promise<Form> {
    return new HiperDexSettingsForm({
      siteUrl: DOMAIN,
      storedCookies: () => Object.keys(this.jar.values()),
      passCheck: () => this.passBypassCheck(),
    });
  }

  /** URL the bypass web view opens. */
  private bypassPageUrl(): string {
    return `${DOMAIN}/`;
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
      console.log("HiperDex bypass: " + result.detail);
      if (result.cookies.length > 0) await this.storeBypassCookies(result.cookies);
      return result.solved;
    } catch (error) {
      console.log("HiperDex bypass: web view failed: " + (error instanceof Error ? error.message : String(error)));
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

  /**
   * Persist the cookies a bypass web view collected. Requests read them from the
   * CookieStorageInterceptor, so the web view's session and the CDN cookies land in the
   * same store the request interceptor forwards.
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
  // Manga details / chapters
  // ---------------------------------------------------------------------------

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const slug = requireMangaId(mangaId, "getMangaDetails");
    const series = await this.fetchSeries(slug);
    this.rememberSeriesId(slug, series.id);
    // NOTE: the contract exposes no chapter counter on the series payload, so the
    // title page shows type/year/views/rating instead of a chapter count.
    return parseMangaDetails(series, slug);
  }

  async getChapters(sourceManga: SourceManga, sinceDate?: Date): Promise<Chapter[]> {
    // The app diffs chapter lists itself; the API always returns the full list.
    void sinceDate;
    const slug = requireMangaId(sourceManga.mangaId, "getChapters");
    const seriesId = await this.resolveSeriesId(slug);
    const rows = await this.api.query<unknown>(PROCEDURES.seriesChapters, { seriesId });
    return parseChapters(chapterRows(rows), sourceManga);
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const mangaId = requireMangaId(chapter.sourceManga.mangaId, "getChapterDetails");
    const decoded = decodeChapterId(chapter.chapterId);
    // The app passes the whole Chapter object, so a library entry saved by an older
    // extension still carries the parsed number in chapNum even when its legacy
    // chapterId cannot be decoded (or is some unrecognised legacy shape).
    const fallbackNumber =
      typeof chapter.chapNum === "number" ? chapter.chapNum : Number(chapter.chapNum);
    const chapterNumber =
      decoded.chapterNumber ?? (Number.isFinite(fallbackNumber) ? fallbackNumber : undefined);
    if (chapterNumber === undefined) {
      throw new Error(
        `HiperDex: chapter "${chapter.chapterId}" of "${mangaId}" has no usable chapter number (chapter.chapNum was ${String(chapter.chapNum)}).`,
      );
    }

    // The reader is addressed by number, with the id disambiguating duplicate
    // numbers. Discover items carry both; older/plain ids fall back to the list.
    const apiChapterId =
      decoded.apiChapterId ?? (await this.locateChapterId(mangaId, chapterNumber));

    const input: Record<string, string | number> = {
      seriesSlug: mangaId,
      chapterNumber,
    };
    if (apiChapterId !== undefined) input["chapterId"] = apiChapterId;

    const response = await this.api.query<unknown>(PROCEDURES.readerChapterPages, input);
    const pagesPayload = Array.isArray(response)
      ? response
      : isRecord(response) && Array.isArray(response["pages"])
        ? response["pages"]
        : [];
    const pages = parseChapterPages(pagesPayload as ApiPage[]);

    if (pages.length === 0) {
      throw new Error(
        `HiperDex: reader.chapterPages returned no images for chapter ${chapterNumber} of "${mangaId}"` +
          `${apiChapterId === undefined ? "" : ` (chapterId ${apiChapterId})`}. The chapter may be unpublished or the site may be failing.`,
      );
    }

    return { id: chapter.chapterId, mangaId, pages };
  }

  /** Look the chapter id up in the series chapter list (duplicate numbers kept apart). */
  private async locateChapterId(mangaId: string, chapterNumber: number): Promise<number | undefined> {
    const seriesId = await this.resolveSeriesId(mangaId);
    const rows = await this.api.query<unknown>(PROCEDURES.seriesChapters, { seriesId });
    const candidates = chapterRows(rows)
      .filter((row) => Number(row.number) === chapterNumber)
      .sort((a, b) => {
        const left = typeof a.createdAt === "string" ? Date.parse(a.createdAt) : 0;
        const right = typeof b.createdAt === "string" ? Date.parse(b.createdAt) : 0;
        return (Number.isNaN(right) ? 0 : right) - (Number.isNaN(left) ? 0 : left) || b.id - a.id;
      });
    const best = candidates[0];
    return best !== undefined && typeof best.id === "number" && Number.isFinite(best.id)
      ? best.id
      : undefined;
  }

  // ---------------------------------------------------------------------------
  // Series id cache (the API keys chapters by numeric series id)
  // ---------------------------------------------------------------------------

  private async fetchSeries(slug: string): Promise<ApiSeries> {
    const series = await this.api.query<ApiSeries | null>(PROCEDURES.seriesBySlugWithGenres, {
      slug,
    });
    if (!isRecord(series) || typeof series.id !== "number" || !Number.isFinite(series.id)) {
      throw new Error(`HiperDex: no title found for "${slug}" (series.bySlugWithGenres).`);
    }
    return series;
  }

  private async resolveSeriesId(slug: string): Promise<number> {
    const cached = this.readSeriesIdCache()[slug];
    if (
      cached !== undefined &&
      typeof cached.seriesId === "number" &&
      Number.isFinite(cached.seriesId) &&
      Date.now() - cached.savedAt < SERIES_IDS_TTL_MS
    ) {
      return cached.seriesId;
    }
    const series = await this.fetchSeries(slug);
    this.rememberSeriesId(slug, series.id);
    return series.id;
  }

  private readSeriesIdCache(): HiperDexSeriesIdCache {
    const state = Application.getState(SERIES_IDS_STATE_KEY);
    if (!isRecord(state)) return {};
    const cache: HiperDexSeriesIdCache = {};
    for (const [slug, entry] of Object.entries(state)) {
      if (!isRecord(entry)) continue;
      const seriesId = entry["seriesId"];
      const savedAt = entry["savedAt"];
      if (typeof seriesId !== "number" || !Number.isFinite(seriesId)) continue;
      if (typeof savedAt !== "number" || !Number.isFinite(savedAt)) continue;
      cache[slug] = { seriesId, savedAt };
    }
    return cache;
  }

  private rememberSeriesId(slug: string, seriesId: number): void {
    if (!Number.isFinite(seriesId)) return;
    const cache = this.readSeriesIdCache();
    cache[slug] = { seriesId, savedAt: Date.now() };
    const trimmed: HiperDexSeriesIdCache = {};
    for (const [key, entry] of Object.entries(cache)
      .sort(([, left], [, right]) => right.savedAt - left.savedAt)
      .slice(0, SERIES_IDS_MAX)) {
      trimmed[key] = entry;
    }
    Application.setState(trimmed, SERIES_IDS_STATE_KEY);
  }

  // ---------------------------------------------------------------------------
  // Genres (advanced search metadata, cached in Application state)
  // ---------------------------------------------------------------------------

  private readGenreCache(allowStale: boolean): HiperDexGenre[] | undefined {
    const state = Application.getState(GENRES_STATE_KEY);
    if (!isRecord(state)) return undefined;
    const savedAt = state["savedAt"];
    const rows = state["genres"];
    if (typeof savedAt !== "number" || !Array.isArray(rows)) return undefined;
    if (!allowStale && Date.now() - savedAt > GENRES_TTL_MS) return undefined;

    const genres: HiperDexGenre[] = [];
    for (const row of rows) {
      if (!isRecord(row)) continue;
      const id = row["id"];
      const title = row["title"];
      if (typeof id === "string" && id !== "" && typeof title === "string" && title !== "") {
        genres.push({ id, title });
      }
    }
    return genres.length > 0 ? genres : undefined;
  }

  /** Genre list for the form/discover, from search.genres() cached for a day. */
  private async genreTags(): Promise<HiperDexGenre[]> {
    const fresh = this.readGenreCache(false);
    if (fresh !== undefined) return fresh;

    try {
      const rows = await this.api.query<ApiGenre[]>(PROCEDURES.searchGenres);
      const genres = parseGenres(Array.isArray(rows) ? rows : []);
      if (genres.length > 0) {
        Application.setState({ savedAt: Date.now(), genres }, GENRES_STATE_KEY);
        return genres;
      }
    } catch (error) {
      // A Cloudflare challenge must reach the app so it can offer the bypass screen.
      if (error instanceof CloudflareError) throw error;
      console.log(
        `[HiperDex] could not load genres: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    // NOTE: an expired cache still beats an empty form; otherwise the form shows
    // "genre filter unavailable" while title search keeps working.
    return this.readGenreCache(true) ?? [];
  }

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------

  async getSortingOptions(_query: SearchQuery<Metadata>): Promise<SortingOption[]> {
    return SORTING_OPTIONS;
  }

  async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<HiperDexSearchForm> {
    return new HiperDexSearchForm(await this.genreTags(), query);
  }

  async getSearchResults(
    query: SearchQuery<Metadata>,
    metadata?: Metadata,
    sortingOption?: SortingOption,
  ): Promise<PagedResults<SearchResultItem>> {
    const paging = readSearchPagingMetadata(metadata);
    if (paging.completed === true) return { items: [] };

    const offset = paging.offset ?? 0;
    const sort = sortingOption?.id ?? paging.sort ?? DEFAULT_SORT;
    const filters = readSearchMetadata(query.metadata);

    // The form works with genre slugs (tag-safe); the API filters by genre name.
    const genreNames =
      filters.genres && filters.genres.length > 0
        ? resolveGenreNames(await this.genreTags(), filters.genres)
        : undefined;

    const response = await this.api.query<ApiSearchResponse>(PROCEDURES.searchQuery, {
      q: query.title.trim(),
      sort,
      // An unset filter has to be absent: the API rejects explicit nulls.
      filters: {
        ...(genreNames !== undefined ? { genres: genreNames } : {}),
        ...(filters.type !== undefined ? { type: filters.type } : {}),
        ...(filters.status !== undefined ? { status: filters.status } : {}),
        ...(filters.contentRating !== undefined
          ? { contentRating: filters.contentRating }
          : {}),
        ...(typeof filters.year === "number" ? { year: filters.year } : {}),
      },
      limit: SEARCH_PAGE_SIZE,
      offset,
      maxRating: MAX_RATING,
    });

    const hits = Array.isArray(response.hits) ? response.hits : [];
    const totalHits = typeof response.totalHits === "number" ? response.totalHits : undefined;
    const items = parseSearchItems(hits);
    const nextOffset = offset + hits.length;
    const exhausted =
      items.length === 0 ||
      hits.length < SEARCH_PAGE_SIZE ||
      (totalHits !== undefined && nextOffset >= totalHits);

    return {
      items,
      metadata: exhausted ? { completed: true } : { offset: nextOffset, sort },
    };
  }

  // ---------------------------------------------------------------------------
  // Discover
  // ---------------------------------------------------------------------------

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    const sections: DiscoverSection[] = [
      {
        id: "trending-day",
        title: "Trending Today",
        type: DiscoverSectionType.featured,
      },
      {
        id: LATEST_SECTION_ID,
        title: "Recent Updates",
        type: DiscoverSectionType.chapterUpdates,
      },
    ];

    for (const trending of TRENDING_SECTIONS) {
      if (trending.id === "trending-day") continue;
      sections.push({
        id: trending.id,
        title: trending.title,
        type: DiscoverSectionType.simpleCarousel,
      });
    }
    for (const latest of LATEST_TYPE_SECTIONS) {
      sections.push({
        id: latest.id,
        title: latest.title,
        type: DiscoverSectionType.simpleCarousel,
      });
    }
    sections.push({ id: GENRES_SECTION_ID, title: "Genres", type: DiscoverSectionType.genres });

    return sections;
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata?: Metadata,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const paging = readSectionMetadata(metadata);
    if (paging.completed === true) return { items: [] };

    if (section.id === GENRES_SECTION_ID) {
      const genres = await this.genreTags();
      return {
        items: genres.map((genre) => ({
          type: "genresCarouselItem" as const,
          name: genre.title,
          // Genre ids travel in search metadata; getSearchResults resolves them
          // back to the display names search.query expects.
          searchQuery: { title: "", metadata: { genres: [genre.id] } },
        })),
        metadata: { completed: true },
      };
    }

    const latestType = LATEST_TYPE_SECTIONS.find((entry) => entry.id === section.id);
    if (section.id === LATEST_SECTION_ID || latestType !== undefined) {
      return await this.latestUpdates(
        paging.page ?? 1,
        latestType?.seriesType ?? "all",
        latestType !== undefined ? "simpleCarouselItem" : "chapterUpdatesCarouselItem",
      );
    }

    const trending = TRENDING_SECTIONS.find((entry) => entry.id === section.id);
    if (trending === undefined) return { items: [] };

    const rows = await this.api.query<ApiTrendingItem[]>(PROCEDURES.trending, {
      limit: TRENDING_PAGE_SIZE,
      page: 1,
      maxRating: MAX_RATING,
      period: trending.period,
    });
    const itemType =
      trending.id === TRENDING_SECTIONS[0]?.id ? "featuredCarouselItem" : "simpleCarouselItem";
    // NOTE: the site's client always requests page 1 and paginates the 20 items
    // locally; page > 1 support is unverified, so a trending section is one page.
    return {
      items: parseTrendingItems(Array.isArray(rows) ? rows : [], itemType),
      metadata: { completed: true },
    };
  }

  private async latestUpdates(
    page: number,
    seriesType: string,
    itemType: "chapterUpdatesCarouselItem" | "simpleCarouselItem",
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const rows = await this.api.query<ApiLatestItem[]>(PROCEDURES.latestChapters, {
      limit: LATEST_PAGE_SIZE,
      page,
      maxRating: MAX_RATING,
      seriesType,
    });
    const list = Array.isArray(rows) ? rows : [];
    const items = parseLatestItems(list, itemType);
    const exhausted = list.length < LATEST_PAGE_SIZE || items.length === 0;
    return {
      items,
      metadata: exhausted ? { completed: true } : { page: page + 1 },
    };
  }

  // ---------------------------------------------------------------------------
  // Cloudflare bypass
  // ---------------------------------------------------------------------------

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

export const HiperDex = new HiperDexExtension();
