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
import { chapterIdFromHref, DOMAIN, isPlainRecord, slugFromHref } from "./models";

/** Trimmed text of the first element matching `selector`, or "". */
function textOf($: CheerioAPI, selector: string): string {
  return ($(selector).first().text() ?? "").replace(/\s+/g, " ").trim();
}

/** Attribute of the first element matching `selector`, or "". */
function attributeOf($: CheerioAPI, selector: string, name: string): string {
  return ($(selector).first().attr(name) ?? "").trim();
}

/** A 0..1 rating from the site's "4.8 out of 5" / "4.8 / 5" strings. */
function toUnitRating(value: string): number | undefined {
  const match = /([0-9]+(?:\.[0-9]+)?)/.exec(value);
  if (!match) return undefined;
  const rating = Number.parseFloat(match[1] ?? "");
  if (!Number.isFinite(rating) || rating <= 0) return undefined;
  return Math.max(0, Math.min(1, rating / 5));
}

/** The site's status pill ("● OnGoing") as a readable status. */
function mapStatus(value: string): string {
  const raw = value.toLowerCase();
  if (raw.includes("ongoing") || raw.includes("on-going")) return "Ongoing";
  if (raw.includes("hiatus") || raw.includes("on hold") || raw.includes("on-hold")) return "On Hiatus";
  if (raw.includes("cancel") || raw.includes("dropped")) return "Cancelled";
  if (raw.includes("complet") || raw.includes("end")) return "Completed";
  return value.replace(/^[^A-Za-z]+/, "").trim() || "Unknown";
}

/** One genre link of the title page (/manhwa-genre/<slug>/). */
function parseGenres($: CheerioAPI): TagSection[] {
  const tags: Tag[] = [];
  const seen = new Set<string>();
  for (const element of $(".mt-detail-genres a").toArray()) {
    const label = ($(element).text() ?? "").replace(/\s+/g, " ").trim();
    const match = /\/manhwa-genre\/([^/?#]+)/.exec($(element).attr("href") ?? "");
    const id = match?.[1] ?? "";
    if (label === "" || id === "" || seen.has(id)) continue;
    seen.add(id);
    tags.push({ id, title: label });
  }
  return tags.length > 0 ? [{ id: "genres", title: "Genres", tags }] : [];
}

/** The facts table (`details.mt-information dl`) as key/value pairs. */
function parseInformation($: CheerioAPI): Record<string, string> {
  const info: Record<string, string> = {};
  for (const term of $("details.mt-information dt").toArray()) {
    const key = ($(term).text() ?? "").replace(/\s+/g, " ").trim();
    const value = ($(term).next("dd").text() ?? "").replace(/\s+/g, " ").trim();
    if (key !== "" && value !== "") info[key] = value;
  }
  return info;
}

/** Author/artist name from the creators list (label span followed by the name). */
function parseCreator($: CheerioAPI, role: string): string | undefined {
  const wanted = role.toLowerCase();
  for (const element of $(".mt-creators a").toArray()) {
    const label = ($(element).find("span").first().text() ?? "").trim().toLowerCase();
    if (label !== wanted) continue;
    const full = ($(element).text() ?? "").replace(/\s+/g, " ").trim();
    // The label span prefixes the name: "Author Studio Nine" -> "Studio Nine".
    const name = full.toLowerCase().startsWith(label) ? full.slice(label.length).trim() : full;
    if (name !== "") return name;
  }
  return undefined;
}

/** Title page -> SourceManga. */
export function parseMangaDetails($: CheerioAPI, mangaId: string): SourceManga {
  const primaryTitle = textOf($, ".mt-detail-info h1") || textOf($, "h1") || mangaId;
  const thumbnailUrl =
    attributeOf($, ".mt-detail-cover img", "src") || attributeOf($, ".mt-detail-cover img", "data-src");
  const synopsis = textOf($, ".summary__content") || textOf($, ".description-summary");
  const statusText = textOf($, ".mt-status-pill");
  const rating = toUnitRating(textOf($, ".mt-detail-rating strong") || textOf($, ".mt-detail-rating"));
  const author = parseCreator($, "Author");
  const artist = parseCreator($, "Artist");

  return {
    mangaId,
    mangaInfo: {
      primaryTitle,
      secondaryTitles: [],
      thumbnailUrl,
      synopsis,
      contentRating: ContentRating.ADULT,
      status: mapStatus(statusText),
      author,
      artist,
      rating,
      tagGroups: parseGenres($),
      additionalInfo: parseInformation($),
      shareUrl: `${DOMAIN}/manhwa/${mangaId}/`,
    },
  };
}

/** Numeric chapter number from a "Chapter 36" / "Chapter 36 raw" label, or 0. */
function chapterNumber(label: string): number {
  const match = /([0-9]+(?:\.[0-9]+)?)/.exec(label);
  if (!match) return 0;
  const value = Number.parseFloat(match[1] ?? "");
  return Number.isFinite(value) ? value : 0;
}

/**
 * Chapter rows (li.wp-manga-chapter) -> Chapter[].
 *
 * Works for both the title page's own list and the `ajax/chapters/` fragment. Ids are the
 * site's slugs, so "raw" releases keep their own entry instead of colliding with the normal one.
 */
export function parseChapters($: CheerioAPI, sourceManga: SourceManga): Chapter[] {
  const chapters: Chapter[] = [];
  const seen = new Set<string>();

  for (const element of $("li.wp-manga-chapter").toArray()) {
    const anchor = $(element).find("a").first();
    const href = anchor.attr("href") ?? "";
    const chapterId = chapterIdFromHref(href);
    if (chapterId === "" || seen.has(chapterId)) continue;
    seen.add(chapterId);

    const label = (anchor.text() ?? "").replace(/\s+/g, " ").trim() || chapterId;
    const dateText = ($(element).find(".chapter-release-date, time").first().text() ?? "")
      .replace(/\s+/g, " ")
      .trim();
    const parsedDate = dateText === "" ? undefined : new Date(dateText);
    const publishDate =
      parsedDate !== undefined && !Number.isNaN(parsedDate.getTime()) ? parsedDate : undefined;

    chapters.push({
      chapterId,
      sourceManga,
      langCode: "en",
      chapNum: chapterNumber(label),
      title: label,
      publishDate,
    });
  }

  // Newest first; sortingIndex then orders the list oldest -> newest in the app.
  chapters.sort((left, right) => right.chapNum - left.chapNum);
  const total = chapters.length;
  return chapters.map((chapter, index) => ({ ...chapter, sortingIndex: total - index }));
}

/**
 * Chapter page -> page image URLs.
 *
 * The Ember reader leaves `src` empty and puts the real URL in `data-src` (its own
 * chapter-loader script copies it over), so the data attributes are preferred.
 */
export function parseChapterPages($: CheerioAPI): string[] {
  const pages: string[] = [];
  const seen = new Set<string>();
  const images = $("div.reading-content img, img.wp-manga-chapter-img").toArray();

  for (const element of images) {
    const image = $(element);
    const source = [
      image.attr("data-src"),
      image.attr("data-lazy-src"),
      image.attr("data-cfsrc"),
      image.attr("src"),
    ]
      .map((value) => (value ?? "").trim())
      .find((value) => value !== "" && !value.startsWith("data:"));
    if (source === undefined) continue;
    const url = source.startsWith("http")
      ? source
      : `${DOMAIN}${source.startsWith("/") ? "" : "/"}${source}`;
    if (seen.has(url)) continue;
    seen.add(url);
    pages.push(url);
  }

  return pages;
}

/**
 * Discover rail cards -> items.
 *
 * `featuredCarouselItem` for the top rail, `simpleCarouselItem` for the new rail and
 * `chapterUpdatesCarouselItem` for the "Recently updated" rail whose cards carry the newest
 * chapter link (`div.ember-card-chapters .chapter a`).
 */
export function parseDiscoverCards(
  $: CheerioAPI,
  selector: string,
  kind: "featured" | "simple" | "chapterUpdates",
): DiscoverSectionItem[] {
  const items: DiscoverSectionItem[] = [];
  const seen = new Set<string>();

  for (const element of $(selector).toArray()) {
    const card = $(element);
    const cover = card.find("a.ember-card-cover").first();
    const mangaId =
      slugFromHref(cover.attr("href") ?? "") || slugFromHref(card.find("h3 a").first().attr("href") ?? "");
    if (mangaId === "" || seen.has(mangaId)) continue;
    seen.add(mangaId);

    const title =
      (card.find("h3 a").first().text() ?? "").replace(/\s+/g, " ").trim() ||
      (cover.attr("aria-label") ?? "").trim() ||
      mangaId;

    const image = card.find("img").first();
    const imageUrl = ["src", "data-src", "data-lazy-src"]
      .map((name) => (image.attr(name) ?? "").trim())
      .find((value) => value !== "" && !value.startsWith("data:")) ?? "";

    if (kind === "chapterUpdates") {
      const chapterAnchor = card.find(".ember-card-chapters .chapter a").first();
      const chapterId = chapterIdFromHref(chapterAnchor.attr("href") ?? "");
      if (chapterId === "") continue;
      const label = (chapterAnchor.text() ?? "").replace(/\s+/g, " ").trim();
      items.push({
        type: "chapterUpdatesCarouselItem",
        mangaId,
        chapterId,
        imageUrl,
        title,
        subtitle: label !== "" ? label : `Chapter ${chapterId}`,
      });
      continue;
    }

    if (kind === "featured") {
      items.push({ type: "featuredCarouselItem", mangaId, imageUrl, title, supertitle: "Popular this week" });
      continue;
    }

    items.push({ type: "simpleCarouselItem", mangaId, imageUrl, title });
  }

  return items;
}

/** The live-search AJAX answer -> SearchResultItems (it carries only title and URL). */
export function parseSearchResults(payload: unknown): SearchResultItem[] {
  if (!isPlainRecord(payload)) return [];
  const data = payload["data"];
  if (!Array.isArray(data)) return [];

  const items: SearchResultItem[] = [];
  const seen = new Set<string>();
  for (const entry of data) {
    if (!isPlainRecord(entry)) continue;
    const title = typeof entry["title"] === "string" ? entry["title"].trim() : "";
    const url = typeof entry["url"] === "string" ? entry["url"] : "";
    const mangaId = slugFromHref(url);
    if (title === "" || mangaId === "" || seen.has(mangaId)) continue;
    seen.add(mangaId);
    items.push({ mangaId, title, imageUrl: "", contentRating: ContentRating.ADULT });
  }
  return items;
}
