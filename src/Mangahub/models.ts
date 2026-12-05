/**
 * Mangahub constants and GraphQL response shapes.
 *
 * Site behaviour (endpoints, CDNs, query fields, state/cookie keys) is ported
 * from the 0.8 extension source in docs/legacy/Mangahub.legacy.js; only the
 * container types are adapted to the Paperback 0.9 model from @paperback/types.
 */

import type { SortingOption } from "@paperback/types";

// --- Site endpoints / CDNs (0.8: MH_DOMAIN, MH_API_DOMAIN, MH_CDN_DOMAIN). ---
export const MH_DOMAIN = "https://mangahub.io";
export const MH_API_DOMAIN = `${MH_DOMAIN}/graphql`;
export const MH_CDN_DOMAIN = "https://imgx.mghcdn.com";
export const MH_CDN_THUMBS_DOMAIN = "https://thumb.mghcdn.com";

/**
 * Generic cover used when the API row has no image (the site itself renders an
 * empty <img> for those titles). The 0.9 app rejects an empty imageUrl, so the
 * extension points at a placeholder published next to the bundle.
 * NOTE: replace this with the hosting URL of this repository if the extension
 * is published somewhere else (the image lives at Mangahub/static/placeholder.png).
 */
export const MH_PLACEHOLDER_IMAGE =
  "https://rakha28.github.io/paperback-extensions/Mangahub/static/placeholder.png";

// --- State / cookie keys used by the mhub_access key flow. ---
export const MHUB_KEY_STATE_KEY = "mhub_key";
/**
 * Token this extension minted itself while the site had not issued one yet
 * (the API compares the x-mhub-access header with the mhub_access cookie, so a
 * self-minted token must be sent as both). Cleared when the API rate limits it.
 */
export const MHUB_OWN_TOKEN_STATE_KEY = "mangahub_own_access_token";
export const GENRES_CACHE_STATE_KEY = "mangahub_genres_cache";
export const GENRES_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const MHUB_ACCESS_COOKIE = "mhub_access";
export const MHUB_ACCESS_COOKIE_DOMAIN = "mangahub.io";

/**
 * 0.8 failure message, preserved verbatim (Mangahub.legacy.js getChapterDetails).
 */
export const API_LIMIT_EXCEEDED_MESSAGE =
  "API LIMIT EXCEEDED!\nTry doing to CloudFlare again bypass or come back later!";

// --- Generic GraphQL envelope. ---

export interface MangahubGraphQLError {
  message?: string | null;
  extensions?: Record<string, unknown> | null;
}

export interface MangahubGraphQLResponse<TData> {
  data?: TData | null;
  errors?: MangahubGraphQLError[] | null;
}

// --- getMangaDetails ---

export interface MangahubMangaDetails {
  title?: string | null;
  alternativeTitle?: string | null;
  author?: string | null;
  artist?: string | null;
  image?: string | null;
  status?: string | null;
  genres?: string | null;
  description?: string | null;
  isPorn?: boolean | null;
  isSoftPorn?: boolean | null;
}

export interface MangahubMangaDetailsData {
  manga?: MangahubMangaDetails | null;
}

// --- getChapters ---

export interface MangahubChapterNode {
  number?: number | string | null;
  title?: string | null;
  slug?: string | null;
  date?: string | null;
}

export interface MangahubChaptersData {
  manga?:
    | {
        title?: string | null;
        chapters?: MangahubChapterNode[] | null;
      }
    | null;
}

// --- getChapterDetails ---

export interface MangahubChapterDetailsNode {
  pages?: string | null;
  title?: string | null;
  slug?: string | null;
}

export interface MangahubChapterData {
  chapter?: MangahubChapterDetailsNode | null;
}

/** Response of https://mangahub.io/api/chapter-crypto. */
export interface MangahubCryptoResponse {
  keys?: Record<string, string> | null;
  key?: string | null;
  keyId?: string | null;
}

// --- Search / discover rows (the same GraphQL row shape is reused). ---

export interface MangahubMangaRow {
  id?: string | number | null;
  title?: string | null;
  slug?: string | null;
  image?: string | null;
  latestChapter?: string | number | null;
  genres?: string | null;
}

export interface MangahubSearchData {
  search?: {
    rows?: MangahubMangaRow[] | null;
    /** Total number of matches, requested with `count: true`. */
    count?: number | null;
  } | null;
}

export interface MangahubLatestPopularData {
  latestPopular?: MangahubMangaRow[] | null;
}

// --- Genres (advanced search form). ---

export interface MangahubGenreNode {
  id?: string | number | null;
  slug?: string | null;
  title?: string | null;
}

export interface MangahubGenresData {
  genres?: MangahubGenreNode[] | null;
}

export interface MangahubGenre {
  id: string;
  title: string;
}

export interface MangahubGenreCache {
  fetchedAt: number;
  genres: MangahubGenre[];
}

// --- Pagination / form metadata tokens. ---

export interface MangahubSectionMetadata {
  offset?: number;
  /**
   * The site cannot report a total count, so sections end when a page comes
   * back with fewer than PAGE_SIZE rows.
   */
  completed?: boolean;
}

export interface MangahubSearchMetadata {
  /** One genre slug (kept for metadata written by older builds of this source). */
  genre?: string;
  /** Genres to include; the API ORs them together ("all" when empty). */
  genres?: string[];
  hideNSFW?: boolean;
  hideYaoi?: boolean;
  hideLicensed?: boolean;
  /** GraphQL `mod` value; falls back to the sorting option or DEFAULT_SORT. */
  sort?: string;
  offset?: number;
  completed?: boolean;
}

export const DISCOVER_PAGE_SIZE = 30;

/** Sorting options the site's `search` resolver accepts as `mod`. */
export const SORTING_OPTIONS: SortingOption[] = [
  { id: "POPULAR", label: "Popular" },
  { id: "LATEST", label: "Latest" },
  { id: "NEW", label: "Newest" },
  { id: "COMPLETED", label: "Completed" },
  { id: "ALPHABET", label: "A – Z" },
];

export const DEFAULT_SORT = "POPULAR";

export const GENRES_SECTION_ID = "genres";
export const LATEST_UPDATES_SECTION_ID = "latest_updates";

/**
 * Discover section id -> GraphQL `search` mod. `popular_update` is handled
 * separately because it uses the non-paged latestPopular query (0.8), and
 * `latest_updates` uses the `latest` query for the chapterUpdates rail.
 */
export const DISCOVER_SECTION_MODS: Readonly<Record<string, string>> = {
  popular_manga: "POPULAR",
  latest_update: "LATEST",
  new_manga: "NEW",
  completed_manga: "COMPLETED",
};

export const POPULAR_UPDATE_SECTION_ID = "popular_update";

// --- Latest updates rail (`latest` query, chapterUpdates item) ---

export interface MangahubLatestChapterNode {
  id?: string | number | null;
  number?: number | string | null;
  title?: string | null;
  date?: string | null;
}

export interface MangahubLatestRow {
  id?: string | number | null;
  title?: string | null;
  slug?: string | null;
  image?: string | null;
  latestChapter?: string | number | null;
  chapters?: MangahubLatestChapterNode[] | null;
}

export interface MangahubLatestData {
  latest?: MangahubLatestRow[] | null;
}
