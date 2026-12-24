// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * ToonTop (https://toontop.io) Paperback 0.9 extension.
 *
 * Ported from the maintained 0.9 source at
 *   https://github.com/kittycatgit/kitty-extensions-0.9/tree/main/src/ToonTop
 *   Copyright © 2026 kittycatgit — GPL-3.0-or-later — commit 24b0cd7a5900508cb0b8f8acff0cc577e9c6472e
 * and adapted to the Rakha28 Paperback 0.9 repository (rate limiter, explicit status checks,
 * sortingIndex on chapters, canonical share URLs, GPL attribution headers).
 *
 * How the site works, all verified live on 2026-12-24:
 *   - pages are Next.js; every data route lives at /_next/data/<buildId>/<path>.json and the
 *     build id is embedded in /home HTML; a stale build id 404s and is refreshed once;
 *   - a bare title or chapter slug answers pageProps.__N_REDIRECT to the canonical
 *     /titles/<hsid>-<slug>[/<chapterHsid>-<slug>] data route, which is followed;
 *   - the title route carries initialManga and mangaHsid; the full chapter list comes from
 *     api.toontop.io/titles/<mangaHsid>/chapters (the page props only embed a truncated list);
 *   - the home rails come from api.toontop.io/titles/home?sections=… in snake_case;
 *   - covers (rx.toontop.io) and chapter pages (tb.ttfiles.site) need the toontop.io Referer
 *     the interceptor pins on every request.
 */
import {
  BasicRateLimiter,
  CloudflareError,
  ContentRating,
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

import type ToonTopConfig from "./pbconfig";
import { ToonTopSearchForm } from "./forms";
import {
  API_DOMAIN,
  DEFAULT_SORT,
  DOMAIN,
  GENRES_SECTION_ID,
  HOME_SECTIONS,
  LATEST_SECTION_ID,
  RANKED_SECTIONS,
  SORTING_OPTIONS,
  chapterFeedUrl,
  dataUrl,
  homeRailsUrl,
  type ToonTopChapter,
  type ToonTopChapterFeed,
  type ToonTopFeedItem,
  type ToonTopHomeResponse,
  type ToonTopItem,
  type ToonTopPageProps,
  type ToonTopPagination,
  type ToonTopReaderChapter,
  type ToonTopRef,
  type ToonTopSearchMetadata,
  type ToonTopStats,
} from "./models";
import { ToonTopInterceptor } from "./network";
import {
  chapterOf,
  discoverItemOf,
  fromFeed,
  hasMore,
  orderChapters,
  readerPagesOf,
  searchResultOf,
  secondaryTitlesOf,
  scoreOf,
  tagGroupsOf,
} from "./parsers";

/** How long the ranking pool (6 latest pages + home rails) is reused, in milliseconds. */
const RANKING_POOL_TTL_MS = 10 * 60 * 1000;

/** Number of latest pages folded into the ranking pool. */
const RANKING_POOL_PAGES = 6;

/** Maximum number of titles a ranked discover rail returns. */
const RANKING_RAIL_LIMIT = 40;

export class ToonTopExtension implements ExtensionImpl<typeof ToonTopConfig> {
  private readonly rateLimiter = new BasicRateLimiter("main", {
    numberOfRequests: 6,
    bufferInterval: 1,
    ignoreImages: true,
  });
  private readonly cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });
  private readonly interceptor = new ToonTopInterceptor("main");

  /** Next.js embeds a build id in its data routes; it changes on every deploy. */
  private buildId?: string;
  private genreCache?: ToonTopRef[];
  private pool?: { at: number; items: ToonTopItem[] };

  async initialise(): Promise<void> {
    this.rateLimiter.registerInterceptor();
    this.cookieStorage.registerInterceptor();
    this.interceptor.registerInterceptor();
  }

  private async getText(url: string): Promise<string> {
    const [response, buffer] = await Application.scheduleRequest({ url, method: "GET" });
    // The interceptor already rejects non-200 replies (and raises CloudflareError for a
    // challenge); this guard keeps the helper safe if it is ever called without it.
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`ToonTop request failed with HTTP ${response.status}: ${url}`);
    }
    return Application.arrayBufferToUTF8String(buffer);
  }

  private async getBuildId(force = false): Promise<string> {
    if (this.buildId && !force) {
      return this.buildId;
    }

    const html = await this.getText(`${DOMAIN}/home`);
    const buildId = /"buildId":"([^"]+)"/.exec(html)?.[1];
    if (!buildId) {
      throw new Error("ToonTop: unable to resolve the site build id from /home");
    }

    this.buildId = buildId;
    return buildId;
  }

  // A stale build id yields a 404, so resolve it again once before giving up.
  private async getPageProps<T>(path: string, query = ""): Promise<T> {
    for (const force of [false, true]) {
      const buildId = await this.getBuildId(force);
      const base = `${DOMAIN}/_next/data/${buildId}`;
      try {
        const body = await this.getText(dataUrl(buildId, `${path}${query}`));
        const props = (JSON.parse(body) as { pageProps?: ToonTopPageProps }).pageProps as
          | (T & { __N_REDIRECT?: string })
          | undefined;
        if (!props) {
          throw new Error(`ToonTop: ${path} answered without pageProps`);
        }
        if (!props.__N_REDIRECT) {
          return props;
        }

        // Titles live at /titles/<id>-<slug> now; the bare slug answers with where to go.
        const moved = await this.getText(`${base}${props.__N_REDIRECT}.json`);
        const movedProps = (JSON.parse(moved) as { pageProps?: T }).pageProps;
        if (!movedProps) {
          throw new Error(`ToonTop: the redirect target of ${path} answered without pageProps`);
        }
        return movedProps;
      } catch (error) {
        if (force) {
          throw error;
        }
      }
    }

    throw new Error(`ToonTop: unable to load ${path}`);
  }

  // Only the `latest` rows carry real day/week view counts; the precomputed
  // home rails report zero for both and are folded in just to widen coverage.
  private async getRankingPool(): Promise<ToonTopItem[]> {
    const cached = this.pool;
    if (cached && Date.now() - cached.at < RANKING_POOL_TTL_MS) {
      return cached.items;
    }

    const items: ToonTopItem[] = [];
    const seen = new Set<string>();
    const absorb = (rows: ToonTopItem[] | undefined): void => {
      for (const row of rows ?? []) {
        if (row?.slug && !seen.has(row.slug)) {
          seen.add(row.slug);
          items.push(row);
        }
      }
    };

    for (let page = 1; page <= RANKING_POOL_PAGES; page += 1) {
      try {
        const listing = await this.getPageProps<{ items?: ToonTopItem[] }>(
          "latest.json",
          `?page=${page}`,
        );
        absorb(listing.items);
      } catch (error) {
        if (error instanceof CloudflareError) throw error;
        // A missing page just means a smaller pool; the rails still work.
      }
    }

    try {
      const home = await this.getHomeRails();
      for (const section of HOME_SECTIONS) {
        absorb(home[section.feed]);
      }
    } catch (error) {
      // A Cloudflare challenge must reach the app so the user can pass it; a plain
      // optional-rail outage is ignored, but the empty pool is not cached.
      if (error instanceof CloudflareError) throw error;
    }

    if (items.length > 0) {
      this.pool = { at: Date.now(), items };
    }
    return items;
  }

  // The site loads these rails from its API after the page, so the page props lack them.
  private async getHomeRails(): Promise<Record<string, ToonTopItem[]>> {
    const sections = HOME_SECTIONS.map((section) => section.feed).filter(Boolean);
    const body = await this.getText(homeRailsUrl(sections));
    const parsed = JSON.parse(body) as ToonTopHomeResponse;
    const data = parsed.data ?? {};
    const rails: Record<string, ToonTopItem[]> = {};
    for (const [key, rows] of Object.entries(data)) {
      rails[key] = Array.isArray(rows) ? rows.map((row: ToonTopFeedItem) => fromFeed(row)) : [];
    }
    return rails;
  }

  async getMangaDetails(mangaId: string): Promise<SourceManga> {
    const props = await this.getPageProps<{ initialManga?: ToonTopItem }>(`${mangaId}.json`);
    const manga = props.initialManga;
    if (!manga) {
      throw new Error(`ToonTop: no title data was returned for "${mangaId}"`);
    }

    const tagGroups = tagGroupsOf(manga);

    const additionalInfo: Record<string, string> = {};
    if (manga.displayChapters) additionalInfo["Chapters"] = manga.displayChapters;
    if (manga.displayViews) additionalInfo["Views"] = manga.displayViews;
    if (manga.displayUpdated) additionalInfo["Updated"] = manga.displayUpdated;
    if (manga.isRaw) additionalInfo["Raw"] = "Yes";
    if (manga.isMtl) additionalInfo["Machine translated"] = "Yes";

    return {
      mangaId,
      mangaInfo: {
        primaryTitle: manga.name,
        secondaryTitles: secondaryTitlesOf(manga),
        thumbnailUrl: manga.cover ?? "",
        synopsis: manga.summary ?? "",
        contentRating: manga.isAdult ? ContentRating.ADULT : ContentRating.MATURE,
        // The canonical title path is /titles/<hsid>-<slug>; fall back to the bare slug.
        shareUrl: `${DOMAIN}${manga.url || `/${mangaId}`}`,
        ...(manga.status ? { status: manga.status } : {}),
        ...(manga.authors?.[0] ? { author: manga.authors.map((a) => a.name).join(", ") } : {}),
        ...(manga.artists?.[0] ? { artist: manga.artists.map((a) => a.name).join(", ") } : {}),
        ...(manga.rating ? { rating: manga.rating } : {}),
        ...(tagGroups.length ? { tagGroups } : {}),
        ...(Object.keys(additionalInfo).length ? { additionalInfo } : {}),
      },
    };
  }

  async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
    const mangaId = sourceManga.mangaId;
    const props = await this.getPageProps<{ initialManga?: ToonTopItem; mangaHsid?: string }>(
      `${mangaId}.json`,
    );

    let rows: ToonTopChapter[];
    if (props.mangaHsid) {
      rows = await this.getChapterFeed(props.mangaHsid);
    } else if (props.initialManga?.chapters?.length) {
      rows = props.initialManga.chapters;
    } else {
      throw new Error(`ToonTop: no chapter list was returned for "${mangaId}"`);
    }

    const chapters: Chapter[] = [];
    for (const entry of rows) {
      const chapter = chapterOf(entry, sourceManga);
      if (chapter) chapters.push(chapter);
    }

    return orderChapters(chapters);
  }

  private async getChapterFeed(hsid: string): Promise<ToonTopChapter[]> {
    const body = await this.getText(chapterFeedUrl(hsid));
    const feed = JSON.parse(body) as ToonTopChapterFeed;
    const rows = feed.data?.chapters ?? [];

    // Better to fail than to quietly hand back the truncated page-props list.
    if (rows.length === 0) {
      throw new Error(`ToonTop: no chapters were returned for ${hsid}.`);
    }

    return rows;
  }

  async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
    const mangaId = chapter.sourceManga.mangaId;
    const chapterId = chapter.chapterId;
    const props = await this.getPageProps<{ initialChapter?: ToonTopReaderChapter }>(
      `${mangaId}/${chapterId}.json`,
    );

    const pages = readerPagesOf(props.initialChapter);
    if (pages.length === 0) {
      throw new Error(`ToonTop: the chapter ${mangaId}/${chapterId} carried no page images`);
    }

    return {
      id: chapterId,
      mangaId,
      pages,
    };
  }

  async getSortingOptions(): Promise<SortingOption[]> {
    return SORTING_OPTIONS;
  }

  private async getGenres(): Promise<ToonTopRef[]> {
    if (this.genreCache) {
      return this.genreCache;
    }

    const props = await this.getPageProps<{ genres?: ToonTopRef[] }>("latest.json");
    this.genreCache = props.genres ?? [];
    return this.genreCache;
  }

  async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<ToonTopSearchForm> {
    return new ToonTopSearchForm(
      query.metadata as ToonTopSearchMetadata | undefined,
      this.getGenres(),
    );
  }

  async getSearchResults(
    query: SearchQuery<Metadata>,
    metadata: Metadata | undefined,
    sortingOption: SortingOption | undefined,
  ): Promise<PagedResults<SearchResultItem>> {
    const paging = metadata as ToonTopSearchMetadata | undefined;
    if (paging?.completed) {
      return { items: [] };
    }

    const page = paging?.page ?? 1;
    const sort = sortingOption?.id ?? DEFAULT_SORT;
    const title = (query.title ?? "").trim();
    const genre = paging?.genre ?? (query.metadata as ToonTopSearchMetadata | undefined)?.genre;

    let items: ToonTopItem[];
    let pagination: ToonTopPagination | undefined;

    if (title) {
      // Title search has its own page and cannot be combined with a genre.
      const props = await this.getPageProps<{
        ssrItems?: ToonTopItem[];
        ssrPagination?: ToonTopPagination;
      }>("search.json", `?q=${encodeURIComponent(title)}&page=${page}`);
      items = props.ssrItems ?? [];
      pagination = props.ssrPagination;
    } else {
      const path = genre ? `genres/${encodeURIComponent(genre)}.json` : "latest.json";
      const props = await this.getPageProps<{
        items?: ToonTopItem[];
        pagination?: ToonTopPagination;
      }>(path, `?sort=${encodeURIComponent(sort)}&page=${page}`);
      items = props.items ?? [];
      pagination = props.pagination;
    }

    const next: ToonTopSearchMetadata = hasMore(pagination, page)
      ? { page: page + 1 }
      : { completed: true };
    if (genre && next.page) {
      next.genre = genre;
    }

    return { items: items.map((item) => searchResultOf(item)), metadata: next };
  }

  async getDiscoverSections(): Promise<DiscoverSection[]> {
    return [
      ...HOME_SECTIONS.map((section) => ({
        id: section.id,
        title: section.title,
        type:
          section.id === "hero" ? DiscoverSectionType.featured : DiscoverSectionType.simpleCarousel,
      })),
      ...RANKED_SECTIONS.map((section) => ({
        id: section.id,
        title: section.title,
        type: DiscoverSectionType.simpleCarousel,
      })),
      { id: LATEST_SECTION_ID, title: "Latest Updates", type: DiscoverSectionType.simpleCarousel },
      { id: GENRES_SECTION_ID, title: "Genres", type: DiscoverSectionType.genres },
    ];
  }

  async getDiscoverSectionItems(
    section: DiscoverSection,
    metadata?: Metadata,
  ): Promise<PagedResults<DiscoverSectionItem>> {
    if (section.id === GENRES_SECTION_ID) {
      const genres = await this.getGenres();
      const items: DiscoverSectionItem[] = genres.map((genre) => ({
        type: "genresCarouselItem" as const,
        name: genre.name,
        searchQuery: {
          title: "",
          metadata: { genre: genre.slug } satisfies ToonTopSearchMetadata,
        },
      }));
      return { items };
    }

    const paging = metadata as ToonTopSearchMetadata | undefined;
    if (paging?.completed) {
      return { items: [] };
    }

    const page = paging?.page ?? 1;
    const home = HOME_SECTIONS.find((entry) => entry.id === section.id);
    const ranked = RANKED_SECTIONS.find((entry) => entry.id === section.id);

    let items: ToonTopItem[];
    let pagination: ToonTopPagination | undefined;

    if (ranked) {
      const pool = await this.getRankingPool();
      items = [...pool]
        .filter((item) => scoreOf(item, ranked.by) > 0)
        .sort((a, b) => {
          const delta = scoreOf(b, ranked.by) - scoreOf(a, ranked.by);
          // Ratings tie constantly, so fall back to overall views.
          return delta !== 0 ? delta : (b.stats?.views ?? 0) - (a.stats?.views ?? 0);
        })
        .slice(0, RANKING_RAIL_LIMIT);
    } else if (home) {
      // Every home rail is delivered in one payload, so it does not paginate.
      items = (await this.getHomeRails())[home.feed] ?? [];
    } else {
      const props = await this.getPageProps<{
        items?: ToonTopItem[];
        pagination?: ToonTopPagination;
      }>("latest.json", `?page=${page}`);
      items = props.items ?? [];
      pagination = props.pagination;
    }

    const featured = section.id === "hero";
    return {
      items: items.map((item) => discoverItemOf(item, featured)),
      metadata:
        home || ranked
          ? { completed: true }
          : hasMore(pagination, page)
            ? { page: page + 1 }
            : { completed: true },
    };
  }

  async cloudflareBypassCompleted(_request: Request, cookies: Cookie[]): Promise<void> {
    for (const cookie of cookies) {
      this.cookieStorage.setCookie(cookie);
    }
  }
}

export const ToonTop = new ToonTopExtension();
