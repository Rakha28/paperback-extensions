import { createRuntime, loadExtension, check, checkAsync, assert, assertEqual } from "./runtime.mjs";
import { createManhwaToonHandlers, CDN, DOMAIN } from "./fixtures-manhwatoon.mjs";

function headerValue(headers, name) {
  if (!headers) return undefined;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return undefined;
}

export async function verifyManhwaToon(bundlePath) {
  const fixture = createManhwaToonHandlers();
  const runtime = createRuntime({ handlers: fixture.handlers });
  let loaded = null;

  check("ManhwaToon: bundle loads and exports the extension", () => {
    loaded = loadExtension(bundlePath, runtime);
    assertEqual(loaded.name, "ManhwaToon", "exported extension name");
    return loaded.name;
  });
  if (!loaded) return;
  const ext = loaded.extension;

  await checkAsync("ManhwaToon: initialise() registers interceptors", async () => {
    await ext.initialise();
    assert(runtime.interceptors.length >= 2, "at least 2 interceptors registered, got " + runtime.interceptors.length);
    return runtime.interceptors.map((entry) => entry.id);
  });

  const details = await checkAsync("ManhwaToon: getMangaDetails parses the title page", async () =>
    ext.getMangaDetails("new-town-massage"),
  );
  if (details) {
    const info = details.mangaInfo;
    check("ManhwaToon: title, cover, status and rating", () => {
      assertEqual(info.primaryTitle, "New Town Massage", "title");
      assertEqual(info.thumbnailUrl, CDN + "/New-Town-Massage-1319.jpg", "cover");
      assertEqual(info.status, "Ongoing", "status");
      assertEqual(info.rating, 0.96, "rating is 4.8/5");
      assertEqual(info.author, "Studio Nine", "author");
      assertEqual(info.artist, "Ink Line", "artist");
      return info.primaryTitle;
    });
    check("ManhwaToon: genres and the information table", () => {
      assertEqual(info.tagGroups.length, 1, "one tag group");
      assertEqual(info.tagGroups[0].tags.map((tag) => tag.title).join(","), "Adult,Drama", "genres");
      assertEqual(info.additionalInfo.Chapters, "36", "chapters fact");
      assertEqual(info.shareUrl, DOMAIN + "/manhwa/new-town-massage/", "share url");
      return info.additionalInfo;
    });
  }

  const chapters = await checkAsync("ManhwaToon: getChapters reads the slug-scoped chapter list", async () =>
    ext.getChapters(details, undefined),
  );
  if (chapters) {
    check("ManhwaToon: chapter ids are the site slugs, newest first with sortingIndex", () => {
      assertEqual(chapters.length, 3, "duplicate chapter 1 collapsed");
      assertEqual(chapters.map((chapter) => chapter.chapterId).join(","), "chapter12,chapter2,chapter1", "ids");
      assertEqual(chapters[0].chapNum, 12, "newest chapNum");
      assertEqual(chapters.map((chapter) => chapter.sortingIndex).join(","), "3,2,1", "sortingIndex");
      assertEqual(chapters[0].sourceManga.mangaId, "new-town-massage", "chapter source manga");
      return chapters[0].title;
    });
    check("ManhwaToon: the chapter list is a POST to ajax/chapters/ with an empty body", () => {
      assertEqual(fixture.state.chapterListBodies.length, 1, "one chapter list request");
      assertEqual(fixture.state.chapterListBodies[0], "", "empty form body");
      return fixture.state.chapterListBodies[0];
    });
  }

  const chapterDetails = await checkAsync("ManhwaToon: getChapterDetails reads the page images", async () =>
    ext.getChapterDetails(chapters[0]),
  );
  if (chapterDetails) {
    check("ManhwaToon: page images prefer data-src and resolve relative URLs", () => {
      assertEqual(chapterDetails.pages.length, 2, "duplicates collapsed");
      assertEqual(
        chapterDetails.pages.join(","),
        CDN + "/WP-manga/data/manga_1/chapter1/1-01_result.jpg," + DOMAIN + "/WP-manga/data/manga_1/chapter1/1-02_result.jpg",
        "pages",
      );
      return chapterDetails.pages;
    });
    await checkAsync("ManhwaToon: CDN images carry the site Referer", async () => {
      await runtime.Application.scheduleRequest({ url: chapterDetails.pages[0], method: "GET" });
      const referer = fixture.state.cdnReferers.pop();
      assertEqual(referer, DOMAIN + "/", "the CDN needs a manhwatoon.com Referer");
      const recorded = runtime.requests.filter((entry) => entry.url === chapterDetails.pages[0]).pop();
      assertEqual(headerValue(recorded.headers, "user-agent"), "PaperBack/0.9 (harness)", "app user agent sent");
      return referer;
    });
  }

  const sections = await checkAsync("ManhwaToon: three discover sections", async () => ext.getDiscoverSections());
  if (sections) {
    check("ManhwaToon: section ids and types", () => {
      assertEqual(sections.length, 3, "three sections");
      assertEqual(sections.map((section) => section.id).join(","), "popular,new,latest", "ids");
      assertEqual(sections.map((section) => section.type).join(","), "0,1,3", "types");
      return sections.map((section) => section.type);
    });

    const popular = await checkAsync("ManhwaToon: the popular rail is a featured carousel", async () =>
      ext.getDiscoverSectionItems(sections[0], undefined),
    );
    if (popular) {
      check("ManhwaToon: featured items read the ember card", () => {
        assertEqual(popular.items.length, 2, "two cards");
        assertEqual(popular.items[0].type, "featuredCarouselItem", "featured type");
        assertEqual(popular.items[0].mangaId, "popular-one", "manga id");
        assertEqual(popular.items[0].title, "Popular One", "title");
        assertEqual(popular.items[0].imageUrl, CDN + "/popular-one.jpg", "cover");
        assertEqual(popular.metadata.completed, true, "one page");
        return popular.items[0];
      });
    }

    const latest = await checkAsync("ManhwaToon: the recently-updated rail is chapter updates", async () =>
      ext.getDiscoverSectionItems(sections[2], undefined),
    );
    if (latest) {
      check("ManhwaToon: chapter update items carry the newest chapter", () => {
        assertEqual(latest.items.length, 2, "two cards");
        assertEqual(latest.items[0].type, "chapterUpdatesCarouselItem", "update type");
        assertEqual(latest.items[0].mangaId, "secret-no-disclosure", "manga id");
        assertEqual(latest.items[0].chapterId, "secret-no-disclosure-chapter-8", "chapter id");
        assertEqual(latest.items[0].subtitle, "Chapter 8", "subtitle");
        return latest.items[0];
      });
    }
  }

  const search = await checkAsync("ManhwaToon: search uses the theme live-search action", async () =>
    ext.getSearchResults({ title: "new town massage" }, undefined, undefined),
  );
  if (search) {
    check("ManhwaToon: search results skip entries without a permalink", () => {
      assertEqual(search.items.length, 2, "two results");
      assertEqual(search.items[0].mangaId, "new-town-massage", "first id");
      assertEqual(search.items[1].mangaId, "love-and-risk", "second id");
      assertEqual(fixture.state.searchBodies.length, 1, "one search request");
      assertEqual(
        fixture.state.searchBodies[0],
        "action=wp-manga-search-manga&title=new%20town%20massage",
        "form body",
      );
      return search.items;
    });
  }
}
