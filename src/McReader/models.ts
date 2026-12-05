import type { Metadata, SortingOption } from "@paperback/types";

/**
 * Site domain used for every request (the 0.8 `MCR_DOMAIN` constant).
 *
 * NOTE: mcreader.net now redirects to mgeko.cc; the 0.8 source already used this host.
 */
export const DOMAIN = "https://www.mgeko.cc";

/**
 * Lifetime of the cached filter options (genres / status / type) scraped from /browse-comics.
 */
export const GENRES_STATE_TTL_MS = 24 * 60 * 60 * 1000;

/** Application state key for the cached filter options. */
export const FILTER_OPTIONS_STATE_KEY = "McReader:filterOptions";

/** Application state key for the "Safe Mode" setting (hide NSFW by default, like the site). */
export const SAFE_MODE_STATE_KEY = "McReader:safeMode";

/** Endpoint that renders the browse grid + pagination as JSON (the site's own loader). */
export const BROWSE_DATA_URL = `${DOMAIN}/browse-comics/data/`;

/**
 * Discover section id -> `/browse-comics/data/` `sort` value.
 */
export const DISCOVER_SORTS: Record<string, string> = {
    popular_all_time: "popular_all_time",
    top_rated: "rating",
    latest_updates: "latest",
};

/** The site's own browse sort values, exposed as 0.9 sorting options. */
export const SORTING_OPTIONS: SortingOption[] = [
    { id: "rating", label: "Top Rated" },
    { id: "latest", label: "Latest" },
    { id: "recently_added", label: "Recently Added" },
    { id: "popular_daily", label: "Popular Daily" },
    { id: "popular_weekly", label: "Popular Weekly" },
    { id: "popular_monthly", label: "Popular Monthly" },
    { id: "popular_all_time", label: "Popular All Time" },
    { id: "az", label: "Title (A-Z)" },
    { id: "za", label: "Title (Z-A)" },
];

/** Sort used when the caller sends no sorting option. */
export const DEFAULT_SORT = "latest";

/** Shape of one `/browse-comics/data/` JSON response. */
export type McReaderBrowseData = {
    results_html?: string;
    total_results?: number;
    page?: number;
    num_pages?: number;
};

/** Pagination metadata stored in `PagedResults.metadata`. */
export type McReaderPagingMetadata = {
    page?: number;
    completed?: boolean;
};

/** One option of a browse filter row (genre chip / status / type). */
export type McReaderFilterOption = {
    id: string;
    title: string;
};

/** The filters the site's browse form offers, scraped from /browse-comics. */
export type McReaderFilterOptions = {
    genres: McReaderFilterOption[];
    statuses: McReaderFilterOption[];
    types: McReaderFilterOption[];
};

/** Alias kept for the discover-genres grid. */
export type McReaderGenre = McReaderFilterOption;

/** Metadata produced by `McReaderSearchForm.getSearchQueryMetadata()`. */
export type McReaderSearchMetadata = {
    genre?: string;
    genres?: string[];
    status?: string;
    type?: string;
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

/** Read the filter selection the advanced search form put in the query metadata. */
export function readSearchMetadata(metadata: Metadata | undefined): McReaderSearchMetadata {
    if (!isPlainRecord(metadata)) return {};
    const genre = metadata["genre"];
    const rawGenres = metadata["genres"];
    const genres = Array.isArray(rawGenres)
        ? rawGenres.filter((entry): entry is string => typeof entry === "string" && entry !== "")
        : [];
    const status = metadata["status"];
    const type = metadata["type"];
    return {
        genre: typeof genre === "string" && genre !== "" ? genre : undefined,
        genres: genres.length > 0 ? genres : undefined,
        status: typeof status === "string" && status !== "" ? status : undefined,
        type: typeof type === "string" && type !== "" ? type : undefined,
    };
}

/** Build the "next page" token for `PagedResults`. */
export function pageMetadata(page: number): Metadata {
    return { page };
}

/** Build the "no more pages" token for discover sections. */
export function completedMetadata(): Metadata {
    return { completed: true };
}
