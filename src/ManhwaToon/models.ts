/**
 * ManhwaToon (www.manhwatoon.com) constants, URL builders and metadata helpers.
 *
 * The site is a WordPress install running the "Madara Ember" child theme, so routes are
 *   - title pages:   /manhwa/<slug>/
 *   - chapter pages: /manhwa/<slug>/<chapterId>/
 *   - chapter list:  POST /manhwa/<slug>/ajax/chapters/  (stock Madara endpoint, but slug-scoped)
 *   - catalogue:     /manhwa-genre/<slug>/
 *   - search:        POST /wp-admin/admin-ajax.php action=wp-manga-search-manga&title=<q>
 *
 * Chapter ids are the site's own slugs ("chapter36", "<slug>-chapter-8"), so they are stored
 * verbatim and never rebuilt from a chapter number.
 */
import type { Metadata } from "@paperback/types";

/** Site origin used for every request. */
export const DOMAIN = "https://www.manhwatoon.com";

/** Host that serves covers and chapter pages; it answers 403 without a site Referer. */
export const CDN_HOST = "cdn.manhwatoon.com";

/** Every title lives under this path; chapter pages and the chapter AJAX endpoint build on it. */
export const TITLE_PATH = "/manhwa/";

/** Genre catalogue path (/manhwa-genre/<slug>/). */
export const GENRE_PATH = "/manhwa-genre/";

/** WordPress post type the search action is restricted to. */
export const SEARCH_POST_TYPE = "wp-manga";

/** The theme's own live-search action (the only search path the Ember theme renders). */
export const SEARCH_ACTION = "wp-manga-search-manga";

/** Discover section ids. */
export const DISCOVER_POPULAR_ID = "popular";
export const DISCOVER_NEW_ID = "new";
export const DISCOVER_LATEST_ID = "latest";

/** URL of a title page. */
export function titleUrl(slug: string): string {
  return `${DOMAIN}${TITLE_PATH}${slug}/`;
}

/** URL the chapter list is POSTed to (empty body; the theme's own script does the same). */
export function chaptersUrl(slug: string): string {
  return `${titleUrl(slug)}ajax/chapters/`;
}

/** URL of a chapter page; `chapterId` is the slug stored on the Chapter. */
export function chapterUrl(slug: string, chapterId: string): string {
  return `${titleUrl(slug)}${chapterId}/`;
}

/** Slug of a /manhwa/<slug>/ permalink (title or chapter link), or "" when it is none. */
export function slugFromHref(href: string): string {
  const match = /\/manhwa\/([^/?#]+)\/?/.exec(href);
  return match?.[1] ?? "";
}

/** Chapter slug from a /manhwa/<slug>/<chapterId>/ permalink, or "" for a title link. */
export function chapterIdFromHref(href: string): string {
  const match = /\/manhwa\/[^/?#]+\/([^/?#]+)\/?$/.exec(href);
  return match?.[1] ?? "";
}

/** True for plain JSON objects (the site's AJAX answers are `unknown` to the type system). */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Paged results are complete: the discover rails and the search action are one page. */
export function completedMetadata(): Metadata {
  return { completed: true };
}
