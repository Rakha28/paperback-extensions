import type { Metadata, SortingOption } from "@paperback/types";

/** Public site: detail pages and chapter pages. */
export const DOMAIN = "https://novelbuddy.me";
/** JSON API used by the site (search, trending, genres, chapter index). */
export const API_DOMAIN = "https://api.novelbuddy.me";

/** Search returns at most this many titles per page. */
export const PAGE_SIZE = 24;

/** Genres change rarely, so the search form can reuse them for a day. */
export const GENRES_TTL_MS = 24 * 60 * 60 * 1000;

/** Safe fallback when an API record has no cover field. */
export const FALLBACK_COVER = "https://rakha28.github.io/paperback-extensions/NovelBuddy/static/icon.png";

export type NovelBuddyOption = { id: string; title: string };

/** The site accepts these values for `sort` (an empty id means "omit, use relevance"). */
export const SORTING_OPTIONS: SortingOption[] = [
    { id: "best_match", label: "Best Match" },
    { id: "latest", label: "Latest Updates" },
    { id: "newest", label: "Newest" },
    { id: "popular", label: "Most Popular" },
    { id: "rating", label: "Highest Rated" },
    { id: "views", label: "Most Viewed" },
    { id: "chapters", label: "Most Chapters" },
];

/** Sorting ids that can be sent to the API verbatim. "best_match" is handled locally. */
export const API_SORT_IDS: ReadonlySet<string> = new Set(
    SORTING_OPTIONS.map((option) => option.id).filter((id) => id !== "best_match"),
);

export const STATUS_OPTIONS: NovelBuddyOption[] = [
    { id: "ongoing", title: "Ongoing" },
    { id: "completed", title: "Completed" },
    { id: "hiatus", title: "Hiatus" },
    { id: "cancelled", title: "Cancelled" },
];

export const TYPE_OPTIONS: NovelBuddyOption[] = [
    { id: "chinese", title: "Chinese" },
    { id: "korean", title: "Korean" },
    { id: "japanese", title: "Japanese" },
];

const STATUS_IDS: ReadonlySet<string> = new Set(STATUS_OPTIONS.map((option) => option.id));
const TYPE_IDS: ReadonlySet<string> = new Set(TYPE_OPTIONS.map((option) => option.id));
const GENRE_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const MAX_CHAPTER_LIMIT = 1_000_000;

/** Pagination token carried in PagedResults.metadata. */
export type NovelBuddyPagingMetadata = { page?: number; completed?: boolean };

/** Normalized advanced-search filters (also the metadata shape the form emits). */
export type NovelBuddySearchMetadata = {
    genres?: Record<string, "included" | "excluded">;
    status?: string;
    type?: string;
    author?: string;
    minChapters?: number;
    maxChapters?: number;
};

export type NovelBuddyGenre = { id?: string | null; name?: string | null; slug?: string | null; titles_count?: number | null };
export type NovelBuddyAuthor = { name?: string | null; slug?: string | null };
export type NovelBuddyStats = {
    views?: number | null;
    day_views?: number | null;
    week_views?: number | null;
    month_views?: number | null;
    bookmarks_count?: number | null;
    comments_count?: number | null;
    chapters_count?: number | null;
    ratings_count?: number | null;
    reviews_count?: number | null;
    chaptersCount?: number | null;
    bookmarksCount?: number | null;
    ratingsCount?: number | null;
    reviewsCount?: number | null;
};

/** A title record from search, trending or a detail page (`initialManga`). */
export type NovelBuddyTitle = {
    id?: string | null;
    url?: string | null;
    name?: string | null;
    alt_name?: string | null;
    altName?: string | null;
    alt_names?: Array<{ name?: string | null } | string> | null;
    altNames?: Array<{ name?: string | null } | string> | null;
    slug?: string | null;
    cover?: string | null;
    status?: string | null;
    rating?: number | null;
    summary?: string | null;
    stats?: NovelBuddyStats | null;
    chapters_count?: number | null;
    updated_at?: string | null;
    updatedAt?: string | null;
    cv?: number | null;
    is_adult?: boolean | null;
    isAdult?: boolean | null;
    is_mtl?: boolean | null;
    isMtl?: boolean | null;
    genres?: NovelBuddyGenre[] | null;
    tags?: NovelBuddyGenre[] | null;
    authors?: NovelBuddyAuthor[] | null;
    artists?: NovelBuddyAuthor[] | null;
    type?: { name?: string | null; slug?: string | null } | null;
    chapters?: NovelBuddyChapter[] | null;
    latest_chapters?: NovelBuddyChapter[] | null;
};

export type NovelBuddyChapter = {
    id?: string | null;
    url?: string | null;
    name?: string | null;
    slug?: string | null;
    number?: number | null;
    views?: number | null;
    updated_at?: string | null;
    updatedAt?: string | null;
    cv?: number | null;
};

export type NovelBuddyPagination = {
    total?: number | null;
    page?: number | null;
    limit?: number | null;
    total_pages?: number | null;
    has_next?: boolean | null;
    has_previous?: boolean | null;
    next_cursor?: string | null;
    total_relation?: string | null;
};

export type NovelBuddySearchResponse = {
    success?: boolean;
    message?: string;
    data?: { items?: NovelBuddyTitle[] | null; pagination?: NovelBuddyPagination | null } | null;
};

export type NovelBuddyTrendingTitlesResponse = {
    success?: boolean;
    message?: string;
    data?: { items?: NovelBuddyTitle[] | null; pagination?: NovelBuddyPagination | null } | null;
};

export type NovelBuddyTrendingChapterItem = {
    id?: string | null;
    url?: string | null;
    chapter?: NovelBuddyChapter | null;
    title?: NovelBuddyTitle | null;
    score?: number | null;
    reads_24h?: number | null;
};

export type NovelBuddyTrendingChaptersResponse = {
    success?: boolean;
    message?: string;
    data?: { items?: NovelBuddyTrendingChapterItem[] | null; pagination?: NovelBuddyPagination | null } | null;
};

export type NovelBuddyGenresResponse = {
    success?: boolean;
    message?: string;
    data?: { items?: NovelBuddyGenre[] | null } | null;
};

export type NovelBuddyChaptersResponse = {
    success?: boolean;
    message?: string;
    data?: { chapters?: NovelBuddyChapter[] | null } | null;
};

/** Narrow a Metadata/state value to a plain JSON object without using `any`. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read the discover/search pagination token. */
export function readPagingMetadata(metadata: Metadata | undefined): NovelBuddyPagingMetadata {
    if (!isPlainRecord(metadata)) return {};
    const page = metadata["page"];
    return {
        page: typeof page === "number" && Number.isFinite(page) && page >= 1 ? Math.floor(page) : undefined,
        completed: metadata["completed"] === true,
    };
}

function readChapterLimit(value: unknown): number | undefined {
    let parsed: number;
    if (typeof value === "number") {
        parsed = value;
    } else if (typeof value === "string") {
        const normalized = value.replace(/,/g, "").trim();
        if (!/^\d+$/.test(normalized)) return undefined;
        parsed = Number(normalized);
    } else {
        return undefined;
    }
    if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > MAX_CHAPTER_LIMIT) return undefined;
    return parsed;
}

/**
 * Read the filters emitted by NovelBuddySearchForm. Unknown/malformed fields are ignored so a
 * hand-built or stale metadata object can never inject unknown API sort/status values.
 */
export function readSearchMetadata(metadata: Metadata | undefined): NovelBuddySearchMetadata {
    if (!isPlainRecord(metadata)) return {};

    const genres: Record<string, "included" | "excluded"> = {};
    const rawGenres = metadata["genres"];
    if (isPlainRecord(rawGenres)) {
        for (const [slug, value] of Object.entries(rawGenres)) {
            if ((value === "included" || value === "excluded") && GENRE_SLUG.test(slug)) {
                genres[slug] = value;
            }
        }
    } else if (Array.isArray(rawGenres)) {
        // Older discover genre cards emitted a simple array; accept them too.
        for (const value of rawGenres) {
            if (typeof value === "string" && GENRE_SLUG.test(value)) genres[value] = "included";
        }
    }

    const rawStatus = metadata["status"];
    const status = typeof rawStatus === "string" ? rawStatus.trim().toLowerCase() : "";
    const rawType = metadata["type"];
    const type = typeof rawType === "string" ? rawType.trim().toLowerCase() : "";
    const rawAuthor = metadata["author"];
    const author = typeof rawAuthor === "string" ? rawAuthor.trim() : "";

    let minChapters = readChapterLimit(metadata["minChapters"]);
    let maxChapters = readChapterLimit(metadata["maxChapters"]);
    if (minChapters !== undefined && maxChapters !== undefined && minChapters > maxChapters) {
        [minChapters, maxChapters] = [maxChapters, minChapters];
    }

    return {
        genres: Object.keys(genres).length > 0 ? genres : undefined,
        status: STATUS_IDS.has(status) ? status : undefined,
        type: TYPE_IDS.has(type) ? type : undefined,
        author: author !== "" ? author : undefined,
        minChapters,
        maxChapters,
    };
}

/** Parse the chapter-count text field used by the search form. Blank/invalid = no limit. */
export function parseChapterLimit(value: string): number | undefined {
    return readChapterLimit(value);
}

/** Build the "next page" token for PagedResults. */
export function pageMetadata(page: number): Metadata {
    return { page };
}

/** Build the "no more pages" token for PagedResults. */
export function completedMetadata(): Metadata {
    return { completed: true };
}
