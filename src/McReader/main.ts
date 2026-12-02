import {
    BasicRateLimiter,
    CloudflareError,
    CookieStorageInterceptor,
    DiscoverSectionType,
    Form,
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
import { McReaderSettingsForm } from "./settings";
import { BypassCookieJar } from "./bypassCookies";
import {
    DISCOVER_SORTS,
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
import { McReaderInterceptor, requestBrowseData, requestHtml } from "./network";
import {
    parseBrowseData,
    parseChapterDetails,
    parseChapters,
    parseGenres,
    parseMangaDetails,
} from "./parsers";

export class McReaderExtension implements ExtensionImpl<typeof McReaderConfig> {
    private readonly rateLimiter = new BasicRateLimiter("main", {
        numberOfRequests: 4,
        bufferInterval: 1,
        ignoreImages: true,
    });
    private readonly jar = new BypassCookieJar("McReader:bypassCookies");
    private readonly interceptor = new McReaderInterceptor("main", this.jar);
    private readonly cookieStorage = new CookieStorageInterceptor({ storage: "stateManager" });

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
        // NOTE: 0.9 asks for each section separately, so listing sections performs no I/O.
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
        const sort = DISCOVER_SORTS[section.id];
        if (sort === undefined) {
            return { items: [] };
        }

        const paging = readPagingMetadata(metadata);
        if (paging.completed) {
            return { items: [] };
        }

        // NOTE: the redesigned browse page renders its grid from this JSON endpoint, and the old
        // /jumbo/manga "Latest Updated" list mixes added-time and rating labels (and repeats the
        // browse page's first cards). Every page, including the first, comes from the same endpoint
        // so each card shows the site rating and the pages never overlap.
        const page = paging.page ?? 1;
        const browse = parseBrowseData(await requestBrowseData({ sort, page }));
        const itemType: "prominentCarouselItem" | "simpleCarouselItem" =
            section.id === "most_viewed" ? "prominentCarouselItem" : "simpleCarouselItem";
        const items: DiscoverSectionItem[] = browse.items.map((item) => {
            const base = {
                mangaId: item.mangaId,
                title: item.title,
                imageUrl: item.imageUrl,
                ...(item.subtitle !== undefined && item.subtitle !== "" ? { subtitle: item.subtitle } : {}),
            };
            return itemType === "prominentCarouselItem"
                ? { type: "prominentCarouselItem", ...base }
                : { type: "simpleCarouselItem", ...base };
        });
        if (page >= browse.numPages) {
            return { items, metadata: completedMetadata() };
        }
        return { items, metadata: pageMetadata(page + 1) };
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
        const genre = readSearchMetadata(query.metadata).genre ?? "";
        if (title === "" && genre === "") return { items: [] };

        // NOTE: the site's /search/ page has no pagination markup at all and ignores &page, so
        // title searches used to stop after one page. The JSON browse endpoint pages every query.
        const browse = parseBrowseData(
            await requestBrowseData({
                page,
                ...(title !== "" ? { q: title } : {}),
                ...(genre !== "" ? { include_genres: genre } : {}),
            }),
        );
        if (browse.items.length === 0 || page >= browse.numPages) return { items: browse.items };
        return { items: browse.items, metadata: pageMetadata(page + 1) };
    }

    async getAdvancedSearchForm(query: SearchQuery<Metadata>): Promise<McReaderSearchForm> {
        const genres = await this.getGenres();
        return new McReaderSearchForm(genres, query);
    }

    /** 0.9 entry point: Settings > Extensions > McReader > "Open McReader to pass the check". */
    async getSettingsForm(): Promise<Form> {
        const userAgent = await Application.getDefaultUserAgent();
        return new McReaderSettingsForm({
            siteUrl: DOMAIN,
            webViewUrl: () => `${DOMAIN}/`,
            webViewHeaders: () => ({ referer: `${DOMAIN}/`, "user-agent": userAgent }),
            webViewCookies: () => this.jar.values(),
            storeCookies: (cookies) => this.storeBypassCookies(cookies),
        });
    }

    /** Persist the cookies the bypass web view collected and keep the extension's own copy. */
    private async storeBypassCookies(cookies: Cookie[]): Promise<void> {
        this.jar.record(cookies);
        const now = Date.now();
        for (const cookie of cookies) {
            if (cookie.expires !== undefined && cookie.expires.getTime() <= now) continue;
            this.cookieStorage.setCookie(cookie);
        }
    }

    async cloudflareBypassCompleted(
        _request: Request,
        cookies: Cookie[],
        _localStorage: Record<string, string>,
    ): Promise<void> {
        // Keep our own copy: the app's cookie store can drop a clearance that still works.
        this.jar.record(cookies);
        const now = Date.now();
        for (const cookie of cookies) {
            if (cookie.expires !== undefined && cookie.expires.getTime() <= now) continue;
            this.cookieStorage.setCookie(cookie);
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
