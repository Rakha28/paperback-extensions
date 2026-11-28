import type { Metadata } from "@paperback/types";

/**
 * Site domain used for every request (the 0.8 `MCR_DOMAIN` constant).
 *
 * NOTE: mcreader.net now redirects to mgeko.cc; the 0.8 source already used this host.
 */
export const DOMAIN = "https://www.mgeko.cc";

/**
 * Lifetime of the cached /jumbo/manga payload.
 *
 * 0.8 made one request for the whole homepage, 0.9 asks for each discover section separately;
 * caching keeps that at one request per home load.
 */
export const DISCOVER_CACHE_TTL_MS = 60_000;

/** Application state key + lifetime for the cached genre list (0.8 re-fetched it for every search). */
export const GENRES_STATE_KEY = "McReader:genres";
export const GENRES_STATE_TTL_MS = 24 * 60 * 60 * 1000;

/** Discover section id -> browse-comics `filter` query value (0.8 getViewMoreItems switch). */
export const DISCOVER_FILTERS: Record<string, string> = {
    most_viewed: "Views",
    new: "New",
    updated: "Updated",
};

/** Pagination metadata stored in `PagedResults.metadata`. */
export type McReaderPagingMetadata = {
    page?: number;
    completed?: boolean;
};

/** Metadata produced by `McReaderSearchForm.getSearchQueryMetadata()`. */
export type McReaderSearchMetadata = {
    genre?: string;
};

/** A genre option used by the advanced search form. */
export type McReaderGenre = {
    id: string;
    title: string;
};

/** Narrow a `Metadata`/state value to a plain JSON object without using `any`. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read the discover/search pagination token. */
export function readPagingMetadata(metadata: Metadata | undefined): McReaderPagingMetadata {
    if (!isPlainRecord(metadata)) return {};
    const page = metadata["page"];
    const completed = metadata["completed"];
    return {
        page: typeof page === "number" && Number.isFinite(page) && page >= 1 ? Math.floor(page) : undefined,
        completed: completed === true,
    };
}

/** Read the genre selection the advanced search form put in the query metadata. */
export function readSearchMetadata(metadata: Metadata | undefined): McReaderSearchMetadata {
    if (!isPlainRecord(metadata)) return {};
    const genre = metadata["genre"];
    return { genre: typeof genre === "string" ? genre : undefined };
}

/** Build the "next page" token for `PagedResults`. */
export function pageMetadata(page: number): Metadata {
    return { page };
}

/** Build the "no more pages" token for discover sections. */
export function completedMetadata(): Metadata {
    return { completed: true };
}
