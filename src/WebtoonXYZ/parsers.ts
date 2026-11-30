// NOTE: must stay the first import so atob exists before cheerio/entities is evaluated.
import "./polyfills";
import { ContentRating } from "@paperback/types";
import type { Chapter, ChapterDetails, SourceManga, Tag } from "@paperback/types";
import type { CheerioAPI } from "cheerio";
import {
    DOMAIN,
    LANGUAGE,
    type Genre,
    type MangaPath,
    type RawArchiveItem,
    type RawSearchItem,
} from "./models";

/**
 * Pure HTML parsing for the stock Madara markup (ported from .recon/madara-0.8-parser.js).
 *
 * Only Application.decodeHTMLEntities is used here (the 0.8 decode helper); no networking.
 */

/** The tiny slice of cheerio an image element needs. */
type Attributable = {
    attr(name: string): string | undefined;
};

const YEAR_MS = 31_556_952_000;
const MONTH_MS = 2_592_000_000;
const WEEK_MS = 604_800_000;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const SECOND_MS = 1_000;

/** A Cheerio selection (the return type of `$("...", context)`). */
type CheerioSelection = ReturnType<CheerioAPI>;

/** "4.6/5", or "" when the card shows no usable rating. */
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

/** Append the rating to a card subtitle; the base text stays exactly as it was. */
function subtitleWithRating(base: string, rating: number | undefined): string {
    const text = base.trim();
    const label = ratingLabel(rating);
    if (label === "") return text;
    return text === "" ? label : `${text} \u2022 ${label}`;
}

/** Rating shown in a Madara card (`div.meta-item.rating span.score`, e.g. "4.1"), or undefined. */
function parseCardRating(card: CheerioSelection): number | undefined {
    const raw = card.find("div.meta-item.rating span.score").first().text().trim();
    const value = Number.parseFloat(raw);
    return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** 0.8 decode(): HTML entity decode through the 0.9 runtime. */
export function decodeHtml(text: string): string {
    return Application.decodeHTMLEntities(text);
}

/** Last path segment of a href, with 0.8's trailing-slash stripping. */
export function lastPathSegment(href: string | undefined): string {
    const trimmed = (href ?? "").trim();
    if (trimmed === "") return "";
    return trimmed.replace(/\/$/, "").split("/").pop() ?? "";
}

/** Segment before the last one, i.e. the /read/ path of a manga href. */
export function pathSegmentBeforeLast(href: string | undefined): string {
    const trimmed = (href ?? "").trim().replace(/\/$/, "");
    if (trimmed === "") return "";
    const segments = trimmed.split("/");
    const index = segments.length - 2;
    return index >= 0 ? (segments[index] ?? "") : "";
}

/** Safe decodeURI: a malformed % sequence must not break a whole chapter. */
export function safeDecodeUri(value: string): string {
    try {
        return decodeURI(value);
    } catch {
        return value;
    }
}

/** Safe encodeURI for page URLs (0.8 wrapped pages in encodeURI). */
export function safeEncodeUri(value: string): string {
    try {
        return encodeURI(value);
    } catch {
        return value;
    }
}

/**
 * 0.8 getImageSrc(): data-src > data-lazy-src > srcset > src > data-cfsrc, then normalise the URL
 * (trim the whitespace-padded data-src, resolve relative/protocol-relative URLs, force https,
 * decode entities and percent escapes).
 *
 * NOTE: the 0.8 HQ-thumbnail setting no longer exists in 0.9, so thumbnail size suffixes are kept
 * exactly as the site serves them (0.8's default behaviour).
 */
export function getImageSrc(element: Attributable): string {
    const attributes = ["data-src", "data-lazy-src", "srcset", "src", "data-cfsrc"];
    let raw = "";
    for (const attribute of attributes) {
        const value = element.attr(attribute);
        if (value === undefined || value.trim() === "") continue;
        raw = attribute === "srcset" ? (value.trim().split(" ")[0] ?? "") : value;
        break;
    }
    return normalizeImageUrl(raw);
}

/** Normalise a single image URL the way 0.8's getImageSrc did. */
export function normalizeImageUrl(raw: string): string {
    let image = raw.trim().replace(/(\s{2,})/g, "");
    if (image === "") return "";
    if (image.startsWith("//")) image = "https:" + image;
    else if (image.startsWith("/")) image = DOMAIN + image;
    image = image
        .replace(/http:\/\/\//g, "http://")
        .replace(/https:\/\/\//g, "https://")
        .replace(/http:\/\//g, "https://");
    image = decodeHtml(image);
    return safeDecodeUri(image);
}

/**
 * 0.8 parseDate(): relative WordPress/Madara dates ("2 hours ago", "Yesterday") and absolute
 * dates ("5 Sep 2025") both become a Date.
 */
export function parseChapterDate(raw: string | undefined): Date | undefined {
    const trimmed = (raw ?? "").trim();
    if (trimmed === "") return undefined;

    const date = trimmed.toUpperCase();
    const numberMatch = /\d+/.exec(date);
    const number = numberMatch ? Number(numberMatch[0]) : 0;
    let time: Date;

    if (date.includes("LESS THAN AN HOUR") || date.includes("JUST NOW")) {
        time = new Date();
    } else if (date.includes("YEAR")) {
        time = new Date(Date.now() - number * YEAR_MS);
    } else if (date.includes("MONTH")) {
        time = new Date(Date.now() - number * MONTH_MS);
    } else if (date.includes("WEEK")) {
        time = new Date(Date.now() - number * WEEK_MS);
    } else if (date.includes("YESTERDAY")) {
        time = new Date(Date.now() - DAY_MS);
    } else if (date.includes("DAY")) {
        time = new Date(Date.now() - number * DAY_MS);
    } else if (date.includes("HOUR")) {
        time = new Date(Date.now() - number * HOUR_MS);
    } else if (date.includes("MINUTE")) {
        time = new Date(Date.now() - number * MINUTE_MS);
    } else if (date.includes("SECOND")) {
        time = new Date(Date.now() - number * SECOND_MS);
    } else {
        time = new Date(date);
        if (Number.isNaN(time.getTime())) time = new Date(trimmed);
    }

    return Number.isNaN(time.getTime()) ? undefined : time;
}

/** 0.8 chapter number regex on the chapter id ("chapter-75" -> 75, "chapter-75-2" -> 75.2). */
export function parseChapterNumber(chapterId: string): number {
    const match = /(?:chapter|ch.*?)(\d+\.?\d*(?:[-_]\d+)?)|(\d+\.?\d*(?:[-_]\d+)?)$/.exec(chapterId);
    const raw = match?.[1] ?? match?.[2] ?? "";
    const value = Number.parseFloat(raw.replace(/[-_]/g, "."));
    return Number.isFinite(value) ? value : 0;
}

/** Resolve the canonical /read/<slug>/ path of a page (0.8 convertPostIdToSlug used og:url). */
export function parseCanonicalPath($: CheerioAPI): MangaPath | undefined {
    const candidates = [
        $('meta[property="og:url"]').first().attr("content"),
        $('link[rel="canonical"]').first().attr("href"),
    ];
    for (const candidate of candidates) {
        if (candidate === undefined || !candidate.includes(DOMAIN)) continue;
        const trimmed = candidate.trim().replace(/\/$/, "");
        const segments = trimmed.split("/");
        const slug = segments.pop() ?? "";
        const path = segments.pop() ?? "";
        if (slug !== "" && path !== "") return { path, slug };
    }
    return undefined;
}

/** Numeric post id from a detail page: shortlink -> bookmark button -> inline manga_id script. */
export function parsePostId($: CheerioAPI): string | undefined {
    const shortlink = $('link[rel="shortlink"]').attr("href") ?? "";
    const shortlinkMatch = /[?&]p=(\d+)/.exec(shortlink);
    if (shortlinkMatch?.[1] !== undefined) return shortlinkMatch[1];

    const bookmarkPostId = $("a.wp-manga-action-button").attr("data-post")?.trim() ?? "";
    if (/^\d+$/.test(bookmarkPostId)) return bookmarkPostId;

    const pageHtml = $.root().html() ?? "";
    const inlineMatch = /manga_id\D{0,10}(\d+)/.exec(pageHtml);
    if (inlineMatch?.[1] !== undefined) return inlineMatch[1];

    return undefined;
}

/** Shared 0.8 author/artist cleanup. */
function cleanContributor(text: string): string {
    return decodeHtml(text)
        .replace(/Updating/gi, "")
        .replace(/\s+/g, " ")
        .trim();
}

/** 0.8 status logic: the last post-content_item is the Status row. */
function parseStatus($: CheerioAPI): string {
    const parsedStatus = $("div.post-content_item").last().find("div.summary-content").text().trim().toUpperCase();
    switch (parsedStatus) {
        case "COMPLETED":
            return "Completed";
        default:
            return "Ongoing";
    }
}

/** 0.8 genre parsing: div.genres-content a, id = fourth href segment. */
function parseGenreTags($: CheerioAPI): Tag[] {
    const tags: Tag[] = [];
    for (const element of $("div.genres-content a").toArray()) {
        const anchor = $(element);
        const title = decodeHtml(anchor.text().trim());
        const href = anchor.attr("href") ?? "";
        const id = href.replace(/\/$/, "").split("/")[4] ?? title;
        if (title === "" || id === "") continue;
        tags.push({ id, title });
    }
    return tags;
}

/** Alternative post-content item: "Turning it Around / 관계역전" -> secondary titles. */
function parseAlternativeTitles($: CheerioAPI, primaryTitle: string): string[] {
    for (const element of $("div.post-content_item").toArray()) {
        const item = $(element);
        const heading = item.find("div.summary-heading").text().trim().toLowerCase();
        if (!heading.includes("alternative")) continue;
        const value = item.find("div.summary-content").text().trim();
        return value
            .split("/")
            .map((title) => decodeHtml(title.trim()))
            .filter((title) => title !== "" && title !== primaryTitle);
    }
    return [];
}

/** Rating row ("4.6 / 5") for MangaInfo.rating. */
function parseRating($: CheerioAPI): number | undefined {
    for (const element of $("div.post-content_item").toArray()) {
        const item = $(element);
        const heading = item.find("div.summary-heading").text().trim().toLowerCase();
        if (!heading.includes("rating")) continue;
        const match = /(\d+(?:\.\d+)?)\s*\/\s*5/.exec(item.find("div.summary-content").text());
        if (match?.[1] === undefined) return undefined;
        const rating = Number(match[1]);
        return Number.isFinite(rating) ? rating : undefined;
    }
    return undefined;
}

/** Type / Release / Rating rows shown in MangaInfo.additionalInfo. */
function parseAdditionalInfo($: CheerioAPI, rating?: number): Record<string, string> | undefined {
    const additionalInfo: Record<string, string> = {};
    for (const element of $("div.post-content_item").toArray()) {
        const item = $(element);
        const heading = item.find("div.summary-heading").text().trim().toLowerCase();
        const value = decodeHtml(item.find("div.summary-content").text().trim());
        if (value === "") continue;
        if (heading.includes("type")) additionalInfo["Type"] = value;
        else if (heading.includes("release")) additionalInfo["Release"] = value;
    }
    if (rating !== undefined && Number.isFinite(rating)) additionalInfo["Rating"] = `${rating.toFixed(1)} / 5`;
    return Object.keys(additionalInfo).length > 0 ? additionalInfo : undefined;
}

/** /read/<slug>/ detail page -> SourceManga (0.8 parseMangaDetails). */
export function parseMangaDetails($: CheerioAPI, mangaId: string): SourceManga {
    const title = decodeHtml($("div.post-title h1, div#manga-title h1").children().remove().end().text().trim());
    if (title === "") {
        throw new Error(
            "Failed to parse the title for mangaId: " + mangaId + ". The page may be a Cloudflare challenge or the title was removed (" + DOMAIN + "/?p=" + mangaId + ").",
        );
    }

    const author = cleanContributor($("div.author-content").first().text());
    const artist = cleanContributor($("div.artist-content").first().text());
    const synopsis = decodeHtml(
        $("div.description-summary, div.summary-container, div.manga-excerpt").first().text().replace("Show more", ""),
    ).trim();
    const thumbnailUrl = getImageSrc($("div.summary_image img").first());
    const tags = parseGenreTags($);
    const rating = parseRating($);
    const additionalInfo = parseAdditionalInfo($, rating);

    return {
        mangaId,
        mangaInfo: {
            primaryTitle: title,
            secondaryTitles: parseAlternativeTitles($, title),
            thumbnailUrl,
            synopsis: synopsis !== "" ? synopsis : "No description available.",
            author,
            artist,
            status: parseStatus($),
            contentRating: ContentRating.ADULT,
            rating: toUnitRating(rating),
            additionalInfo,
            tagGroups: [{ id: "genres", title: "Genres", tags }],
            isWebtoon: true,
            shareUrl: DOMAIN + "/?p=" + encodeURIComponent(mangaId),
        },
    };
}

/**
 * li.wp-manga-chapter rows -> Chapter[] newest-first (0.8 parseChapterList).
 * Works on both the POST /read/<slug>/ajax/chapters fragment and the server-rendered detail page.
 */
export function parseChapters($: CheerioAPI, sourceManga: SourceManga): Chapter[] {
    const chapters: Chapter[] = [];
    for (const element of $("li.wp-manga-chapter").toArray()) {
        const row = $(element);
        const anchor = row.find("a").first();
        const chapterId = lastPathSegment(anchor.attr("href"));
        const chapterTitle = decodeHtml(anchor.text().trim());

        if (chapterId === "" || chapterId === "#") {
            console.log("Could not parse out ID when getting chapters for mangaId: " + sourceManga.mangaId);
            continue;
        }

        const chapNum = parseChapterNumber(chapterId);
        let publishDate: Date | undefined;
        const dateTitle = row.find("span.chapter-release-date > a, span.chapter-release-date > span.c-new-tag > a").attr("title");
        if (dateTitle !== undefined) {
            publishDate = parseChapterDate(dateTitle);
        } else {
            publishDate = parseChapterDate(row.find("span.chapter-release-date > i").first().text());
        }

        chapters.push({
            chapterId,
            sourceManga,
            langCode: LANGUAGE,
            chapNum,
            title: chapterTitle !== "" ? chapterTitle : "Chapter " + chapNum,
            publishDate,
            sortingIndex: 0,
        });
    }

    if (chapters.length === 0) {
        throw new Error("Couldn't find any chapters for mangaId: " + sourceManga.mangaId + ". The chapter list page may be a Cloudflare challenge.");
    }

    // NOTE: the site renders chapters newest-first; 0.9 requires it explicitly, so sort descending
    // and give the newest chapter the highest sortingIndex (0.8's chapter-count offset).
    chapters.sort((left, right) => right.chapNum - left.chapNum);
    return chapters.map((chapter, index) => ({ ...chapter, sortingIndex: chapters.length - index }));
}

/** div.page-break > img -> page image URLs, in reading order (0.8 parseChapterDetails). */
export function parseChapterDetails($: CheerioAPI, mangaId: string, chapterId: string): ChapterDetails {
    const pages: string[] = [];
    for (const element of $("div.page-break > img").toArray()) {
        const page = getImageSrc($(element));
        if (page === "") {
            console.log("Could not parse a page for mangaId:" + mangaId + " chapterId:" + chapterId);
            continue;
        }
        pages.push(safeEncodeUri(page));
    }

    if (pages.length === 0) {
        throw new Error(
            "Couldn't find any pages for mangaId: " + mangaId + " chapterId: " + chapterId + ". The chapter page may be a Cloudflare challenge or the chapter was removed.",
        );
    }

    return { id: chapterId, mangaId, pages };
}

/** Search result cards (div.c-tabs-item__content) -> raw items. */
export function parseSearchItems($: CheerioAPI): RawSearchItem[] {
    const items: RawSearchItem[] = [];
    for (const element of $("div.c-tabs-item__content").toArray()) {
        const card = $(element);
        const firstAnchor = card.find("a").first();
        const href = firstAnchor.attr("href");
        const slug = lastPathSegment(href);
        const path = pathSegmentBeforeLast(href);
        if (slug === "" || path === "") {
            console.log("Unable to parse slug (" + slug + ") or path (" + path + ") from a search result on " + DOMAIN);
            continue;
        }

        const titleAttr = decodeHtml(firstAnchor.attr("title")?.trim() ?? "");
        const titleText = decodeHtml(card.find("div.post-title a").last().text().trim());
        const title = titleAttr !== "" ? titleAttr : titleText;
        if (title === "") continue;

        const chapterLabel = decodeHtml(card.find("span.font-meta.chapter").first().text().trim());
        const subtitle = subtitleWithRating(chapterLabel, parseCardRating(card));
        items.push({
            slug,
            path,
            title,
            imageUrl: getImageSrc(card.find("img").first()),
            ...(subtitle !== "" ? { subtitle } : {}),
        });
    }
    return items;
}

/** Home / genre archive / madara_load_more cards (div.page-item-detail) -> raw items. */
export function parseArchiveItems($: CheerioAPI): RawArchiveItem[] {
    const items: RawArchiveItem[] = [];
    const seen = new Set<string>();
    for (const element of $("div.page-item-detail").toArray()) {
        const card = $(element);
        const titleAnchor = card.find("h3.h5 a").last();
        const href = titleAnchor.attr("href") ?? card.find("a").first().attr("href");
        const title = decodeHtml(titleAnchor.text().trim());
        if (title === "") continue;

        const slug = lastPathSegment(href);
        const path = pathSegmentBeforeLast(href);
        const postIdRaw = card.find("[data-post-id]").first().attr("data-post-id") ?? card.attr("data-post-id");
        const postId = postIdRaw !== undefined && /^\d+$/.test(postIdRaw.trim()) ? postIdRaw.trim() : undefined;
        const chapterLabel = decodeHtml(card.find("span.font-meta.chapter").first().text().trim());
        const subtitle = subtitleWithRating(chapterLabel, parseCardRating(card));
        const imageUrl = getImageSrc(card.find("img").first());
        if (postId === undefined && slug === "") continue;
        if (postId !== undefined && seen.has(postId)) continue;
        if (postId !== undefined) seen.add(postId);

        items.push({
            ...(postId !== undefined ? { postId } : {}),
            slug,
            path,
            title,
            imageUrl,
            ...(subtitle !== "" ? { subtitle } : {}),
        });
    }
    return items;
}

/**
 * Advanced-search genre options: .checkbox-group labels (the /?s=..&post_type=wp-manga form) and,
 * as a fallback, the second menu's genre links (0.8 parseTags behaviour).
 */
export function parseGenres($: CheerioAPI): Genre[] {
    const genres: Genre[] = [];
    const seen = new Set<string>();

    for (const element of $(".checkbox-group div label").toArray()) {
        const label = $(element);
        const id = (label.attr("for") ?? "").trim();
        const title = decodeHtml(label.text().trim());
        if (id === "" || title === "" || seen.has(id)) continue;
        seen.add(id);
        genres.push({ id, title });
    }
    if (genres.length > 0) return genres;

    for (const element of $(".second-menu .menu-item-object-wp-manga-genre a").toArray()) {
        const anchor = $(element);
        const id = lastPathSegment(anchor.attr("href"));
        const title = decodeHtml(anchor.text().trim());
        if (id === "" || title === "" || seen.has(id)) continue;
        seen.add(id);
        genres.push({ id, title });
    }
    return genres;
}

/** Whether the archive/search page offers an "Older Posts" link (i.e. another page exists). */
export function hasNextPage($: CheerioAPI): boolean {
    return $("div.nav-links .nav-previous a[href], div.nav-links a.next[href], a.next.page-numbers[href]").length > 0;
}
