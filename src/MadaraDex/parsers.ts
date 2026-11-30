/**
 * Pure HTML parsing for MadaraDex.
 *
 * Nothing in this file performs network I/O: every parser takes a loaded Cheerio
 * document (or a single card selection) and returns plain 0.9 model objects. The
 * selectors were verified against the live fixtures in .recon/live/.
 */

import { ContentRating } from "@paperback/types";
import type {
  Chapter,
  ChapterUpdatesCarouselItem,
  DiscoverSectionItem,
  ProminentCarouselItem,
  SearchResultItem,
  SimpleCarouselItem,
  SourceManga,
  Tag,
  TagSection,
} from "@paperback/types";
import type { CheerioAPI } from "cheerio";
import { DOMAIN, type MadaraDexGenre } from "./models";

/** A Cheerio selection (the return type of `$("...", context)`). */
type CheerioSelection = ReturnType<CheerioAPI>;

/** HTML-entity decode through the runtime (replaces 0.8's bundled html-entities `decode`). */
function decode(text: string): string {
  return Application.decodeHTMLEntities(text);
}

/** Resolve protocol-relative and root-relative URLs against the site. */
function resolveUrl(url: string | undefined): string {
  const trimmed = (url ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("/")) return `${DOMAIN}${trimmed}`;
  return trimmed;
}

/**
 * Site ratings are published out of 5 ("4.6/5"), but Paperback 0.9 renders
 * `MangaInfo.rating` as a percentage, so the model value must be a 0..1 fraction.
 */
function toUnitRating(rating: number | undefined): number | undefined {
  if (rating === undefined || !Number.isFinite(rating) || rating <= 0) return undefined;
  return Math.max(0, Math.min(1, rating / 5));
}

/** First non-empty attribute out of `names` (0.8's getImageSrc fallback chain). */
function firstAttribute(selection: CheerioSelection, names: readonly string[]): string {
  for (const name of names) {
    const value = selection.attr(name);
    if (value !== undefined && value.trim() !== "") return value.trim();
  }
  return "";
}

/** Slug from any /title/<slug>/ URL. */
export function slugFromTitleUrl(href: string | undefined): string {
  if (!href) return "";
  const match = /\/title\/([^/?#]+)/i.exec(href);
  if (match?.[1] === undefined) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

/** Chapter id (href tail) from any /title/<slug>/<chapterId>/ URL. */
export function chapterIdFromUrl(href: string | undefined): string {
  if (!href) return "";
  const match = /\/title\/[^/?#]+\/([^/?#]+)/i.exec(href);
  if (match?.[1] === undefined) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

const RELATIVE_UNIT_MS: Readonly<Record<string, number>> = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_556_952_000,
};

/** Parse a Unix timestamp in seconds (the site's `data-chapter-release` / `data-release-at`). */
export function parseUnixSeconds(value: string | undefined): Date | undefined {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return undefined;
  const numeric = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(numeric) || numeric <= 0) return undefined;
  const millis = numeric > 10_000_000_000 ? numeric : numeric * 1_000;
  const date = new Date(millis);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * Parse the site's `datetime` attribute ("2026-11-25 14:05:31").
 *
 * NOTE: the wall-clock value is the site's timezone (UTC+2 on the fixtures) while the
 * sibling data-* attribute is the authoritative Unix timestamp; this is only a fallback.
 * The value is parsed as UTC so the result is at least deterministic.
 */
export function parseSiteDatetime(value: string | undefined): Date | undefined {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return undefined;

  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(trimmed);
  if (match === null) {
    const fallback = new Date(trimmed);
    return Number.isNaN(fallback.getTime()) ? undefined : fallback;
  }

  const date = new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] ?? 0),
    ),
  );
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Parse "3 days ago", "January 2, 2026", "Yesterday" style chapter dates. */
export function parseRelativeDate(value: string | undefined): Date | undefined {
  const text = (value ?? "").trim().toLowerCase();
  if (!text) return undefined;

  if (text === "new" || text.includes("just now") || text.includes("today") || text.includes("less than")) {
    return new Date();
  }
  if (text.includes("yesterday")) return new Date(Date.now() - 86_400_000);

  const relative = /(\d+)\s*(second|minute|hour|day|week|month|year)s?\s*ago/.exec(text);
  if (relative !== null) {
    const amount = Number(relative[1] ?? 0);
    const unitMs = RELATIVE_UNIT_MS[relative[2] ?? ""];
    if (unitMs !== undefined) return new Date(Date.now() - amount * unitMs);
  }

  const absolute = /([a-z]+)\s+(\d{1,2}),?\s+(\d{4})/.exec(text);
  if (absolute !== null) {
    const monthIndex = MONTH_NAMES.indexOf(absolute[1] ?? "");
    if (monthIndex !== -1) {
      const date = new Date(Date.UTC(Number(absolute[3]), monthIndex, Number(absolute[2])));
      if (!Number.isNaN(date.getTime())) return date;
    }
  }

  const fallback = new Date(text);
  return Number.isNaN(fallback.getTime()) ? undefined : fallback;
}

/** Map the site's status markup to the 0.9 status strings. */
function mapStatus(statusAttribute: string, statusText: string): string {
  const raw = `${statusAttribute} ${statusText}`.toLowerCase();
  if (raw.includes("ongoing") || raw.includes("on-going") || raw.includes("publishing")) return "Ongoing";
  if (raw.includes("on-hold") || raw.includes("on hold") || raw.includes("hiatus") || raw.includes("paused")) {
    return "On Hiatus";
  }
  if (raw.includes("cancel") || raw.includes("dropped")) return "Cancelled";
  if (raw.includes("end") || raw.includes("complet")) return "Completed";
  return statusText || "Unknown";
}

/** All `a.mdxr-detail-term` links of one detail-page term group ("genres", "tags"). */
function parseTermGroup($: CheerioAPI, group: string): Tag[] {
  const tags: Tag[] = [];
  const seen = new Set<string>();
  for (const element of $(`[data-term-group='${group}'] a.mdxr-detail-term`).toArray()) {
    const anchor = $(element);
    const title = decode(anchor.text().trim());
    if (!title) continue;

    const href = anchor.attr("href") ?? "";
    const slugMatch = /\/(?:genre|tag|demographic)\/([^/?#]+)/i.exec(href);
    const id = slugMatch?.[1] !== undefined ? slugMatch[1] : title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    tags.push({ id, title });
  }
  return tags;
}

/** "HARU, Kestrel orc" out of the detail page's credit cells (author or artist). */
function parseCredits($: CheerioAPI, field: "author" | "artist"): string {
  const names: string[] = [];
  for (const element of $(`[data-detail-field='${field}'] a`).toArray()) {
    const name = decode($(element).text().trim());
    if (name && !names.includes(name)) names.push(name);
  }
  if (names.length === 0) {
    const fallback = decode($(`[data-detail-field='${field}']`).first().text().trim());
    if (fallback) names.push(fallback);
  }
  return names.join(", ");
}

/** Detail page (/title/<slug>/) -> SourceManga. */
export function parseMangaDetails($: CheerioAPI, mangaId: string): SourceManga {
  const primaryTitle = decode($("#mdxr-series-title").first().text().trim());
  if (!primaryTitle) {
    throw new Error(
      `MadaraDex could not find the series title on ${DOMAIN}/title/${mangaId}/ - the page layout may have changed.`,
    );
  }

  const secondaryTitles: string[] = [];
  for (const element of $("[data-alternative-preview] bdi, [data-alternative-list] bdi").toArray()) {
    const alternative = decode($(element).text().trim());
    if (!alternative || alternative === primaryTitle || secondaryTitles.includes(alternative)) continue;
    secondaryTitles.push(alternative);
  }

  const cover = $(".mdxr-series-cover img").first();
  const thumbnailUrl = resolveUrl(firstAttribute(cover, ["src", "data-src", "data-lazy-src"]));

  const synopsisSummary = $("#mdxr-summary-text").first();
  const paragraphs: string[] = [];
  for (const element of synopsisSummary.find("p").toArray()) {
    const paragraph = decode($(element).text().trim());
    if (paragraph) paragraphs.push(paragraph);
  }
  const synopsis = paragraphs.length > 0 ? paragraphs.join("\n\n") : decode(synopsisSummary.text().trim());

  const statusAnchor = $("[data-detail-field='status'] a").first();
  const status = mapStatus(
    statusAnchor.attr("data-series-status") ?? "",
    statusAnchor.text().trim() || $("[data-detail-field='status']").first().text().trim(),
  );

  const tagGroups: TagSection[] = [];
  const genres = parseTermGroup($, "genres");
  if (genres.length > 0) tagGroups.push({ id: "genres", title: "Genres", tags: genres });
  const tags = parseTermGroup($, "tags");
  if (tags.length > 0) tagGroups.push({ id: "tags", title: "Tags", tags });

  const seriesType = decode($(".mdxr-type-badge").first().text().trim());
  const ratingText = $(".mdxr-title-stats").first().attr("data-rating-value");
  const rating = ratingText !== undefined ? Number.parseFloat(ratingText) : undefined;

  const additionalInfo: Record<string, string> = {};
  if (seriesType) additionalInfo["Type"] = seriesType;
  const publishedAt = $("[data-badge-row][data-published-at]").first().attr("data-published-at");
  if (publishedAt) additionalInfo["Published"] = publishedAt.slice(0, 10);
  if (rating !== undefined && Number.isFinite(rating)) additionalInfo["Rating"] = `${rating.toFixed(1)} / 5`;

  return {
    mangaId,
    mangaInfo: {
      primaryTitle,
      secondaryTitles,
      thumbnailUrl,
      synopsis,
      contentRating: ContentRating.ADULT,
      status,
      author: parseCredits($, "author"),
      artist: parseCredits($, "artist"),
      rating: toUnitRating(rating),
      tagGroups,
      additionalInfo,
      shareUrl: `${DOMAIN}/title/${encodeURIComponent(mangaId)}/`,
    },
  };
}

/** One parsed chapter row, before it is turned into a 0.9 `Chapter`. */
export type MadaraDexChapterRow = {
  chapterId: string;
  title: string;
  chapNum: number;
  publishDate?: Date;
};

/** Chapter number from the site's own `data-chapter-number` attribute, id or name. */
function chapterNumber(nameSelection: CheerioSelection, chapterId: string, name: string): number {
  const fromAttribute = Number.parseFloat((nameSelection.attr("data-chapter-number") ?? "").trim());
  if (Number.isFinite(fromAttribute)) return fromAttribute;

  const fromId = /(\d+(?:\.\d+)?)/.exec(chapterId);
  if (fromId?.[1] !== undefined) return Number.parseFloat(fromId[1]);

  const fromName = /(\d+(?:\.\d+)?)/.exec(name);
  if (fromName?.[1] !== undefined) return Number.parseFloat(fromName[1]);

  return 0;
}

/** Best-available publish date: Unix attribute, then datetime attribute, then relative text. */
function chapterPublishDate(timeSelection: CheerioSelection, releaseAttribute: string | undefined): Date | undefined {
  const fromUnix =
    parseUnixSeconds(releaseAttribute) ??
    parseUnixSeconds(timeSelection.attr("data-release-at")) ??
    parseUnixSeconds(timeSelection.attr("data-chapter-release"));
  if (fromUnix !== undefined) return fromUnix;

  const fromDatetime = parseSiteDatetime(timeSelection.attr("datetime") ?? timeSelection.attr("title"));
  if (fromDatetime !== undefined) return fromDatetime;

  return parseRelativeDate(timeSelection.text());
}

/**
 * Parse every `li.wp-manga-chapter` row of a detail page or chapter-AJAX page.
 * The rows are returned in document order (the site defaults to number-desc).
 */
export function parseChapterRows($: CheerioAPI): MadaraDexChapterRow[] {
  const rows: MadaraDexChapterRow[] = [];
  const seen = new Set<string>();

  for (const element of $("li.wp-manga-chapter").toArray()) {
    const row = $(element);
    const anchor = row.find("a").first();
    let chapterId = chapterIdFromUrl(anchor.attr("href"));
    if (!chapterId) chapterId = (anchor.attr("data-local-chapter") ?? "").trim();
    if (!chapterId || seen.has(chapterId)) continue;

    const nameSelection = row.find(".mdxr-chapter-name").first();
    const name = decode((nameSelection.text() || anchor.text()).trim());
    const timeSelection = row.find("time.chapter-release-date").first();
    const publishDate = chapterPublishDate(
      timeSelection,
      nameSelection.attr("data-chapter-release") ?? row.find("time[data-release-at]").first().attr("data-release-at"),
    );

    seen.add(chapterId);
    rows.push({
      chapterId,
      title: name || `Chapter ${chapterId}`,
      chapNum: chapterNumber(nameSelection, chapterId, name),
      publishDate,
    });
  }

  return rows;
}

/**
 * Turn parsed rows into 0.9 chapters, newest first.
 *
 * 0.9 requires descending `chapNum`; the site's own order is already number-desc and
 * the rows from later AJAX pages are older, so sorting by number keeps them stable.
 * `sortingIndex` counts down from the chapter count (newest = highest).
 */
export function buildChapters(rows: readonly MadaraDexChapterRow[], sourceManga: SourceManga): Chapter[] {
  const unique: MadaraDexChapterRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.chapterId)) continue;
    seen.add(row.chapterId);
    unique.push(row);
  }

  const sorted = [...unique].sort((left, right) => right.chapNum - left.chapNum);
  const total = sorted.length;
  return sorted.map((row, index) => ({
    chapterId: row.chapterId,
    sourceManga,
    langCode: "en",
    chapNum: row.chapNum,
    title: row.title,
    publishDate: row.publishDate,
    sortingIndex: total - index,
  }));
}

/**
 * Chapter page image URLs, in reading order.
 *
 * The images live in `data-mdx-protected-src`; `src` is empty until the site's
 * image-protection JS has solved Turnstile and set `mdx_ready`. The plain src/lazy
 * attributes are kept as fallbacks for chapters the plugin does not protect.
 */
const CHAPTER_IMAGE_SELECTORS: readonly string[] = [
  "div.reading-content div.page-break img",
  "div.reading-content img",
  "div.reading-content .wp-manga-chapter-img",
  ".wp-manga-chapter-img",
];

function collectImageSources($: CheerioAPI, selector: string): string[] {
  const pages: string[] = [];
  const seen = new Set<string>();
  for (const element of $(selector).toArray()) {
    const image = $(element);
    const protectedSource = (image.attr("data-mdx-protected-src") ?? "").trim();
    const source = protectedSource || firstAttribute(image, ["data-src", "data-lazy-src", "data-cfsrc", "src"]);
    const url = resolveUrl(source);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    pages.push(url);
  }
  return pages;
}

/** Chapter page (/title/<slug>/<chapterId>/) -> page image URLs in order. */
export function parseChapterPages($: CheerioAPI): string[] {
  for (const selector of CHAPTER_IMAGE_SELECTORS) {
    const pages = collectImageSources($, selector);
    if (pages.length > 0) return pages;
  }
  return [];
}

/**
 * Image variant of 0.9's `ChapterDetails` union (the one this extension produces).
 * Declaring it explicitly keeps `pages` accessible to callers.
 */
export type MadaraDexChapterDetails = {
  id: string;
  mangaId: string;
  pages: string[];
};

/** Chapter page -> 0.9 ChapterDetails (throws when the page has no usable image URLs). */
export function parseChapterDetails(
  $: CheerioAPI,
  mangaId: string,
  chapterId: string,
  chapterUrl: string,
): MadaraDexChapterDetails {
  const pages = parseChapterPages($);
  if (pages.length === 0) {
    throw new Error(
      `MadaraDex found no page images for chapterId "${chapterId}" (mangaId "${mangaId}") at ${chapterUrl}.`,
    );
  }
  return { id: chapterId, mangaId, pages };
}

/** "4.6/5", or "" when the card shows no usable rating. */
function ratingLabel(rating: number | undefined): string {
  if (rating === undefined || !Number.isFinite(rating) || rating <= 0) return "";
  return `${rating.toFixed(1)}/5`;
}

/** Append the rating to a card subtitle; the base text stays exactly as it was. */
export function withRating(text: string, rating: number | undefined): string {
  const base = text.trim();
  const label = ratingLabel(rating);
  if (label === "") return base;
  return base === "" ? label : `${base} \u2022 ${label}`;
}

/** Rating carried by `span.mdxr-card-rating` (aria-label "Rating 5.0 out of 5", visible text "5.0"). */
function parseCardRating(card: CheerioSelection): number | undefined {
  const element = card.find("span.mdxr-card-rating").first();
  const label = element.attr("aria-label") ?? "";
  const fromLabel = /([0-9]+(?:\.[0-9]+)?)\s*out of\s*5/i.exec(label)?.[1];
  const raw = fromLabel ?? element.text().trim();
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** One parsed listing/search/home card, before it is mapped to a 0.9 item type. */
export type MadaraDexCardItem = {
  mangaId: string;
  title: string;
  imageUrl: string;
  subtitle: string;
  rating?: number;
  chapterId?: string;
  chapterTitle?: string;
  publishDate?: Date;
};

/** Home page selectors for the two carousels that only exist once on the page. */
const NEW_CARD_SELECTOR = "#mdxr-new-track article.mdxr-card, section#new-titles article.mdxr-card";
const LATEST_CARD_SELECTOR = "section#latest-updates article.mdxr-card, article.mdxr-card.mdxr-update-card";
const LISTING_CARD_SELECTOR = "div.mdxr-index-grid article.mdxr-card";

/** Shared card parser: cover link, title link, cover image, newest-chapter shortcut. */
function parseCard($: CheerioAPI, card: CheerioSelection): MadaraDexCardItem | undefined {
  const coverLink = card.find("a.mdxr-cover-link").first();
  const titleLink = card.find("h3 a").first();
  const href = coverLink.attr("href") ?? titleLink.attr("href") ?? "";
  const mangaId = slugFromTitleUrl(href);
  const title = decode((titleLink.attr("title") ?? titleLink.text()).trim());
  if (!mangaId || !title) return undefined;

  const cover = card.find("img.mdxr-cover").first();
  const imageUrl = resolveUrl(firstAttribute(cover, ["src", "data-src", "data-lazy-src"]));

  const shortcut = card.find("a.mdxr-chapter-button").first();
  let chapterId = chapterIdFromUrl(shortcut.attr("href"));
  if (!chapterId) chapterId = (shortcut.attr("data-local-chapter") ?? "").trim();
  const shortcutName = shortcut.find(".mdxr-chapter-shortcut-name").first();
  const chapterTitle = decode((shortcutName.attr("title") ?? shortcutName.text()).trim());

  const time = card.find("time").first();
  const publishDate = chapterPublishDate(
    time,
    shortcut.find("time[data-release-at]").first().attr("data-release-at") ?? time.attr("data-release-at"),
  );

  const chapterCount = decode(card.find("p.mdxr-card-count").first().text().trim());
  const typeBadge = decode(card.find(".mdxr-type-badge").first().text().trim());
  const rating = parseCardRating(card);

  return {
    mangaId,
    title,
    imageUrl,
    subtitle: chapterTitle || chapterCount || typeBadge,
    rating,
    chapterId: chapterId || undefined,
    chapterTitle: chapterTitle || undefined,
    publishDate,
  };
}

function parseCards($: CheerioAPI, selector: string): MadaraDexCardItem[] {
  const cards: MadaraDexCardItem[] = [];
  const seen = new Set<string>();
  for (const element of $(selector).toArray()) {
    const item = parseCard($, $(element));
    if (item === undefined || seen.has(item.mangaId)) continue;
    seen.add(item.mangaId);
    cards.push(item);
  }
  return cards;
}

/** Index/search/home cards, deduplicated by mangaId in document order. */
export function parseListingItems($: CheerioAPI): MadaraDexCardItem[] {
  const scoped = parseCards($, LISTING_CARD_SELECTOR);
  return scoped.length > 0 ? scoped : parseCards($, "article.mdxr-card");
}

export function toSearchResults(cards: readonly MadaraDexCardItem[]): SearchResultItem[] {
  return cards.map((card) => ({
    mangaId: card.mangaId,
    title: card.title,
    imageUrl: card.imageUrl,
    subtitle: withRating(card.subtitle, card.rating),
  }));
}

export function toSimpleItems(cards: readonly MadaraDexCardItem[]): SimpleCarouselItem[] {
  return cards.map((card) => ({
    type: "simpleCarouselItem",
    mangaId: card.mangaId,
    imageUrl: card.imageUrl,
    title: card.title,
    subtitle: withRating(card.subtitle, card.rating),
  }));
}

export function toProminentItems(cards: readonly MadaraDexCardItem[]): ProminentCarouselItem[] {
  return cards.map((card) => ({
    type: "prominentCarouselItem",
    mangaId: card.mangaId,
    imageUrl: card.imageUrl,
    title: card.title,
    subtitle: withRating(card.subtitle, card.rating),
  }));
}

/** `chapterUpdatesCarouselItem` when the card exposes a chapter, otherwise a simple item. */
export function toChapterUpdateItems(cards: readonly MadaraDexCardItem[]): DiscoverSectionItem[] {
  return cards.map((card): DiscoverSectionItem => {
    if (card.chapterId) {
      const item: ChapterUpdatesCarouselItem = {
        type: "chapterUpdatesCarouselItem",
        mangaId: card.mangaId,
        chapterId: card.chapterId,
        imageUrl: card.imageUrl,
        title: card.title,
        subtitle: withRating(card.chapterTitle ?? card.subtitle, card.rating),
        publishDate: card.publishDate,
      };
      return item;
    }
    return {
      type: "simpleCarouselItem",
      mangaId: card.mangaId,
      imageUrl: card.imageUrl,
      title: card.title,
      subtitle: withRating(card.subtitle, card.rating),
    };
  });
}

/**
 * The home page renders four popularity shelves (day/week/month/all) but only one is
 * visible: the week shelf is the default and the one the home page advertises.
 * Fall back to the first visible/first shelf if the theme changes its default.
 */
function popularCardsSelector($: CheerioAPI): string {
  const shelfPeriods = ["week", "month", "all", "day"];
  const preferred = $("div[data-popularity-shelf='week']");
  if (preferred.length === 0) {
    const visiblePeriod = $("div[data-popularity-shelf]:not([hidden])").first().attr("data-popularity-shelf");
    if (visiblePeriod !== undefined) shelfPeriods.unshift(visiblePeriod);
  }
  for (const period of shelfPeriods) {
    const selector = `div[data-popularity-shelf='${period}'] article.mdxr-card`;
    if ($(selector).length > 0) return selector;
  }
  return "section#popular article.mdxr-card.mdxr-popular-card";
}

/** "Hot Popular this week" shelf: prominent items with the site's rank/type subtitle. */
export function parsePopularItems($: CheerioAPI): ProminentCarouselItem[] {
  const items: ProminentCarouselItem[] = [];
  const seen = new Set<string>();
  for (const element of $(popularCardsSelector($)).toArray()) {
    const card = $(element);
    const base = parseCard($, card);
    if (base === undefined || seen.has(base.mangaId)) continue;
    seen.add(base.mangaId);

    const rank = decode(card.find(".mdxr-popular-rank").first().text().trim());
    const type = decode(card.find(".mdxr-popular-type").first().text().trim());
    const subtitle = withRating([rank, type].filter((part) => part !== "").join(" · ") || base.subtitle, base.rating);
    items.push({
      type: "prominentCarouselItem",
      mangaId: base.mangaId,
      imageUrl: base.imageUrl,
      title: base.title,
      subtitle,
    });
  }
  return items;
}

/** "New on MadaraDex" shelf. */
export function parseNewItems($: CheerioAPI): SimpleCarouselItem[] {
  return toSimpleItems(parseCards($, NEW_CARD_SELECTOR));
}

/** "Latest updates" shelf (chapterUpdates carousel items). */
export function parseLatestUpdateItems($: CheerioAPI): DiscoverSectionItem[] {
  return toChapterUpdateItems(parseCards($, LATEST_CARD_SELECTOR));
}

/** Route a home-page section id to its parser (ids match models.DISCOVER_SECTIONS). */
export function parseHomeSectionItems($: CheerioAPI, sectionId: string): DiscoverSectionItem[] {
  switch (sectionId) {
    case "hot_popular":
      return parsePopularItems($);
    case "new_titles":
      return parseNewItems($);
    case "latest_updates":
      return parseLatestUpdateItems($);
    default:
      return [];
  }
}

/** Whether a listing/search page has a next page (site pagination nav). */
export type MadaraDexPageInfo = {
  hasNext: boolean;
  currentPage?: number;
  totalPages?: number;
};

export function readListingPagination($: CheerioAPI): MadaraDexPageInfo {
  const nav = $("nav.mdxr-index-pagination").first();
  const countText = (nav.length > 0 ? nav.find(".mdxr-index-page-count") : $(".mdxr-index-page-count")).first().text();
  const match = /Page\s+(\d+)\s+of\s+(\d+)/i.exec(countText);
  const hasNextLink = nav.find("a[rel='next']").length > 0 || $("a[rel='next']").length > 0;

  if (match?.[1] !== undefined && match[2] !== undefined) {
    const currentPage = Number(match[1]);
    const totalPages = Number(match[2]);
    return { hasNext: currentPage < totalPages, currentPage, totalPages };
  }
  return { hasNext: hasNextLink };
}

/** Chapter-list pagination of a detail page / chapter-AJAX page. */
export type MadaraDexChapterPagination = {
  hasNext: boolean;
  currentPage?: number;
  totalPages?: number;
  totalChapters?: number;
};

export function readChapterPagination($: CheerioAPI): MadaraDexChapterPagination {
  const nav = $("nav.mdxr-chapter-toolbar").first();
  const text = nav.text();
  const pages = /Page\s+(\d+)\s+of\s+(\d+)/i.exec(text);
  const chapters = /\((\d+)\s+chapters?\)/i.exec(text);
  return {
    hasNext: nav.find("a[rel='next']").length > 0,
    currentPage: pages?.[1] !== undefined ? Number(pages[1]) : undefined,
    totalPages: pages?.[2] !== undefined ? Number(pages[2]) : undefined,
    totalChapters: chapters?.[1] !== undefined ? Number(chapters[1]) : undefined,
  };
}

/**
 * Genre options of the advanced search form.
 *
 * The index filter form (`/all/`) renders a tri-state genre list whose select names are
 * `genre_state[<term id>]`; those numeric ids are what `genre_state[..]=include` expects
 * in a listing URL (verified live: the filtered index had fewer pages and every card
 * carried the selected genre).
 */
export function parseGenres($: CheerioAPI): MadaraDexGenre[] {
  const genres: MadaraDexGenre[] = [];
  const seen = new Set<string>();

  for (const element of $("div.mdxr-genre-control").toArray()) {
    const control = $(element);
    const name = control.find("select[name^='genre_state[']").first().attr("name") ?? "";
    const idMatch = /genre_state\[(\d+)\]/.exec(name);
    const id = idMatch?.[1];
    if (id === undefined || seen.has(id)) continue;

    const label = control.find("label[data-genre-fallback]").first();
    const buttonLabel = control.find("button.mdxr-genre-button span").not(".mdxr-genre-symbol").first().text();
    const title = decode((label.contents().first().text() || buttonLabel).trim());
    if (!title) continue;

    seen.add(id);
    genres.push({ id, title });
  }

  genres.sort((left, right) => left.title.localeCompare(right.title));
  return genres;
}
