// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * ToonTop (https://toontop.io) constants, URL builders and wire types.
 *
 * Adapted from kitty-extensions-0.9 src/ToonTop/models.ts
 * (Copyright © 2026 kittycatgit, GPL-3.0-or-later, commit 24b0cd7a).
 *
 * Live-verified wire shapes (2026-12-24):
 *   - the site is a Next.js app; page data lives at /_next/data/<buildId>/<path>.json and the
 *     build id is embedded in the home HTML as "buildId":"...";
 *   - listing / search rows are camelCase (isAdult, stats.dayViews, updatedAt);
 *   - the separate home-rails API (api.toontop.io) answers snake_case rows (is_adult,
 *     stats.chapters_count, updated_at);
 *   - bare title and chapter slugs answer with pageProps.__N_REDIRECT: titles moved to
 *     /titles/<hsid>-<slug> and chapters to /titles/<hsid>-<slug>/<chapterHsid>-<slug>.
 */
import type { Metadata, SortingOption } from "@paperback/types";

/** Site origin used for every page, data route and the title/chapter JSON. */
export const DOMAIN = "https://toontop.io";

/** API host for the home rails and the full chapter feed. */
export const API_DOMAIN = "https://api.toontop.io";

/** Hosts of the Referer-gated cover and chapter-page CDNs (live check: bare GET -> 403). */
export const COVER_HOST = "rx.toontop.io";
export const PAGE_HOST = "tb.ttfiles.site";

export type ToonTopAltName = {
  name?: string;
  language?: string;
};

export type ToonTopRef = {
  id?: string;
  name: string;
  slug: string;
};

export type ToonTopStats = {
  views?: number;
  dayViews?: number;
  weekViews?: number;
  monthViews?: number;
  bookmarksCount?: number;
  chaptersCount?: number;
};

export type ToonTopLatestChapter = {
  id?: string;
  name?: string;
  url?: string;
  slug?: string;
  date?: string;
};

export type ToonTopChapter = {
  id: string;
  name: string;
  slug: string;
  url: string;
  // The page props spell this `updatedAt`; the chapter feed spells it `updated_at`.
  updatedAt?: string;
  updated_at?: string;
  group?: string | null;
  views?: number;
  number?: number;
};

export type ToonTopItem = {
  id: string;
  url: string;
  name: string;
  slug: string;
  cover?: string;
  status?: string;
  summary?: string;
  rating?: number;
  updatedAt?: string;
  altName?: string;
  altNames?: ToonTopAltName[] | null;
  displayViews?: string;
  displayChapters?: string;
  displayUpdated?: string;
  isAdult?: boolean;
  isRaw?: boolean;
  isMtl?: boolean;
  authors?: ToonTopRef[];
  artists?: ToonTopRef[];
  genres?: ToonTopRef[];
  tags?: ToonTopRef[];
  chapters?: ToonTopChapter[];
  stats?: ToonTopStats;
};

// A row of the API's home rails, which spells its fields in snake case.
export type ToonTopFeedItem = {
  id: string;
  url: string;
  name: string;
  slug: string;
  cover?: string;
  summary?: string;
  rating?: number;
  is_adult?: boolean;
  stats?: { views?: number; bookmarks_count?: number; chapters_count?: number };
};

export type ToonTopHomeResponse = {
  success?: boolean;
  data?: Record<string, ToonTopFeedItem[]>;
};

export type ToonTopChapterFeed = {
  success?: boolean;
  data?: { chapters?: ToonTopChapter[] };
};

export type ToonTopPagination = {
  page?: number;
  total_pages?: number;
  has_next?: boolean;
};

export type ToonTopSearchMetadata = {
  page?: number;
  genre?: string;
  completed?: boolean;
};

/** The page props every data route wraps its payload in. */
export type ToonTopPageProps = Record<string, unknown> & {
  __N_REDIRECT?: string;
};

/** The chapter reader payload inside page props. */
export type ToonTopReaderChapter = {
  images?: string[];
  pages?: { url?: string }[];
};

// Only the genre listings honour these; latest and popular ignore sort (live check).
export const SORTING_OPTIONS: SortingOption[] = [
  { id: "latest", label: "Latest" },
  { id: "popular", label: "Popular" },
  { id: "views", label: "Most Viewed" },
  { id: "rating", label: "Top Rated" },
];

export const DEFAULT_SORT = "latest";

// Ranked here, not by the site: listing rows carry day/week/month view counts,
// but no listing endpoint will sort by them.
export const RANKED_SECTIONS: {
  id: string;
  title: string;
  by: keyof ToonTopStats | "rating";
}[] = [
  { id: "topToday", title: "Top Today", by: "dayViews" },
  { id: "topWeek", title: "Top This Week", by: "weekViews" },
  { id: "topMonth", title: "Top This Month", by: "monthViews" },
  { id: "topRated", title: "Top Rated", by: "rating" },
  { id: "mostBookmarked", title: "Most Bookmarked", by: "bookmarksCount" },
];

// `feed` is the key each rail sits under in the API's home feed.
export const HOME_SECTIONS: { id: string; title: string; feed: string }[] = [
  { id: "hero", title: "Featured", feed: "hero" },
  { id: "trending", title: "Trending", feed: "trending" },
  { id: "popular", title: "Popular", feed: "popular" },
  { id: "rising", title: "Rising", feed: "rising" },
  { id: "topUpdate", title: "Top Updates", feed: "top_update" },
];

export const LATEST_SECTION_ID = "latest";
export const GENRES_SECTION_ID = "genres";

/** URL of a Next.js data route for `path` (which already ends in .json). */
export function dataUrl(buildId: string, path: string): string {
  return `${DOMAIN}/_next/data/${buildId}/${path}`;
}

/** URL of the site's home-rails API for the requested feed keys. */
export function homeRailsUrl(feeds: string[]): string {
  return `${API_DOMAIN}/titles/home?sections=${feeds.join(",")}`;
}

/** URL of the full chapter feed for a title's hashed id (mangaHsid). */
export function chapterFeedUrl(hsid: string): string {
  return `${API_DOMAIN}/titles/${encodeURIComponent(hsid)}/chapters`;
}

/** Paged results are complete. */
export function completedMetadata(): Metadata {
  return { completed: true };
}
