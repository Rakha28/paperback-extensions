import { createRuntime, loadExtension, check, checkAsync, assert, assertEqual, assertIncludes } from "./runtime.mjs";
import { createMcReaderHandlers, DOMAIN } from "./fixtures-mcreader.mjs";

function headerValue(headers, name) {
  if (!headers) return undefined;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return undefined;
}

export async function verifyMcReader(bundlePath) {
  const fixture = createMcReaderHandlers();
  const runtime = createRuntime({ handlers: fixture.handlers });
  let loaded = null;

  check("McReader: bundle loads and exports the extension", () => {
    loaded = loadExtension(bundlePath, runtime);
    assertEqual(loaded.name, "McReader", "exported extension name");
    return loaded.name;
  });
  if (!loaded) return;
  const ext = loaded.extension;

  await checkAsync("McReader: initialise() registers interceptors", async () => {
    await ext.initialise();
    assert(runtime.interceptors.length >= 2, "at least 2 interceptors registered, got " + runtime.interceptors.length);
    return runtime.interceptors.map((entry) => entry.id);
  });

  await checkAsync("McReader: settings form exposes the 0.9 Cloudflare bypass web view", async () => {
    const form = await ext.getSettingsForm();
    const rows = form.getSections().flatMap((section) => section.items);
    const row = rows.find((item) => item.type === "webViewRow");
    assert(row, "no webViewRow in the settings form; 0.9 has no Discover cloud button");
    assertEqual(row.request.url, DOMAIN + "/", "the web view should open the site root");
    assertEqual(row.request.method, "GET", "the web view request method");
    assertEqual(row.request.headers.referer, DOMAIN + "/", "the web view must not be blocked as a hotlink");
    const complete = runtime.Application.SelectorRegistry.selector(row.onComplete);
    await complete([{ name: "cf_clearance", value: "harness-token", domain: "www.mgeko.cc", path: "/" }]);

    await runtime.Application.scheduleRequest({ url: DOMAIN + "/browse-comics", method: "GET" });
    let recorded = runtime.requests.filter((entry) => entry.url === DOMAIN + "/browse-comics").pop();
    let cookieHeader = String(recorded.headers.Cookie ?? recorded.headers.cookie ?? "");
    assert(
      cookieHeader.indexOf("cf_clearance=harness-token") !== -1,
      "cookies from the bypass web view must reach later requests, got: " + cookieHeader,
    );

    // The extension keeps its own copy, so losing the app cookie store entry keeps the clearance.
    for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
    await runtime.Application.scheduleRequest({ url: DOMAIN + "/browse-comics", method: "GET" });
    recorded = runtime.requests.filter((entry) => entry.url === DOMAIN + "/browse-comics").pop();
    cookieHeader = String(recorded.headers.Cookie ?? recorded.headers.cookie ?? "");
    assert(
      cookieHeader.indexOf("cf_clearance=harness-token") !== -1,
      "the bypass jar must survive the cookie store dropping the cookie, got: " + cookieHeader,
    );

    ext.jar.clear();
    return row.request.url;
  });
  const details = await checkAsync("McReader: getMangaDetails parses the page", async () => ext.getMangaDetails("solo-leveling"));
  if (details) {
    check("McReader: mangaInfo field mapping", () => {
      const info = details.mangaInfo;
      assertEqual(details.mangaId, "solo-leveling", "mangaId");
      assertEqual(info.primaryTitle, "Solo Leveling", "primaryTitle");
      assert(Array.isArray(info.secondaryTitles) && info.secondaryTitles.length === 2, "two secondary titles, got " + JSON.stringify(info.secondaryTitles));
      assertIncludes(info.secondaryTitles[0], "Na Honjaman", "secondary title retained");
      assertEqual(info.thumbnailUrl, "https://cdn.mgeko.cc/covers/solo.jpg", "thumbnailUrl");
      assertEqual(info.author, "Chugong", "author");
      assertEqual(info.artist, "Chugong", "artist");
      assertEqual(info.status, "Ongoing", "status");
      assertEqual(info.contentRating, "MATURE", "contentRating");
      assert(info.tagGroups && info.tagGroups[0] && info.tagGroups[0].tags.length === 3, "three genre tags");
      assertEqual(info.tagGroups[0].tags[0].id, encodeURI("Action"), "first tag id");
      assertIncludes(info.synopsis, "gates opened", "description parsed");
      assertIncludes(info.synopsis, "&", "description entity decoded");
      assertEqual(info.shareUrl, DOMAIN + "/manga/solo-leveling", "shareUrl");
      assert(typeof info.rating === "number" && Math.abs(info.rating - 0.88) < 1e-6, "rating from div.rating-star > strong normalized to 0..1, got " + JSON.stringify(info.rating));
      assertEqual(info.additionalInfo?.Rating, "4.4 / 5", "additionalInfo Rating");
      return info.primaryTitle;
    });

    const chapters = await checkAsync("McReader: getChapters parses the chapter list", async () => {
      const value = await ext.getChapters(details);
      assert(Array.isArray(value) && value.length === 3, "three chapters, got " + (Array.isArray(value) ? value.length : typeof value));
      return value;
    });
    if (chapters) {
      check("McReader: chapters newest-first and mapped", () => {
        assertEqual(chapters[0].chapNum, 3, "newest first chapNum");
        assertEqual(chapters[2].chapNum, 1, "third chapNum");
        assertEqual(chapters[0].chapterId, "9003", "chapterId from href");
        assertEqual(chapters[0].title, "Chapter 3", "chapter title");
        assertEqual(chapters[0].langCode, "en", "langCode");
        assert(Object.prototype.toString.call(chapters[0].publishDate) === "[object Date]", "publishDate Date");
        assert(chapters[0].sourceManga === details, "sourceManga reference");
        return chapters.map((chapter) => chapter.chapNum);
      });

      const chapterDetails = await checkAsync("McReader: getChapterDetails resolves page URLs", async () => ext.getChapterDetails(chapters[0]));
      if (chapterDetails) {
        check("McReader: page URL normalization", () => {
          assertEqual(chapterDetails.id, "9003", "chapter details id");
          assertEqual(chapterDetails.mangaId, "solo-leveling", "chapter details mangaId");
          assertEqual(chapterDetails.pages.length, 2, "two pages (empty src skipped)");
          assertEqual(chapterDetails.pages[0], "https://cdn.mgeko.cc/pages/1.jpg", "absolute page kept");
          assertEqual(chapterDetails.pages[1], "https://www.mgeko.cc/pages/2.jpg", "relative page resolved");
          return chapterDetails.pages;
        });
      }
    }
  }

  const sections = await checkAsync("McReader: getDiscoverSections", async () => ext.getDiscoverSections());
  if (sections) {
    check("McReader: discover section ids/types", () => {
      const byId = Object.fromEntries(sections.map((section) => [section.id, section]));
      assertEqual(sections.length, 3, "three sections");
      assertEqual(byId.most_viewed.type, 2, "most_viewed is prominentCarousel");
      assertEqual(byId.new.type, 1, "new is simpleCarousel");
      assertEqual(byId.updated.type, 1, "updated is simpleCarousel");
      return sections.map((section) => section.id);
    });

    check("McReader: getDiscoverSections performs no I/O", () => {
      assertEqual(fixture.state.jumboHits, 0, "jumbo page requested during section listing");
      return true;
    });

    const sectionItems = {};
    await checkAsync("McReader: discover items for all sections", async () => {
      for (const section of sections) {
        sectionItems[section.id] = await ext.getDiscoverSectionItems(section, undefined);
      }
    });
    check("McReader: discover uses the JSON grid for the first page", () => {
      assertEqual(fixture.state.jumboHits, 0, "jumbo requests after all section items");
      assert(runtime.requests.some((req) => req.url.indexOf("/browse-comics/data/") !== -1 && req.url.indexOf("sort=latest") !== -1), "updated section requested sort=latest from the JSON endpoint");
      assert(runtime.requests.some((req) => req.url.indexOf("sort=popular_all_time") !== -1), "most_viewed section requested sort=popular_all_time");
      return true;
    });
    check("McReader: discover subtitles are consistent rating labels", () => {
      for (const section of sections) {
        const page = sectionItems[section.id];
        assert(page && page.items.length === 2, "two items for " + section.id);
        for (const item of page.items) {
          assert(typeof item.subtitle === "string" && /^\d(?:\.\d)?\/5$/.test(item.subtitle), section.id + " subtitle is a rating label, got " + JSON.stringify(item.subtitle));
        }
      }
      return true;
    });
    check("McReader: most_viewed items", () => {
      const page = sectionItems.most_viewed;
      assert(page && page.items.length === 2, "two most-viewed items");
      assertEqual(page.items[0].type, "prominentCarouselItem", "item type");
      assertEqual(page.items[0].mangaId, "popular_all_time-1", "item mangaId");
      assertEqual(page.items[0].subtitle, "4.6/5", "most-viewed subtitle carries the star rating");
      return page.items.length;
    });
    check("McReader: new items", () => {
      const page = sectionItems.new;
      assert(page && page.items.length === 2, "two new items");
      assertEqual(page.items[0].type, "simpleCarouselItem", "item type");
      assertEqual(page.items[0].mangaId, "recently_added-1", "item mangaId");
      assertEqual(page.items[1].imageUrl, "https://www.mgeko.cc/covers/b2.jpg", "relative cover resolved");
      return page.items.length;
    });
    check("McReader: updated items and subtitle", () => {
      const page = sectionItems.updated;
      assert(page && page.items.length === 2, "two updated items");
      assertEqual(page.items[0].mangaId, "latest-1", "sorted by latest");
      assertEqual(page.items[0].subtitle, "4.6/5", "updated subtitle is the same rating format as later pages");
      assert((page.items[0].subtitle ?? "").indexOf("ago") === -1, "updated subtitle no longer includes the home added-time text");
      return page.items.length;
    });
    const moreOne = await checkAsync("McReader: discover pagination page 1", async () => ext.getDiscoverSectionItems(sections.find((section) => section.id === "most_viewed"), { page: 1 }));
    if (moreOne) {
      check("McReader: discover pagination next metadata", () => {
        assertEqual(moreOne.items.length, 2, "two browse items");
        assertEqual(moreOne.items[0].type, "prominentCarouselItem", "view-more item type matches the section type");
        assertIncludes(moreOne.items[0].subtitle ?? "", "4.6/5", "browse card subtitle carries the star rating");
        assert(moreOne.metadata && moreOne.metadata.page === 2, "next page metadata, got " + JSON.stringify(moreOne.metadata));
        assert(runtime.requests.some((req) => req.url.indexOf("/browse-comics/data/") !== -1 && req.url.indexOf("sort=popular_all_time") !== -1), "browse data endpoint called with the section sort");
        return moreOne.metadata;
      });
    }
    const moreTwo = await checkAsync("McReader: discover pagination last page", async () => ext.getDiscoverSectionItems(sections.find((section) => section.id === "most_viewed"), { page: 2 }));
    if (moreTwo) {
      check("McReader: discover pagination ends", () => {
        assertEqual(moreTwo.items.length, 2, "two items on last page");
        assert(moreTwo.metadata === undefined || moreTwo.metadata.completed === true, "pagination ended, got " + JSON.stringify(moreTwo.metadata));
        return true;
      });
    }
  }

  const form = await checkAsync("McReader: getAdvancedSearchForm builds a genre filter", async () => ext.getAdvancedSearchForm({ title: "", metadata: { genre: "fantasy" } }));
  if (form) {
    check("McReader: search form metadata round-trip", () => {
      const sections = form.getSections();
      assert(Array.isArray(sections) && sections.length >= 1, "form sections");
      const serialized = JSON.stringify(sections);
      assertIncludes(serialized, "Fantasy", "genre options include Fantasy");
      assertIncludes(serialized, "Any", "genre options include Any");
      const metadata = form.getSearchQueryMetadata();
      assertEqual(metadata.genre, "fantasy", "initial metadata genre");
      return metadata;
    });
  }

  const titleSearch = await checkAsync("McReader: getSearchResults title search", async () => ext.getSearchResults({ title: "solo", metadata: { genre: "fantasy" } }, undefined, undefined));
  if (titleSearch) {
    check("McReader: title search items", () => {
      assertEqual(titleSearch.items.length, 2, "two results");
      assertEqual(titleSearch.items[0].mangaId, "search-1", "first result id");
      assertEqual(titleSearch.items[0].title, "Searched One", "first result title");
      assertEqual(titleSearch.items[1].imageUrl, "https://www.mgeko.cc/covers/s2.jpg", "relative image resolved");
      assert(fixture.state.searchHits >= 1, "search endpoint called");
      assertIncludes(titleSearch.items[0].subtitle ?? "", "4.3/5", "search subtitle carries the star rating");
      assert(titleSearch.metadata && titleSearch.metadata.page === 2, "title search next page metadata, got " + JSON.stringify(titleSearch.metadata));
      return titleSearch.items.length;
    });
  }

  const titleSearchMore = await checkAsync("McReader: getSearchResults title search page 2", async () => ext.getSearchResults({ title: "solo", metadata: { genre: "fantasy" } }, { page: 2 }, undefined));
  if (titleSearchMore) {
    check("McReader: title search pagination ends", () => {
      assertEqual(titleSearchMore.items.length, 2, "two results on page 2");
      assert(titleSearchMore.metadata === undefined || titleSearchMore.metadata.completed === true, "pagination ended, got " + JSON.stringify(titleSearchMore.metadata));
      return true;
    });
  }

  const genreSearch = await checkAsync("McReader: getSearchResults genre browse", async () => ext.getSearchResults({ title: "", metadata: { genre: "fantasy" } }, undefined, undefined));
  if (genreSearch) {
    check("McReader: genre browse items", () => {
      assertEqual(genreSearch.items.length, 2, "two browse results");
      assertIncludes(genreSearch.items[0].mangaId, "genre-fantasy", "genre browse id prefix");
      assert(genreSearch.metadata && genreSearch.metadata.page === 2, "next page metadata");
      assertIncludes(genreSearch.items[0].subtitle ?? "", "4.4/5", "browse subtitle carries the star rating");
      return genreSearch.items.length;
    });
  }

  await checkAsync("McReader: cloudflareBypassCompleted stores cookies", async () => {
    await ext.cloudflareBypassCompleted?.({ url: DOMAIN, method: "GET" }, [{ name: "cf_clearance", value: "clear123", domain: "mgeko.cc", path: "/", expires: new Date(Date.now() + 3600000) }], {});
    await ext.getMangaDetails("solo-leveling");
    const sent = runtime.requests.some((req) => String(headerValue(req.headers, "Cookie") ?? "").indexOf("cf_clearance=clear123") !== -1);
    assert(sent, "no request carried the bypass cookie");
  });

  check("McReader: browser headers applied", () => {
    const sent = runtime.requests.some((req) => req.url.indexOf("mgeko.cc") !== -1 && headerValue(req.headers, "referer") === DOMAIN + "/");
    assert(sent, "no request carried the site referer");
    return true;
  });

  const cloudflareRuntime = createRuntime({ handlers: [{ match: () => true, status: 503, body: "<html>blocked</html>" }] });
  const cloudflareLoaded = loadExtension(bundlePath, cloudflareRuntime);
  await cloudflareLoaded.extension.initialise();
  await checkAsync("McReader: 503 maps to CloudflareError", async () => {
    let caught = null;
    try {
      await cloudflareLoaded.extension.getMangaDetails("solo-leveling");
    } catch (error) {
      caught = error;
    }
    assert(caught, "expected getMangaDetails to reject");
    assertEqual(caught.type, "cloudflareError", "error type");
    assert(caught.resolutionRequest && caught.resolutionRequest.url, "resolution request present");
    return caught.message;
  });
}