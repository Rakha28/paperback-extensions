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
  type Metadata,
  type PagedResults,
  type Request,
  type SearchQuery,
  type SearchResultItem,
  type SortingOption,
  type SourceManga,
} from "@paperback/types";
import type { CheerioAPI } from "cheerio";
import type ManhwaClubConfig from "./pbconfig";
import { ManhwaClubSearchForm } from "./forms";
import {
  DEFAULT_SORT,
  DOMAIN,
  SORTING_OPTIONS,
  catalogueUrl,
  chaptersUrl,
  chapterUrl,
  normalizeSort,
  readSearchMetadata,
  searchUrl,
  titleUrl,
  type ManhwaClubFilterOptions,
  type ManhwaClubSearchMetadata,
  type ManhwaClubSort,
} from "./models";
import { ManhwaClubInterceptor, postHtml, requestHtml } from "./network";
import {
  parseChapters,
  parseChapterPages,
  parseDiscoverItems,
  parseFilterOptions,
  parseMangaDetails,
  parseSearchResults,
} from "./parsers";

export const DISCOVER_SECTIONS = {
  popular: "popular",
  trending: "trending",
  latest: "latest",
  newReleases: "new-releases",
} as const;

const DISCOVER_SORT: Record<string, ManhwaClubSort> = {
  [DISCOVER_SECTIONS.popular]: "views",
  [DISCOVER_SECTIONS.trending]: "trending",
  [DISCOVER_SECTIONS.latest]: DEFAULT_SORT,
  [DISCOVER_SECTIONS.newReleases]: "new-manga",
};

const DISCOVER_KIND: Record<string, "featured" | "simple" | "chapterUpdates"> = {
  [DISCOVER_SECTIONS.popular]: "featured",
  [DISCOVER_SECTIONS.trending]: "simple",
  [DISCOVER_SECTIONS.latest]: "chapterUpdates",
  [DISCOVER_SECTIONS.newReleases]: "simple",
};

export class ManhwaClubExtension implements ExtensionImpl<typeof ManhwaClubConfig> {
  private readonly rateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 3,
    bufferInterval: 1,
    ignoreImages: true,
  });
  private readonly cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });
  private readonly interceptor = new ManhwaClubInterceptor("main");
  private filterOptions?: Promise<ManhwaClubFilterOptions>;

  async initialise(): Promise<void> {
    this.rateLimiter.registerInterceptor();
    this.cookieStorage.registerInterceptor();
    this.interceptor.registerInterceptor();
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    return parseMangaDetails(await requestHtml(titleUrl(mangaId)), mangaId);
  }

  /** Stock Madara's AJAX chapter list, keyed by the title slug. The title page is the fallback. */
  async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
    const mangaId = sourceManga.mangaId;
    let document: CheerioAPI | undefined;
    let ajaxError: unknown;
    try {
      const ajax = await postHtml(chaptersUrl(mangaId));
      if (ajax("li.wp-manga-chapter").length > 0) document = ajax;
    } catch (error) {
      if (error instanceof CloudflareError) throw error;
      ajaxError = error;
      console.log(`ManhwaClub: the chapter list request failed, trying the title page (${String(error)})`);
    }
    if (document === undefined) document = await requestHtml(titleUrl(mangaId));
    const chapters = parseChapters(document, sourceManga);
    // Live title pages hide their chapter list when the AJAX handler is enabled. An
    // empty fallback there is not proof of an empty series: preserve the real AJAX
    // failure instead of pretending the title has no chapters.
    if (chapters.length === 0 && ajaxError !== undefined) throw ajaxError;
    return chapters;
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const mangaId = chapter.sourceManga.mangaId;
    const chapterId = chapter.chapterId;
    const url = chapterUrl(mangaId, chapterId);
    const pages = parseChapterPages(await requestHtml(url));
    if (pages.length === 0) {
      throw new Error(`ManhwaClub: the chapter page at ${url} carried no page images.`);
    }
    return { id: chapterId, mangaId, pages };
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [
      { id: DISCOVER_SECTIONS.popular, title: "Popular", type: DiscoverSectionType.featured },
      { id: DISCOVER_SECTIONS.trending, title: "Trending", type: DiscoverSectionType.simpleCarousel },
      { id: DISCOVER_SECTIONS.latest, title: "Latest Updates", type: DiscoverSectionType.chapterUpdates },
      { id: DISCOVER_SECTIONS.newReleases, title: "New Releases", type: DiscoverSectionType.simpleCarousel },
    ];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata: Metadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const sort = DISCOVER_SORT[section.id];
    const kind = DISCOVER_KIND[section.id];
    if (sort === undefined || kind === undefined) return { items: [], metadata: { completed: true } };

    const paging = readSearchMetadata(metadata);
    if (paging.completed) return { items: [] };
    const page = paging.page ?? 1;

    const $ = await requestHtml(catalogueUrl(page, sort));
    const items = parseDiscoverItems($, kind);
    if (items.length === 0 || $(".nav-previous a").length === 0) {
      return { items, metadata: { completed: true } };
    }
    return { items, metadata: { page: page + 1 } };
  }

  async getSortingOptions(): Promise<SortingOption[]> {
    return SORTING_OPTIONS;
  }

  async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<ManhwaClubSearchForm> {
    return new ManhwaClubSearchForm(query.metadata, this.loadFilterOptions());
  }

  async getSearchResults(
    query: SearchQuery<Metadata>,
    metadata: Metadata | undefined,
    sortingOption: SortingOption | undefined,
  ): Promise<PagedResults<SearchResultItem>> {
    const paging = readSearchMetadata(metadata);
    if (paging.completed) return { items: [] };

    const queryMetadata = readSearchMetadata(query.metadata);
    const page = paging.page ?? 1;
    const genres = paging.genres ?? queryMetadata.genres ?? [];
    const statuses = paging.statuses ?? queryMetadata.statuses ?? [];
    const title = (query.title ?? "").trim();
    const sort = normalizeSort(sortingOption?.id);

    const $ = await requestHtml(searchUrl({ title, genres, statuses, sort, page }));
    const items = parseSearchResults($);
    if (items.length === 0 || $(".nav-previous a").length === 0) {
      return { items, metadata: { completed: true } };
    }

    const next: ManhwaClubSearchMetadata = { page: page + 1 };
    if (genres.length > 0) next.genres = genres;
    if (statuses.length > 0) next.statuses = statuses;
    return { items, metadata: next };
  }

  /** The filter choices are the same for every search; cache the successful load. */
  private loadFilterOptions(): Promise<ManhwaClubFilterOptions> {
    if (this.filterOptions !== undefined) return this.filterOptions;
    const pending = (async () => {
      const $ = await requestHtml(`${DOMAIN}/?s=&post_type=wp-manga`);
      const options = parseFilterOptions($);
      if (options.genres.length === 0 && options.statuses.length === 0) {
        throw new Error("ManhwaClub: the advanced search page exposed no filter options.");
      }
      return options;
    })();
    this.filterOptions = pending;
    pending.catch(() => {
      if (this.filterOptions === pending) this.filterOptions = undefined;
    });
    return pending;
  }

  /** Persist the cookies from the app's Cloudflare web view for subsequent requests. */
  async cloudflareBypassCompleted(_request: Request, cookies: Cookie[]): Promise<void> {
    for (const cookie of cookies) {
      this.cookieStorage.setCookie(cookie);
    }
  }
}

export const ManhwaClub = new ManhwaClubExtension();
