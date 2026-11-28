import { ContentRating } from "@paperback/types";
import type {
    Chapter,
    ChapterDetails,
    ProminentCarouselItem,
    SearchResultItem,
    SimpleCarouselItem,
    SourceManga,
    Tag,
} from "@paperback/types";
import type { CheerioAPI } from "cheerio";
import { DOMAIN, type McReaderGenre } from "./models";

/** HTML-entity decode through the runtime (replaces 0.8's bundled html-entities `decode`). */
function decode(text: string): string {
    return Application.decodeHTMLEntities(text);
}

/**
 * Resolve a page/cover image against the site.
 *
 * NOTE: 0.8 only prefixed relative paths in the search parser and left protocol-relative URLs
 * untouched. Resolving both here keeps every image absolute, which the 0.9 reader requires.
 */
function resolveUrl(url: string): string {
    if (!url) return "";
    if (url.startsWith("//")) return `https:${url}`;
    if (url.startsWith("/")) return `${DOMAIN}${url}`;
    return url;
}

/** Last path segment of a manga/chapter href, with 0.8's trailing-slash stripping. */
function lastPathSegment(href: string | undefined): string {
    return href?.replace(/\/$/, "").split("/").pop() ?? "";
}

/** Build a Date from the first two comma separated pieces of a `datetime` attribute. */
function parseChapterDate(datetime: string | undefined): Date | undefined {
    if (!datetime) return undefined;
    const pieces = datetime.split(",");
    // 0.8: new Date(`${datePieces[0]}, ${datePieces[1]}`).
    const candidate = new Date(`${pieces[0] ?? ""}, ${pieces[1] ?? ""}`);
    if (!Number.isNaN(candidate.getTime())) return candidate;
    const fallback = new Date(`${(pieces[0] ?? "").trim()}, ${(pieces[1] ?? "").trim()}`);
    return Number.isNaN(fallback.getTime()) ? undefined : fallback;
}

/** `https://www.mgeko.cc/manga/<mangaId>` page -> SourceManga. */
export function parseMangaDetails($: CheerioAPI, mangaId: string): SourceManga {
    const titles: string[] = [];
    titles.push(decode($("img", "div.fixed-img").attr("alt")?.trim() ?? ""));

    const altTitles = $("h2.alternative-title.text1row", "div.main-head").text().trim().split(",");
    for (const altTitle of altTitles) {
        titles.push(decode(altTitle));
    }
    const cleanedTitles = titles.filter((title) => title.trim() !== "");
    const primaryTitle = cleanedTitles[0] ?? "Unknown Title";

    const image = $("img", "div.fixed-img").attr("data-src") ?? "";
    const author = $("span", "div.author").next().text().trim();
    const description = decode($("p.description").text().split("The Summary is\n\n")[1]?.trim() ?? "");

    const tags: Tag[] = [];
    for (const element of $("li", "div.categories").toArray()) {
        const label = $(element).text().trim();
        const id = encodeURI(label);
        if (!id || !label) continue;
        tags.push({ id, title: label });
    }

    const rawStatus = $("small:contains(Status)", "div.header-stats").prev().text().trim();
    let status = "Ongoing";
    switch (rawStatus.toUpperCase()) {
        case "ONGOING":
            status = "Ongoing";
            break;
        case "COMPLETED":
            status = "Completed";
            break;
        default:
            status = "Ongoing";
            break;
    }

    return {
        mangaId,
        mangaInfo: {
            primaryTitle,
            secondaryTitles: cleanedTitles.slice(1),
            thumbnailUrl: resolveUrl(image),
            synopsis: description,
            author,
            artist: author,
            status,
            contentRating: ContentRating.MATURE,
            tagGroups: [{ id: "genres", title: "Genres", tags }],
            shareUrl: `${DOMAIN}/manga/${mangaId}`,
        },
    };
}

/** `/manga/<mangaId>/all-chapters` page -> chapters, newest first (0.8 order). */
export function parseChapters($: CheerioAPI, sourceManga: SourceManga): Chapter[] {
    const chapters: Chapter[] = [];
    for (const element of $("li", "ul.chapter-list").toArray()) {
        const row = $(element);
        const title = decode($("strong.chapter-title", row).text().trim());
        const chapterId = lastPathSegment($("a", row).attr("href"));
        if (!chapterId) continue;

        const chapNumMatch = title.match(/(\d+)(?:[-.]\d+)?/);
        let chapNum = 0;
        const chapDigits = chapNumMatch?.[1];
        if (chapDigits) {
            const cleaned = chapDigits.includes("-") ? chapDigits.replace("-", ".") : chapDigits;
            chapNum = Number(cleaned);
        }

        chapters.push({
            chapterId,
            sourceManga,
            langCode: "en",
            chapNum,
            title: `Chapter ${chapNum}`,
            publishDate: parseChapterDate($("time.chapter-update", row).attr("datetime")),
            // 0.8 gave the oldest chapter the lowest index and added the chapter count afterwards.
            sortingIndex: 0,
        });
    }

    if (chapters.length === 0) {
        throw new Error(
            `Couldn't find any chapters for mangaId: ${sourceManga.mangaId}! (${DOMAIN}/manga/${sourceManga.mangaId}/all-chapters)`,
        );
    }

    // NOTE: 0.8 relied on the site listing chapters newest-first; sort explicitly so the
    // 0.9 chapter list is newest-first even if the DOM order changes.
    chapters.sort((a, b) => b.chapNum - a.chapNum);
    const total = chapters.length;
    return chapters.map((chapter, index) => ({ ...chapter, sortingIndex: total - index }));
}

/** `/reader/en/<chapterId>` page -> page image URLs, in reading order. */
export function parseChapterDetails($: CheerioAPI, mangaId: string, chapterId: string): ChapterDetails {
    const pages: string[] = [];
    for (const element of $(".page-in img[onerror]").toArray()) {
        const image = $(element);
        let source = image.attr("src") ?? "";
        if (!source) source = image.attr("data-src") ?? "";
        if (!source) continue;
        pages.push(resolveUrl(source));
    }

    if (pages.length === 0) {
        throw new Error(
            `Couldn't find any pages for chapterId: ${chapterId} (mangaId: ${mangaId}) at ${DOMAIN}/reader/en/${chapterId}!`,
        );
    }

    return { id: chapterId, mangaId, pages };
}

/** "Most Viewed" carousel from the /jumbo/manga payload. */
export function parseMostViewedItems($: CheerioAPI): ProminentCarouselItem[] {
    const items: ProminentCarouselItem[] = [];
    for (const element of $("li", "div#recommend-novel-slider").toArray()) {
        const row = $(element);
        const image = row.find("img").first();
        const title = image.attr("alt") ?? "";
        const mangaId = lastPathSegment($("a", row).attr("href"));
        const subtitle = $("span.status", row).text().trim();
        if (!mangaId || !title) continue;
        items.push({
            type: "prominentCarouselItem",
            mangaId,
            imageUrl: resolveUrl(image.attr("data-src") ?? ""),
            title: decode(title),
            subtitle: `${decode(subtitle)} Stars`,
        });
    }
    return items;
}

/** "New" carousel from the /jumbo/manga payload. */
export function parseNewItems($: CheerioAPI): SimpleCarouselItem[] {
    const items: SimpleCarouselItem[] = [];
    for (const element of $("li", "div#updated-novel-slider").toArray()) {
        const row = $(element);
        const image = row.find("img").first();
        const title = $("h4.novel-title", row).text().trim();
        const mangaId = lastPathSegment($("a", row).attr("href"));
        if (!mangaId || !title) continue;
        items.push({
            type: "simpleCarouselItem",
            mangaId,
            imageUrl: resolveUrl(image.attr("data-src") ?? ""),
            title: decode(title),
        });
    }
    return items;
}

/** "Latest Updated" carousel from the /jumbo/manga payload. */
export function parseUpdatedItems($: CheerioAPI): SimpleCarouselItem[] {
    const items: SimpleCarouselItem[] = [];
    for (const element of $("li.novel-item", "ul.novel-list").toArray()) {
        const row = $(element);
        const image = row.find("img").first();
        const title = image.attr("alt") ?? "";
        const mangaId = lastPathSegment($("a", row).attr("href"));
        const subtitle = $("span", $("div.novel-stats", row)).first().text().replace("update", "").trim();
        if (!mangaId || !title) continue;
        items.push({
            type: "simpleCarouselItem",
            mangaId,
            imageUrl: resolveUrl(image.attr("data-src") ?? ""),
            title: decode(title),
            subtitle: `${decode(subtitle)} ago`,
        });
    }
    return items;
}

/** Raw browse/search list row before it is turned into a 0.9 result/discover item. */
type McReaderListItem = {
    mangaId: string;
    title: string;
    imageUrl: string;
    subtitle: string;
};

/** Shared parser for the browse/search result list (`li.novel-item` rows). */
function parseNovelItems($: CheerioAPI, dedupe: boolean): McReaderListItem[] {
    const items: McReaderListItem[] = [];
    const collectedIds: string[] = [];
    for (const element of $("li.novel-item", "ul.novel-list").toArray()) {
        const row = $(element);
        const image = row.find("img").first();
        const title = image.attr("alt") ?? "";
        const mangaId = lastPathSegment($("a", row).attr("href"));

        const chapterText = $("div.novel-stats > strong", row).text().trim();
        const chapNumMatch = chapterText.match(/(\d+\.?\d?)+/);
        const chapNum = chapNumMatch?.[1] ? Number(chapNumMatch[1]) : 0;
        const subtitle = chapNum ? `Chapter ${chapNum}` : "Chapter N/A";

        if (!mangaId || !title) continue;
        if (dedupe && collectedIds.includes(mangaId)) continue;

        items.push({
            mangaId,
            title: decode(title),
            imageUrl: resolveUrl(image.attr("data-src") ?? ""),
            subtitle: decode(subtitle),
        });
        if (dedupe) collectedIds.push(mangaId);
    }
    return items;
}

/** `/browse-comics/?results=<page>&filter=...` view-more rows (rendered as a simple carousel). */
export function parseViewMoreItems($: CheerioAPI): SimpleCarouselItem[] {
    return parseNovelItems($, true).map((item) => {
        const discoverItem: SimpleCarouselItem = { type: "simpleCarouselItem", ...item };
        return discoverItem;
    });
}

/** `/search/?search=...` rows. */
export function parseSearchItems($: CheerioAPI): SearchResultItem[] {
    return parseNovelItems($, false);
}

/**
 * Genre options for the advanced search form.
 *
 * NOTE: 0.8 used the label's `for` attribute for both id and display label. The 0.9 form shows the
 * human readable label, so the visible text is used as the title and the `for` value stays the id.
 */
export function parseGenres($: CheerioAPI): McReaderGenre[] {
    const genres: McReaderGenre[] = [];
    const seen = new Set<string>();
    for (const element of $(".genre-select-i > label").toArray()) {
        const label = $(element);
        const id = label.attr("for") ?? "";
        if (!id || seen.has(id)) continue;
        seen.add(id);
        genres.push({ id, title: label.text().trim() || id });
    }
    return genres;
}

/**
 * Whether the current results page is the last one.
 *
 * NOTE: like 0.8 this removes the pagination table while reading it, so call it after the items
 * have been parsed.
 */
export function isLastPage($: CheerioAPI): boolean {
    const pages = $(".mg-pagination-table").first().remove().text().trim().split(" / ");
    const currentPage = Number(pages[0]);
    const lastPage = Number(pages[1]);
    return currentPage >= lastPage;
}
