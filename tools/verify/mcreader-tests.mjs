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

  await checkAsync("McReader: settings form runs the bypass in the extension's own web view", async () => {
    const form = await ext.getSettingsForm();
    const rows = form.getSections().flatMap((section) => section.items);
    const button = rows.find((item) => item.type === "buttonRow");
    assert(button, "no buttonRow in the settings form; the app web view crashes on device");
    const contexts = [];
    runtime.Application.executeInWebView = async (context) => {
      contexts.push(context);
      return {
        result: "McReader",
        storage: {
          cookies: [{ name: "cf_clearance", value: "harness-token", domain: "www.mgeko.cc", path: "/" }],
        },
      };
    };
    const press = runtime.Application.SelectorRegistry.selector(button.onSelect);
    await press();
    assertEqual(contexts.length, 1, "expected exactly one executeInWebView call");
    assertEqual(contexts[0].source.baseUrl, DOMAIN + "/", "the button opens the site root");
    assert(contexts[0].source.loadImages === false, "the solve must not load images");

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

    // The site's "Safe Mode" is the second section of the settings form, on by default.
    const toggle = form.getSections().flatMap((section) => section.items).find((item) => item.id === "safeMode");
    assert(toggle, "no Safe Mode toggle in the settings form");
    assertEqual(toggle.type, "toggleRow", "Safe Mode is a toggle row");
    assertEqual(toggle.value, true, "Safe Mode defaults to on");
    const setSafeMode = runtime.Application.SelectorRegistry.selector(toggle.onValueChange);
    await setSafeMode(false);
    assertEqual(runtime.Application.getState("McReader:safeMode"), false, "Safe Mode persisted");
    const reopened = await ext.getSettingsForm();
    const reopenedToggle = reopened.getSections().flatMap((section) => section.items).find((item) => item.id === "safeMode");
    assertEqual(reopenedToggle.value, false, "reopened settings form shows Safe Mode off");
    await setSafeMode(true);
    assertEqual(runtime.Application.getState("McReader:safeMode"), true, "Safe Mode restored");

    return button.id;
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
      assertEqual(sections.length, 4, "four sections");
      assertEqual(byId.popular_all_time.type, 0, "popular_all_time is featured");
      assertEqual(byId.top_rated.type, 2, "top_rated is prominentCarousel");
      assertEqual(byId.latest_updates.type, 1, "latest_updates is simpleCarousel");
      assertEqual(byId.genres.type, 4, "genres is a genre grid");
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
      const urls = runtime.requests.map((req) => req.url);
      assert(urls.some((url) => url.indexOf("/browse-comics/data/") !== -1 && url.indexOf("sort=latest") !== -1), "latest_updates requested sort=latest from the JSON endpoint");
      assert(urls.some((url) => url.indexOf("sort=popular_all_time") !== -1), "popular_all_time requested sort=popular_all_time");
      assert(urls.some((url) => url.indexOf("sort=rating") !== -1), "top_rated requested sort=rating");
      return true;
    });
    check("McReader: discover subtitles are consistent rating labels", () => {
      for (const id of ["popular_all_time", "top_rated", "latest_updates"]) {
        const page = sectionItems[id];
        assert(page && page.items.length === 2, "two items for " + id);
        for (const item of page.items) {
          assert(typeof item.subtitle === "string" && /^\d(?:\.\d)?\/5$/.test(item.subtitle), id + " subtitle is a rating label, got " + JSON.stringify(item.subtitle));
        }
      }
      return true;
    });
    check("McReader: popular_all_time items", () => {
      const page = sectionItems.popular_all_time;
      assert(page && page.items.length === 2, "two popular items");
      assertEqual(page.items[0].type, "featuredCarouselItem", "item type");
      assertEqual(page.items[0].mangaId, "popular_all_time-1", "item mangaId");
      assertEqual(page.items[0].subtitle, "4.6/5", "subtitle carries the star rating");
      return page.items.length;
    });
    check("McReader: top_rated items", () => {
      const page = sectionItems.top_rated;
      assert(page && page.items.length === 2, "two rated items");
      assertEqual(page.items[0].type, "prominentCarouselItem", "item type");
      assertEqual(page.items[0].mangaId, "rating-1", "item mangaId");
      return page.items.length;
    });
    check("McReader: latest_updates items and subtitle", () => {
      const page = sectionItems.latest_updates;
      assert(page && page.items.length === 2, "two updated items");
      assertEqual(page.items[0].type, "simpleCarouselItem", "item type");
      assertEqual(page.items[0].mangaId, "latest-1", "sorted by latest");
      assertEqual(page.items[0].subtitle, "4.6/5", "updated subtitle is the same rating format as later pages");
      assert((page.items[0].subtitle ?? "").indexOf("ago") === -1, "updated subtitle no longer includes the home added-time text");
      return page.items.length;
    });
    check("McReader: genres section items", () => {
      const page = sectionItems.genres;
      assert(page && page.items.length === 4, "four genre items, got " + (page ? page.items.length : "none"));
      assertEqual(page.items[0].type, "genresCarouselItem", "item type");
      assertEqual(page.items[0].name, "Action", "genre name");
      assertEqual(page.items[0].searchQuery.metadata.genres[0], "action", "genre slug");
      assertEqual(page.items[1].name, "Sci Fi", "chip label kept as the display name");
      assertEqual(page.items[1].searchQuery.metadata.genres[0], "sci_fi", "spaces in a chip slug become underscores");
      assertEqual(page.items[2].name, "Fantasy", "legacy genre label parsed too");
      return page.items.length;
    });
    const moreOne = await checkAsync("McReader: discover pagination page 1", async () => ext.getDiscoverSectionItems(sections.find((section) => section.id === "popular_all_time"), { page: 1 }));
    if (moreOne) {
      check("McReader: discover pagination next metadata", () => {
        assertEqual(moreOne.items.length, 2, "two browse items");
        assertEqual(moreOne.items[0].type, "featuredCarouselItem", "view-more item type matches the section type");
        assertIncludes(moreOne.items[0].subtitle ?? "", "4.6/5", "browse card subtitle carries the star rating");
        assert(moreOne.metadata && moreOne.metadata.page === 2, "next page metadata, got " + JSON.stringify(moreOne.metadata));
        assert(runtime.requests.some((req) => req.url.indexOf("/browse-comics/data/") !== -1 && req.url.indexOf("sort=popular_all_time") !== -1), "browse data endpoint called with the section sort");
        return moreOne.metadata;
      });
    }
    const moreTwo = await checkAsync("McReader: discover pagination last page", async () => ext.getDiscoverSectionItems(sections.find((section) => section.id === "popular_all_time"), { page: 2 }));
    if (moreTwo) {
      check("McReader: discover pagination ends", () => {
        assertEqual(moreTwo.items.length, 2, "two items on last page");
        assert(moreTwo.metadata === undefined || moreTwo.metadata.completed === true, "pagination ended, got " + JSON.stringify(moreTwo.metadata));
        return true;
      });
    }
  }

  const form = await checkAsync("McReader: getAdvancedSearchForm builds the site filters", async () => ext.getAdvancedSearchForm({ title: "", metadata: { genre: "fantasy" } }));
  if (form) {
    check("McReader: search form metadata round-trip", () => {
      const sections = form.getSections();
      assert(Array.isArray(sections) && sections.length === 3, "genres + status + type sections, got " + (sections ? sections.length : "none"));
      const serialized = JSON.stringify(sections);
      assertIncludes(serialized, "Fantasy", "genre options include Fantasy");
      assertIncludes(serialized, "flow", "genres are a multi-select row");
      assertIncludes(serialized, "Ongoing", "status options parsed from the page");
      assertIncludes(serialized, "Manhwa", "type options parsed from the page");
      const metadata = form.getSearchQueryMetadata();
      assert(Array.isArray(metadata.genres) && metadata.genres.length === 1 && metadata.genres[0] === "fantasy", "initial genres metadata, got " + JSON.stringify(metadata));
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

  const sorting = await checkAsync("McReader: getSortingOptions", async () => ext.getSortingOptions());
  if (sorting) {
    check("McReader: sorting options mirror the site", () => {
      assertEqual(sorting.length, 9, "nine sort values");
      assertEqual(sorting[0].id, "rating", "default first option");
      assertEqual(sorting[8].id, "za", "last option");
      return sorting.map((option) => option.id);
    });
  }

  await checkAsync("McReader: safe mode and filters reach the browse endpoint", async () => {
    runtime.Application.setState(false, "McReader:safeMode");
    const filtered = await ext.getSearchResults(
      { title: "", metadata: { genres: ["action", "fantasy"], status: "ongoing", type: "manhwa" } },
      undefined,
      { id: "az", label: "Title (A-Z)" },
    );
    assert(filtered && filtered.items.length === 2, "two filtered results");
    const url = runtime.requests.map((req) => req.url).filter((entry) => entry.indexOf("/browse-comics/data/") !== -1).pop();
    assertIncludes(url, "include_genres=action%2Cfantasy", "multiple genres are comma-joined");
    assertIncludes(url, "status=ongoing", "status filter forwarded");
    assertIncludes(url, "type=manhwa", "type filter forwarded");
    assertIncludes(url, "sort=az", "sorting option forwarded");
    assertIncludes(url, "safe_mode=0", "safe mode off forwarded");
    runtime.Application.setState(true, "McReader:safeMode");
    return url;
  });

  await checkAsync("McReader: safe mode is on by default", async () => {
    const page = await ext.getSearchResults({ title: "solo", metadata: {} }, undefined, undefined);
    assert(page && page.items.length === 2, "title search still works");
    const url = runtime.requests.map((req) => req.url).filter((entry) => entry.indexOf("/browse-comics/data/") !== -1).pop();
    assertIncludes(url, "safe_mode=1", "safe mode on by default");
    return url;
  });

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