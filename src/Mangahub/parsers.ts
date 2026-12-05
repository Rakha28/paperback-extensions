/**
 * Pure parsing for the Mangahub extension.
 *
 * Ported from parseMangaDetails / parseChapters / parseHomeSections /
 * parseViewMore / parseSearch and the chapter-pages block of the 0.8 source
 * (docs/legacy/Mangahub.legacy.js). Nothing here schedules HTTP requests; the
 * only Application dependency is the HTML-entity decoder, which replaces the
 * html-entities `decode` helper the 0.8 bundle used.
 */

import { ContentRating } from "@paperback/types";
import type {
  Chapter,
  DiscoverSectionItem,
  MangaInfo,
  Metadata,
  SearchResultItem,
  SourceManga,
  Tag,
  TagSection,
} from "@paperback/types";
import {
  MH_CDN_DOMAIN,
  MH_CDN_THUMBS_DOMAIN,
  MH_DOMAIN,
  MH_PLACEHOLDER_IMAGE,
  type MangahubChapterNode,
  type MangahubLatestRow,
  type MangahubMangaDetails,
  type MangahubMangaRow,
  type MangahubSearchMetadata,
  type MangahubSectionMetadata,
} from "./models";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 0.8 used html-entities' decode; 0.9 exposes the same behaviour on Application. */
export function decodeHTMLEntities(value: string): string {
  return Application.decodeHTMLEntities(value);
}

function decodeOptional(value: string | null | undefined): string {
  return decodeHTMLEntities(typeof value === "string" ? value : "");
}

function toPageString(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

/**
 * Thumbnail/image path -> absolute URL on the thumbs CDN (0.8 MH_CDN_THUMBS_DOMAIN).
 * Guarantees a valid URL: some API rows have no image and the 0.9 app rejects an
 * empty imageUrl ("Could not convert JSValue: Invalid URL"), so those fall back
 * to MH_PLACEHOLDER_IMAGE instead of an empty string.
 */
export function resolveThumbUrl(image: string | null | undefined): string {
  const value = typeof image === "string" ? image.trim() : "";
  if (value) {
    // NOTE: the site returns relative paths, but keep already-absolute URLs
    // as-is instead of producing "https://thumb.mghcdn.com/https://...".
    const candidate = /^https?:\/\//i.test(value)
      ? value
      : `${MH_CDN_THUMBS_DOMAIN}/${value.replace(/^\/+/, "")}`;
    if (/^https?:\/\/[^\s]+$/i.test(candidate)) {
      try {
        return encodeURI(candidate);
      } catch {
        // Fall through to the placeholder when the value cannot be encoded.
      }
    }
  }
  return MH_PLACEHOLDER_IMAGE;
}

/** Page path from the chapter JSON -> absolute URL on the image CDN. */
function resolvePageUrl(value: string): string {
  if (/^https?:\/\//i.test(value)) return value;
  // NOTE: protocol-relative page URLs are promoted to https instead of being
  // glued onto the CDN domain (0.8 only checked for "http", which broke "//").
  if (value.startsWith("//")) return `https:${value}`;
  return `${MH_CDN_DOMAIN}/${value.replace(/^\/+/, "")}`;
}

export function readSectionMetadata(metadata: Metadata | undefined): MangahubSectionMetadata {
  if (!isRecord(metadata)) return {};
  const token: MangahubSectionMetadata = {};
  const offset = metadata["offset"];
  const completed = metadata["completed"];
  if (typeof offset === "number" && Number.isFinite(offset)) token.offset = offset;
  if (completed === true) token.completed = true;
  return token;
}

export function readSearchMetadata(metadata: Metadata | undefined): MangahubSearchMetadata {
  if (!isRecord(metadata)) return {};
  const token: MangahubSearchMetadata = {};

  // Metadata written by older builds of this source carries a single `genre`.
  const genre = metadata["genre"];
  if (typeof genre === "string" && genre.trim() !== "") token.genre = genre.trim();

  const genres = metadata["genres"];
  if (Array.isArray(genres)) {
    const values: string[] = [];
    for (const value of genres) {
      if (typeof value !== "string") continue;
      const id = value.trim();
      if (id === "" || values.includes(id)) continue;
      values.push(id);
    }
    if (values.length > 0) token.genres = values;
  }

  if (metadata["hideNSFW"] === true) token.hideNSFW = true;
  if (metadata["hideYaoi"] === true) token.hideYaoi = true;
  if (metadata["hideLicensed"] === true) token.hideLicensed = true;

  const sort = metadata["sort"];
  if (typeof sort === "string" && sort.trim() !== "") token.sort = sort.trim();

  const offset = metadata["offset"];
  if (typeof offset === "number" && Number.isFinite(offset) && offset > 0) token.offset = Math.floor(offset);

  if (metadata["completed"] === true) token.completed = true;

  return token;
}

/**
 * 0.8 parseMangaDetails. Returns the 0.9 SourceManga model instead of the
 * App.createSourceManga container.
 */
export function parseMangaDetails(data: MangahubMangaDetails, mangaId: string): SourceManga {
  const primaryTitle = decodeOptional(data.title);
  if (!primaryTitle.trim()) {
    throw new Error(`Failed to parse manga title from data object mangaId: ${mangaId}`);
  }

  const secondaryTitles: string[] = [];
  if (typeof data.alternativeTitle === "string") {
    // 0.8 split alternative titles on a separator regex; keep both ";" and "|".
    for (const rawTitle of data.alternativeTitle.split(/[;|]/)) {
      const title = decodeOptional(rawTitle.trim());
      if (!title || title === primaryTitle) continue;
      // NOTE: 0.8 could repeat titles; 0.9 mangaInfo expects a clean unique list.
      if (secondaryTitles.includes(title)) continue;
      secondaryTitles.push(title);
    }
  }

  const author = decodeOptional(data.author);
  const artist = decodeOptional(data.artist);
  const description = decodeOptional(
    typeof data.description === "string" ? data.description : "No description available",
  );

  const tags: Tag[] = [];
  const rawGenres = typeof data.genres === "string" ? data.genres : "";
  for (const rawGenre of rawGenres.split(",")) {
    const label = rawGenre.trim();
    if (!label) continue;
    const id = label.toLowerCase().replace(/\s+/g, "-");
    if (!id) continue;
    tags.push({ id, title: label });
  }
  const tagGroups: TagSection[] = [{ id: "genres", title: "Genres", tags }];

  let status = "Ongoing";
  const rawStatus = typeof data.status === "string" ? data.status.toUpperCase() : "";
  if (rawStatus === "COMPLETED") status = "Completed";
  else if (rawStatus === "ONGOING") status = "Ongoing";

  const contentRating =
    data.isPorn === true || data.isSoftPorn === true ? ContentRating.ADULT : ContentRating.MATURE;

  const mangaInfo: MangaInfo = {
    thumbnailUrl: resolveThumbUrl(data.image),
    synopsis: description,
    primaryTitle,
    secondaryTitles,
    contentRating,
    status,
    ...(author ? { author } : {}),
    ...(artist ? { artist } : {}),
    tagGroups,
    shareUrl: `${MH_DOMAIN}/manga/${mangaId}`,
  };

  return { mangaId, mangaInfo };
}

function parsePublishDate(value: string | null | undefined): Date | undefined {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * 0.8 parseChapters, adapted to the 0.9 Chapter model and sorted newest-first
 * (the source queries return them oldest-first but 0.9 wants descending chapNum).
 */
export function parseChapters(
  chapters: MangahubChapterNode[] | null | undefined,
  sourceManga: SourceManga,
): Chapter[] {
  const nodes = chapters ?? [];
  const parsed: Chapter[] = [];
  for (const node of nodes) {
    const rawNumber = node.number;
    const chapterNumber = typeof rawNumber === "number" ? rawNumber : Number(rawNumber);
    if (!Number.isFinite(chapterNumber)) continue;
    const chapterId = String(chapterNumber);
    const title =
      typeof node.title === "string" && node.title.trim().length > 0
        ? node.title
        : `Chapter ${chapterNumber}`;
    const publishDate = parsePublishDate(node.date);
    parsed.push({
      chapterId,
      sourceManga,
      langCode: "en",
      chapNum: chapterNumber,
      title,
      ...(publishDate ? { publishDate } : {}),
    });
  }
  if (parsed.length === 0) {
    throw new Error(`Couldn't find any chapters for mangaId: ${sourceManga.mangaId}!`);
  }
  parsed.sort((a, b) => b.chapNum - a.chapNum);
  // NOTE: sortingIndex is newest = highest (the convention used by 0.9 sources
  // such as the generic Madara parser); the array itself is newest-first too.
  return parsed.map((chapter, index) => ({
    ...chapter,
    sortingIndex: parsed.length - index,
  }));
}

function buildDiscoverItem(
  manga: MangahubMangaRow,
  itemType: "prominentCarouselItem" | "simpleCarouselItem",
): DiscoverSectionItem | undefined {
  const rawTitle = typeof manga.title === "string" ? manga.title : "";
  const slug = typeof manga.slug === "string" ? manga.slug : "";
  if (!slug || !rawTitle.trim()) return undefined;
  const subtitle = manga.latestChapter ? `Chapter ${String(manga.latestChapter)}` : undefined;
  const common = {
    mangaId: slug,
    imageUrl: resolveThumbUrl(manga.image),
    title: decodeHTMLEntities(rawTitle),
    ...(subtitle ? { subtitle } : {}),
  };
  return itemType === "prominentCarouselItem"
    ? { type: "prominentCarouselItem", ...common }
    : { type: "simpleCarouselItem", ...common };
}

/** 0.8 parseHomeSections/parseViewMore: dedupe rows by numeric id and slug. */
export function parseDiscoverItems(
  rows: MangahubMangaRow[] | null | undefined,
  itemType: "prominentCarouselItem" | "simpleCarouselItem",
): DiscoverSectionItem[] {
  const items: DiscoverSectionItem[] = [];
  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();
  for (const manga of rows ?? []) {
    const id = manga.id === undefined || manga.id === null ? "" : String(manga.id);
    const slug = typeof manga.slug === "string" ? manga.slug : "";
    if (!slug) continue;
    if (seenSlugs.has(slug)) continue;
    if (id && seenIds.has(id)) continue;
    const item = buildDiscoverItem(manga, itemType);
    if (!item) continue;
    seenSlugs.add(slug);
    if (id) seenIds.add(id);
    items.push(item);
  }
  return items;
}

/**
 * `latest` rows -> chapterUpdates rail items.
 *
 * Each title contributes its newest chapter (the API returns the full chapter
 * list with the row); a row without chapter numbers is skipped rather than
 * rendering a card that cannot open a chapter.
 */
export function parseLatestUpdates(rows: MangahubLatestRow[] | null | undefined): DiscoverSectionItem[] {
  const items: DiscoverSectionItem[] = [];
  const seen = new Set<string>();

  for (const row of rows ?? []) {
    const slug = typeof row.slug === "string" ? row.slug.trim() : "";
    const title = typeof row.title === "string" ? row.title.trim() : "";
    if (slug === "" || title === "" || seen.has(slug)) continue;

    let chapterNumber: number | undefined;
    let publishDate: Date | undefined;
    for (const chapter of row.chapters ?? []) {
      const raw = typeof chapter.number === "number" ? chapter.number : Number(chapter.number);
      if (!Number.isFinite(raw)) continue;
      if (chapterNumber !== undefined && raw <= chapterNumber) continue;
      chapterNumber = raw;
      publishDate = parsePublishDate(chapter.date);
    }
    if (chapterNumber === undefined) {
      const rawLatest = typeof row.latestChapter === "number" ? row.latestChapter : Number(row.latestChapter);
      if (Number.isFinite(rawLatest)) chapterNumber = rawLatest;
    }
    if (chapterNumber === undefined) continue;

    seen.add(slug);
    items.push({
      type: "chapterUpdatesCarouselItem",
      mangaId: slug,
      chapterId: String(chapterNumber),
      imageUrl: resolveThumbUrl(row.image),
      title: decodeHTMLEntities(title),
      subtitle: `Chapter ${chapterNumber}`,
      ...(publishDate !== undefined ? { publishDate } : {}),
    });
  }

  return items;
}

/** 0.8 parseSearch, adapted to the 0.9 SearchResultItem model. */
export function parseSearchResults(rows: MangahubMangaRow[] | null | undefined): SearchResultItem[] {
  const items: SearchResultItem[] = [];
  const seen = new Set<string>();
  for (const manga of rows ?? []) {
    const rawTitle = typeof manga.title === "string" ? manga.title : "";
    const slug = typeof manga.slug === "string" ? manga.slug : "";
    if (!slug || !rawTitle.trim() || seen.has(slug)) continue;
    const subtitle = manga.latestChapter ? `Chapter ${String(manga.latestChapter)}` : undefined;
    seen.add(slug);
    items.push({
      mangaId: slug,
      title: decodeHTMLEntities(rawTitle),
      imageUrl: resolveThumbUrl(manga.image),
      ...(subtitle ? { subtitle } : {}),
    });
  }
  return items;
}

/**
 * Convert the chapter pages payload (plain JSON or the decrypted plaintext of an
 * enc:v1 payload) into absolute page URLs. Mirrors the 0.8 parser:
 *   - { p: "<prefix>", i: ["001.webp", ...] } -> "<imgx CDN>/<prefix><item>"
 *   - [ "<absolute or relative>", ... ]      -> absolute URLs
 *   - { key: "<absolute or relative>", ... } -> absolute URLs
 * Empty entries are dropped.
 */
export function parseChapterPages(payload: string, context: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch (error) {
    throw new Error(
      `Failed to parse chapter pages JSON (${context}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const pages: string[] = [];
  if (isRecord(parsed) && Array.isArray(parsed["i"])) {
    const prefix = typeof parsed["p"] === "string" ? parsed["p"] : "";
    for (const entry of parsed["i"]) {
      const image = toPageString(entry);
      if (!image) continue;
      pages.push(`${MH_CDN_DOMAIN}/${prefix}${image}`);
    }
    return pages.filter((page) => page.length > 0);
  }

  if (Array.isArray(parsed)) {
    for (const entry of parsed) {
      const image = toPageString(entry);
      if (!image) continue;
      pages.push(resolvePageUrl(image));
    }
    return pages.filter((page) => page.length > 0);
  }

  if (isRecord(parsed)) {
    for (const value of Object.values(parsed)) {
      const image = toPageString(value);
      if (!image) continue;
      pages.push(resolvePageUrl(image));
    }
    return pages.filter((page) => page.length > 0);
  }

  throw new Error(`Failed to parse chapter pages JSON (${context}): unsupported pages payload`);
}
