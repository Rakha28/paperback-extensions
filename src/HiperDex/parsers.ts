/**
 * Pure parsing for the HiperDex extension.
 *
 * Takes the tRPC payload objects described in `.recon/API-CONTRACT.md` and turns
 * them into the Paperback 0.9 models. Nothing here performs HTTP requests; the
 * only Application dependency is the HTML-entity decoder (same as Mangahub).
 */

import { ContentRating } from "@paperback/types";
import type {
  Chapter,
  DiscoverSectionItem,
  SearchResultItem,
  SourceManga,
  Tag,
} from "@paperback/types";
import {
  CONTENT_RATING_MAP,
  DOMAIN,
  FALLBACK_COVER_URL,
  STATUS_LABELS,
  type ApiChapter,
  type ApiGenre,
  type ApiLatestItem,
  type ApiNamedList,
  type ApiPage,
  type ApiSeries,
  type ApiTrendingItem,
  type HiperDexSearchMetadata,
  type HiperDexSearchPagingMetadata,
  type HiperDexSectionMetadata,
} from "./models";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Site ratings are published out of 5 ("4.6/5"), but Paperback 0.9 renders
 * `MangaInfo.rating` as a percentage, so the model value must be a 0..1 fraction.
 */
function toUnitRating(score: number | null | undefined): number | undefined {
  if (typeof score !== "number" || !Number.isFinite(score) || score <= 0) return undefined;
  return Math.max(0, Math.min(1, score / 5));
}

/** 0.8 shipped html-entities; 0.9 exposes the same decoder on Application. */
function decodeText(value: unknown): string {
  return typeof value === "string" ? Application.decodeHTMLEntities(value) : "";
}

// --- URL helpers. ---

function toAbsoluteUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const url = value.trim();
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("//")) return `https:${url}`;
  if (url.startsWith("/")) return `${DOMAIN}${url}`;
  return `${DOMAIN}/${url}`;
}

/**
 * Cover images are always passed straight to <img>. The API returns absolute
 * https URLs, but a relative path is glued onto the domain instead of being sent
 * broken; anything unusable falls back to a real absolute URL because an empty
 * imageUrl fails the 0.9 bridge.
 */
export function resolveCoverUrl(value: unknown): string {
  const url = toAbsoluteUrl(value);
  if (/^https?:\/\/[^\s]+$/i.test(url)) return url;
  return FALLBACK_COVER_URL;
}

/** Page images are only ever rendered, never required: skip unusable values. */
export function resolvePageUrl(value: unknown): string {
  const url = toAbsoluteUrl(value);
  return /^https?:\/\/[^\s]+$/i.test(url) ? url : "";
}

// --- Field normalisation. ---

/** Flatten the permissive authors/artists/genres shapes into names. */
function normaliseNames(raw: ApiNamedList | undefined): string[] {
  const names: string[] = [];
  for (const entry of raw ?? []) {
    const name =
      typeof entry === "string"
        ? decodeText(entry).trim()
        : isRecord(entry) && typeof entry["name"] === "string"
          ? decodeText(entry["name"]).trim()
          : "";
    if (!name) continue;
    if (names.includes(name)) continue;
    names.push(name);
  }
  return names;
}

/** Genre names become tag ids, and an id may not contain spaces ("Age Gap"). */
export function genreSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "unknown";
}

/**
 * The detail route documents `alternativeTitles` as string[] but the live site
 * has shipped a JSON-encoded string and object rows. A non-string that crosses
 * the bridge fails the whole title, so everything is normalised here.
 */
export function normaliseTitleList(raw: ApiSeries["alternativeTitles"]): string[] {
  let values: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      values = JSON.parse(trimmed);
    } catch {
      return [decodeText(trimmed).trim()].filter(Boolean);
    }
  }
  if (!Array.isArray(values)) return [];

  const titles: string[] = [];
  for (const value of values) {
    const title =
      typeof value === "string"
        ? decodeText(value).trim()
        : isRecord(value) && typeof value["name"] === "string"
          ? decodeText(value["name"]).trim()
          : "";
    if (!title || titles.includes(title)) continue;
    titles.push(title);
  }
  return titles;
}

export function statusOf(raw: string | null | undefined): string {
  const key = String(raw ?? "").trim().toLowerCase();
  return STATUS_LABELS[key] ?? (key ? key.charAt(0).toUpperCase() + key.slice(1) : "Unknown");
}

export function contentRatingOf(raw: string | null | undefined): ContentRating {
  return CONTENT_RATING_MAP[String(raw ?? "").trim().toLowerCase()] ?? ContentRating.ADULT;
}

function joinNames(raw: ApiNamedList | undefined): string {
  return normaliseNames(raw).join(", ");
}

function parseDate(raw: string | null | undefined): Date | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function cleanSynopsis(raw: string | null | undefined): string {
  return decodeText(
    String(raw ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, ""),
  ).trim();
}

/** Chapter numbers are floats; JS String(27) is "27" and String(27.5) is "27.5". */
export function formatChapterNumber(value: number): string {
  return String(value);
}

/** The reader takes the chapter number plus its id, so both ride in chapterId. */
export function encodeChapterId(chapterNumber: number, apiChapterId?: number): string {
  const number = formatChapterNumber(chapterNumber);
  return typeof apiChapterId === "number" && Number.isFinite(apiChapterId)
    ? `${number}::${apiChapterId}`
    : number;
}

export interface DecodedChapterId {
  chapterNumber?: number;
  apiChapterId?: number;
}

/**
 * Chapter number out of the tail of a 0.8-era chapterId:
 * "chapter-27" -> 27, "27" -> 27 and the old fractional "3-2" -> 3.2
 * (the 0.8 module joined the decimal part with a hyphen).
 */
function legacyChapterNumber(value: string): number | undefined {
  const withoutQuery = value.split(/[?#]/)[0] ?? "";
  const segments = withoutQuery.split("/").filter((segment) => segment !== "");
  const tail = (segments.length > 0 ? segments[segments.length - 1] : withoutQuery) ?? "";
  let candidate = tail.trim();
  if (!candidate) return undefined;

  // Legacy ids prefix the number with "chapter" (sometimes "Chapter 27").
  candidate = candidate.replace(/^chapter[\s._-]*/i, "");
  if (!candidate) return undefined;

  const fraction = /^(\d+)-(\d+)$/.exec(candidate);
  if (fraction !== null) {
    const parsed = Number(`${fraction[1]}.${fraction[2]}`);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  const parsed = Number.parseFloat(candidate);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Accepts the canonical "27.5::99123" / "27.5" forms plus every 0.8-era chapterId
 * shape a saved library can still contain:
 * "chapter-27", "<slug>/chapter-27", "<slug>/27", "27",
 * "https://hiperdex.top/manga/<slug>/27" and "<slug>/chapter-3-2" (= 3.2).
 */
export function decodeChapterId(chapterId: string): DecodedChapterId {
  const raw = String(chapterId ?? "").trim();
  if (!raw) return {};

  const separator = raw.indexOf("::");
  if (separator !== -1) {
    const canonicalNumber = Number.parseFloat(raw.slice(0, separator));
    const apiChapterId = Number.parseInt(raw.slice(separator + 2), 10);
    const chapterNumber = Number.isFinite(canonicalNumber)
      ? canonicalNumber
      : legacyChapterNumber(raw);
    return {
      ...(chapterNumber !== undefined && Number.isFinite(chapterNumber) ? { chapterNumber } : {}),
      ...(Number.isFinite(apiChapterId) ? { apiChapterId } : {}),
    };
  }

  const chapterNumber = legacyChapterNumber(raw);
  return chapterNumber === undefined ? {} : { chapterNumber };
}

// --- getMangaDetails ---

export function parseMangaDetails(series: ApiSeries, mangaId: string): SourceManga {
  const slug = typeof series.slug === "string" && series.slug.trim() ? series.slug.trim() : mangaId;
  const primaryTitle = decodeText(series.title).trim() || slug;

  const secondaryTitles = normaliseTitleList(series.alternativeTitles).filter(
    (title) => title !== primaryTitle,
  );

  const genreNames = normaliseNames(series.genres);
  const tags: Tag[] = genreNames.map((name) => ({ id: genreSlug(name), title: name }));

  const type = String(series.type ?? "").trim().toLowerCase();
  const additionalInfo: Record<string, string> = {};
  if (type) {
    additionalInfo["Type"] = type.charAt(0).toUpperCase() + type.slice(1).replace(/_/g, " ");
  }
  if (typeof series.year === "number" && Number.isFinite(series.year)) {
    additionalInfo["Year"] = String(series.year);
  }
  if (typeof series.views === "number" && Number.isFinite(series.views)) {
    additionalInfo["Views"] = series.views.toLocaleString("en-US");
  }
  if (typeof series.favorites === "number" && Number.isFinite(series.favorites)) {
    additionalInfo["Favorites"] = series.favorites.toLocaleString("en-US");
  }
  if (typeof series.score === "number" && Number.isFinite(series.score)) {
    const votes =
      typeof series.scoredBy === "number" && series.scoredBy > 0
        ? ` (${series.scoredBy.toLocaleString("en-US")} votes)`
        : "";
    additionalInfo["Rating"] = `${series.score.toFixed(1)} / 5${votes}`;
  }

  return {
    mangaId: slug,
    mangaInfo: {
      primaryTitle,
      secondaryTitles,
      thumbnailUrl: resolveCoverUrl(series.coverUrl),
      synopsis: cleanSynopsis(series.synopsis),
      contentRating: contentRatingOf(series.contentRating),
      status: statusOf(series.status),
      // NOTE: the site is manhwa-first; webtoon/manhwa/manhua titles are long
      // strips, so tell the reader to use vertical webtoon mode.
      isWebtoon: type === "manhwa" || type === "manhua" || type === "webtoon",
      ...(joinNames(series.authors) ? { author: joinNames(series.authors) } : {}),
      ...(joinNames(series.artists) ? { artist: joinNames(series.artists) } : {}),
      ...(toUnitRating(series.score) !== undefined ? { rating: toUnitRating(series.score) } : {}),
      ...(tags.length > 0 ? { tagGroups: [{ id: "genres", title: "Genres", tags }] } : {}),
      ...(Object.keys(additionalInfo).length > 0 ? { additionalInfo } : {}),
      shareUrl: `${DOMAIN}/manga/${slug}`,
    },
  };
}

// --- getChapters ---

const HIDDEN_CHAPTER_STATUSES = new Set([
  "draft",
  "scheduled",
  "pending",
  "unpublished",
  "hidden",
  "archived",
  "deleted",
]);

export function parseChapters(
  rows: ApiChapter[] | null | undefined,
  sourceManga: SourceManga,
): Chapter[] {
  // First pass: normalise the readable rows and pre-count chapter numbers, so the
  // canonical id can be a plain number except where a duplicate number needs the
  // API id to stay distinguishable (and the choice is deterministic either way).
  const readable: { row: ApiChapter; chapterNumber: number }[] = [];
  const numberCounts = new Map<number, number>();
  for (const row of rows ?? []) {
    const status = String(row.status ?? "").trim().toLowerCase();
    if (HIDDEN_CHAPTER_STATUSES.has(status)) continue;

    const chapterNumber = typeof row.number === "number" ? row.number : Number(row.number);
    if (!Number.isFinite(chapterNumber)) continue;

    readable.push({ row, chapterNumber });
    numberCounts.set(chapterNumber, (numberCounts.get(chapterNumber) ?? 0) + 1);
  }

  const chapters: Chapter[] = [];
  const seen = new Set<string>();
  for (const { row, chapterNumber } of readable) {
    const apiChapterId =
      typeof row.id === "number" && Number.isFinite(row.id) ? row.id : undefined;
    const chapterId =
      (numberCounts.get(chapterNumber) ?? 0) > 1
        ? encodeChapterId(chapterNumber, apiChapterId)
        : formatChapterNumber(chapterNumber);
    if (seen.has(chapterId)) continue;
    seen.add(chapterId);

    const title = decodeText(row.title).trim();
    const publishDate = parseDate(row.createdAt);
    chapters.push({
      chapterId,
      sourceManga,
      langCode: String(row.language ?? "en").trim().toLowerCase() || "en",
      chapNum: chapterNumber,
      ...(title ? { title } : {}),
      ...(typeof row.volume === "number" && Number.isFinite(row.volume) ? { volume: row.volume } : {}),
      ...(publishDate ? { publishDate } : {}),
    });
  }

  if (chapters.length === 0) {
    throw new Error(
      `HiperDex: no readable chapters found for "${sourceManga.mangaId}" (series.chapters returned ${(rows ?? []).length} row(s)).`,
    );
  }

  // NOTE: the API documents newest-first order, but the app requires descending
  // chapNum, so sort explicitly (and keep duplicate numbers stable by date/id).
  chapters.sort((a, b) => b.chapNum - a.chapNum);
  const total = chapters.length;
  return chapters.map((chapter, index) => ({ ...chapter, sortingIndex: total - index }));
}

// --- getChapterDetails ---

/**
 * reader.chapterPages order is already the reading order, but the payload also
 * carries pageOrder; sort by it only when every page has one, mirroring the 0.8
 * behaviour (a partially ordered list is left untouched).
 */
export function parseChapterPages(pages: ApiPage[] | null | undefined): string[] {
  const entries: { url: string; order?: number }[] = [];
  for (const page of pages ?? []) {
    const url = resolvePageUrl(page.webpUrl ?? page.avifUrl);
    if (!url) continue;
    const order =
      typeof page.pageOrder === "number" && Number.isFinite(page.pageOrder)
        ? page.pageOrder
        : undefined;
    entries.push(order === undefined ? { url } : { url, order });
  }

  if (entries.length > 1 && entries.every((entry) => entry.order !== undefined)) {
    entries.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }
  return entries.map((entry) => entry.url);
}

// --- rating / subtitle labels ---

/** "4.3/5" for a positive score, otherwise "". */
function scoreLabel(score: number | null | undefined): string {
  return typeof score === "number" && Number.isFinite(score) && score > 0 ? `${score.toFixed(1)}/5` : "";
}

/** Join the non-empty parts of a subtitle with the source's bullet separator. */
function joinLabels(parts: readonly (string | undefined)[]): string {
  return parts
    .filter((part): part is string => typeof part === "string" && part.trim() !== "")
    .join(" \u2022 ");
}

// --- search ---

export function parseSearchItems(hits: ApiSeries[] | null | undefined): SearchResultItem[] {
  const items: SearchResultItem[] = [];
  const seen = new Set<string>();
  for (const hit of hits ?? []) {
    const slug = typeof hit.slug === "string" ? hit.slug.trim() : "";
    const title = decodeText(hit.title).trim();
    if (!slug || !title || seen.has(slug)) continue;
    seen.add(slug);

    const bits: string[] = [];
    const type = String(hit.type ?? "").trim().toLowerCase();
    if (type) bits.push(type.charAt(0).toUpperCase() + type.slice(1).replace(/_/g, " "));
    if (typeof hit.year === "number" && Number.isFinite(hit.year)) bits.push(String(hit.year));
    const score = scoreLabel(hit.score);
    if (score) bits.push(score);

    items.push({
      mangaId: slug,
      title,
      imageUrl: resolveCoverUrl(hit.coverUrl),
      contentRating: contentRatingOf(hit.contentRating),
      ...(bits.length > 0 ? { subtitle: bits.join(" \u2022 ") } : {}),
    });
  }
  return items;
}

/**
 * Search metadata and genre tags carry slugs, but search.query filters by genre
 * *name* ("Age Gap", not "age-gap"). Unknown ids fall back to de-slugified text
 * so an old selection still narrows the search instead of erroring.
 */
export function resolveGenreNames(genres: readonly Tag[], ids: readonly string[]): string[] {
  const byId = new Map(genres.map((genre) => [genre.id, genre.title]));
  return ids.map((id) => byId.get(id) ?? id.replace(/-/g, " "));
}

export function parseGenres(rows: ApiGenre[] | null | undefined): Tag[] {
  const genres: Tag[] = [];
  const seen = new Set<string>();
  for (const row of rows ?? []) {
    const title = decodeText(row.name).trim();
    if (!title) continue;
    const id = genreSlug(title);
    if (seen.has(id)) continue;
    seen.add(id);
    genres.push({ id, title });
  }
  genres.sort((a, b) => a.title.localeCompare(b.title));
  return genres;
}

// --- discover ---

/** "Chapter 27" / "Chapter 27.5" subtitles. */
function chapterLabel(chapterNumber: number | undefined): string | undefined {
  if (typeof chapterNumber !== "number" || !Number.isFinite(chapterNumber)) return undefined;
  return `Chapter ${formatChapterNumber(chapterNumber)}`;
}

export function parseTrendingItems(
  rows: ApiTrendingItem[] | null | undefined,
  itemType: "featuredCarouselItem" | "simpleCarouselItem",
): DiscoverSectionItem[] {
  const items: DiscoverSectionItem[] = [];
  const seen = new Set<string>();
  for (const row of rows ?? []) {
    const slug = typeof row.slug === "string" ? row.slug.trim() : "";
    const title = decodeText(row.title).trim();
    if (!slug || !title || seen.has(slug)) continue;
    seen.add(slug);

    const label = joinLabels([chapterLabel(row.latestChapter?.number), scoreLabel(row.score)]);
    const base = {
      mangaId: slug,
      imageUrl: resolveCoverUrl(row.coverUrl),
      title,
      contentRating: contentRatingOf(row.contentRating),
    };
    if (itemType === "featuredCarouselItem") {
      const summary = cleanSynopsis(row.synopsis);
      items.push({
        type: "featuredCarouselItem",
        ...base,
        ...(label ? { supertitle: label } : {}),
        ...(summary ? { summary } : {}),
      });
    } else {
      items.push({
        type: "simpleCarouselItem",
        ...base,
        ...(label ? { subtitle: label } : {}),
      });
    }
  }
  return items;
}

export function parseLatestItems(
  rows: ApiLatestItem[] | null | undefined,
  itemType: "chapterUpdatesCarouselItem" | "simpleCarouselItem",
): DiscoverSectionItem[] {
  const items: DiscoverSectionItem[] = [];
  const seen = new Set<string>();
  for (const row of rows ?? []) {
    const slug = typeof row.seriesSlug === "string" ? row.seriesSlug.trim() : "";
    const title = decodeText(row.seriesTitle).trim();
    if (!slug || !title) continue;
    const newest = (row.chapters ?? [])[0];
    if (!newest) continue;
    const chapterNumber =
      typeof newest.number === "number" ? newest.number : Number(newest.number);
    if (!Number.isFinite(chapterNumber)) continue;
    const key = `${slug}#${chapterNumber}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const subtitle = joinLabels([chapterLabel(chapterNumber), scoreLabel(row.score)]);
    const publishDate = parseDate(newest.createdAt);
    const base = {
      mangaId: slug,
      imageUrl: resolveCoverUrl(row.seriesCoverUrl),
      title,
      ...(subtitle ? { subtitle } : {}),
    };
    items.push(
      itemType === "simpleCarouselItem"
        ? { type: "simpleCarouselItem", ...base }
        : {
            type: "chapterUpdatesCarouselItem",
            ...base,
            chapterId: encodeChapterId(chapterNumber, newest.id),
            ...(publishDate ? { publishDate } : {}),
          },
    );
  }
  return items;
}

// --- paging metadata ---

export function readSearchMetadata(metadata: unknown): HiperDexSearchMetadata {
  if (!isRecord(metadata)) return {};
  const genres = Array.isArray(metadata["genres"])
    ? metadata["genres"].filter((entry): entry is string => typeof entry === "string" && !!entry)
    : undefined;
  const type = metadata["type"];
  const status = metadata["status"];
  const contentRating = metadata["contentRating"];
  const year = metadata["year"];
  return {
    ...(genres && genres.length > 0 ? { genres } : {}),
    ...(typeof type === "string" && type ? { type } : {}),
    ...(typeof status === "string" && status ? { status } : {}),
    ...(typeof contentRating === "string" && contentRating ? { contentRating } : {}),
    ...(typeof year === "number" && Number.isFinite(year) ? { year } : {}),
  };
}

export function readSearchPagingMetadata(metadata: unknown): HiperDexSearchPagingMetadata {
  if (!isRecord(metadata)) return {};
  const offset = metadata["offset"];
  const sort = metadata["sort"];
  return {
    ...(typeof offset === "number" && Number.isFinite(offset) && offset >= 0 ? { offset } : {}),
    ...(typeof sort === "string" && sort ? { sort } : {}),
    ...(metadata["completed"] === true ? { completed: true } : {}),
  };
}

export function readSectionMetadata(metadata: unknown): HiperDexSectionMetadata {
  if (!isRecord(metadata)) return {};
  const page = metadata["page"];
  return {
    ...(typeof page === "number" && Number.isFinite(page) && page >= 1 ? { page } : {}),
    ...(metadata["completed"] === true ? { completed: true } : {}),
  };
}
