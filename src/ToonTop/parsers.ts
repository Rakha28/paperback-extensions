// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * Pure ToonTop payload mappers (no network, no Application calls).
 *
 * Adapted from kitty-extensions-0.9 src/ToonTop/main.ts
 * (Copyright © 2026 kittycatgit, GPL-3.0-or-later, commit 24b0cd7a).
 */
import {
  ContentRating,
  type Chapter,
  type DiscoverSectionItem,
  type SearchResultItem,
  type SourceManga,
  type Tag,
  type TagSection,
} from "@paperback/types";
import type {
  ToonTopChapter,
  ToonTopFeedItem,
  ToonTopItem,
  ToonTopPagination,
  ToonTopReaderChapter,
  ToonTopRef,
  ToonTopStats,
} from "./models";

/**
 * The chapter feed's `number` is a running index (Chapter 126 is number 128 once the
 * .5 chapters and Chapter 0 are counted), so the number is read off the name first.
 */
export function chapterNumber(entry: { name: string; slug?: string }): number {
  const fromName = /(\d+(?:\.\d+)?)/.exec(entry.name)?.[1];
  if (fromName) {
    return Number(fromName);
  }

  const fromSlug = /chapter-(\d+)(?:-(\d+))?(?:$|-)/.exec(entry.slug ?? "")?.slice(1);
  if (fromSlug?.[0]) {
    return Number(fromSlug[1] ? `${fromSlug[0]}.${fromSlug[1]}` : fromSlug[0]);
  }

  return 0;
}

/** Chapter id handed to getChapterDetails: the slug (`chapter-40`), not the hsid-prefixed URL segment. */
export function chapterIdOf(entry: { slug?: string; url?: string }): string {
  if (entry.slug) return entry.slug;
  return (entry.url ?? "").split("/").filter(Boolean).pop() ?? "";
}

export function scoreOf(item: ToonTopItem, by: keyof ToonTopStats | "rating"): number {
  if (by === "rating") {
    return item.rating ?? 0;
  }

  return item.stats?.[by] ?? 0;
}

/** Normalise one snake_case home-rail row into the camelCase listing shape. */
export function fromFeed(row: ToonTopFeedItem): ToonTopItem {
  const count = row.stats?.chapters_count;
  return {
    ...row,
    isAdult: row.is_adult,
    stats: { views: row.stats?.views, bookmarksCount: row.stats?.bookmarks_count },
    ...(count ? { displayChapters: `${count} chapters` } : {}),
  };
}

export function hasMore(pagination: ToonTopPagination | undefined, page: number): boolean {
  if (!pagination) {
    return false;
  }

  if (typeof pagination.has_next === "boolean") {
    return pagination.has_next;
  }

  return (pagination.total_pages ?? page) > page;
}

export function searchResultOf(item: ToonTopItem): SearchResultItem {
  const subtitle = [item.displayChapters, item.displayUpdated].filter(Boolean).join(" · ");
  return {
    mangaId: item.slug,
    title: item.name,
    imageUrl: item.cover ?? "",
    contentRating: item.isAdult ? ContentRating.ADULT : ContentRating.MATURE,
    ...(subtitle ? { subtitle } : {}),
  };
}

export function discoverItemOf(item: ToonTopItem, featured: boolean): DiscoverSectionItem {
  const contentRating = item.isAdult ? ContentRating.ADULT : undefined;
  if (featured) {
    return {
      type: "featuredCarouselItem",
      mangaId: item.slug,
      imageUrl: item.cover ?? "",
      title: item.name,
      ...(contentRating ? { contentRating } : {}),
      ...(item.summary ? { summary: item.summary } : {}),
    };
  }

  const subtitle = [item.displayChapters, item.displayUpdated].filter(Boolean).join(" · ");
  return {
    type: "simpleCarouselItem",
    mangaId: item.slug,
    imageUrl: item.cover ?? "",
    title: item.name,
    ...(contentRating ? { contentRating } : {}),
    ...(subtitle ? { subtitle } : {}),
  };
}

export function tagsOf(refs: ToonTopRef[] | undefined): Tag[] {
  return (refs ?? []).map((ref) => ({ id: ref.slug, title: ref.name }));
}

export function tagGroupsOf(manga: ToonTopItem): TagSection[] {
  const groups: TagSection[] = [];
  if (manga.genres?.length) {
    groups.push({ id: "genres", title: "Genres", tags: tagsOf(manga.genres) });
  }
  if (manga.tags?.length) {
    groups.push({ id: "tags", title: "Tags", tags: tagsOf(manga.tags) });
  }
  return groups;
}

/**
 * `altNames` holds `{ name, language }` objects; `secondaryTitles` is a plain string
 * array and the app rejects anything else.
 */
export function secondaryTitlesOf(manga: ToonTopItem): string[] {
  const secondaryTitles: string[] = [];
  for (const alt of manga.altNames ?? []) {
    const name = typeof alt === "string" ? alt : alt?.name;
    if (name && !secondaryTitles.includes(name)) {
      secondaryTitles.push(name);
    }
  }
  if (manga.altName && !secondaryTitles.includes(manga.altName)) {
    secondaryTitles.push(manga.altName);
  }
  return secondaryTitles;
}

/** Page image URLs from the reader payload: `images[]` first, then `pages[].url`. */
export function readerPagesOf(chapter: ToonTopReaderChapter | undefined): string[] {
  if (!chapter) return [];
  const images = chapter.images?.length
    ? chapter.images
    : (chapter.pages ?? []).map((page) => page.url ?? "");
  return images.filter((page) => !!page);
}

/** Build one Chapter; returns undefined when the row has no usable id. */
export function chapterOf(entry: ToonTopChapter, sourceManga: SourceManga): Chapter | undefined {
  const chapterId = chapterIdOf(entry);
  if (!chapterId) return undefined;

  const updated = entry.updatedAt ?? entry.updated_at;
  const published = updated ? new Date(updated) : undefined;
  return {
    chapterId,
    sourceManga,
    langCode: "en",
    chapNum: chapterNumber(entry),
    ...(entry.name ? { title: entry.name } : {}),
    ...(entry.group ? { version: entry.group } : {}),
    ...(published && !Number.isNaN(published.getTime()) ? { publishDate: published } : {}),
  };
}

/** Newest first by chapter number; sortingIndex then orders the list oldest -> newest in the app. */
export function orderChapters(chapters: Chapter[]): Chapter[] {
  chapters.sort((a, b) => b.chapNum - a.chapNum);
  const total = chapters.length;
  return chapters.map((chapter, index) => ({ ...chapter, sortingIndex: total - index }));
}
