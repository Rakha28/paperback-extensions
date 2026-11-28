import {
    BasicRateLimiter,
    CloudflareError,
    CookieStorageInterceptor,
    DiscoverSectionType,
    type Chapter,
    type ChapterDetails,
    type Cookie,
    type DiscoverSection,
    type DiscoverSectionItem,
    type ExtensionImpl,
    type Metadata,
    type PagedResults,
    type Request,
    type SearchQuery,
    type SearchResultItem,
    type SortingOption,
    type SourceManga,
} from "@paperback/types";
import type McReaderConfig from "./pbconfig";
import { McReaderSearchForm } from "./forms";
import {
    DISCOVER_CACHE_TTL_MS,
    DISCOVER_FILTERS,
    DOMAIN,
    GENRES_STATE_KEY,
    GENRES_STATE_TTL_MS,
    completedMetadata,
    isPlainRecord,
    pageMetadata,
    readPagingMetadata,
    readSearchMetadata,
    type McReaderGenre,
} from "./models";
import { McReaderInterceptor, requestHtml } from "./network";
import {
    isLastPage,
    parseChapterDetails,
    parseChapters,
    parseGenres,
    parseMangaDetails,
    parseMostViewedItems,
    parseNewItems,
    parseSearchItems,
    parseUpdatedItems,
    parseViewMoreItems,
} from "./parsers";

export class McReaderExtension implements ExtensionImpl<typeof McReaderConfig> {
    private readonly rateLimiter = new BasicRateLimiter("main", {
        numberOfRequests: 4,
        bufferInterval: 1,
        ignoreImages: true,
    });
    private readonly interceptor = new McReaderInterceptor("main");
    private readonly cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });

    /** Cached /jumbo/manga payload so the three discover sections share one request. */
    private discoverCache?: {
        fetchedAt: number;
        items: Map<string, DiscoverSectionItem[]>;
    };
    private discoverFetch?: Promise<Map<string, DiscoverSectionItem[]>>;

    async initialise(): Promise<void> {
        this.cookieStorage.registerInterceptor();
        this.rateLimiter.registerInterceptor();
        this.interceptor.registerInterceptor();
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = await requestHtml(`${DOMAIN}/manga/${mangaId}`);
        return parseMangaDetails($, mangaId);
    }

    async getChapters(sourceManga: SourceManga): Promise<Chapter[]> {
        const $ = await requestHtml(`${DOMAIN}/manga/${sourceManga.mangaId}/all-chapters`);
        return parseChapters($, sourceManga);
    }

    async getChapterDetails(chapter: Chapter): Promise<ChapterDetails> {
        const $ = await requestHtml(`${DOMAIN}/reader/en/${chapter.chapterId}`);
        return parseChapterDetails($, chapter.sourceManga.mangaId, chapter.chapterId);
    }

    async getDiscoverSections(): Promise<DiscoverSection[]> {
        // NOTE: 0.9 asks for each section separately; 0.8 built all of them from one /jumbo/manga
        // request. The first getDiscoverSectionItems() call fetches + caches the whole page, so the
        // three sections still cost one request - but listing sections never performs I/O itself.
        return [
            { id: "most_viewed", title: "Most Viewed", type: DiscoverSectionType.prominentCarousel },
            { id: "new", title: "New", type: DiscoverSectionType.simpleCarousel },
            { id: "updated", title: "Latest Updated", type: DiscoverSectionType.simpleCarousel },
        ];
    }

    async getDiscoverSectionItems(
        section: DiscoverSection,
        metadata?: Metadata,
    ): Promise<PagedResults<DiscoverSectionItem>> {
        const filter = DISCOVER_FILTERS[section.id];
        if (filter === undefined) {
            return { items: [] };
        }

        const paging = readPagingMetadata(metadata);
        if (paging.completed) {
            return { items: [] };
        }

        if (paging.page !== undefined) {
            const $ = await requestHtml(`${DOMAIN}/browse-comics/?results=${paging.page}&filter=${filter}`);
            const items = parseViewMoreItems($);
            // NOTE: 0.8 returned undefined metadata on the last page; 0.9's flag is explicit and the
            // follow-up call (completed === true) yields an empty page.
            if (isLastPage($)) {
                return { items, metadata: completedMetadata() };
            }
            return { items, metadata: pageMetadata(paging.page + 1) };
        }

        const homeItems = await this.getHomeDiscoverItems();
        return { items: homeItems.get(section.id) ?? [], metadata: pageMetadata(1) };
    }

    async getSearchResults(
        query: SearchQuery<Metadata>,
        metadata?: Metadata,
        sortingOption?: SortingOption,
    ): Promise<PagedResults<SearchResultItem>> {
        void sortingOption;

        const paging = readPagingMetadata(metadata);
        if (paging.completed) return { items: [] };
        const page = paging.page ?? 1;
        const title = query.title.trim();

        if (title) {
            const $ = await requestHtml(`${DOMAIN}/search/?search=${encodeURIComponent(title)}`);
            const items = parseSearchItems($);
            // NOTE: 0.8 never sent the page number on title searches (the URL has no results
            // parameter), so paging would re-fetch page 1 forever. A title search is one page.
            return { items };
        }

        const genre = readSearchMetadata(query.metadata).genre ?? "";
        const $ = await requestHtml(
            `${DOMAIN}/browse-comics?genre=${encodeURIComponent(genre)}&results=${page}`,
        );
        const items = parseSearchItems($);
        if (isLastPage($)) return { items };
        return { items, metadata: pageMetadata(page + 1) };
    }

    async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<McReaderSearchForm> {
        const genres = await this.getGenres();
        return new McReaderSearchForm(genres, query);
    }

    async cloudflareBypassCompleted(
        _request: Request,
        cookies: Cookie[],
        _localStorage: Record<string, string>,
    ): Promise<void> {
        const now = Date.now();
        for (const cookie of cookies) {
            if (cookie.expires !== undefined && cookie.expires.getTime() <= now) continue;
            this.cookieStorage.setCookie(cookie);
        }
    }

    /** Single request for all three discover sections, cached for a short while. */
    private async getHomeDiscoverItems(): Promise<Map<string, DiscoverSectionItem[]>> {
        const cache = this.discoverCache;
        if (cache !== undefined && Date.now() - cache.fetchedAt < DISCOVER_CACHE_TTL_MS) {
            return cache.items;
        }

        let pending = this.discoverFetch;
        if (pending === undefined) {
            pending = (async () => {
                const $ = await requestHtml(`${DOMAIN}/jumbo/manga`);
                const items = new Map<string, DiscoverSectionItem[]>([
                    ["most_viewed", parseMostViewedItems($)],
                    ["new", parseNewItems($)],
                    ["updated", parseUpdatedItems($)],
                ]);
                this.discoverCache = { fetchedAt: Date.now(), items };
                return items;
            })();
            this.discoverFetch = pending;
        }

        try {
            return await pending;
        } finally {
            if (this.discoverFetch === pending) this.discoverFetch = undefined;
        }
    }

    /** Genre list for the advanced search form, cached in application state for a day. */
    private async getGenres(): Promise<McReaderGenre[]> {
        const cached = this.readGenresFromState();
        if (cached !== undefined) return cached;

        try {
            const $ = await requestHtml(`${DOMAIN}/browse-comics`);
            const genres = parseGenres($);
            if (genres.length > 0) {
                Application.setState({ genres, savedAt: Date.now() }, GENRES_STATE_KEY);
            }
            return genres;
        } catch (error) {
            // A cloudflare challenge must reach the app so it can offer the bypass web view.
            if (error instanceof CloudflareError) throw error;
            // NOTE: 0.8 failed the whole search when the tag page was unavailable; the 0.9 form
            // still works without genre options (title search / "Any"), so degrade gracefully.
            return [];
        }
    }

    private readGenresFromState(): McReaderGenre[] | undefined {
        const state = Application.getState(GENRES_STATE_KEY);
        if (!isPlainRecord(state)) return undefined;

        const savedAt = state["savedAt"];
        const cachedGenres = state["genres"];
        if (typeof savedAt !== "number" || Date.now() - savedAt > GENRES_STATE_TTL_MS) return undefined;
        if (!Array.isArray(cachedGenres)) return undefined;

        const entries: unknown[] = cachedGenres;
        const genres: McReaderGenre[] = [];
        for (const entry of entries) {
            if (!isPlainRecord(entry)) continue;
            const id = entry["id"];
            const title = entry["title"];
            if (typeof id === "string" && typeof title === "string" && id !== "") {
                genres.push({ id, title });
            }
        }
        return genres.length > 0 ? genres : undefined;
    }
}

export const McReader = new McReaderExtension();
