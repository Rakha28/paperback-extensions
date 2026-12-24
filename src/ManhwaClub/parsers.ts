import type { CheerioAPI } from "cheerio";
import {
  ContentRating,
  type Chapter,
  type DiscoverSectionItem,
  type SearchResultItem,
  type SourceManga,
  type Tag,
  type TagSection,
} from "@paperback/types";
import {
  chapterIdFromHref,
  DOMAIN,
  shareUrl,
  slugFromHref,
  type ManhwaClubFilterOptions,
  type ManhwaClubListing,
  type ManhwaClubRef,
} from "./models";

function normalizeText(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function textOf($: CheerioAPI, selector: string): string {
  return normalizeText($(selector).first().text());
}

/** Block elements do not imply whitespace in DOM textContent; separate paragraphs explicitly. */
function blockTextOf($: CheerioAPI, selector: string): string {
  const node = $(selector).first().clone();
  node.find("br").replaceWith(" ");
  node.find("p, div, li").each((_index, element) => {
    $(element).append(" ");
  });
  return normalizeText(node.text());
}

function resolveUrl(raw: string): string {
  const value = raw.trim();
  if (value === "" || value.startsWith("data:")) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (value.startsWith("//")) return `https:${value}`;
  return `${DOMAIN}${value.startsWith("/") ? "" : "/"}${value}`;
}

/** First usable image source, in the order lazy-loading Madara themes write them. */
function imageUrl(attributes: Array<string | undefined>): string {
  const source = attributes
    .map((value) => normalizeText(value))
    .find((value) => value !== "" && !value.startsWith("data:"));
  return source === undefined ? "" : resolveUrl(source);
}

function attributesOfImage(image: ReturnType<CheerioAPI>): Array<string | undefined> {
  return [
    image.attr("data-src"),
    image.attr("data-lazy-src"),
    image.attr("data-cfsrc"),
    image.attr("src"),
  ];
}

function firstMatch(value: string, pattern: RegExp): string {
  return pattern.exec(value)?.[1] ?? "";
}

/** A 0..1 rating from "4.8", "4.8 / 5", or "4.3 Average 5 / 5". */
function toUnitRating(value: string): number | undefined {
  const number = Number.parseFloat(firstMatch(value, /([0-9]+(?:\.[0-9]+)?)/));
  if (!Number.isFinite(number) || number <= 0) return undefined;
  return Math.max(0, Math.min(1, number / 5));
}

function mapStatus(value: string): string {
  const raw = value.toLowerCase().replace(/[^a-z]+/g, " ").trim();
  if (raw === "" ) return "Unknown";
  if (raw.includes("ongoing")) return "Ongoing";
  if (raw.includes("on hold") || raw.includes("hiatus")) return "On Hiatus";
  if (raw.includes("cancel") || raw.includes("drop")) return "Cancelled";
  if (raw.includes("complet") || raw === "end") return "Completed";
  if (raw.includes("upcoming")) return "Upcoming";
  return value.replace(/^[^A-Za-z]+/, "").trim() || "Unknown";
}

/** The theme's information table, keyed by its visible heading. */
function parseInformation($: CheerioAPI): Record<string, string> {
  const info: Record<string, string> = {};
  for (const element of $(".post-content_item").toArray()) {
    const item = $(element);
    const key = normalizeText(item.find(".summary-heading").first().text());
    const value = normalizeText(item.find(".summary-content").first().text());
    if (key !== "" && value !== "") info[key] = value;
  }
  return info;
}

function infoMatching(info: Record<string, string>, pattern: RegExp): string {
  const key = Object.keys(info).find((entry) => pattern.test(entry));
  return key === undefined ? "" : (info[key] ?? "");
}

function parseGenres($: CheerioAPI): TagSection[] {
  const tags: Tag[] = [];
  const seen = new Set<string>();
  for (const element of $(".genres-content a").toArray()) {
    const anchor = $(element);
    const id = firstMatch(anchor.attr("href") ?? "", /\/manga-genre\/([^/?#]+)/);
    const title = normalizeText(anchor.text());
    if (id === "" || title === "" || seen.has(id)) continue;
    seen.add(id);
    tags.push({ id, title });
  }
  return tags.length === 0 ? [] : [{ id: "genres", title: "Genres", tags }];
}

function secondaryTitles(info: Record<string, string>, primaryTitle: string): string[] {
  const raw = infoMatching(info, /^alternative/i);
  if (raw === "") return [];
  const seen = new Set<string>([primaryTitle.toLowerCase()]);
  const titles: string[] = [];
  for (const entry of raw.split(",")) {
    const title = entry.trim();
    if (title === "" || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    titles.push(title);
  }
  return titles;
}

export function parseMangaDetails($: CheerioAPI, mangaId: string): SourceManga {
  const primaryTitle = textOf($, ".post-title h1") || textOf($, "h1") || mangaId;
  const info = parseInformation($);

  const cover = $(".summary_image img").first();
  const thumbnailUrl = imageUrl(attributesOfImage(cover));
  const synopsis =
    blockTextOf($, ".summary__content") ||
    blockTextOf($, ".description-summary") ||
    blockTextOf($, ".manga-excerpt");
  const statusText = infoMatching(info, /^status$/i) || textOf($, ".post-content-status .summary-content");
  const ratingText =
    textOf($, ".post-total-rating .score") ||
    textOf($, ".post-total-rating") ||
    infoMatching(info, /^rating$/i);

  const additionalInfo = { ...info };
  for (const key of Object.keys(additionalInfo)) {
    if (/^rating$/i.test(key)) delete additionalInfo[key];
  }

  return {
    mangaId,
    mangaInfo: {
      primaryTitle,
      secondaryTitles: secondaryTitles(info, primaryTitle),
      thumbnailUrl,
      synopsis,
      contentRating: ContentRating.ADULT,
      status: mapStatus(statusText),
      author: infoMatching(info, /^author/i) || undefined,
      artist: infoMatching(info, /^artist/i) || undefined,
      rating: toUnitRating(ratingText),
      tagGroups: parseGenres($),
      additionalInfo,
      shareUrl: shareUrl(mangaId),
    },
  };
}

/** Madara renders both title cards and search cards; both carry the title link and newest chapter. */
export function parseListings($: CheerioAPI): ManhwaClubListing[] {
  const listings: ManhwaClubListing[] = [];
  const seen = new Set<string>();

  for (const element of $("div.page-item-detail, div.c-tabs-item__content").toArray()) {
    const card = $(element);
    const titleAnchor = card.find(".post-title a").first();
    const coverAnchor = card.find("a.thumb, .tab-thumb a").first();
    const href = titleAnchor.attr("href") ?? coverAnchor.attr("href") ?? "";
    const mangaId = slugFromHref(href);
    if (mangaId === "" || seen.has(mangaId)) continue;
    seen.add(mangaId);

    const title = normalizeText(titleAnchor.text()) || normaliseAlternativeTitle(card.find(".post-title").first().text()) || mangaId;
    const cover = card.find("img").first();
    const imageUrlValue = imageUrl(attributesOfImage(cover));

    const latestAnchor = card.find(".list-chapter .chapter-item a, .latest-chap a").first();
    const latestChapterId = chapterIdFromHref(latestAnchor.attr("href") ?? "");
    const latestChapterTitle = normalizeText(latestAnchor.text()) || undefined;
    const dateText = normalizeText(card.find(".post-on").first().text());

    listings.push({
      mangaId,
      title,
      imageUrl: imageUrlValue,
      ...(latestChapterId === "" ? {} : { latestChapterId }),
      ...(latestChapterTitle === undefined ? {} : { latestChapterTitle }),
      ...(parseSiteDate(dateText) === undefined ? {} : { publishDate: parseSiteDate(dateText) }),
    });
  }

  return listings;
}

function normaliseAlternativeTitle(value: string): string {
  return normalizeText(value);
}

/** Mastodon-style relative dates and ordinary dates both appear in chapter rows. */
function parseSiteDate(value: string): Date | undefined {
  const text = normalizeText(value);
  if (text === "") return undefined;
  if (/^just\s+now$/i.test(text)) return new Date();

  const relative = /^(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/i.exec(text);
  if (relative !== null) {
    const amount = Number(relative[1]);
    const unit = (relative[2] ?? "").toLowerCase();
    const hour = 60 * 60 * 1000;
    const lengths: Record<string, number> = {
      second: 1000,
      minute: 60 * 1000,
      hour,
      day: 24 * hour,
      week: 7 * 24 * hour,
      month: 30 * 24 * hour,
      year: 365 * 24 * hour,
    };
    const length = lengths[unit];
    if (length === undefined || !Number.isFinite(amount)) return undefined;
    return new Date(Date.now() - amount * length);
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function chapterNumber(label: string): number {
  const match = /([0-9]+(?:\.[0-9]+)?)/.exec(label);
  if (match === null) return 0;
  const value = Number.parseFloat(match[1] ?? "");
  return Number.isFinite(value) ? value : 0;
}

/** Chapter rows from the AJAX fragment (or a title page) -> newest-first chapters. */
export function parseChapters($: CheerioAPI, sourceManga: SourceManga): Chapter[] {
  const chapters: Chapter[] = [];
  const seen = new Set<string>();

  for (const element of $("li.wp-manga-chapter").toArray()) {
    const row = $(element);
    const anchor = row.find("a").first();
    const chapterId = chapterIdFromHref(anchor.attr("href") ?? "");
    if (chapterId === "" || seen.has(chapterId)) continue;
    seen.add(chapterId);

    const label = normalizeText(anchor.text()) || chapterId;
    const dateText = row.find(".chapter-release-date, time").first().text();
    const publishDate = parseSiteDate(dateText);
    chapters.push({
      chapterId,
      sourceManga,
      langCode: "en",
      chapNum: chapterNumber(label),
      title: label,
      ...(publishDate === undefined ? {} : { publishDate }),
    });
  }

  // The site's rows are newest-first. Keep that order for equal chapter numbers (raw releases),
  // and give the app a stable sortingIndex: oldest is 1, newest is the total count.
  chapters.sort((left, right) => right.chapNum - left.chapNum);
  const total = chapters.length;
  return chapters.map((chapter, index) => ({ ...chapter, sortingIndex: total - index }));
}

/** Page images from the Madara reading content; lazy-load attributes win over `src`. */
export function parseChapterPages($: CheerioAPI): string[] {
  const pages: string[] = [];
  const seen = new Set<string>();
  for (const element of $("div.reading-content img, img.wp-manga-chapter-img").toArray()) {
    const url = imageUrl(attributesOfImage($(element)));
    if (url === "" || seen.has(url)) continue;
    seen.add(url);
    pages.push(url);
  }
  return pages;
}

export function parseDiscoverItems(
  $: CheerioAPI,
  kind: "featured" | "simple" | "chapterUpdates",
): DiscoverSectionItem[] {
  const items: DiscoverSectionItem[] = [];
  for (const listing of parseListings($)) {
    if (kind === "chapterUpdates") {
      if (listing.latestChapterId === undefined) continue;
      items.push({
        type: "chapterUpdatesCarouselItem",
        mangaId: listing.mangaId,
        chapterId: listing.latestChapterId,
        imageUrl: listing.imageUrl,
        title: listing.title,
        subtitle: listing.latestChapterTitle ?? listing.latestChapterId,
        ...(listing.publishDate === undefined ? {} : { publishDate: listing.publishDate }),
        contentRating: ContentRating.ADULT,
      });
      continue;
    }
    if (kind === "featured") {
      items.push({
        type: "featuredCarouselItem",
        mangaId: listing.mangaId,
        imageUrl: listing.imageUrl,
        title: listing.title,
        supertitle: "Popular at ManhwaClub",
        contentRating: ContentRating.ADULT,
      });
      continue;
    }
    items.push({
      type: "simpleCarouselItem",
      mangaId: listing.mangaId,
      imageUrl: listing.imageUrl,
      title: listing.title,
      ...(listing.latestChapterTitle === undefined ? {} : { subtitle: listing.latestChapterTitle }),
      contentRating: ContentRating.ADULT,
    });
  }
  return items;
}

export function parseSearchResults($: CheerioAPI): SearchResultItem[] {
  return parseListings($).map((listing) => ({
    mangaId: listing.mangaId,
    title: listing.title,
    imageUrl: listing.imageUrl,
    ...(listing.latestChapterTitle === undefined ? {} : { subtitle: listing.latestChapterTitle }),
    contentRating: ContentRating.ADULT,
  }));
}

/** Read the genre/status checkbox rows of the site's advanced search page. */
export function parseFilterOptions($: CheerioAPI): ManhwaClubFilterOptions {
  const genres: ManhwaClubRef[] = [];
  const statuses: ManhwaClubRef[] = [];
  const seen = new Set<string>();

  for (const element of $(".search-advanced-form input[type='checkbox'][name]").toArray()) {
    const input = $(element);
    const name = (input.attr("name") ?? "").trim();
    const bucket = name === "genre[]" ? genres : name === "status[]" ? statuses : undefined;
    if (bucket === undefined) continue;
    // Cheerio reports a default "on" for a checkbox without a value attribute; read the raw
    // attributes so a value-less checkbox can fall back to its id.
    const attributes = (input.get(0) as { attribs?: Record<string, string> } | undefined)?.attribs ?? {};
    const id = (attributes["value"] ?? attributes["id"] ?? "").trim();
    if (id === "" || seen.has(`${name}:${id}`)) continue;
    seen.add(`${name}:${id}`);

    let title =
      normalizeText(input.closest("label").text()) ||
      normalizeText(input.next("label").text()) ||
      normalizeText(input.parent().find("label").first().text());
    if (title === "") title = normalizeText(input.attr("aria-label") ?? input.attr("title"));
    bucket.push({ id, title: title || id });
  }
  return { genres, statuses };
}
