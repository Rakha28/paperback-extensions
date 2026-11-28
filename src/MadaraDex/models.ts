/**
 * MadaraDex site constants, URL builders and typed metadata helpers.
 *
 * The site is a WordPress install using the custom `madaradex-reader` child theme
 * plus the `madaradex-core` plugin. Its routes are NOT stock Madara:
 *   - title pages:    /title/<slug>/
 *   - chapter pages:  /title/<slug>/<chapterId>/   (ids look like "chapter-12" or "chapter12")
 *   - series index:   /all/?mdxr_index=1&mdxr_page=N&order=popular|new|latest
 *   - search:         /?s=<q>&post_type=wp-manga (plain WordPress search, rendered with the same cards)
 *
 * All of the above was verified against the live site fixtures in .recon/live/ (2026-11-28).
 */

import { DiscoverSectionType, type Metadata } from "@paperback/types";

/** Site origin used for every request. */
export const DOMAIN = "https://madaradex.org";

/** Every title lives under this path; chapter pages and the chapter AJAX endpoint build on it. */
export const TITLE_PATH = "/title/";

/** The series index ("Index"/"All") used for browse, search and discover pagination. */
export const LISTING_PATH = "/all/";

/** WordPress post type the site's search is restricted to (`/?s=<q>&post_type=wp-manga`). */
export const SEARCH_POST_TYPE = "wp-manga";

/**
 * Cookie set by the site's image-protection plugin once the Cloudflare Turnstile
 * verification succeeded; the CDN then serves the chapter images.
 *
 * The extension can never solve Turnstile itself, so it only checks/uses this
 * cookie after the app's Cloudflare bypass web view produced it (see main.ts).
 */
export const IMAGE_AUTH_COOKIE = "mdx_ready";

/** Application-state key: URL of the last chapter page opened, used as the CDN Referer. */
export const LAST_CHAPTER_URL_STATE_KEY = "MadaraDex:lastChapterUrl";

/** Application-state key + lifetime for the genre list used by the advanced search form. */
export const GENRES_STATE_KEY = "MadaraDex:genres";
export const GENRES_STATE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Application-state key for the legacy numeric WordPress post id -> slug map.
 *
 * 0.8-era extensions stored the WordPress post id (e.g. "2834") as the MadaraDex
 * mangaId, while the current extension addresses titles by their /title/<slug>/ slug.
 * One `GET /?p=<id>` resolves an id, and the answer is cached here so a huge old
 * library costs one request per distinct title, not per call.
 */
export const LEGACY_MANGA_ID_STATE_KEY = "MadaraDex:legacyMangaIds";

/** Upper bound for the legacy id cache in Application state. */
export const LEGACY_MANGA_IDS_MAX = 200;

/** Lifetime of the cached home page (the three discover sections share one request). */
export const HOME_CACHE_TTL_MS = 60_000;

/** Safety cap for the chapter-list AJAX pagination loop. */
export const MAX_CHAPTER_PAGES = 50;

/** Safety cap for discover/search pagination loops while following the site's own page links. */
export const MAX_LISTING_PAGES = 500;

/** One discover section as defined by the site's home page. */
export type MadaraDexDiscoverSectionSpec = {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly type: DiscoverSectionType;
  /**
   * `/all/?order=<order>` used for "view more" pages. An empty string means the site's
   * default index order, which is the same order as the "Latest updates" shelf.
   */
  readonly order: string;
};

/**
 * The three home page shelves (verified selectors live in parsers.ts):
 * "Hot Popular this week", "New on MadaraDex" and "Latest updates".
 *
 * NOTE: 0.8 exposed the whole home page as generic `getHomePageSections`; 0.9 needs
 * per-section metadata, so the ids/titles/types are declared here.
 */
export const DISCOVER_SECTIONS: readonly MadaraDexDiscoverSectionSpec[] = [
  {
    id: "hot_popular",
    title: "Hot Popular this week",
    subtitle: "See which series are getting the most views",
    type: DiscoverSectionType.prominentCarousel,
    order: "popular",
  },
  {
    id: "new_titles",
    title: "New on MadaraDex",
    subtitle: "Fresh arrivals",
    type: DiscoverSectionType.simpleCarousel,
    order: "new",
  },
  {
    id: "latest_updates",
    title: "Latest updates",
    subtitle: "Newest chapters added to the collection",
    type: DiscoverSectionType.chapterUpdates,
    order: "",
  },
];

export function discoverSectionSpec(sectionId: string): MadaraDexDiscoverSectionSpec | undefined {
  return DISCOVER_SECTIONS.find((section) => section.id === sectionId);
}

/** Pagination token for discover sections (page 2+ continues on the /all/ index). */
export type MadaraDexDiscoverMetadata = {
  page?: number;
  /**
   * Last mangaId shown on the home shelf: the index continuation starts right after it.
   * Aligning on the id keeps the seam exact even when the home shelf order differs
   * slightly from the /all/ listing (the popular shelf does differ by a couple of ranks).
   */
  afterMangaId?: string;
  /** Fallback number of home-shelf items to drop when the id is not on the first index page. */
  skip?: number;
  completed?: boolean;
};

/** Pagination token for search results. */
export type MadaraDexSearchPagingMetadata = {
  page?: number;
  completed?: boolean;
};

/** Metadata produced by `MadaraDexSearchForm.getSearchQueryMetadata()`. */
export type MadaraDexSearchMetadata = {
  /** Numeric WordPress term id from the index genre filter (`genre_state[<id>]=include`). */
  genre?: string;
};

/** A genre option of the advanced search form. */
export type MadaraDexGenre = {
  id: string;
  title: string;
};

/** Application-state value for the cached genre list. */
export type MadaraDexGenreCache = {
  fetchedAt: number;
  genres: MadaraDexGenre[];
};

/** Narrow a state/metadata value to a plain JSON object without using `any`. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) return undefined;
  return Math.floor(value);
}

/** Read the discover pagination token. */
export function readDiscoverMetadata(metadata: Metadata | undefined): MadaraDexDiscoverMetadata {
  if (!isPlainRecord(metadata)) return {};
  const skip = metadata["skip"];
  const afterMangaId = metadata["afterMangaId"];
  return {
    page: readPositiveInteger(metadata["page"]),
    afterMangaId: typeof afterMangaId === "string" && afterMangaId !== "" ? afterMangaId : undefined,
    skip: typeof skip === "number" && Number.isFinite(skip) && skip >= 0 ? Math.floor(skip) : undefined,
    completed: metadata["completed"] === true,
  };
}

/** Read the search pagination token. */
export function readSearchPagingMetadata(metadata: Metadata | undefined): MadaraDexSearchPagingMetadata {
  if (!isPlainRecord(metadata)) return {};
  return {
    page: readPositiveInteger(metadata["page"]),
    completed: metadata["completed"] === true,
  };
}

/** Read the genre selection the advanced search form put in the query metadata. */
export function readSearchMetadata(metadata: Metadata | undefined): MadaraDexSearchMetadata {
  if (!isPlainRecord(metadata)) return {};
  const genre = metadata["genre"];
  return { genre: typeof genre === "string" && genre !== "" ? genre : undefined };
}

/** Build the "next page" token for `PagedResults`. */
export function pageMetadata(page: number): Metadata {
  return { page };
}

/** Build the "no more pages" token for discover/search results. */
export function completedMetadata(): Metadata {
  return { completed: true };
}

/**
 * Normalise whatever the app stored as the manga id to the bare slug.
 * Accepts a slug, a /title/<slug>/ path or an absolute title URL.
 */
export function normalizeMangaId(mangaId: string): string {
  const trimmed = mangaId.trim();
  if (!trimmed) return "";

  const marker = "/title/";
  const markerIndex = trimmed.indexOf(marker);
  const tail = markerIndex === -1 ? trimmed : trimmed.slice(markerIndex + marker.length);
  const firstSegment = tail.split(/[/?#]/)[0] ?? "";
  return decodeURIComponent(firstSegment);
}

/**
 * True when the app stored a legacy numeric WordPress post id ("2834") instead of a slug.
 *
 * The site's permalink for such an id is `/?p=<id>`, which 301s to /title/<slug>/.
 */
export function isLegacyNumericMangaId(mangaId: string): boolean {
  return /^[1-9]\d*$/.test(mangaId.trim());
}

/** WordPress post-id URL: `/?p=<id>` (301s to the canonical /title/<slug>/ page). */
export function legacyMangaIdUrl(postId: string): string {
  return `${DOMAIN}/?${queryString([["p", postId.trim()]])}`;
}

/** Application-state value of the legacy numeric id -> slug map. */
export type MadaraDexLegacyMangaIdCache = Record<string, string>;

/**
 * Normalise a chapter id to the URL tail used by the site ("chapter-12", "chapter12").
 * Accepts a bare id, a path or an absolute chapter URL.
 *
 * NOTE: the site mixes "chapter129" and "chapter-128" ids, so the href tail is kept
 * verbatim instead of being rebuilt from the chapter number.
 */
export function normalizeChapterId(chapterId: string): string {
  const trimmed = chapterId.trim();
  if (!trimmed) return "";
  const segments = trimmed.split(/[/?#]/).filter((segment) => segment !== "");
  const tail = segments[segments.length - 1] ?? "";
  return decodeURIComponent(tail);
}

/** `/title/<slug>/` */
export function titleUrl(mangaId: string): string {
  return `${DOMAIN}${TITLE_PATH}${encodeURIComponent(normalizeMangaId(mangaId))}/`;
}

/** `/title/<slug>/<chapterId>/` */
export function chapterPageUrl(mangaId: string, chapterId: string): string {
  return `${DOMAIN}${TITLE_PATH}${encodeURIComponent(normalizeMangaId(mangaId))}/${encodeURIComponent(normalizeChapterId(chapterId))}/`;
}

/**
 * `/title/<slug>/ajax/chapters/?mdxr_chapter_page=N`
 *
 * NOTE: keiyoushi's MadaraDex posts to `ajax/chapters/`; the live site also answers a
 * plain GET with the full detail-page HTML for that chapter page (verified against
 * .recon/live/madaradex_ajax_chapters_p{1,2,3}.html), which is the form used here
 * because it is verifiable without special headers.
 */
export function chapterListPageUrl(mangaId: string, page: number): string {
  return `${titleUrl(mangaId)}ajax/chapters/?mdxr_chapter_page=${Math.max(1, Math.floor(page))}`;
}

/** Site home page, source of the three discover sections. */
export function homeUrl(): string {
  return `${DOMAIN}/`;
}

/** Encode a query string without URLSearchParams (the app's JS runtime does not provide it). */
function queryString(pairs: readonly (readonly [string, string])[]): string {
  return pairs.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join("&");
}

/** Build an index listing URL: `/all/?mdxr_index=1[&order=..][&q=..][&genre_state[id]=include][&mdxr_page=N]`. */
export function listingUrl(options: {
  page?: number;
  order?: string;
  query?: string;
  genreIds?: readonly string[];
}): string {
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const params: [string, string][] = [["mdxr_index", "1"]];
  if (options.order) params.push(["order", options.order]);
  if (options.query) params.push(["q", options.query]);

  const genreIds = options.genreIds ?? [];
  for (const genreId of genreIds) params.push([`genre_state[${genreId}]`, "include"]);
  if (genreIds.length > 1) params.push(["match", "all"]);

  if (page > 1) params.push(["mdxr_page", String(page)]);
  return `${DOMAIN}${LISTING_PATH}?${queryString(params)}`;
}

/**
 * Build a plain WordPress search URL: `/?s=<q>&post_type=wp-manga[&paged=N]`.
 *
 * NOTE: the theme's own pagination links from that page use
 * /all/?mdxr_index=1&q=<q>&mdxr_page=N and both forms were verified to return the same
 * page 2; the WordPress-native `paged` parameter is used here because it keeps the
 * search URL shape from the site brief.
 */
export function searchUrl(query: string, page: number): string {
  const params: [string, string][] = [
    ["s", query],
    ["post_type", SEARCH_POST_TYPE],
  ];
  if (page > 1) params.push(["paged", String(Math.floor(page))]);
  return `${DOMAIN}/?${queryString(params)}`;
}