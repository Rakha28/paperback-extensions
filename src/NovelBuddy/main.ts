/**
 * NovelBuddy 0.9 extension.
 *
 * NovelBuddy (https://novelbuddy.me) is a large English light-novel catalogue.
 * Its catalogue, chapter index and trending lists come from api.novelbuddy.me;
 * title pages are Next.js pages and the reader body is server-rendered HTML.
 * Transport lives in network.ts, payload parsing in parsers.ts, filters in
 * forms.ts and this file wires them to the Paperback 0.9 extension API.
 */

import {
    BasicRateLimiter,
    DiscoverSectionType,
    type Chapter,
    type ChapterDetails,
    type DiscoverSection,
    type DiscoverSectionItem,
    type ExtensionImpl,
    type Metadata,
    type PagedResults,
    type SearchQuery,
    type SearchResultItem,
    type SortingOption,
    type SourceManga,
} from "@paperback/types";
import type NovelBuddyConfig from "./pbconfig";
import { NovelBuddySearchForm } from "./forms";
import {
    API_SORT_IDS,
    GENRES_TTL_MS,
    PAGE_SIZE,
    SORTING_OPTIONS,
    completedMetadata,
    isPlainRecord,
    readPagingMetadata,
    readSearchMetadata,
    type NovelBuddyChaptersResponse,
    type NovelBuddyGenresResponse,
    type NovelBuddyOption,
    type NovelBuddySearchMetadata,
    type NovelBuddySearchResponse,
    type NovelBuddyTrendingChaptersResponse,
    type NovelBuddyTrendingTitlesResponse,
} from "./models";
import {
    NovelBuddyInterceptor,
    absoluteSiteUrl,
    chaptersUrl,
    genresUrl,
    normalizeMangaPath,
    requestJson,
    requestText,
    searchUrl,
    titleIdFromMangaPath,
    titlePageUrl,
    trendingChaptersUrl,
    trendingTitlesUrl,
    type NovelBuddySearchParams,
} from "./network";
import {
    parseChapterDetails,
    parseChapters,
    parseGenres,
    parseMangaDetails,
    parseSearchResults,
    parseTrendingChapterItems,
    parseTrendingTitleItems,
} from "./parsers";

const TRENDING_TODAY_ID = "trending-today";
const POPULAR_WEEK_ID = "popular-week";
const TRENDING_CHAPTERS_ID = "trending-chapters";
const GENRES_ID = "genres";
const GENRE_CACHE_KEY = "novelbuddy:genres:v1";

type GenreCacheValue = { savedAt: number; genres: NovelBuddyOption[] };

function requirePath(value: string | null | undefined, method: string): string {
    const path = normalizeMangaPath(String(value ?? ""));
    if (path === "") throw new Error("NovelBuddy: " + method + " requires a mangaId.");
    return path;
}

function readGenreCache(now: number): NovelBuddyOption[] | undefined {
    const raw = Application.getState(GENRE_CACHE_KEY);
    if (!isPlainRecord(raw)) return undefined;
    const savedAt = raw["savedAt"];
    if (typeof savedAt !== "number" || !Number.isFinite(savedAt)) return undefined;
    const age = now - savedAt;
    if (age < 0 || age >= GENRES_TTL_MS) return undefined;
    const rows = raw["genres"];
    if (!Array.isArray(rows)) return undefined;

    const genres: NovelBuddyOption[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
        if (!isPlainRecord(row)) continue;
        const id = row["id"];
        const title = row["title"];
        if (typeof id !== "string" || typeof title !== "string") continue;
        const slug = id.trim().toLowerCase();
        if (!/^[a-z0-9][a-z0-9_-]*$/.test(slug) || title.trim() === "" || seen.has(slug)) continue;
        seen.add(slug);
        genres.push({ id: slug, title: title.trim() });
    }
    return genres.length > 0 ? genres : undefined;
}

export class NovelBuddyExtension implements ExtensionImpl<typeof NovelBuddyConfig> {
    private readonly rateLimiter = new BasicRateLimiter("main", {
        numberOfRequests: 4,
        bufferInterval: 1,
        ignoreImages: true,
    });
    private readonly interceptor = new NovelBuddyInterceptor("main");

    async initialise(): Promise<void> {
        this.rateLimiter.registerInterceptor();
        this.interceptor.registerInterceptor();
    }

    // --- Manga details and chapters -----------------------------------------

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const path = requirePath(mangaId, "getMangaDetails");
        const html = await requestText(titlePageUrl(path));
        return parseMangaDetails(html, path);
    }

    async getChapters(sourceManga: SourceManga, sinceDate?: Date): Promise<Chapter[]> {
        void sinceDate;
        const path = requirePath(sourceManga.mangaId, "getChapters");
        const titleId = titleIdFromMangaPath(path);
        if (titleId === undefined) {
            throw new Error("NovelBuddy: could not find a title id in " + path + ".");
        }
        const response = await requestJson<NovelBuddyChaptersResponse>(chaptersUrl(titleId));
        return parseChapters(response, sourceManga);
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const mangaId = normalizeMangaPath(String(chapter.sourceManga.mangaId ?? ""));
        const chapterId = normalizeMangaPath(String(chapter.chapterId ?? ""));
        if (chapterId === "") {
            throw new Error("NovelBuddy: getChapterDetails was called without a chapterId.");
        }
        const html = await requestText(absoluteSiteUrl(chapterId));
        return parseChapterDetails(html, chapterId, mangaId);
    }

    // --- Search and filters -------------------------------------------------

    async getSortingOptions(_query: SearchQuery<Metadata>): Promise<SortingOption[]> {
        return SORTING_OPTIONS;
    }

    async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<NovelBuddySearchForm> {
        let genres: NovelBuddyOption[] = [];
        try {
            genres = await this.fetchGenres();
        } catch (error) {
            // The other filters and title search still work without the genre list.
            console.log(
                "NovelBuddy: the genre list could not be loaded: " +
                    (error instanceof Error ? error.message : String(error)),
            );
        }
        return new NovelBuddySearchForm(genres, query);
    }

    async getSearchResults(
        query: SearchQuery<Metadata>,
        metadata?: Metadata,
        sortingOption?: SortingOption,
    ): Promise<PagedResults<SearchResultItem>> {
        const paging = readPagingMetadata(metadata);
        if (paging.completed === true) return { items: [] };
        const page = Math.max(1, Math.floor(paging.page ?? 1));
        const filters = readSearchMetadata(query.metadata);
        const title = String(query.title ?? "").trim();

        const included: string[] = [];
        const excluded: string[] = [];
        for (const [slug, state] of Object.entries(filters.genres ?? {})) {
            if (state === "included") included.push(slug);
            else excluded.push(slug);
        }

        const hasFilters =
            included.length > 0 ||
            excluded.length > 0 ||
            filters.status !== undefined ||
            filters.type !== undefined ||
            filters.author !== undefined ||
            filters.minChapters !== undefined ||
            filters.maxChapters !== undefined;
        // An empty query without filters would just be the whole catalogue.
        if (title === "" && !hasFilters) return { items: [], metadata: completedMetadata() };

        const params: NovelBuddySearchParams = { page, limit: PAGE_SIZE };
        if (title !== "") params.q = title;
        if (included.length > 0) params.genres = included.join(",");
        if (excluded.length > 0) params.exclude = excluded.join(",");
        if (filters.status !== undefined) params.status = filters.status;
        if (filters.type !== undefined) params.type = filters.type;
        if (filters.author !== undefined) params.author = filters.author;
        if (filters.minChapters !== undefined) params.min_ch = filters.minChapters;
        if (filters.maxChapters !== undefined) params.max_ch = filters.maxChapters;
        const sortId = sortingOption?.id;
        if (sortId !== undefined && API_SORT_IDS.has(sortId)) params.sort = sortId;

        const response = await requestJson<NovelBuddySearchResponse>(searchUrl(params));
        return parseSearchResults(response, page);
    }

    // --- Discover -----------------------------------------------------------

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        return [
            {
                id: TRENDING_TODAY_ID,
                title: "Trending Today",
                subtitle: "The novels readers are opening most right now",
                type: DiscoverSectionType.featured,
            },
            {
                id: POPULAR_WEEK_ID,
                title: "Popular This Week",
                subtitle: "NovelBuddy's most-read titles this week",
                type: DiscoverSectionType.simpleCarousel,
            },
            {
                id: TRENDING_CHAPTERS_ID,
                title: "Trending Chapters",
                subtitle: "New chapters people are reading now",
                type: DiscoverSectionType.chapterUpdates,
            },
            {
                id: GENRES_ID,
                title: "Browse Genres",
                subtitle: "Jump into a genre",
                type: DiscoverSectionType.genres,
            },
        ];
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        _metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        if (section.id === TRENDING_TODAY_ID) {
            const response = await requestJson<NovelBuddyTrendingTitlesResponse>(trendingTitlesUrl("today"));
            return {
                items: parseTrendingTitleItems(response, "featured"),
                metadata: completedMetadata(),
            };
        }
        if (section.id === POPULAR_WEEK_ID) {
            const response = await requestJson<NovelBuddyTrendingTitlesResponse>(trendingTitlesUrl("week"));
            return {
                items: parseTrendingTitleItems(response, "simple"),
                metadata: completedMetadata(),
            };
        }
        if (section.id === TRENDING_CHAPTERS_ID) {
            const response = await requestJson<NovelBuddyTrendingChaptersResponse>(trendingChaptersUrl());
            return {
                items: parseTrendingChapterItems(response),
                metadata: completedMetadata(),
            };
        }
        if (section.id === GENRES_ID) {
            const genres = await this.fetchGenres();
            const items: DiscoverSectionItem[] = genres.map((genre) => {
                const searchMetadata: NovelBuddySearchMetadata = {
                    genres: { [genre.id]: "included" },
                };
                return {
                    type: "genresCarouselItem",
                    name: genre.title,
                    searchQuery: { title: "", metadata: searchMetadata },
                };
            });
            return { items, metadata: completedMetadata() };
        }
        return { items: [], metadata: completedMetadata() };
    }

    // --- Genre cache --------------------------------------------------------

    private async fetchGenres(): Promise<NovelBuddyOption[]> {
        const now = Date.now();
        const cached = readGenreCache(now);
        if (cached !== undefined) return cached;

        const response = await requestJson<NovelBuddyGenresResponse>(genresUrl());
        const genres = parseGenres(response);
        if (genres.length > 0) {
            const cache: GenreCacheValue = { savedAt: Date.now(), genres };
            Application.setState(cache, GENRE_CACHE_KEY);
        }
        return genres;
    }
}

export const NovelBuddy = new NovelBuddyExtension();
