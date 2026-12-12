import {
    BasicRateLimiter,
    CloudflareError,
    CookieStorageInterceptor,
    DiscoverSectionType,
    Form,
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
import type McReaderConfig from "./pbconfig";
import { McReaderSearchForm } from "./forms";
import { McReaderSettingsForm } from "./settings";
import { solveCloudflareChallenge } from "./bypassWebView";
import { BypassCookieJar } from "./bypassCookies";
import {
    DEFAULT_SORT,
    DISCOVER_SORTS,
    DOMAIN,
    FILTER_OPTIONS_STATE_KEY,
    GENRES_STATE_TTL_MS,
    SAFE_MODE_STATE_KEY,
    SORTING_OPTIONS,
    completedMetadata,
    isPlainRecord,
    pageMetadata,
    readPagingMetadata,
    readSearchMetadata,
    type McReaderFilterOption,
    type McReaderFilterOptions,
} from "./models";
import { McReaderInterceptor, requestBrowseData, requestHtml } from "./network";
import {
    parseBrowseData,
    parseChapterDetails,
    parseChapters,
    parseFilterOptions,
    parseMangaDetails,
} from "./parsers";

/** Safe Mode is on unless the user turned it off (the site hides NSFW by default). */
function safeModeEnabled(): boolean {
    return Application.getState(SAFE_MODE_STATE_KEY) !== false;
}

/** Narrow a cached option list from application state. */
function readOptionArray(value: unknown): McReaderFilterOption[] {
    if (!Array.isArray(value)) return [];
    const options: McReaderFilterOption[] = [];
    for (const entry of value) {
        if (!isPlainRecord(entry)) continue;
        const id = entry["id"];
        const title = entry["title"];
        if (typeof id === "string" && typeof title === "string" && id !== "") {
            options.push({ id, title });
        }
    }
    return options;
}

export class McReaderExtension implements ExtensionImpl<typeof McReaderConfig> {
    private readonly rateLimiter = new BasicRateLimiter("main", {
        numberOfRequests: 4,
        bufferInterval: 1,
        ignoreImages: true,
    });
    private readonly jar = new BypassCookieJar("McReader:bypassCookies");
    private readonly interceptor = new McReaderInterceptor("main", this.jar);
    private readonly cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });

    async initialise(): Promise<void> {
        this.cookieStorage.registerInterceptor();
        this.rateLimiter.registerInterceptor();
        this.interceptor.registerInterceptor();
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = await requestHtml(`${DOMAIN}/manga/${mangaId}`);
        return parseMangaDetails($, mangaId);
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const $ = await requestHtml(`${DOMAIN}/manga/${sourceManga.mangaId}/all-chapters`);
        return parseChapters($, sourceManga);
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const $ = await requestHtml(`${DOMAIN}/reader/en/${chapter.chapterId}`);
        return parseChapterDetails($, chapter.sourceManga.mangaId, chapter.chapterId);
    }

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        // NOTE: 0.9 asks for each section separately, so listing sections performs no I/O.
        return [
            { id: "popular_all_time", title: "Popular All Time", type: DiscoverSectionType.featured },
            { id: "top_rated", title: "Top Rated", type: DiscoverSectionType.prominentCarousel },
            { id: "latest_updates", title: "Latest Updates", type: DiscoverSectionType.simpleCarousel },
            { id: "genres", title: "Genres", type: DiscoverSectionType.genres },
        ];
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        if (section.id === "genres") {
            const options = await this.getFilterOptions();
            const items: DiscoverSectionItem[] = options.genres.map((genre) => ({
                type: "genresCarouselItem",
                name: genre.title,
                searchQuery: { title: "", metadata: { genres: [genre.id] } },
            }));
            return { items, metadata: completedMetadata() };
        }

        const sort = DISCOVER_SORTS[section.id];
        if (sort === undefined) {
            return { items: [] };
        }

        const paging = readPagingMetadata(metadata);
        if (paging.completed) {
            return { items: [] };
        }

        // NOTE: the redesigned browse page renders its grid from this JSON endpoint, and the old
        // /jumbo/manga "Latest Updated" list mixes added-time and rating labels (and repeats the
        // browse page's first cards). Every page, including the first, comes from the same endpoint
        // so each card shows the site rating and the pages never overlap.
        const page = paging.page ?? 1;
        const browse = parseBrowseData(
            await requestBrowseData({ sort, page, safe_mode: safeModeEnabled() ? 1 : 0 }),
        );
        const itemType =
            section.id === "popular_all_time"
                ? "featuredCarouselItem"
                : section.id === "top_rated"
                  ? "prominentCarouselItem"
                  : "simpleCarouselItem";
        const items: DiscoverSectionItem[] = browse.items.map((item) => {
            const base = {
                mangaId: item.mangaId,
                title: item.title,
                imageUrl: item.imageUrl,
                ...(item.subtitle !== undefined && item.subtitle !== "" ? { subtitle: item.subtitle } : {}),
            };
            if (itemType === "featuredCarouselItem") return { type: "featuredCarouselItem", ...base };
            if (itemType === "prominentCarouselItem") return { type: "prominentCarouselItem", ...base };
            return { type: "simpleCarouselItem", ...base };
        });
        if (page >= browse.numPages) {
            return { items, metadata: completedMetadata() };
        }
        return { items, metadata: pageMetadata(page + 1) };
    }

    async getSearchResults(
        query: SearchQuery<Metadata>,
        metadata?: Metadata,
        sortingOption?: SortingOption,
    ): Promise<PagedResults<SearchResultItem>> {
        const paging = readPagingMetadata(metadata);
        if (paging.completed) return { items: [] };
        const page = paging.page ?? 1;
        const title = query.title.trim();
        const filters = readSearchMetadata(query.metadata);
        const genres = filters.genres ?? (filters.genre !== undefined ? [filters.genre] : []);
        if (title === "" && genres.length === 0 && filters.status === undefined && filters.type === undefined) {
            return { items: [] };
        }

        // NOTE: the site's /search/ page has no pagination markup at all and ignores &page, so
        // title searches used to stop after one page. The JSON browse endpoint pages every query.
        const sort = sortingOption?.id ?? DEFAULT_SORT;
        const browse = parseBrowseData(
            await requestBrowseData({
                page,
                sort,
                safe_mode: safeModeEnabled() ? 1 : 0,
                ...(title !== "" ? { q: title } : {}),
                ...(genres.length > 0 ? { include_genres: genres.join(",") } : {}),
                ...(filters.status !== undefined ? { status: filters.status } : {}),
                ...(filters.type !== undefined ? { type: filters.type } : {}),
            }),
        );
        if (browse.items.length === 0 || page >= browse.numPages) return { items: browse.items };
        return { items: browse.items, metadata: pageMetadata(page + 1) };
    }

    async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<McReaderSearchForm> {
        const options = await this.getFilterOptions();
        return new McReaderSearchForm(options, query);
    }

    /** 0.9 sorting options, mirroring the site's own browse sort values. */
    async getSortingOptions(): Promise<SortingOption[]> {
        return SORTING_OPTIONS;
    }

  /** 0.9 entry point: Settings > Extensions > McReader > "Pass the check now". */
  async getSettingsForm(): Promise<Form> {
    return new McReaderSettingsForm({
      siteUrl: DOMAIN,
      storedCookies: () => Object.keys(this.jar.values()),
      passCheck: () => this.passBypassCheck(),
      safeMode: () => safeModeEnabled(),
      setSafeMode: (value) => {
        Application.setState(value, SAFE_MODE_STATE_KEY);
      },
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
      console.log("McReader bypass: " + result.detail);
      if (result.cookies.length > 0) await this.storeBypassCookies(result.cookies);
      return result.solved;
    } catch (error) {
      console.log("McReader bypass: web view failed: " + (error instanceof Error ? error.message : String(error)));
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
        _request: Request,
        cookies: Cookie[],
        _localStorage: Record<string, string>,
    ): Promise<void> {
        // Keep our own copy: the app's cookie store can drop a clearance that still works.
        this.jar.record(cookies);
        const now = Date.now();
        for (const cookie of cookies) {
            if (cookie.expires !== undefined && cookie.expires.getTime() <= now) continue;
            this.cookieStorage.setCookie(cookie);
        }
    }

    /** Filter options (genres / status / type) for the search form and genres grid, cached for a day. */
    private async getFilterOptions(): Promise<McReaderFilterOptions> {
        const cached = this.readFilterOptionsFromState();
        if (cached !== undefined) return cached;

        try {
            const $ = await requestHtml(`${DOMAIN}/browse-comics`);
            const options = parseFilterOptions($);
            if (options.genres.length > 0) {
                Application.setState({ ...options, savedAt: Date.now() }, FILTER_OPTIONS_STATE_KEY);
            }
            return options;
        } catch (error) {
            // A cloudflare challenge must reach the app so it can offer the bypass web view.
            if (error instanceof CloudflareError) throw error;
            // NOTE: 0.8 failed the whole search when the tag page was unavailable; the 0.9 form
            // still works without filter options (title search), so degrade gracefully.
            return { genres: [], statuses: [], types: [] };
        }
    }

    private readFilterOptionsFromState(): McReaderFilterOptions | undefined {
        const state = Application.getState(FILTER_OPTIONS_STATE_KEY);
        if (!isPlainRecord(state)) return undefined;

        const savedAt = state["savedAt"];
        if (typeof savedAt !== "number" || Date.now() - savedAt > GENRES_STATE_TTL_MS) return undefined;

        const genres = readOptionArray(state["genres"]);
        if (genres.length === 0) return undefined;
        return {
            genres,
            statuses: readOptionArray(state["statuses"]),
            types: readOptionArray(state["types"]),
        };
    }
}

export const McReader = new McReaderExtension();
