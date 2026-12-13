import {
  BasicRateLimiter,
  DiscoverSectionType,
  type Chapter,
  type ChapterDetails,
  type DiscoverSection,
  type DiscoverSectionItem,
  type ExtensionImpl,
  type Metadata,
  type PagedResults,
  type SearchQuery,
  type SearchResultItem,
  type SourceManga,
} from "@paperback/types";
import type { CheerioAPI } from "cheerio";
import type ManhwaToonConfig from "./pbconfig";
import {
  chaptersUrl,
  chapterUrl,
  completedMetadata,
  DISCOVER_LATEST_ID,
  DISCOVER_NEW_ID,
  DISCOVER_POPULAR_ID,
  DOMAIN,
  SEARCH_ACTION,
  titleUrl,
} from "./models";
import { ManhwaToonInterceptor, postHtml, postJson, requestHtml } from "./network";
import {
  parseChapters,
  parseChapterPages,
  parseDiscoverCards,
  parseMangaDetails,
  parseSearchResults,
} from "./parsers";

/** How long one homepage document is reused across the three discover sections. */
const HOME_CACHE_MS = 5 * 60 * 1000;

const POPULAR_CARD_SELECTOR = "#ember-popular article.ember-card";
const NEW_CARD_SELECTOR = "#ember-new article.ember-card";
const LATEST_CARD_SELECTOR = ".ember-home-bottom .ember-latest article.ember-card";

export class ManhwaToonExtension implements ExtensionImpl<typeof ManhwaToonConfig> {
  private readonly rateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 3,
    bufferInterval: 1,
    ignoreImages: true,
  });
  private readonly interceptor = new ManhwaToonInterceptor("main");

  private homeCache?: { fetchedAt: number; $: CheerioAPI };
  private homeFetch?: Promise<CheerioAPI>;

  async initialise(): Promise<void> {
    this.rateLimiter.registerInterceptor();
    this.interceptor.registerInterceptor();
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const $ = await requestHtml(titleUrl(mangaId));
    return parseMangaDetails($, mangaId);
  }

  /**
   * Chapters come from the theme's slug-scoped `ajax/chapters/` endpoint; the title page
   * already downloaded for the manga details is the fallback when that request fails.
   */
  async getChapters(sourceManga: SourceManga, _sinceDate?: Date): Promise<Chapter[]> {
    const mangaId = sourceManga.mangaId;
    const $ = await requestHtml(titleUrl(mangaId));

    let chapterDocument = $;
    try {
      const list = await postHtml(chaptersUrl(mangaId), "");
      if (list("li.wp-manga-chapter").length > 0) chapterDocument = list;
    } catch (error) {
      console.log(`ManhwaToon: the chapter list request failed, using the title page (${String(error)})`);
    }

    const chapters = parseChapters(chapterDocument, sourceManga);
    return chapters.length > 0 ? chapters : parseChapters($, sourceManga);
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const mangaId = chapter.sourceManga.mangaId;
    const chapterId = chapter.chapterId;
    const url = chapterUrl(mangaId, chapterId);
    const $ = await requestHtml(url);
    const pages = parseChapterPages($);
    if (pages.length === 0) {
      throw new Error(`ManhwaToon: the chapter page at ${url} carried no page images.`);
    }
    return { id: chapterId, mangaId, pages };
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [
      { id: DISCOVER_POPULAR_ID, title: "Popular", type: DiscoverSectionType.featured },
      { id: DISCOVER_NEW_ID, title: "New Releases", type: DiscoverSectionType.simpleCarousel },
      { id: DISCOVER_LATEST_ID, title: "Recently Updated", type: DiscoverSectionType.chapterUpdates },
    ];
  }

  /** The Ember homepage is one page of rails, so every section is complete after one fetch. */
  async getDiscoverSectionItems(
    section: DiscoverSection,
    _metadata: Metadata | undefined,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    const $ = await this.getHomePage();
    if (section.id === DISCOVER_POPULAR_ID) {
      return { items: parseDiscoverCards($, POPULAR_CARD_SELECTOR, "featured"), metadata: completedMetadata() };
    }
    if (section.id === DISCOVER_NEW_ID) {
      return { items: parseDiscoverCards($, NEW_CARD_SELECTOR, "simple"), metadata: completedMetadata() };
    }
    if (section.id === DISCOVER_LATEST_ID) {
      return {
        items: parseDiscoverCards($, LATEST_CARD_SELECTOR, "chapterUpdates"),
        metadata: completedMetadata(),
      };
    }
    return { items: [], metadata: completedMetadata() };
  }

  private async getHomePage(): Promise<CheerioAPI> {
    const cached = this.homeCache;
    if (cached !== undefined && Date.now() - cached.fetchedAt < HOME_CACHE_MS) return cached.$;
    if (this.homeFetch !== undefined) return this.homeFetch;

    this.homeFetch = (async () => {
      try {
        const $ = await requestHtml(`${DOMAIN}/`);
        this.homeCache = { fetchedAt: Date.now(), $ };
        return $;
      } finally {
        this.homeFetch = undefined;
      }
    })();
    return this.homeFetch;
  }

  /**
   * The Ember theme renders no result cards on the WordPress search page, so the theme's
   * own live-search AJAX action is the only working path. It answers with every match at
   * once (title + permalink only), which makes this a single complete page.
   */
  async getSearchResults(
    query: SearchQuery<Metadata>,
    _metadata: Metadata | undefined,
    _sortingOption: unknown,
  ): Promise<PagedResults<SearchResultItem>> {
    const title = (query.title ?? "").trim();
    if (title === "") return { items: [], metadata: completedMetadata() };

    const payload = await postJson(
      `${DOMAIN}/wp-admin/admin-ajax.php`,
      `action=${SEARCH_ACTION}&title=${encodeURIComponent(title)}`,
    );
    return { items: parseSearchResults(payload), metadata: completedMetadata() };
  }
}

export const ManhwaToon = new ManhwaToonExtension();
