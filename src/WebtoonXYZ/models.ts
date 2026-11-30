import type { Metadata } from "@paperback/types";

/**
 * Site + shared constants for the WebtoonXYZ port of the 0.8 Madara source.
 *
 * 0.8 shim: baseUrl = https://www.webtoon.xyz, directoryPath = "read", chapterEndpoint = 1,
 * usePostIds = true, useListParameter = true, hasAdvancedSearchPage = true,
 * searchPagePathName = "page", chapterDetailsSelector = "div.page-break > img".
 */
export const DOMAIN = "https://www.webtoon.xyz";

/** 0.8 directoryPath. Detail/chapter URLs are /read/<slug>/... */
export const DIRECTORY_PATH = "read";

/** 0.9 chapter langCode (0.8 used a flag emoji). */
export const LANGUAGE = "en";

/**
 * 0.8 "useListParameter": chapter pages are requested with ?style=list.
 * The stock Madara chapter template serves the page images (div.page-break > img) either way.
 */
export const USE_LIST_PARAMETER = true;

/** 0.8 requestsPerSecond was 5; the 0.9 limiter mirrors it (images are handled by the app). */
export const REQUESTS_PER_INTERVAL = 4;

/** Application-state key + TTL for the advanced-search genre list (0.8 re-fetched it every search). */
export const GENRES_STATE_KEY = "WebtoonXYZ:genres";
export const GENRES_STATE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Application-state keys for the post-id <-> slug mapping that 0.8 kept in the source state
 * manager (0.8 usePostIds=true, so titles are addressed by their numeric WordPress post id).
 */
export const POST_TO_SLUG_STATE_KEY = "WebtoonXYZ:postToSlug";
export const SLUG_TO_POST_STATE_KEY = "WebtoonXYZ:slugToPost";

/** 0.8 getHomePageSections asked madara_load_more for 10 posts per section. */
export const DISCOVER_INITIAL_PAGE_SIZE = 10;

/** 0.8 getViewMoreItems asked for 50 posts per extra page. */
export const DISCOVER_PAGE_SIZE = 50;

/**
 * 0.8 discover sections, in order. ids are stable 0.9 tokens (0.8 used "0".."3").
 * The last one filters on the _wp_manga_status meta value "end" (Completed).
 */
export type DiscoverSectionConfig = {
    readonly id: string;
    readonly title: string;
    readonly metaKey: string;
    readonly metaValue?: string;
};

export const DISCOVER_SECTIONS: readonly DiscoverSectionConfig[] = [
    { id: "recently_updated", title: "Recently Updated", metaKey: "_latest_update" },
    { id: "trending", title: "Currently Trending", metaKey: "_wp_manga_week_views_value" },
    { id: "popular", title: "Most Popular", metaKey: "_wp_manga_views" },
    { id: "completed", title: "Completed", metaKey: "_wp_manga_status", metaValue: "end" },
];

export function discoverSectionConfig(sectionId: string): DiscoverSectionConfig | undefined {
    return DISCOVER_SECTIONS.find((config) => config.id === sectionId);
}

/** Pagination token stored in PagedResults.metadata for discover sections and searches. */
export type PagingMetadata = {
    /** Next AJAX/results page (1 = the page after the server-rendered first one). */
    page?: number;
    completed?: boolean;
};

/** Metadata produced by WebtoonXYZSearchForm.getSearchQueryMetadata(). */
export type SearchMetadata = {
    genre?: string;
};

/** One advanced-search genre option (0.8 Tag: id = slug, title = label). */
export type Genre = {
    id: string;
    title: string;
};

/** Resolved title path: /<path>/<slug>/ (path is "read" on this site). */
export type MangaPath = {
    path: string;
    slug: string;
};

/** A parsed search result card before the numeric post id is resolved. */
export type RawSearchItem = {
    slug: string;
    path: string;
    title: string;
    imageUrl: string;
    subtitle?: string;
    /** Card rating out of 5 when the markup carries one, otherwise undefined. */
    rating?: number;
};

/**
 * A parsed archive/home card. postId is read from the card's data-post-id when present (home and
 * genre archives both carry it); slug/path are kept so a missing post id can still be resolved.
 */
export type RawArchiveItem = {
    postId?: string;
    slug: string;
    path: string;
    title: string;
    imageUrl: string;
    subtitle?: string;
    /** Card rating out of 5 when the markup carries one, otherwise undefined. */
    rating?: number;
};

/** Narrow an unknown/state value to a plain JSON object without using any. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read the discover/search pagination token. */
export function readPagingMetadata(metadata: Metadata | undefined): PagingMetadata {
    if (!isPlainRecord(metadata)) return {};
    const page = metadata["page"];
    const completed = metadata["completed"];
    return {
        page: typeof page === "number" && Number.isFinite(page) && page >= 1 ? Math.floor(page) : undefined,
        completed: completed === true,
    };
}

/** Read the genre selection the advanced search form put in the query metadata. */
export function readSearchMetadata(metadata: Metadata | undefined): SearchMetadata {
    if (!isPlainRecord(metadata)) return {};
    const genre = metadata["genre"];
    return { genre: typeof genre === "string" ? genre : undefined };
}

/** Build the "next page" token for PagedResults. */
export function pageMetadata(page: number): Metadata {
    return { page };
}

/** Build the explicit "no more pages" token (0.9 ends pagination when metadata is undefined too). */
export function completedMetadata(): Metadata {
    return { completed: true };
}
