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
import {
    DOMAIN,
    type McReaderBrowseData,
    type McReaderFilterOption,
    type McReaderFilterOptions,
} from "./models";
import { loadHtml } from "./network";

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

/** Card rating label ("4.6/5"), or "" when the card shows none. */
function ratingLabel(rating: number | undefined): string {
    if (rating === undefined || !Number.isFinite(rating) || rating <= 0) return "";
    return `${rating.toFixed(1)}/5`;
}

/**
 * Site ratings are published out of 5 ("4.6/5"), but Paperback 0.9 renders
 * `MangaInfo.rating` as a percentage, so the model value must be a 0..1 fraction.
 */
function toUnitRating(rating: number | undefined): number | undefined {
  if (rating === undefined || !Number.isFinite(rating) || rating <= 0) return undefined;
  return Math.max(0, Math.min(1, rating / 5));
}

/**
 * Star rating on a listing card, or undefined when the card carries none.
 *
 * The browse/search rows and the older sliders put the number in `span.status` next to a star
 * icon; the latest-updates rows reuse `span.status` for the non-numeric "Hot" badge and keep the
 * rating in `span.score`.
 */
function parseCardRating($: CheerioAPI, row: ReturnType<CheerioAPI>): number | undefined {
    for (const selector of ["span.score", "span.status"]) {
        const node = $(selector, row).first();
        if (node.length === 0) continue;
        const match = /(\d+(?:\.\d+)?)/.exec(node.text());
        if (match?.[1] === undefined) continue;
        const rating = Number.parseFloat(match[1]);
        if (Number.isFinite(rating) && rating > 0 && rating <= 5) return rating;
    }
    return undefined;
}

/** Card subtitle with the site rating appended ("Chapter 12 • 4.6/5"). */
function withRating(subtitle: string, rating: number | undefined): string {
    const label = ratingLabel(rating);
    if (label === "") return subtitle;
    return subtitle === "" ? label : `${subtitle} • ${label}`;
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

    // The widget renders "<strong>4.1 (240)</strong>"; the sibling meta ratingValue is a static
    // placeholder, so read the visible number instead.
    let rating: number | undefined;
    const ratingMatch = /(\d+(?:\.\d+)?)/.exec($("div.rating-star > strong").first().text());
    if (ratingMatch?.[1] !== undefined) {
        const value = Number.parseFloat(ratingMatch[1]);
        if (Number.isFinite(value) && value > 0) rating = value;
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
            rating: toUnitRating(rating),
            additionalInfo: rating !== undefined ? { Rating: `${rating.toFixed(1)} / 5` } : undefined,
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
        const label = ratingLabel(parseCardRating($, row));
        if (!mangaId || !title) continue;
        items.push({
            type: "prominentCarouselItem",
            mangaId,
            imageUrl: resolveUrl(image.attr("data-src") ?? ""),
            title: decode(title),
            ...(label !== "" ? { subtitle: label } : {}),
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
        const label = ratingLabel(parseCardRating($, row));
        if (!mangaId || !title) continue;
        items.push({
            type: "simpleCarouselItem",
            mangaId,
            imageUrl: resolveUrl(image.attr("data-src") ?? ""),
            title: decode(title),
            ...(label !== "" ? { subtitle: label } : {}),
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
            subtitle: withRating(`${decode(subtitle)} ago`, parseCardRating($, row)),
        });
    }
    return items;
}

/** One page of the redesigned browse/search grid. */
export type McReaderBrowsePage = {
    items: SearchResultItem[];
    page: number;
    numPages: number;
};

/** Star rating of a `comic-card` (rendered as "⭐ 3.8"), or undefined when absent. */
function parseComicCardRating($: CheerioAPI, card: ReturnType<CheerioAPI>): number | undefined {
    const text = $(".comic-card__stat--rating", card).first().text().trim();
    const match = /(\d+(?:\.\d+)?)/.exec(text);
    if (match?.[1] === undefined) return undefined;
    const rating = Number.parseFloat(match[1]);
    if (!Number.isFinite(rating) || rating <= 0 || rating > 5) return undefined;
    return rating;
}

/** `article.comic-card` rows inside the JSON endpoint's `results_html`. */
function parseComicCards($: CheerioAPI): SearchResultItem[] {
    const items: SearchResultItem[] = [];
    const collectedIds = new Set<string>();
    for (const element of $("article.comic-card").toArray()) {
        const card = $(element);
        const titleAnchor = $("h3.comic-card__title a", card).first();
        const href = titleAnchor.attr("href") ?? $("a", card).first().attr("href");
        const mangaId = lastPathSegment(href);
        const image = $("img", card).first();
        const title = titleAnchor.text().trim() || image.attr("alt")?.trim() || "";
        if (!mangaId || title === "" || collectedIds.has(mangaId)) continue;
        collectedIds.add(mangaId);
        const label = ratingLabel(parseComicCardRating($, card));
        items.push({
            mangaId,
            title: decode(title),
            imageUrl: resolveUrl(image.attr("src") ?? image.attr("data-src") ?? ""),
            ...(label !== "" ? { subtitle: label } : {}),
        });
    }
    return items;
}

/** Parse a `/browse-comics/data/` payload (cards + pagination) into a result page. */
export function parseBrowseData(data: McReaderBrowseData): McReaderBrowsePage {
    const $ = loadHtml(typeof data.results_html === "string" ? data.results_html : "");
    const page = typeof data.page === "number" && Number.isFinite(data.page) ? data.page : 1;
    const numPages =
        typeof data.num_pages === "number" && Number.isFinite(data.num_pages) ? data.num_pages : 1;
    return { items: parseComicCards($), page, numPages };
}

/** Read one `select option` list (the site's status / type filters). */
function parseOptionList($: CheerioAPI, selector: string): McReaderFilterOption[] {
    const options: McReaderFilterOption[] = [];
    const seen = new Set<string>();
    for (const element of $(selector).toArray()) {
        const node = $(element);
        const id = (node.attr("value") ?? "").trim();
        const title = node.text().trim();
        if (id === "" || seen.has(id)) continue;
        seen.add(id);
        options.push({ id, title: title === "" ? id : title });
    }
    return options;
}

/**
 * Filter options for the advanced search form.
 *
 * NOTE: the live browse page renders genres as `button.chip[data-group='include_genres']` with the
 * slug in `data-value` (spaces replaced by underscores); the older `.genre-select-i > label` markup
 * (0.8) is still parsed as a fallback. Status and type come from the two `select`s, so the form
 * shows whatever the site currently accepts.
 */
export function parseFilterOptions($: CheerioAPI): McReaderFilterOptions {
    const genres: McReaderFilterOption[] = [];
    const seen = new Set<string>();

    const pushGenre = (rawValue: string, rawTitle: string) => {
        const value = rawValue.trim();
        const id = value.replaceAll(" ", "_").toLowerCase();
        if (id === "" || seen.has(id)) return;
        seen.add(id);
        genres.push({ id, title: rawTitle.trim() || value });
    };

    for (const element of $("button.chip[data-group='include_genres']").toArray()) {
        const node = $(element);
        pushGenre(node.attr("data-value") ?? "", node.text());
    }
    for (const element of $(".genre-select-i > label").toArray()) {
        const node = $(element);
        pushGenre(node.attr("for") ?? "", node.text());
    }

    return {
        genres,
        statuses: parseOptionList($, "select#bf-status option"),
        types: parseOptionList($, "select#bf-type option"),
    };
}


