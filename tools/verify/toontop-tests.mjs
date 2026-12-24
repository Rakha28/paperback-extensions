// Offline verification for the ToonTop 0.9 bundle: deterministic fixtures, no network.
import {
  createRuntime,
  loadExtension,
  check,
  checkAsync,
  assert,
  assertEqual,
  assertIncludes,
} from "./runtime.mjs";
import {
  createToonTopHandlers,
  DOMAIN,
  API_DOMAIN,
  BUILD_ID,
  PAGE_HOST,
  COVER_BASE,
} from "./fixtures-toontop.mjs";

function headerValue(headers, name) {
  if (!headers) return undefined;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return undefined;
}

function findRow(form, id) {
  for (const section of form.getSections()) {
    for (const item of section.items ?? []) {
      if (item && item.id === id) return item;
    }
  }
  return undefined;
}

function sectionById(sections, id) {
  return sections.find((section) => section.id === id);
}

export async function verifyToonTop(bundlePath) {
  const fixture = createToonTopHandlers();
  const runtime = createRuntime({ handlers: fixture.handlers });
  let loaded = null;

  check("ToonTop: bundle loads and exports the extension", () => {
    loaded = loadExtension(bundlePath, runtime);
    assertEqual(loaded.name, "ToonTop", "exported extension name");
    return loaded.name;
  });
  if (!loaded) return;
  const ext = loaded.extension;

  await checkAsync("ToonTop: initialise() registers rate limiter, cookie storage and Referer interceptor", async () => {
    await ext.initialise();
    assert(runtime.interceptors.length >= 3, "at least 3 interceptors registered, got " + runtime.interceptors.length);
    const ids = runtime.interceptors.map((entry) => entry.id);
    assert(ids.includes("main"), "main interceptor present: " + ids.join(","));
    return ids;
  });

  // ---------------------------------------------------------------- title details
  const details = await checkAsync(
    "ToonTop: getMangaDetails follows pageProps.__N_REDIRECT to the moved title route",
    async () => ext.getMangaDetails("new-town-massage"),
  );
  let chapters;
  if (details) {
    const info = details.mangaInfo;
    check("ToonTop: title, cover, status, rating, author and canonical share URL", () => {
      assertEqual(info.primaryTitle, "New Town Massage", "title");
      assertEqual(info.thumbnailUrl, COVER_BASE + "/7fdc2fcc47a6.webp", "cover");
      assertEqual(info.status, "ONGOING", "status kept from the title page");
      assertEqual(info.rating, 3.3, "rating");
      assertEqual(info.author, "Basasak", "author");
      assertEqual(info.artist, undefined, "no artist");
      assertEqual(info.synopsis, "A masseur gets more than he bargained for.", "synopsis");
      assertEqual(info.contentRating, "ADULT", "adult rating");
      assertEqual(info.shareUrl, DOMAIN + "/titles/oDb3ld20-new-town-massage", "canonical share URL");
      return info.primaryTitle;
    });
    check("ToonTop: secondaryTitles flattens altNames and dedupes altName", () => {
      assertEqual(
        info.secondaryTitles.join("|"),
        "신도시 마사지|Masajista en la Nueva Ciudad",
        "secondary titles",
      );
      return info.secondaryTitles;
    });
    check("ToonTop: genres become tags and display fields become additionalInfo", () => {
      assertEqual(info.tagGroups.length, 1, "one tag group");
      assertEqual(info.tagGroups[0].id, "genres", "group id");
      assertEqual(info.tagGroups[0].tags.map((tag) => tag.id).join(","), "ecchi,mature,smut", "tag ids");
      assertEqual(info.tagGroups[0].tags.map((tag) => tag.title).join(","), "Ecchi,Mature,Smut", "tag titles");
      assertEqual(info.additionalInfo.Chapters, "40 chapters", "chapters fact");
      assertEqual(info.additionalInfo.Views, "126,215", "views fact");
      assertEqual(info.additionalInfo.Updated, "5 days ago", "updated fact");
      return info.additionalInfo;
    });
    check("ToonTop: build id came from /home; data request carries app UA and toontop.io Referer", () => {
      assert(fixture.state.homeHits >= 1, "home fetched for the build id");
      const moved = runtime.requests.find(
        (entry) => entry.url === DOMAIN + "/_next/data/" + BUILD_ID + "/titles/oDb3ld20-new-town-massage.json",
      );
      assert(moved, "moved title data route requested");
      assertEqual(headerValue(moved.headers, "user-agent"), "PaperBack/0.9 (harness)", "app user agent");
      assertEqual(headerValue(moved.headers, "referer"), DOMAIN + "/", "site referer");
      const bare = runtime.requests.find(
        (entry) => entry.url === DOMAIN + "/_next/data/" + BUILD_ID + "/new-town-massage.json",
      );
      assert(bare, "bare-slug redirect route requested first");
      return moved.url;
    });

    // ------------------------------------------------------------ chapters
    chapters = await checkAsync("ToonTop: getChapters reads the full chapters API feed", async () =>
      ext.getChapters(details, undefined),
    );
    if (chapters) {
      check("ToonTop: full API list beats the truncated page-props chapters, sorted with sortingIndex", () => {
        assertEqual(fixture.state.chapterFeedHits, 1, "chapters API hit once");
        assertEqual(chapters.length, 6, "six chapters from the API, not the one embedded in page props");
        assertEqual(
          chapters.map((chapter) => chapter.chapterId).join(","),
          "chapter-40,chapter-12-5,chapter-10,chapter-9-5,chapter-2,chapter-1",
          "chapter ids newest first",
        );
        assertEqual(
          chapters.map((chapter) => chapter.chapNum).join(","),
          "40,12.5,10,9.5,2,1",
          "chapNum read from names then slugs, not the running index",
        );
        assertEqual(
          chapters.map((chapter) => chapter.sortingIndex).join(","),
          "6,5,4,3,2,1",
          "sortingIndex is total-index, newest first",
        );
        assertEqual(chapters[0].sourceManga.mangaId, "new-town-massage", "chapter source manga");
        assert(chapters.every((chapter) => chapter.langCode === "en"), "language is en");
        return chapters[0].chapterId;
      });
      check("ToonTop: publish dates come from updated_at and updatedAt", () => {
        assert(chapters[0].publishDate && typeof chapters[0].publishDate.toISOString === "function", "publishDate is a Date-like value");
        assertEqual(chapters[0].publishDate.toISOString(), "2026-12-19T09:52:03.000Z", "chapter 40 date");
        assertEqual(chapters[1].publishDate.toISOString(), "2026-12-05T08:30:00.000Z", "side story date");
        return chapters[0].publishDate.toISOString();
      });
      check("ToonTop: chapter titles and absent optional fields", () => {
        assertEqual(chapters[0].title, "Chapter 40", "title");
        assertEqual(chapters[1].title, "Side Story", "side story title");
        assert(chapters.every((chapter) => chapter.version === undefined), "no version when group is null");
        return true;
      });

      // ---------------------------------------------------------- chapter pages
      const chapter40 = await checkAsync(
        "ToonTop: getChapterDetails follows the chapter redirect and reads pages[].url",
        async () => ext.getChapterDetails(chapters[0]),
      );
      if (chapter40) {
        check("ToonTop: chapter 40 page images", () => {
          assertEqual(chapter40.id, "chapter-40", "chapter id");
          assertEqual(chapter40.mangaId, "new-town-massage", "manga id");
          assertEqual(chapter40.pages.length, 2, "two pages");
          assertEqual(chapter40.pages[0], PAGE_HOST + "/r/p/cca0f589/b6033829/faab25c25c8f.webp", "first page");
          assertEqual(chapter40.pages[1], PAGE_HOST + "/r/p/cca0f589/b6033829/d9a747814176.webp", "second page");
          return chapter40.pages;
        });
        await checkAsync("ToonTop: covers and chapter pages are fetched with the toontop.io Referer", async () => {
          const before = fixture.state.cdnHits.length;
          await runtime.Application.scheduleRequest({ url: chapter40.pages[0], method: "GET" });
          await runtime.Application.scheduleRequest({ url: details.mangaInfo.thumbnailUrl, method: "GET" });
          const hits = fixture.state.cdnHits.slice(before);
          assertEqual(hits.length, 2, "two CDN requests");
          assertEqual(hits[0].referer, DOMAIN + "/", "page CDN needs the site Referer");
          assertEqual(hits[1].referer, DOMAIN + "/", "cover CDN needs the site Referer");
          assertEqual(hits[0].userAgent, "PaperBack/0.9 (harness)", "app user agent on page CDN request");
          return hits.map((hit) => hit.url);
        });
      }

      const chapter95 = chapters.find((chapter) => chapter.chapterId === "chapter-9-5");
      if (chapter95) {
        const chapter95Details = await checkAsync(
          "ToonTop: getChapterDetails prefers images[] when present",
          async () => ext.getChapterDetails(chapter95),
        );
        if (chapter95Details) {
          check("ToonTop: images[] wins over pages[] and empty entries are dropped", () => {
            assertEqual(chapter95Details.pages.length, 1, "one usable page");
            assertEqual(chapter95Details.pages[0], PAGE_HOST + "/r/p/cca0f589/b6033829/95-1.webp", "images[] page");
            return chapter95Details.pages;
          });
        }
      }
    }
  }

  // ---------------------------------------------------------------- discover
  const sections = await checkAsync("ToonTop: discover sections cover home rails, rankings, latest and genres", async () =>
    ext.getDiscoverSections(),
  );
  if (sections) {
    check("ToonTop: section ids and types", () => {
      assertEqual(
        sections.map((section) => section.id).join(","),
        "hero,trending,popular,rising,topUpdate,topToday,topWeek,topMonth,topRated,mostBookmarked,latest,genres",
        "section ids",
      );
      assertEqual(sections[0].type, 0, "hero is featured");
      assertEqual(sections[sections.length - 1].type, 4, "genres section type");
      assert(
        sections.slice(1, sections.length - 1).every((section) => section.type === 1),
        "remaining rails are simple carousels",
      );
      return sections.length;
    });

    const heroSection = sectionById(sections, "hero");
    const hero = await checkAsync("ToonTop: the hero rail comes from the home API as a featured carousel", async () =>
      ext.getDiscoverSectionItems(heroSection, undefined),
    );
    if (hero) {
      check("ToonTop: hero featured item and completed metadata", () => {
        assertEqual(
          fixture.state.lastHomeApiUrl,
          API_DOMAIN + "/titles/home?sections=hero,trending,popular,rising,top_update",
          "home API query",
        );
        assertEqual(hero.items.length, 1, "one hero item");
        const item = hero.items[0];
        assertEqual(item.type, "featuredCarouselItem", "item type");
        assertEqual(item.mangaId, "new-town-massage", "manga id");
        assertEqual(item.title, "New Town Massage", "title");
        assertEqual(item.imageUrl, COVER_BASE + "/7fdc2fcc47a6.webp", "cover");
        assertEqual(item.summary, "A masseur gets more than he bargained for.", "summary");
        assertEqual(item.contentRating, "ADULT", "adult rating from is_adult");
        assertEqual(hero.metadata.completed, true, "single payload completes the rail");
        return item;
      });
    }

    const trendingSection = sectionById(sections, "trending");
    const trending = await checkAsync("ToonTop: snake_case API rails map to simple carousel items", async () =>
      ext.getDiscoverSectionItems(trendingSection, undefined),
    );
    if (trending) {
      check("ToonTop: trending item maps is_adult, bookmarks and chapters_count", () => {
        assertEqual(trending.items.length, 1, "one trending item");
        const item = trending.items[0];
        assertEqual(item.type, "simpleCarouselItem", "item type");
        assertEqual(item.mangaId, "secret-class", "manga id");
        assertEqual(item.subtitle, "41 chapters", "chapters_count became the subtitle");
        assertEqual(item.contentRating, "ADULT", "adult rating");
        assertEqual(trending.metadata.completed, true, "single payload completes the rail");
        return item;
      });
    }

    const latestSection = sectionById(sections, "latest");
    const latest1 = await checkAsync("ToonTop: Latest Updates paginates with the page metadata token", async () =>
      ext.getDiscoverSectionItems(latestSection, undefined),
    );
    if (latest1) {
      check("ToonTop: latest page 1 items and next-page token", () => {
        assertEqual(latest1.items.length, 3, "three latest items");
        const first = latest1.items[0];
        assertEqual(first.type, "simpleCarouselItem", "item type");
        assertEqual(first.mangaId, "new-town-massage", "first manga id");
        assertEqual(first.subtitle, "40 chapters · 5 days ago", "subtitle from display fields");
        assertEqual(first.contentRating, "ADULT", "adult rating");
        assertEqual(latest1.items[1].contentRating, undefined, "non-adult latest rows omit contentRating");
        assertEqual(latest1.metadata.page, 2, "next page token");
        return latest1.metadata;
      });
      const latest2 = await checkAsync("ToonTop: latest page 2 completes the rail", async () =>
        ext.getDiscoverSectionItems(latestSection, latest1.metadata),
      );
      if (latest2) {
        check("ToonTop: latest second page and completed terminal call", async () => {
          assertEqual(latest2.items.length, 1, "one item on page 2");
          assertEqual(latest2.items[0].mangaId, "secret-class", "page 2 item");
          assertEqual(latest2.metadata.completed, true, "rail completed");
          return latest2.metadata;
        });
        await checkAsync("ToonTop: completed metadata short-circuits without another request", async () => {
          const before = fixture.state.latestRequests.length;
          const done = await ext.getDiscoverSectionItems(latestSection, latest2.metadata);
          assertEqual(done.items.length, 0, "no items after completion");
          assertEqual(fixture.state.latestRequests.length, before, "no extra latest request");
          return true;
        });
      }
    }

    const topToday = await checkAsync("ToonTop: Top Today ranks the latest-view pool locally", async () =>
      ext.getDiscoverSectionItems(sectionById(sections, "topToday"), undefined),
    );
    if (topToday) {
      check("ToonTop: Top Today order is dayViews descending", () => {
        assertEqual(
          topToday.items.map((item) => item.mangaId).join(","),
          "new-town-massage,secret-class,star-martial-god-technique",
          "ranked slugs",
        );
        assertEqual(topToday.metadata.completed, true, "ranked rail completes in one page");
        return topToday.items.length;
      });
    }

    const topRated = await checkAsync("ToonTop: Top Rated excludes unrated titles and reuses the ranking pool", async () =>
      ext.getDiscoverSectionItems(sectionById(sections, "topRated"), undefined),
    );
    if (topRated) {
      check("ToonTop: Top Rated order and zero-rating filter", () => {
        assertEqual(
          topRated.items.map((item) => item.mangaId).join(","),
          "secret-class,new-town-massage",
          "only rated titles, highest first",
        );
        return topRated.items.map((item) => item.mangaId);
      });
    }

    const mostBookmarked = await checkAsync("ToonTop: Most Bookmarked ranks by bookmarksCount", async () =>
      ext.getDiscoverSectionItems(sectionById(sections, "mostBookmarked"), undefined),
    );
    if (mostBookmarked) {
      check("ToonTop: Most Bookmarked order", () => {
        assertEqual(
          mostBookmarked.items.map((item) => item.mangaId).join(","),
          "secret-class,new-town-massage,star-martial-god-technique",
          "bookmarks descending",
        );
        return mostBookmarked.items.map((item) => item.mangaId);
      });
    }
    check("ToonTop: the ranking pool reads latest pages 1-6 once and is cached afterwards", () => {
      const pages = new Set(fixture.state.latestRequests.filter((entry) => entry.sort === "").map((entry) => entry.page));
      for (let page = 1; page <= 6; page += 1) assert(pages.has(page), "latest page " + page + " fetched for the pool");
      // Six pool pages plus Latest Updates' two pages; the three ranked rails add none.
      assertEqual(fixture.state.latestRequests.length, 8, "no latest requests added by later ranked rails");
      return fixture.state.latestRequests.length;
    });

    const genresResult = await checkAsync("ToonTop: the genres rail lists the site genres as search shortcuts", async () =>
      ext.getDiscoverSectionItems(sectionById(sections, "genres"), undefined),
    );
    if (genresResult) {
      check("ToonTop: genre items carry a genre searchQuery", () => {
        assertEqual(genresResult.items.length, 3, "three genres");
        assert(genresResult.items.every((item) => item.type === "genresCarouselItem"), "genre item type");
        assertEqual(genresResult.items.map((item) => item.name).join(","), "Action,Adult,Romance", "genre names");
        assertEqual(genresResult.items[1].searchQuery.metadata.genre, "adult", "adult genre search metadata");
        assertEqual(genresResult.items[1].searchQuery.title, "", "genre browse has no title query");
        return genresResult.items[1];
      });
    }
  }

  // ---------------------------------------------------------------- search
  const sorting = await checkAsync("ToonTop: sorting options", async () => ext.getSortingOptions({ title: "" }));
  if (sorting) {
    check("ToonTop: sorting option ids and labels", () => {
      assertEqual(sorting.map((option) => option.id).join(","), "latest,popular,views,rating", "sort ids");
      assertEqual(sorting.map((option) => option.label).join(","), "Latest,Popular,Most Viewed,Top Rated", "sort labels");
      return sorting.length;
    });
  }

  const titleSearch = await checkAsync("ToonTop: title search uses the paginated search.json route", async () =>
    ext.getSearchResults({ title: "  new town  " }, undefined, undefined),
  );
  if (titleSearch) {
    check("ToonTop: title search trims the query, maps ratings and completes on one page", () => {
      assertEqual(fixture.state.searchRequests.length, 1, "one search request");
      assertEqual(fixture.state.searchRequests[0].q, "new town", "query trimmed");
      assertEqual(fixture.state.searchRequests[0].page, 1, "first page");
      assertEqual(fixture.state.searchRequests[0].url, DOMAIN + "/_next/data/" + BUILD_ID + "/search.json?q=new%20town&page=1", "search URL");
      assertEqual(titleSearch.items.length, 2, "two results");
      assertEqual(titleSearch.items[0].mangaId, "new-town-massage", "first result id");
      assertEqual(titleSearch.items[0].title, "New Town Massage", "first result title");
      assertEqual(titleSearch.items[0].imageUrl, COVER_BASE + "/7fdc2fcc47a6.webp", "first result cover");
      assertEqual(titleSearch.items[0].subtitle, "40 chapters · 5 days ago", "first result subtitle");
      assertEqual(titleSearch.items[0].contentRating, "ADULT", "adult result rating");
      assertEqual(titleSearch.items[1].mangaId, "new-town", "second result id");
      assertEqual(titleSearch.items[1].contentRating, "MATURE", "non-adult result rating");
      assertEqual(titleSearch.metadata.completed, true, "no next page");
      return titleSearch.items[0];
    });
    await checkAsync("ToonTop: completed search metadata returns no extra request", async () => {
      const before = fixture.state.searchRequests.length;
      const done = await ext.getSearchResults({ title: "new town" }, { completed: true }, undefined);
      assertEqual(done.items.length, 0, "no items");
      assertEqual(fixture.state.searchRequests.length, before, "no extra search request");
      return true;
    });
  }

  const genreSearch = await checkAsync("ToonTop: genre search hits genres/<slug>.json with the chosen sort", async () =>
    ext.getSearchResults({ title: "", metadata: { genre: "adult" } }, undefined, { id: "popular", label: "Popular" }),
  );
  if (genreSearch) {
    check("ToonTop: genre search first page results and next-page token keeps the genre", () => {
      const last = fixture.state.genreRequests[fixture.state.genreRequests.length - 1];
      assertEqual(last.slug, "adult", "genre slug");
      assertEqual(last.sort, "popular", "sort option forwarded");
      assertEqual(last.page, 1, "first page");
      assertEqual(genreSearch.items.map((item) => item.mangaId).join(","), "new-town-massage,secret-class", "genre results");
      assertEqual(genreSearch.metadata.page, 2, "next page");
      assertEqual(genreSearch.metadata.genre, "adult", "genre carried into the next page token");
      return genreSearch.metadata;
    });
    const genrePage2 = await checkAsync("ToonTop: genre search second page completes", async () =>
      ext.getSearchResults({ title: "", metadata: { genre: "adult" } }, genreSearch.metadata, { id: "popular", label: "Popular" }),
    );
    if (genrePage2) {
      check("ToonTop: genre search page 2", () => {
        const last = fixture.state.genreRequests[fixture.state.genreRequests.length - 1];
        assertEqual(last.page, 2, "second page requested");
        assertEqual(last.sort, "popular", "sort still forwarded");
        assertEqual(genrePage2.items.length, 1, "one result");
        assertEqual(genrePage2.items[0].mangaId, "new-town-massage", "page 2 result");
        assertEqual(genrePage2.metadata.completed, true, "completed");
        return true;
      });
    }
  }

  const defaultSearch = await checkAsync("ToonTop: an empty search browses latest with the default sort", async () =>
    ext.getSearchResults({ title: "" }, undefined, undefined),
  );
  if (defaultSearch) {
    check("ToonTop: default listing request and results", () => {
      const last = fixture.state.latestRequests[fixture.state.latestRequests.length - 1];
      assertEqual(last.sort, "latest", "default sort");
      assertEqual(last.page, 1, "first page");
      assertEqual(defaultSearch.items.length, 3, "three listing items");
      assertEqual(defaultSearch.items.map((item) => item.mangaId).join(","), "new-town-massage,star-martial-god-technique,secret-class", "listing order");
      assertEqual(defaultSearch.metadata.page, 2, "next page token");
      return true;
    });
  }

  // ---------------------------------------------------------------- advanced form
  const form = await checkAsync("ToonTop: getAdvancedSearchForm builds a single-select genre picker", async () => {
    const created = await ext.getAdvancedSearchForm({ title: "", metadata: { genre: "adult" } });
    for (let attempt = 0; attempt < 100 && findRow(created, "genre") === undefined; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return created;
  });
  if (form) {
    check("ToonTop: genre row reflects the selected genre and lists the site genres", () => {
      const row = findRow(form, "genre");
      assert(row, "genre row present (genres loaded)");
      assertEqual(row.form.params.value.join(","), "adult", "selected genre reflected");
      assertEqual(row.form.params.items.map((entry) => entry.id).join(","), "action,adult,romance", "genre option ids");
      assertEqual(row.form.params.items.map((entry) => entry.title).join(","), "Action,Adult,Romance", "genre option titles");
      assertEqual(row.form.params.maxItemCount, 1, "single select");
      assertEqual(form.getSearchQueryMetadata().genre, "adult", "metadata keeps the selected genre");
      return form.getSearchQueryMetadata();
    });
    await checkAsync("ToonTop: changing the genre updates the form metadata", async () => {
      const row = findRow(form, "genre");
      const onValueChange = runtime.Application.SelectorRegistry.selector(row.form.params.onValueChange);
      await onValueChange(["romance"]);
      assertEqual(form.getSearchQueryMetadata().genre, "romance", "metadata follows the selection");
      assertEqual(findRow(form, "genre").form.params.value.join(","), "romance", "row value follows the selection");
      return form.getSearchQueryMetadata();
    });
  }

  // ---------------------------------------------------------------- build id refresh
  if (details) {
    await checkAsync("ToonTop: a stale cached build id is refreshed once after a 404", async () => {
      const homeBefore = fixture.state.homeHits;
      fixture.state.buildId = "testBuild_02";
      const refreshed = await ext.getMangaDetails("new-town-massage");
      assertEqual(refreshed.mangaInfo.primaryTitle, "New Town Massage", "title after refresh");
      assertEqual(fixture.state.homeHits, homeBefore + 1, "home fetched once more to resolve the new build id");
      assert(
        runtime.requests.some((entry) => entry.url === DOMAIN + "/_next/data/" + BUILD_ID + "/new-town-massage.json"),
        "stale build id was tried first",
      );
      assert(
        runtime.requests.some((entry) => entry.url === DOMAIN + "/_next/data/testBuild_02/new-town-massage.json"),
        "fresh build id used on retry",
      );
      return fixture.state.buildId;
    });
  }

  // ---------------------------------------------------------------- cookies + Cloudflare
  await checkAsync("ToonTop: cloudflareBypassCompleted stores cookies for the following requests", async () => {
    await ext.cloudflareBypassCompleted(
      { url: DOMAIN, method: "GET" },
      [{ name: "cf_clearance", value: "fixture-clearance", domain: "toontop.io", path: "/" }],
      {},
    );
    await runtime.Application.scheduleRequest({ url: DOMAIN + "/home", method: "GET" });
    const last = runtime.requests[runtime.requests.length - 1];
    assertIncludes(headerValue(last.headers, "cookie") ?? "", "cf_clearance=fixture-clearance", "cookie sent on the next request");
    return headerValue(last.headers, "cookie");
  });

  await checkAsync("ToonTop: a cf-mitigated challenge maps to CloudflareError with a resolution request", async () => {
    const cfRuntime = createRuntime({
      handlers: [
        {
          name: "toontop-cf-challenge",
          match: (req) => req.url.startsWith(DOMAIN + "/"),
          status: 403,
          headers: { "cf-mitigated": "challenge", "content-type": "text/html" },
          body: "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>challenge-platform</body></html>",
        },
      ],
    });
    const fresh = loadExtension(bundlePath, cfRuntime);
    await fresh.extension.initialise();
    let caught = null;
    try {
      await fresh.extension.getMangaDetails("new-town-massage");
    } catch (error) {
      caught = error;
    }
    assert(caught, "expected the call to reject");
    assertEqual(caught.type, "cloudflareError", "CloudflareError type marker");
    assert(caught.resolutionRequest && caught.resolutionRequest.url === DOMAIN, "resolution request points at the site");
    return caught.message;
  });

  await checkAsync("ToonTop: a plain server error is not reported as a Cloudflare challenge", async () => {
    const errRuntime = createRuntime({
      handlers: [
        {
          name: "toontop-500",
          match: (req) => req.url.startsWith(DOMAIN + "/"),
          status: 500,
          headers: { "content-type": "text/plain" },
          body: "Internal Server Error",
        },
      ],
    });
    const fresh = loadExtension(bundlePath, errRuntime);
    await fresh.extension.initialise();
    let caught = null;
    try {
      await fresh.extension.getMangaDetails("new-town-massage");
    } catch (error) {
      caught = error;
    }
    assert(caught, "expected the call to reject");
    assert(caught.type !== "cloudflareError", "plain 500 must not raise CloudflareError");
    assertIncludes(caught.message, "500", "status surfaced in the error");
    return caught.message;
  });

  await checkAsync("ToonTop: an empty chapters feed fails loudly instead of returning the truncated page list", async () => {
    const base = createToonTopHandlers();
    const emptyRuntime = createRuntime({
      handlers: [
        {
          name: "toontop-empty-chapter-feed",
          match: (req) => req.url === API_DOMAIN + "/titles/oDb3ld20/chapters",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ success: true, data: { chapters: [] } }),
        },
        ...base.handlers,
      ],
    });
    const fresh = loadExtension(bundlePath, emptyRuntime);
    await fresh.extension.initialise();
    let caught = null;
    try {
      await fresh.extension.getChapters({ mangaId: "new-town-massage", mangaInfo: {} });
    } catch (error) {
      caught = error;
    }
    assert(caught, "expected the call to reject");
    assertIncludes(caught.message, "no chapters were returned", "informative error");
    return caught.message;
  });

  await checkAsync("ToonTop: a Cloudflare challenge during ranked discovery is surfaced, not swallowed", async () => {
    const cfRuntime = createRuntime({
      handlers: [
        {
          name: "toontop-ranked-cf-challenge",
          match: (req) => req.url.startsWith(DOMAIN + "/"),
          status: 403,
          headers: { "cf-mitigated": "challenge", "content-type": "text/html" },
          body: "<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>challenge-platform</body></html>",
        },
      ],
    });
    const fresh = loadExtension(bundlePath, cfRuntime);
    await fresh.extension.initialise();
    let caught = null;
    try {
      await fresh.extension.getDiscoverSectionItems(
        { id: "topToday", title: "Top Today", type: "simpleCarousel" },
        undefined,
      );
    } catch (error) {
      caught = error;
    }
    assert(caught, "expected ranked discovery to reject");
    assertEqual(caught.type, "cloudflareError", "CloudflareError type marker");
    return caught.message;
  });
}
