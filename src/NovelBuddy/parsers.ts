// NOTE: must stay the first import so atob exists before cheerio/entities evaluates.
import "./polyfills";
import * as cheerio from "cheerio";
import { ContentRating } from "@paperback/types";
import type {
    Chapter,
    ChapterDetails,
    DiscoverSectionItem,
    PagedResults,
    SearchResultItem,
    SourceManga,
    Tag,
    TagSection,
} from "@paperback/types";
import {
    FALLBACK_COVER,
    PAGE_SIZE,
    completedMetadata,
    isPlainRecord,
    pageMetadata,
    type NovelBuddyChapter,
    type NovelBuddyChaptersResponse,
    type NovelBuddyGenresResponse,
    type NovelBuddyOption,
    type NovelBuddySearchResponse,
    type NovelBuddyTitle,
    type NovelBuddyTrendingChapterItem,
    type NovelBuddyTrendingChaptersResponse,
    type NovelBuddyTrendingTitlesResponse,
} from "./models";
import { absoluteSiteUrl, normalizeMangaPath, titlePageUrl } from "./network";
import { toXhtmlDocument } from "./xhtml";

type FeatureInfoItem = { symbol: string; text: string };
type FeatureInfoItems = [FeatureInfoItem] | [FeatureInfoItem, FeatureInfoItem];

function str(value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
}

function num(value: unknown): number | undefined {
    if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
}

function list(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function keyOf(value: string): string {
    return value.trim().toLowerCase();
}

function displayStatus(value: unknown): string | undefined {
    const raw = str(value);
    if (raw === undefined) return undefined;
    const lower = raw.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function formatCount(value: number): string {
    return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function unitRating(score: number | undefined): number | undefined {
    if (score === undefined || score <= 0) return undefined;
    return Math.max(0, Math.min(1, score / 5));
}

function statValue(title: NovelBuddyTitle, ...keys: string[]): number | undefined {
    const stats: unknown = title.stats;
    if (!isPlainRecord(stats)) return undefined;
    for (const key of keys) {
        const value = num(stats[key]);
        if (value !== undefined) return value;
    }
    return undefined;
}

function chapterCount(title: NovelBuddyTitle): number | undefined {
    return statValue(title, "chapters_count", "chaptersCount") ?? num(title.chapters_count);
}

function subtitleFor(title: NovelBuddyTitle): string | undefined {
    const parts: string[] = [];
    const status = displayStatus(title.status);
    if (status !== undefined) parts.push(status);
    const count = chapterCount(title);
    if (count !== undefined && count > 0) {
        parts.push(formatCount(count) + (count === 1 ? " chapter" : " chapters"));
    }
    return parts.length > 0 ? parts.join(" \u2022 ") : undefined;
}

function contentRatingFor(title: NovelBuddyTitle): ContentRating {
    return title.isAdult === true || title.is_adult === true ? ContentRating.ADULT : ContentRating.MATURE;
}

function coverFor(title: NovelBuddyTitle): string {
    const raw = str(title.cover);
    if (raw === undefined) return FALLBACK_COVER;
    const absolute = absoluteSiteUrl(raw);
    return /^https?:\/\/[^\s]+$/i.test(absolute) ? absolute : FALLBACK_COVER;
}

function displayTitleFor(title: NovelBuddyTitle): string {
    return str(title.name) ?? str(title.altName) ?? str(title.alt_name) ?? "Untitled";
}

/** Turn a title record's URL/id/slug into the stable mangaId used everywhere else. */
export function mangaIdForTitle(title: NovelBuddyTitle): string | undefined {
    const rawUrl = str(title.url);
    if (rawUrl !== undefined) {
        const path = normalizeMangaPath(rawUrl);
        if (path !== "") return path;
    }
    const id = str(title.id);
    if (id === undefined) return undefined;
    const slug = str(title.slug);
    return slug === undefined ? "titles/" + id : "titles/" + id + "-" + slug;
}

/** Alternative titles: the detail page uses altNames, search uses alt_names/alt_name. */
export function collectSecondaryTitles(title: NovelBuddyTitle): string[] {
    const primary = str(title.name);
    const seen = new Set<string>();
    if (primary !== undefined) seen.add(keyOf(primary));
    const aliases: string[] = [];

    const add = (value: string | undefined): void => {
        if (value === undefined) return;
        const cleaned = value.trim();
        if (cleaned === "") return;
        const key = keyOf(cleaned);
        if (seen.has(key)) return;
        seen.add(key);
        aliases.push(cleaned);
    };

    const addFrom = (value: unknown): void => {
        if (typeof value === "string") {
            for (const part of value.split(",")) add(str(part));
        } else if (isPlainRecord(value)) {
            add(str(value["name"]) ?? str(value["title"]));
        }
    };

    for (const alias of list(title.altNames)) addFrom(alias);
    for (const alias of list(title.alt_names)) addFrom(alias);
    addFrom(title.altName);
    addFrom(title.alt_name);
    return aliases;
}

function uniqueNames(value: unknown): string[] {
    const names: string[] = [];
    const seen = new Set<string>();
    for (const entry of list(value)) {
        const name =
            typeof entry === "string"
                ? str(entry)
                : isPlainRecord(entry)
                  ? str(entry["name"])
                  : undefined;
        if (name === undefined) continue;
        const key = keyOf(name);
        if (seen.has(key)) continue;
        seen.add(key);
        names.push(name);
    }
    return names;
}

function htmlToText(value: unknown): string | undefined {
    const raw = str(value);
    if (raw === undefined) return undefined;
    const withBreaks = raw
        .replace(/<\s*br\s*\/?\s*>/gi, "\n")
        .replace(/<\/\s*p\s*>/gi, "\n\n")
        .replace(/<\/\s*div\s*>/gi, "\n");
    const $ = cheerio.load("<div id=\"__novelbuddy_text\">" + withBreaks + "</div>");
    const text = $("div#__novelbuddy_text").text();
    const lines = text
        .split(/\r?\n/)
        .map((line) => line.replace(/\s+/g, " ").trim())
        .filter((line) => line !== "");
    return lines.length > 0 ? lines.join("\n") : undefined;
}

function excerpt(value: unknown, maxLength: number): string | undefined {
    const plain = htmlToText(value);
    if (plain === undefined) return undefined;
    if (plain.length <= maxLength) return plain;
    return plain.slice(0, maxLength - 1).trimEnd() + "\u2026";
}

function featuredInfo(title: NovelBuddyTitle): FeatureInfoItems | undefined {
    const rating = num(title.rating);
    const chapters = chapterCount(title);
    const items: FeatureInfoItem[] = [];
    if (rating !== undefined && rating > 0) {
        items.push({ symbol: "\u2605", text: rating.toFixed(1) + " / 5" });
    }
    if (chapters !== undefined) {
        items.push({ symbol: "\u{1F4D6}", text: formatCount(chapters) + " chapters" });
    }
    const first = items[0];
    if (first === undefined) return undefined;
    const second = items[1];
    return second === undefined ? [first] : [first, second];
}

function buildTagSection(value: unknown, id: string, title: string): TagSection | undefined {
    const tags: Tag[] = [];
    const seen = new Set<string>();
    for (const entry of list(value)) {
        if (!isPlainRecord(entry)) continue;
        const name = str(entry["name"]);
        if (name === undefined) continue;
        const rawId = str(entry["slug"]) ?? str(entry["id"]) ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
        const cleanedId = rawId.replace(/^-+|-+$/g, "") || "tag";
        const key = keyOf(cleanedId);
        if (seen.has(key)) continue;
        seen.add(key);
        tags.push({ id: cleanedId, title: name });
    }
    return tags.length > 0 ? { id, title, tags } : undefined;
}

function dateFrom(value: unknown): Date | undefined {
    const raw = str(value);
    if (raw === undefined) return undefined;
    const parsed = new Date(raw);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function dayFrom(value: unknown): string | undefined {
    const parsed = dateFrom(value);
    return parsed === undefined ? undefined : parsed.toISOString().slice(0, 10);
}

function parseTitleRecord(value: unknown): NovelBuddyTitle | undefined {
    return isPlainRecord(value) ? (value as unknown as NovelBuddyTitle) : undefined;
}

function chapterCountFromTitle(title: NovelBuddyTitle): number | undefined {
    return chapterCount(title);
}

// --- Search -----------------------------------------------------------------

export function parseSearchResults(response: NovelBuddySearchResponse, page: number): PagedResults<SearchResultItem> {
    if (response.success === false) {
        throw new Error("NovelBuddy search failed: " + (response.message ?? "unknown error"));
    }
    const rows = list(response.data?.items);
    const items: SearchResultItem[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
        const title = parseTitleRecord(row);
        if (title === undefined) continue;
        const mangaId = mangaIdForTitle(title);
        if (mangaId === undefined || seen.has(mangaId)) continue;
        seen.add(mangaId);
        const subtitle = subtitleFor(title);
        items.push({
            mangaId,
            title: displayTitleFor(title),
            ...(subtitle !== undefined ? { subtitle } : {}),
            imageUrl: coverFor(title),
            contentRating: contentRatingFor(title),
        });
    }

    const pagination = response.data?.pagination;
    let hasNext: boolean;
    if (typeof pagination?.has_next === "boolean") {
        hasNext = pagination.has_next;
    } else if (typeof pagination?.total_pages === "number") {
        hasNext = page < pagination.total_pages;
    } else if (typeof pagination?.total === "number") {
        hasNext = page * PAGE_SIZE < pagination.total;
    } else {
        hasNext = rows.length >= PAGE_SIZE;
    }

    return { items, metadata: hasNext ? pageMetadata(page + 1) : completedMetadata() };
}

// --- Titles -----------------------------------------------------------------

/** Extract and parse the Next.js initialManga payload from a title page. */
export function parseMangaDetails(html: string, mangaId: string): SourceManga {
    const $ = cheerio.load(html);
    const raw = $("script#__NEXT_DATA__").first().text();
    if (raw.trim() === "") {
        throw new Error("NovelBuddy: the title page for " + mangaId + " did not include its page data.");
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw) as unknown;
    } catch {
        throw new Error("NovelBuddy: the title page for " + mangaId + " contained invalid page data.");
    }
    const props = isPlainRecord(parsed) ? parsed["props"] : undefined;
    const pageProps = isPlainRecord(props) ? props["pageProps"] : undefined;
    const initialManga = isPlainRecord(pageProps) ? pageProps["initialManga"] : undefined;
    const manga = parseTitleRecord(initialManga);
    if (manga === undefined) {
        throw new Error("NovelBuddy: the title page for " + mangaId + " did not include the title details.");
    }

    const name = str(manga.name) ?? str(manga.altName) ?? displayTitleFor(manga);
    const status = displayStatus(manga.status);
    const author = uniqueNames(manga.authors).join(", ");
    const artist = uniqueNames(manga.artists).join(", ");
    const genreSection = buildTagSection(manga.genres, "genres", "Genres");
    const tagSection = buildTagSection(manga.tags, "tags", "Tags");
    const tagGroups: TagSection[] = [];
    if (genreSection !== undefined) tagGroups.push(genreSection);
    if (tagSection !== undefined) tagGroups.push(tagSection);

    const typeName = isPlainRecord(manga.type) ? str(manga.type["name"]) : undefined;
    const chapters = chapterCount(manga);
    const views = statValue(manga, "views");
    const bookmarks = statValue(manga, "bookmarks_count", "bookmarksCount");
    const ratingCount = statValue(manga, "ratings_count", "ratingsCount");
    const siteRating = num(manga.rating);
    const updated = dayFrom(manga.updatedAt ?? manga.updated_at);

    const additionalInfo: Record<string, string> = {};
    if (typeName !== undefined) additionalInfo["Type"] = typeName;
    if (status !== undefined) additionalInfo["Status"] = status;
    if (chapters !== undefined) additionalInfo["Chapters"] = formatCount(chapters);
    if (views !== undefined) additionalInfo["Views"] = formatCount(views);
    if (bookmarks !== undefined) additionalInfo["Bookmarks"] = formatCount(bookmarks);
    if (siteRating !== undefined && siteRating > 0) {
        const votes = ratingCount !== undefined ? " (" + formatCount(ratingCount) + " ratings)" : "";
        additionalInfo["Rating"] = siteRating.toFixed(1) + " / 5" + votes;
    }
    if (updated !== undefined) additionalInfo["Last Updated"] = updated;

    const canonicalMangaId = mangaIdForTitle(manga) ?? mangaId;
    const secondaryTitles = collectSecondaryTitles(manga).filter((alias) => keyOf(alias) !== keyOf(name));

    return {
        mangaId,
        mangaInfo: {
            thumbnailUrl: coverFor(manga),
            synopsis: htmlToText(manga.summary) ?? "No synopsis is available for this title yet.",
            primaryTitle: name,
            secondaryTitles,
            contentRating: contentRatingFor(manga),
            contentType: "novel",
            status,
            ...(author !== "" ? { author } : {}),
            ...(artist !== "" ? { artist } : {}),
            rating: unitRating(siteRating),
            tagGroups,
            additionalInfo,
            shareUrl: titlePageUrl(canonicalMangaId),
        },
    };
}

export function parseTrendingTitleItems(
    response: NovelBuddyTrendingTitlesResponse,
    variant: "featured" | "simple",
): DiscoverSectionItem[] {
    if (response.success === false) {
        throw new Error("NovelBuddy trending titles failed: " + (response.message ?? "unknown error"));
    }
    const items: DiscoverSectionItem[] = [];
    const seen = new Set<string>();
    for (const row of list(response.data?.items)) {
        const title = parseTitleRecord(row);
        if (title === undefined) continue;
        const mangaId = mangaIdForTitle(title);
        if (mangaId === undefined || seen.has(mangaId)) continue;
        seen.add(mangaId);
        const name = displayTitleFor(title);
        if (variant === "featured") {
            const summary = excerpt(title.summary, 360);
            const infoItems = featuredInfo(title);
            items.push({
                type: "featuredCarouselItem",
                mangaId,
                imageUrl: coverFor(title),
                title: name,
                supertitle: displayStatus(title.status) ?? "Trending",
                ...(summary !== undefined ? { summary } : {}),
                ...(infoItems !== undefined ? { infoItems } : {}),
                contentRating: contentRatingFor(title),
            });
        } else {
            const subtitle = subtitleFor(title);
            items.push({
                type: "simpleCarouselItem",
                mangaId,
                imageUrl: coverFor(title),
                title: name,
                ...(subtitle !== undefined ? { subtitle } : {}),
                contentRating: contentRatingFor(title),
            });
        }
    }
    return items;
}

export function parseTrendingChapterItems(
    response: NovelBuddyTrendingChaptersResponse,
): DiscoverSectionItem[] {
    if (response.success === false) {
        throw new Error("NovelBuddy trending chapters failed: " + (response.message ?? "unknown error"));
    }
    const items: DiscoverSectionItem[] = [];
    const seen = new Set<string>();
    for (const row of list(response.data?.items)) {
        if (!isPlainRecord(row)) continue;
        const entry = row as unknown as NovelBuddyTrendingChapterItem;
        const titleRaw = entry.title;
        const title = isPlainRecord(titleRaw) ? (titleRaw as unknown as NovelBuddyTitle) : undefined;
        if (title === undefined) continue;
        const mangaId = mangaIdForTitle(title);
        if (mangaId === undefined) continue;

        const chapterRaw = entry.chapter;
        const chapter = isPlainRecord(chapterRaw) ? (chapterRaw as unknown as NovelBuddyChapter) : undefined;
        const chapterUrl = str(chapter?.url) ?? str(entry.url);
        if (chapterUrl === undefined) continue;
        const chapterId = normalizeMangaPath(chapterUrl);
        if (chapterId === "") continue;
        const key = mangaId + "\n" + chapterId;
        if (seen.has(key)) continue;
        seen.add(key);

        const number = num(chapter?.number);
        const chapterName =
            str(chapter?.name) ??
            (number === undefined ? undefined : "Chapter " + formatCount(number));
        if (chapterName === undefined) continue;

        items.push({
            type: "chapterUpdatesCarouselItem",
            mangaId,
            chapterId,
            imageUrl: coverFor(title),
            title: displayTitleFor(title),
            subtitle: chapterName,
            contentRating: contentRatingFor(title),
        });
    }
    return items;
}

// --- Genres -----------------------------------------------------------------

export function parseGenres(response: NovelBuddyGenresResponse): NovelBuddyOption[] {
    if (response.success === false) {
        throw new Error("NovelBuddy genres failed: " + (response.message ?? "unknown error"));
    }
    const options: NovelBuddyOption[] = [];
    const seen = new Set<string>();
    for (const row of list(response.data?.items)) {
        if (!isPlainRecord(row)) continue;
        const name = str(row["name"]);
        const slug = str(row["slug"])?.toLowerCase();
        if (name === undefined || slug === undefined) continue;
        if (!/^[a-z0-9][a-z0-9_-]*$/.test(slug) || seen.has(slug)) continue;
        seen.add(slug);
        options.push({ id: slug, title: name });
    }
    options.sort((left, right) => {
        const a = left.title.toLowerCase();
        const b = right.title.toLowerCase();
        return a < b ? -1 : a > b ? 1 : 0;
    });
    return options;
}

// --- Chapters ---------------------------------------------------------------

function numberFromText(value: string | undefined): number | undefined {
    if (value === undefined) return undefined;
    const match = /(?:chapter|ch\.?)\s*#?\s*(\d+(?:[.-]\d+)?)/i.exec(value);
    if (match?.[1] === undefined) return undefined;
    const parsed = Number(match[1].replace("-", "."));
    return Number.isFinite(parsed) ? parsed : undefined;
}

function chapterIdFor(row: NovelBuddyChapter, mangaId: string): string | undefined {
    const fromUrl = str(row.url);
    if (fromUrl !== undefined) {
        const path = normalizeMangaPath(fromUrl);
        if (path !== "") return path;
    }
    const id = str(row.id);
    if (id === undefined) return undefined;
    const slug = str(row.slug);
    return normalizeMangaPath(mangaId) + "/" + id + (slug === undefined ? "" : "-" + slug);
}

/** The API lists chapters newest-first; sort explicitly and give newest the highest sortingIndex. */
export function parseChapters(response: NovelBuddyChaptersResponse, sourceManga: SourceManga): Chapter[] {
    if (response.success === false) {
        throw new Error("NovelBuddy chapters failed: " + (response.message ?? "unknown error"));
    }
    const rows = list(response.data?.chapters);
    const entries: Array<{ chapter: Chapter; order: number }> = [];
    const seen = new Set<string>();
    let order = 0;
    for (const row of rows) {
        if (!isPlainRecord(row)) continue;
        const chapter = row as unknown as NovelBuddyChapter;
        const chapterId = chapterIdFor(chapter, sourceManga.mangaId);
        if (chapterId === undefined || seen.has(chapterId)) continue;
        const name = str(chapter.name);
        const chapNum = num(chapter.number) ?? numberFromText(name) ?? numberFromText(str(chapter.slug));
        if (chapNum === undefined) continue;
        seen.add(chapterId);

        const publishDate = dateFrom(chapter.updated_at ?? chapter.updatedAt);
        entries.push({
            chapter: {
                chapterId,
                sourceManga,
                langCode: "en",
                chapNum,
                title: name ?? "Chapter " + formatCount(chapNum),
                ...(publishDate !== undefined ? { publishDate } : {}),
            },
            order: order++,
        });
    }
    if (entries.length === 0) {
        throw new Error("NovelBuddy returned no readable chapters for " + sourceManga.mangaId + ".");
    }

    entries.sort((left, right) => right.chapter.chapNum - left.chapter.chapNum || left.order - right.order);
    const total = entries.length;
    return entries.map((entry, index) => ({ ...entry.chapter, sortingIndex: total - index }));
}

/** The reader body is server-rendered inside div.novel-tts-content; return safe XHTML. */
export function parseChapterDetails(html: string, chapterId: string, mangaId: string): ChapterDetails {
    const $ = cheerio.load(html);
    const content = $("div.novel-tts-content").first();
    if (content.length === 0) {
        throw new Error("NovelBuddy: the reader for " + chapterId + " did not include the chapter body.");
    }
    const fragment = content.html();
    if (fragment === null || content.text().trim() === "") {
        throw new Error("NovelBuddy: the chapter body for " + chapterId + " is empty.");
    }
    return { type: "html", id: chapterId, mangaId, html: toXhtmlDocument(fragment) };
}
