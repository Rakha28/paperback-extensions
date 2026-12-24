/** ManhwaClub (manhwaclub.net) routes, paging metadata and sorting options. */
import type { Metadata, SortingOption } from "@paperback/types";

export const DOMAIN = "https://manhwaclub.net";
export const TITLE_PATH = "/manga/";
export const SEARCH_POST_TYPE = "wp-manga";

export type ManhwaClubSort = "" | "views" | "trending" | "new-manga";

export const DEFAULT_SORT: ManhwaClubSort = "";

export const SORTING_OPTIONS: SortingOption[] = [
  { id: "relevance", label: "Best Match" },
  { id: "views", label: "Most Viewed" },
  { id: "trending", label: "Trending" },
  { id: "new-manga", label: "Newest Series" },
];

export interface ManhwaClubRef {
  id: string;
  title: string;
}

// A type alias (not an interface) so it remains structurally assignable to Paperback's JSON Metadata.
export type ManhwaClubSearchMetadata = {
  page?: number;
  genres?: string[];
  statuses?: string[];
  completed?: boolean;
};

/** One card as it appears in the catalogue, a discover rail or search results. */
export interface ManhwaClubListing {
  mangaId: string;
  title: string;
  imageUrl: string;
  latestChapterId?: string;
  latestChapterTitle?: string;
  publishDate?: Date;
}

export interface ManhwaClubFilterOptions {
  genres: ManhwaClubRef[];
  statuses: ManhwaClubRef[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeSort(value: unknown): ManhwaClubSort {
  return value === "views" || value === "trending" || value === "new-manga" ? value : DEFAULT_SORT;
}

function cleanStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const item = entry.trim();
    if (item === "" || seen.has(item)) continue;
    seen.add(item);
    cleaned.push(item);
  }
  return cleaned;
}

/** Read only the filter/paging fields this source itself wrote into a search query. */
export function readSearchMetadata(value: Metadata | undefined): ManhwaClubSearchMetadata {
  if (!isRecord(value)) return {};
  const pageValue = value["page"];
  const page =
    typeof pageValue === "number" && Number.isFinite(pageValue) && pageValue >= 1
      ? Math.floor(pageValue)
      : 1;
  const genres = cleanStrings(value["genres"]);
  const statuses = cleanStrings(value["statuses"]);
  const metadata: ManhwaClubSearchMetadata = { page };
  if (genres.length > 0) metadata.genres = genres;
  if (statuses.length > 0) metadata.statuses = statuses;
  if (value["completed"] === true) metadata.completed = true;
  return metadata;
}

export function titleUrl(slug: string): string {
  return `${DOMAIN}${TITLE_PATH}${encodeURIComponent(slug)}/`;
}

/** Stock Madara AJAX endpoint: a POST with an empty body, and no trailing slash. */
export function chaptersUrl(slug: string): string {
  return `${titleUrl(slug)}ajax/chapters`;
}

export function chapterUrl(slug: string, chapterId: string): string {
  return `${titleUrl(slug)}${encodeURIComponent(chapterId)}/`;
}

export function shareUrl(slug: string): string {
  return titleUrl(slug);
}

/** `/manga/<slug>/…` is a title (or one of its chapters); other routes yield "". */
export function slugFromHref(href: string): string {
  const match = /\/manga\/([^/?#]+)(?:\/|$|[?#])/.exec(href);
  return match?.[1] ?? "";
}

/** Chapter id from `/manga/<title>/<chapterId>/`; a title link yields "". */
export function chapterIdFromHref(href: string): string {
  const match = /\/manga\/[^/?#]+\/([^/?#]+)\/?(?:[?#].*)?$/.exec(href);
  return match?.[1] ?? "";
}

export function catalogueUrl(page = 1, sort: ManhwaClubSort = DEFAULT_SORT): string {
  const safePage = Math.max(1, Math.floor(page));
  const path = safePage > 1 ? `${DOMAIN}${TITLE_PATH}page/${safePage}/` : `${DOMAIN}${TITLE_PATH}`;
  return sort === "" ? path : `${path}?m_orderby=${encodeURIComponent(sort)}`;
}

/**
 * WordPress search URLs. With neither a title nor filters this is the ordinary catalogue.
 * The theme's own pagination/forms spell repeated filters as genre[0], genre[1], ….
 */
export function searchUrl(options: {
  title?: string;
  genres?: string[];
  statuses?: string[];
  sort?: ManhwaClubSort;
  page?: number;
}): string {
  const title = (options.title ?? "").trim();
  const genres = cleanStrings(options.genres);
  const statuses = cleanStrings(options.statuses);
  const sort = normalizeSort(options.sort);
  const safePage = Math.max(1, Math.floor(options.page ?? 1));

  if (title === "" && genres.length === 0 && statuses.length === 0) {
    return catalogueUrl(safePage, sort);
  }

  const query: string[] = [
    `s=${encodeURIComponent(title)}`,
    `post_type=${SEARCH_POST_TYPE}`,
  ];
  genres.forEach((genre, index) => {
    query.push(`${encodeURIComponent(`genre[${index}]`)}=${encodeURIComponent(genre)}`);
  });
  statuses.forEach((status, index) => {
    query.push(`${encodeURIComponent(`status[${index}]`)}=${encodeURIComponent(status)}`);
  });
  if (sort !== "") query.push(`m_orderby=${encodeURIComponent(sort)}`);

  const base = safePage > 1 ? `${DOMAIN}/page/${safePage}/` : `${DOMAIN}/`;
  return `${base}?${query.join("&")}`;
}
