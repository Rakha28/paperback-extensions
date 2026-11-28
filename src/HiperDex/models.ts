/**
 * HiperDex constants and tRPC payload shapes.
 *
 * The site was relaunched as a client-rendered SPA backed by tRPC; there is no
 * server HTML to scrape. Every fact here comes from `.recon/API-CONTRACT.md`
 * (reverse-engineered from the site's own client bundle) and the behaviour of
 * the previous 0.8 module (`.recon/HiperDexModule.js`).
 *
 * Transport: GET https://hiperdex.com/api/trpc/<procedure>?input=<superjson JSON>
 * with the build-time header `x-cfg-auth: yceqt7qgu004`. The request input is
 * `{"json":<args>}` and the payload comes back at `result.data.json`.
 */

import { ContentRating } from "@paperback/types";
import type { SortingOption, Tag } from "@paperback/types";

// --- Site / transport constants. ---

export const DOMAIN = "https://hiperdex.com";
export const API_PATH = "/api/trpc";

/**
 * The API key is baked into the site's own JS bundle at build time (header name
 * built with String.fromCharCode, value from atob + a literal suffix). These are
 * the values the current bundle carries; network.ts re-reads them from the live
 * bundle if the site redeploys and rotates them.
 */
export const DEFAULT_API_HEADER = "x-cfg-auth";
export const DEFAULT_API_KEY = "yceqt7qgu004";

export const API_CREDENTIALS_STATE_KEY = "hiperdex_api_credentials";

// --- tRPC procedure names (one place so error messages stay accurate). ---

export const PROCEDURES = {
  seriesBySlugWithGenres: "series.bySlugWithGenres",
  seriesChapters: "series.chapters",
  readerChapterPages: "reader.chapterPages",
  searchQuery: "search.query",
  searchGenres: "search.genres",
  trending: "recommendations.trending",
  latestChapters: "recommendations.latestChapters",
} as const;

// --- Cache / state keys. ---

export const GENRES_STATE_KEY = "hiperdex_genres";
export const GENRES_TTL_MS = 24 * 60 * 60 * 1000;
export const SERIES_IDS_STATE_KEY = "hiperdex_series_ids";
export const SERIES_IDS_TTL_MS = 24 * 60 * 60 * 1000;
export const SERIES_IDS_MAX = 300;

// --- Paging sizes. ---

/** The site's own catalogue page asks for 30 results per request. */
export const SEARCH_PAGE_SIZE = 30;
/** Page size for the "Recent Updates" feed (the site's home page uses 40). */
export const LATEST_PAGE_SIZE = 30;
/** recommendations.trending rejects a limit above 20 (the site asks for 20). */
export const TRENDING_PAGE_SIZE = 20;

/**
 * Widest content rating the API will return. The extension is 18+ only, so it
 * always asks for the full catalogue and lets the app filter per item.
 */
export const MAX_RATING = "pornographic";

/**
 * A cover URL is required to be a non-empty absolute URL (the 0.9 bridge rejects
 * an empty imageUrl). The site uses its own root when a title has no cover, since
 * a 404 still gives the app a valid URL it can draw its placeholder over.
 */
export const FALLBACK_COVER_URL = `${DOMAIN}/_no-cover.png`;

// --- Sorting (the API rejects any id outside this enum). ---

export const SORTING_OPTIONS: SortingOption[] = [
  { id: "relevance", label: "Relevance" },
  { id: "recent", label: "Recently Updated" },
  { id: "popular", label: "Most Popular" },
  { id: "score", label: "Highest Rated" },
  { id: "newest", label: "Newest" },
  { id: "oldest", label: "Oldest" },
  { id: "alphabetical", label: "A - Z" },
];

export const DEFAULT_SORT = "relevance";

// --- Filter option lists (enum domains from the client bundle). ---

export const TYPE_OPTIONS: Tag[] = [
  { id: "manhwa", title: "Manhwa" },
  { id: "manhua", title: "Manhua" },
  { id: "manga", title: "Manga" },
  { id: "webtoon", title: "Webtoon" },
  { id: "one_shot", title: "One Shot" },
  { id: "doujinshi", title: "Doujinshi" },
  { id: "novel", title: "Novel" },
];

export const STATUS_OPTIONS: Tag[] = [
  { id: "releasing", title: "Releasing" },
  { id: "ongoing", title: "Ongoing" },
  { id: "completed", title: "Completed" },
  { id: "hiatus", title: "Hiatus" },
  { id: "cancelled", title: "Cancelled" },
];

export const CONTENT_RATING_OPTIONS: Tag[] = [
  { id: "safe", title: "Safe" },
  { id: "suggestive", title: "Suggestive" },
  { id: "erotica", title: "Erotica" },
  { id: "pornographic", title: "Pornographic" },
];

// --- Discover sections. ---

export const TRENDING_SECTIONS: { id: string; title: string; period: string }[] = [
  { id: "trending-day", title: "Trending Today", period: "day" },
  { id: "trending-week", title: "Trending This Week", period: "week" },
  { id: "trending-month", title: "Trending This Month", period: "month" },
];

export const LATEST_SECTION_ID = "latest-chapters";

/** seriesType filters the API accepts for recommendations.latestChapters. */
export const LATEST_TYPE_SECTIONS: { id: string; title: string; seriesType: string }[] = [
  { id: "latest-manga", title: "Latest Manga", seriesType: "manga" },
  { id: "latest-manhwa", title: "Latest Manhwa", seriesType: "manhwa" },
  { id: "latest-manhua", title: "Latest Manhua", seriesType: "manhua" },
];

export const GENRES_SECTION_ID = "genres";

// --- Status / rating mapping. ---

export const STATUS_LABELS: Record<string, string> = {
  releasing: "Ongoing",
  ongoing: "Ongoing",
  completed: "Completed",
  // Legacy imported rows sometimes carry "end" instead of "completed".
  end: "Completed",
  finished: "Completed",
  hiatus: "Hiatus",
  cancelled: "Cancelled",
  canceled: "Cancelled",
  dropped: "Cancelled",
};

export const CONTENT_RATING_MAP: Record<string, ContentRating> = {
  safe: ContentRating.EVERYONE,
  suggestive: ContentRating.MATURE,
  erotica: ContentRating.ADULT,
  pornographic: ContentRating.ADULT,
};

// --- tRPC envelope (see contract section 1.4). ---

export interface TrpcErrorData {
  code?: string;
  httpStatus?: number;
  path?: string;
}

export interface TrpcErrorEnvelope {
  json?: {
    message?: string;
    code?: number;
    data?: TrpcErrorData;
  };
  message?: string;
}

export interface TrpcSuccessEnvelope {
  result?: {
    data?: {
      json?: unknown;
    };
  };
}

export type TrpcEnvelope = TrpcSuccessEnvelope & {
  error?: TrpcErrorEnvelope;
};

/** Plain JSON body the API-key middleware returns with HTTP 401. */
export interface ApiKeyErrorBody {
  error?: string;
}

// --- API payloads. ---

/** Authors/artists/genres arrive as names; be permissive about object rows. */
export type ApiNamedList = (string | { name?: string | null } | null)[] | null;

export interface ApiSeries {
  id: number;
  slug: string;
  title: string;
  /** Contract says string[]; the live site has shipped a JSON-encoded string. */
  alternativeTitles?: string | string[] | null;
  synopsis?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  coverUrl?: string | null;
  type?: string | null;
  status?: string | null;
  contentRating?: string | null;
  year?: number | null;
  score?: number | null;
  scoredBy?: number | null;
  views?: number | null;
  favorites?: number | null;
  genres?: ApiNamedList;
  authors?: ApiNamedList;
  artists?: ApiNamedList;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface ApiChapter {
  id: number;
  seriesId?: number;
  /** Chapter numbers are floats: 27.5 and 27.28 are valid. */
  number: number;
  volume?: number | null;
  title?: string | null;
  language?: string | null;
  pagesCount?: number | null;
  status?: string | null;
  createdAt?: string | null;
}

export interface ApiPage {
  id?: number;
  chapterId?: number;
  pageOrder?: number;
  /** The image URL the site's reader uses. */
  webpUrl?: string | null;
  /** Fallback in case the site ever serves avif pages. */
  avifUrl?: string | null;
  width?: number | null;
  height?: number | null;
}

export interface ApiTrendingItem extends ApiSeries {
  latestChapter?: { number?: number; createdAt?: string | null } | null;
}

export interface ApiLatestChapter {
  id?: number;
  number?: number;
  title?: string | null;
  createdAt?: string | null;
}

export interface ApiLatestItem {
  seriesId?: number;
  seriesSlug: string;
  seriesTitle: string;
  seriesCoverUrl?: string | null;
  seriesStatus?: string | null;
  score?: number | null;
  chapters?: ApiLatestChapter[] | null;
}

export interface ApiGenre {
  id?: number;
  name?: string;
  slug?: string | null;
}

export interface ApiSearchResponse {
  hits?: ApiSeries[] | null;
  totalHits?: number;
  processingTimeMs?: number;
}

// --- Extension metadata shapes. ---

/** Filters the advanced search form hands to getSearchResults (genre ids). */
export interface HiperDexSearchMetadata {
  genres?: string[];
  type?: string;
  status?: string;
  contentRating?: string;
  year?: number;
}

/** Pagination token for search results. */
export interface HiperDexSearchPagingMetadata {
  offset?: number;
  sort?: string;
  completed?: boolean;
}

/** Pagination token for discover sections. */
export interface HiperDexSectionMetadata {
  page?: number;
  completed?: boolean;
}

/** Cached genre row: id is the slug used in metadata and tag ids. */
export type HiperDexGenre = Tag;

export interface HiperDexGenreCache {
  savedAt: number;
  genres: HiperDexGenre[];
}

export interface HiperDexSeriesIdCacheEntry {
  seriesId: number;
  savedAt: number;
}

export type HiperDexSeriesIdCache = Record<string, HiperDexSeriesIdCacheEntry>;

export interface ApiCredentials {
  headerName: string;
  headerValue: string;
}
