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
  createNovelBuddyHandlers,
  NOVELBUDDY_API,
  NOVELBUDDY_DOMAIN,
  NOVELBUDDY_LORD_ID,
  NOVELBUDDY_CHAPTER_ID,
  NOVELBUDDY_XHTML_CHAPTER_ID,
} from "./fixtures-novelbuddy.mjs";

function headerValue(headers, name) {
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers ?? {})) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return undefined;
}

function lastCall(fixture) {
  const call = fixture.calls[fixture.calls.length - 1];
  assert(Boolean(call), "a request was recorded");
  return call;
}

function findRow(form, id) {
  const row = form.getSections().flatMap((section) => section.items ?? []).find((item) => item.id === id);
  assert(Boolean(row), "advanced search row " + id + " exists");
  return row;
}

function genreSummary(genres) {
  return Object.keys(genres ?? {})
    .sort()
    .map((key) => key + ":" + genres[key])
    .join(",");
}

export async function verifyNovelBuddy(bundlePath) {
  const fixture = createNovelBuddyHandlers();
  const runtime = createRuntime({ handlers: fixture.handlers });
  let loaded = null;

  check("NovelBuddy: bundle loads and exports the extension", () => {
    loaded = loadExtension(bundlePath, runtime);
    assertEqual(loaded.name, "NovelBuddy", "exported extension name");
    return loaded.name;
  });
  if (!loaded) return;
  const ext = loaded.extension;

  await checkAsync("NovelBuddy: initialise() registers its request interceptor", async () => {
    await ext.initialise();
    const ids = runtime.interceptors.map((entry) => entry.id);
    assert(ids.indexOf("main") !== -1, "main interceptor should be registered: " + JSON.stringify(ids));
    return ids;
  });

  const sorting = await checkAsync("NovelBuddy: offers the API's supported sort modes", async () =>
    ext.getSortingOptions({ title: "", metadata: {} }),
  );
  if (sorting) {
    check("NovelBuddy: sort option ids and best_match default", () => {
      assertEqual(
        sorting.map((option) => option.id).join(","),
        "best_match,latest,newest,popular,rating,views,chapters",
        "sort ids",
      );
      assertEqual(sorting[0].label, "Best Match", "default label");
      assertEqual(sorting[4].label, "Highest Rated", "rating label");
      return sorting.length;
    });
  }

  const sections = await checkAsync("NovelBuddy: four discover sections", async () => ext.getDiscoverSections());
  if (!sections) return;
  check("NovelBuddy: discover section ids, titles and types", () => {
    assertEqual(sections.map((section) => section.id).join(","), "trending-today,popular-week,trending-chapters,genres", "ids");
    assertEqual(sections.map((section) => section.type).join(","), "0,1,3,4", "types");
    assertEqual(sections[0].title, "Trending Today", "today title");
    assertEqual(sections[2].title, "Trending Chapters", "chapter rail title");
    return sections.length;
  });

  const today = await checkAsync("NovelBuddy: trending-today rail", async () =>
    ext.getDiscoverSectionItems(sections[0], undefined),
  );
  if (today) {
    check("NovelBuddy: trending-today parses the featured carousel", () => {
      assertEqual(today.items.length, 50, "featured count");
      assertEqual(today.metadata.completed, true, "rail complete");
      const first = today.items[0];
      assertEqual(first.type, "featuredCarouselItem", "featured type");
      assertEqual(first.mangaId, "titles/32Z9l65D-10-000x-proficiency-i-maxed-basic-breathing-into-dragon-gods-breath", "first id");
      assertEqual(first.title, "10,000x Proficiency: I Maxed Basic Breathing into Dragon God's Breath!", "first title");
      assertEqual(first.imageUrl, "https://rs.novelbuddy.me/covers/10-000x-proficiency-i-maxed-basic-breathing-into-dragon-gods-breath.webp", "cover");
      assertEqual(first.supertitle, "Ongoing", "supertitle");
      assertEqual(first.infoItems.length, 2, "two info items");
      assertEqual(first.infoItems[0].text, "4.0 / 5", "rating text");
      assertEqual(first.infoItems[1].text, "68 chapters", "chapter text");
      assertEqual(first.contentRating, "MATURE", "content rating");
      assert(first.summary.startsWith("Eren bled"), "summary excerpt starts at the beginning");
      assert(first.summary.length <= 360, "summary excerpt is capped");
      assertEqual(today.items[49].title, "Ancient Tears BloodLine", "last featured title");
      assertEqual(lastCall(fixture).url, NOVELBUDDY_API + "/trending/titles", "today request URL");
      assertEqual(headerValue(lastCall(fixture).headers, "accept"), "application/json", "asks the API for JSON");
      assertEqual(headerValue(lastCall(fixture).headers, "referer"), NOVELBUDDY_DOMAIN + "/", "site referer");
      assertEqual(headerValue(lastCall(fixture).headers, "user-agent"), "PaperBack/0.9 (harness)", "app user agent");
      return first.title;
    });
  }

  const week = await checkAsync("NovelBuddy: popular-week rail", async () =>
    ext.getDiscoverSectionItems(sections[1], undefined),
  );
  if (week) {
    check("NovelBuddy: popular-week uses the window=week API and simple cards", () => {
      assertEqual(week.items.length, 50, "weekly count");
      assertEqual(week.metadata.completed, true, "rail complete");
      assertEqual(week.items[0].type, "simpleCarouselItem", "simple type");
      assertEqual(week.items[0].mangaId, today?.items[0].mangaId, "same leading title as today");
      assertEqual(week.items[0].subtitle, "Ongoing • 68 chapters", "status and chapter subtitle");
      assertEqual(week.items[49].title, "System: Build My Own Territory", "last weekly title");
      assertEqual(lastCall(fixture).url, NOVELBUDDY_API + "/trending/titles?window=week", "weekly request URL");
      assertEqual(lastCall(fixture).query.window, "week", "window parameter");
      return week.items[49].title;
    });
  }

  const trendingChapters = await checkAsync("NovelBuddy: trending-chapters rail", async () =>
    ext.getDiscoverSectionItems(sections[2], undefined),
  );
  if (trendingChapters) {
    check("NovelBuddy: trending-chapters reads chapter update cards", () => {
      assertEqual(trendingChapters.items.length, 20, "chapter update count");
      assertEqual(trendingChapters.metadata.completed, true, "rail complete");
      const first = trendingChapters.items[0];
      assertEqual(first.type, "chapterUpdatesCarouselItem", "update type");
      assertEqual(first.mangaId, "titles/VYPGVZ8z-shadow-slave", "manga id");
      assertEqual(first.chapterId, "titles/VYPGVZ8z-shadow-slave/8jmlJG02-chapter-3271-raiding-party", "chapter id");
      assertEqual(first.title, "Shadow Slave", "title");
      assertEqual(first.subtitle, "Chapter 3271 Raiding Party", "chapter subtitle");
      assertEqual(first.imageUrl, "https://rs.novelbuddy.me/covers/shadow-slave.png", "cover");
      assertEqual(first.contentRating, "MATURE", "content rating");
      assertEqual(trendingChapters.items[19].title, "The Broken Halo", "last update title");
      assertEqual(lastCall(fixture).url, NOVELBUDDY_API + "/trending/chapters", "chapter rail request URL");
      return first.subtitle;
    });
  }

  const genres = await checkAsync("NovelBuddy: browse-genres rail", async () =>
    ext.getDiscoverSectionItems(sections[3], undefined),
  );
  if (genres) {
    check("NovelBuddy: genres use tri-state search metadata and the cache is populated", () => {
      assertEqual(genres.items.length, 45, "genre count");
      assertEqual(genres.metadata.completed, true, "rail complete");
      assertEqual(genres.items[0].type, "genresCarouselItem", "genre item type");
      assertEqual(genres.items[0].name, "Action", "first genre");
      assertEqual(genres.items[0].searchQuery.title, "", "genre search has empty title");
      assertEqual(genres.items[0].searchQuery.metadata.genres.action, "included", "genre includes action");
      assertEqual(genres.items[44].name, "Yuri", "last genre");
      const cached = runtime.state.get("novelbuddy:genres:v1");
      assert(Boolean(cached), "genre cache entry exists");
      assertEqual(cached.genres.length, 45, "cache stores all genres");
      assert(typeof cached.savedAt === "number", "cache stores a timestamp");
      assertEqual(lastCall(fixture).url, NOVELBUDDY_API + "/genres", "genre request URL");
      return genres.items[0].name;
    });
  }

  // --- Search and pagination -------------------------------------------------
  const callsBeforeEmpty = fixture.calls.length;
  await checkAsync("NovelBuddy: an empty query with no filters is not sent to the network", async () => {
    const result = await ext.getSearchResults({ title: "", metadata: {} }, undefined, undefined);
    assertEqual(result.items.length, 0, "no items");
    assertEqual(result.metadata.completed, true, "search is complete");
    assertEqual(fixture.calls.length, callsBeforeEmpty, "no new requests");
  });

  const page1 = await checkAsync("NovelBuddy: title search returns 24 results and a next-page token", async () =>
    ext.getSearchResults({ title: "lord", metadata: {} }, undefined, { id: "popular", label: "Most Popular" }),
  );
  if (page1) {
    check("NovelBuddy: search results, first card and next-page metadata", () => {
      assertEqual(page1.items.length, 24, "24 results per page");
      assertEqual(page1.metadata.page, 2, "next page");
      const first = page1.items[0];
      assertEqual(first.mangaId, NOVELBUDDY_LORD_ID, "first manga id");
      assertEqual(first.title, "Lord of the Mysteries", "first title");
      assertEqual(first.subtitle, "Completed • 1,432 chapters", "status/chapters subtitle");
      assertEqual(first.imageUrl, "https://rs.novelbuddy.me/covers/lord-of-the-mysteries.png", "cover");
      assertEqual(first.contentRating, "MATURE", "content rating");
      assertEqual(page1.items[1].mangaId, "titles/jD6ggw2M-lord-of-mysteries-2-circle-of-inevitability", "second id");
      assertEqual(lastCall(fixture).url, NOVELBUDDY_API + "/titles/search?page=1&limit=24&q=lord&sort=popular", "search URL");
      return first.title;
    });
  }

  if (page1) {
    const page2 = await checkAsync("NovelBuddy: the next-page token requests page 2", async () =>
      ext.getSearchResults({ title: "lord", metadata: {} }, page1.metadata, { id: "popular", label: "Most Popular" }),
    );
    if (page2) {
      check("NovelBuddy: page 2 has different results and advances to page 3", () => {
        assertEqual(page2.items.length, 24, "24 results");
        assertEqual(page2.metadata.page, 3, "next page metadata");
        assertEqual(page2.items[0].mangaId, "titles/p2qavO2Z-the-demon-lord-and-his-hero-bl", "first page-2 result");
        assertEqual(page2.items[0].title, "The Demon Lord and his Hero (BL)", "page-2 title");
        assertEqual(page2.items[0].contentRating, "ADULT", "ADULT rating");
        assertEqual(lastCall(fixture).url, NOVELBUDDY_API + "/titles/search?page=2&limit=24&q=lord&sort=popular", "page-2 URL");
        return page2.items[0].title;
      });
    }
  }

  const callsBeforeCompleted = fixture.calls.length;
  await checkAsync("NovelBuddy: completed paging metadata stops searching", async () => {
    const result = await ext.getSearchResults({ title: "lord", metadata: {} }, { completed: true }, { id: "popular" });
    assertEqual(result.items.length, 0, "no items when complete");
    assertEqual(fixture.calls.length, callsBeforeCompleted, "no request for an exhausted search");
  });

  await checkAsync("NovelBuddy: best_match intentionally omits the sort parameter", async () => {
    const result = await ext.getSearchResults({ title: "lord", metadata: {} }, undefined, { id: "best_match", label: "Best Match" });
    assertEqual(result.items.length, 24, "results returned");
    assertEqual(lastCall(fixture).url, NOVELBUDDY_API + "/titles/search?page=1&limit=24&q=lord", "no sort parameter");
  });

  await checkAsync("NovelBuddy: advanced filters map onto API query parameters", async () => {
    const metadata = {
      genres: { action: "included", fantasy: "included", horror: "excluded" },
      status: "completed",
      type: "chinese",
      author: "Cuttlefish",
      minChapters: 20,
      maxChapters: 200,
    };
    const result = await ext.getSearchResults({ title: "", metadata }, undefined, { id: "rating", label: "Highest Rated" });
    assertEqual(result.items.length, 0, "empty fixture result");
    assertEqual(result.metadata.completed, true, "server says completed");
    assertEqual(
      lastCall(fixture).url,
      NOVELBUDDY_API + "/titles/search?page=1&limit=24&genres=action%2Cfantasy&exclude=horror&status=completed&type=chinese&author=Cuttlefish&min_ch=20&max_ch=200&sort=rating",
      "filter search URL",
    );
  });

  // --- Title details and chapters -------------------------------------------
  const details = await checkAsync("NovelBuddy: getMangaDetails parses the title page", async () =>
    ext.getMangaDetails(NOVELBUDDY_LORD_ID),
  );
  if (details) {
    const info = details.mangaInfo;
    check("NovelBuddy: title metadata is a completed novel", () => {
      assertEqual(details.mangaId, NOVELBUDDY_LORD_ID, "manga id stays the path");
      assertEqual(info.primaryTitle, "Lord of the Mysteries", "primary title");
      assertEqual(info.secondaryTitles.join("|"), "Lord Of Enigma|诡秘之主", "secondary titles");
      assertEqual(info.contentType, "novel", "content type is novel");
      assertEqual(info.contentRating, "MATURE", "content rating");
      assertEqual(info.status, "Completed", "status");
      assertEqual(info.author, "Cuttlefish That Loves Diving, 爱潜水的乌贼", "authors joined and deduplicated");
      assertEqual(info.thumbnailUrl, "https://rs.novelbuddy.me/covers/lord-of-the-mysteries.png", "cover");
      assert(Math.abs(info.rating - 0.94) < 1e-9, "site 4.7/5 becomes 0.94; got " + info.rating);
      assertIncludes(info.synopsis, "realm of mysteries", "synopsis contains the real description");
      assertEqual(info.shareUrl, NOVELBUDDY_DOMAIN + "/" + NOVELBUDDY_LORD_ID, "share url");
      assertEqual(lastCall(fixture).url, NOVELBUDDY_DOMAIN + "/" + NOVELBUDDY_LORD_ID, "detail request URL");
      assertEqual(headerValue(lastCall(fixture).headers, "accept"), "text/html,application/xhtml+xml", "asks for HTML");
      return info.primaryTitle;
    });
    check("NovelBuddy: tag groups and the information table", () => {
      assertEqual(info.tagGroups.length, 2, "two tag groups");
      assertEqual(info.tagGroups[0].id, "genres", "first group id");
      assertEqual(info.tagGroups[1].id, "tags", "second group id");
      assertEqual(info.tagGroups[0].tags.length, 7, "seven genres");
      assertEqual(info.tagGroups[0].tags[0].title, "Xuanhuan", "first genre");
      assertEqual(info.tagGroups[0].tags[6].title, "Fantasy", "last genre");
      assertEqual(info.tagGroups[1].tags.length, 39, "39 tags");
      assertEqual(info.tagGroups[1].tags[0].title, "Alchemy", "first tag");
      assertEqual(info.additionalInfo.Type, "Chinese", "type fact");
      assertEqual(info.additionalInfo.Status, "Completed", "status fact");
      assertEqual(info.additionalInfo.Chapters, "1,432", "chapter count fact");
      assertEqual(info.additionalInfo.Views, "23,041,322", "views fact");
      assertEqual(info.additionalInfo.Bookmarks, "2,256", "bookmarks fact");
      assertEqual(info.additionalInfo.Rating, "4.7 / 5 (19 ratings)", "rating fact");
      assertEqual(info.additionalInfo["Last Updated"], "2023-02-27", "updated fact");
      return info.additionalInfo.Chapters;
    });
  }

  let chapters = null;
  if (details) {
    chapters = await checkAsync("NovelBuddy: getChapters reads all 1,432 chapters", async () => ext.getChapters(details));
  }
  if (chapters) {
    check("NovelBuddy: chapters are newest first, complete, en, and keep their source manga", () => {
      assertEqual(chapters.length, 1432, "chapter count");
      assertEqual(new Set(chapters.map((chapter) => chapter.chapterId)).size, 1432, "unique chapter ids");
      assertEqual(chapters[0].chapterId, NOVELBUDDY_CHAPTER_ID, "first chapter id");
      assertEqual(chapters[0].title, "Chapter 1432-END - 1432 Bonus Chapter: That Corner (2)", "first title");
      assertEqual(chapters[0].chapNum, 1432, "first number");
      assertEqual(chapters[0].langCode, "en", "language");
      assertEqual(chapters[0].publishDate.toISOString(), "2023-02-26T14:04:38.000Z", "first date");
      assertEqual(chapters[0].sortingIndex, 1432, "first sorting index");
      assertEqual(chapters[0].sourceManga, details, "sourceManga is the same object");
      assertEqual(chapters[2].title, "Chapter 1430 (END) - In Modern Day (28)", "third title");
      assertEqual(chapters[1431].chapterId, "titles/WAY3xDyr-lord-of-the-mysteries/8AXekll2-chapter-1-crimson", "last chapter id");
      assertEqual(chapters[1431].title, "Chapter 1 - Crimson", "last title");
      assertEqual(chapters[1431].chapNum, 1, "last number");
      assertEqual(chapters[1431].publishDate.toISOString(), "2023-02-26T13:30:01.000Z", "last date");
      assertEqual(chapters[1431].sortingIndex, 1, "last sorting index");
      assert(chapters.every((chapter, index) => chapter.sortingIndex === chapters.length - index), "sortingIndex descends from 1432 to 1");
      assert(chapters.every((chapter, index) => index === 0 || chapters[index - 1].chapNum >= chapter.chapNum), "chapNum descending");
      assertEqual(lastCall(fixture).url, NOVELBUDDY_API + "/titles/WAY3xDyr/chapters", "chapters request URL");
      return chapters.length;
    });
  }

  if (chapters) {
    const chapterDetails = await checkAsync("NovelBuddy: getChapterDetails returns XHTML for the reader", async () =>
      ext.getChapterDetails(chapters[0]),
    );
    if (chapterDetails) {
      check("NovelBuddy: chapter details have the html content contract and real prose", () => {
        assertEqual(chapterDetails.type, "html", "html content type");
        assertEqual(chapterDetails.id, NOVELBUDDY_CHAPTER_ID, "chapter id");
        assertEqual(chapterDetails.mangaId, NOVELBUDDY_LORD_ID, "manga id");
        assertEqual(chapterDetails.html.length, 12026, "full sanitized chapter length");
        assert(
          chapterDetails.html.indexOf('<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body>') === 0,
          "starts with the XHTML document wrapper",
        );
        assert(chapterDetails.html.endsWith("</body></html>"), "ends with closing body/html");
        assertIncludes(chapterDetails.html, "Parvi’s face reflected the red moonlight", "real prose is kept");
        assertIncludes(chapterDetails.html, "Thank you for reading on ReadNovelFull.com", "full story ending is kept");
        assertEqual(lastCall(fixture).url, NOVELBUDDY_DOMAIN + "/" + NOVELBUDDY_CHAPTER_ID, "chapter page URL");
        return chapterDetails.html.length;
      });
    }

    const synthetic = await checkAsync("NovelBuddy: the XHTML sanitizer keeps safe formatting and drops active content", async () =>
      ext.getChapterDetails({ ...chapters[0], chapterId: NOVELBUDDY_XHTML_CHAPTER_ID }),
    );
    if (synthetic) {
      check("NovelBuddy: sanitizer output matches the exact whitelist result", () => {
        const expected = '<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body><h1>Chapter 1 &amp; the test</h1><p style="text-align: center">Hello <strong>world</strong> &amp; friends' + String.fromCharCode(160) + 'there.</p><p>Line one<br/>Line two</p><hr/><p></p><img alt="bad"/><img src="https://novelbuddy.me/covers/demo.png" alt="Cover &quot;demo&quot;"/><a>bad link</a><a href="https://example.com/path?a=1&amp;b=2" style="font-weight: bold">good link</a><div style="font-style: italic">notes</div>fallback text<p>&lt;script&gt; stays as text</p><p>Spacing   keeps &gt; just text</p></body></html>';
        assertEqual(synthetic.html, expected, "sanitized XHTML");
        assertEqual(synthetic.html.length, 556, "expected fixture length");
        assertEqual(synthetic.type, "html", "html content type");
        for (const banned of ["alert", "onerror", "javascript:", "color:", "position:", "<script", "<iframe", "<style"]) {
          assert(synthetic.html.indexOf(banned) === -1, "unsafe output should not contain " + banned);
        }
        assertEqual(lastCall(fixture).url, NOVELBUDDY_DOMAIN + "/" + NOVELBUDDY_XHTML_CHAPTER_ID, "fixture chapter URL");
        return synthetic.html.length;
      });
    }
  }

  // --- Advanced search form --------------------------------------------------
  const form = await checkAsync("NovelBuddy: getAdvancedSearchForm builds the filter UI from cached genres", async () =>
    ext.getAdvancedSearchForm({
      title: "lord",
      metadata: {
        genres: { action: "included", "bad slug": "included", fantasy: "excluded" },
        status: "completed",
        type: "chinese",
        author: " Cuttlefish ",
        minChapters: 200,
        maxChapters: 20,
      },
    }),
  );
  if (form) {
    check("NovelBuddy: form initializes, cleans invalid filters and swaps reversed chapter limits", () => {
      assertEqual(form.getSections().map((section) => section.id).join(","), "genres,status,type,author,length", "form section ids");
      const initial = form.getSearchQueryMetadata();
      assertEqual(genreSummary(initial.genres), "action:included,fantasy:excluded", "known genres, invalid slug removed");
      assertEqual(initial.status, "completed", "status");
      assertEqual(initial.type, "chinese", "origin type");
      assertEqual(initial.author, "Cuttlefish", "author trimmed");
      assertEqual(initial.minChapters, 20, "min/max swapped");
      assertEqual(initial.maxChapters, 200, "max chapter limit");
      assertEqual(findRow(form, "minChapters").value, "20", "min field reflects swapped value");
      assertEqual(findRow(form, "maxChapters").value, "200", "max field reflects swapped value");
      assertEqual(findRow(form, "author").value, "Cuttlefish", "author field trimmed");
      assertEqual(findRow(form, "status").form.params.value.join(","), "completed", "status row value");
      assertEqual(findRow(form, "status").value, "Completed", "status row display");
      return initial;
    });
    check("NovelBuddy: the form exposes all four filter groups", () => {
      const genreRow = findRow(form, "genres");
      assertEqual(genreRow.type, "navigationRow", "genre row is navigation");
      assertEqual(genreRow.form.params.items.length, 45, "all genre choices");
      assertEqual(genreRow.form.params.allowExclusion, true, "genres can be excluded");
      assertEqual(genreRow.form.params.allowEmptySelection, true, "genres can be empty");
      assertEqual(genreRow.form.params.value.action, "included", "included genre state");
      assertEqual(genreRow.form.params.value.fantasy, "excluded", "excluded genre state");
      assertEqual(findRow(form, "status").form.params.items[0].title, "Any", "status has Any");
      assertEqual(findRow(form, "status").form.params.items.length, 5, "status choices");
      assertEqual(findRow(form, "type").form.params.items.length, 4, "origin choices");
      assertEqual(findRow(form, "author").type, "inputRow", "author is an input");
      assertEqual(findRow(form, "minChapters").type, "inputRow", "min chapters is an input");
      assertEqual(findRow(form, "maxChapters").type, "inputRow", "max chapters is an input");
      return genreRow.form.params.items.length;
    });
    await checkAsync("NovelBuddy: selector callbacks update genre, status, type, author and limits", async () => {
      const genreSelector = findRow(form, "genres").form.params.onValueChange;
      await runtime.Application.SelectorRegistry.selector(genreSelector)({
        action: "included",
        fantasy: "included",
        horror: "excluded",
        "not a genre": "excluded",
      });
      let metadata = form.getSearchQueryMetadata();
      assertEqual(genreSummary(metadata.genres), "action:included,fantasy:included,horror:excluded", "genre callback drops unknown ids");
      const refreshedGenres = findRow(form, "genres").form.params.value;
      assertEqual(refreshedGenres.action, "included", "genre value refreshed");
      assertEqual(refreshedGenres.horror, "excluded", "exclusion stored");

      const statusSelector = findRow(form, "status").form.params.onValueChange;
      await runtime.Application.SelectorRegistry.selector(statusSelector)(["ongoing"]);
      metadata = form.getSearchQueryMetadata();
      assertEqual(metadata.status, "ongoing", "status callback");
      assertEqual(findRow(form, "status").value, "Ongoing", "status display follows selection");

      const typeSelector = findRow(form, "type").form.params.onValueChange;
      await runtime.Application.SelectorRegistry.selector(typeSelector)(["korean"]);
      metadata = form.getSearchQueryMetadata();
      assertEqual(metadata.type, "korean", "type callback");

      const authorSelector = findRow(form, "author").onValueChange;
      await runtime.Application.SelectorRegistry.selector(authorSelector)("  A New Author  ");
      metadata = form.getSearchQueryMetadata();
      assertEqual(metadata.author, "A New Author", "author callback trims whitespace");

      const minSelector = findRow(form, "minChapters").onValueChange;
      await runtime.Application.SelectorRegistry.selector(minSelector)("200");
      const maxSelector = findRow(form, "maxChapters").onValueChange;
      await runtime.Application.SelectorRegistry.selector(maxSelector)("20");
      metadata = form.getSearchQueryMetadata();
      assertEqual(metadata.minChapters, 20, "min limit swapped after editing");
      assertEqual(metadata.maxChapters, 200, "max limit swapped after editing");
      return metadata;
    });
    await checkAsync("NovelBuddy: edited form metadata drives the search request", async () => {
      const metadata = form.getSearchQueryMetadata();
      await ext.getSearchResults({ title: "", metadata }, undefined, { id: "rating", label: "Highest Rated" });
      const url = new URL(lastCall(fixture).url);
      assertEqual(url.origin + url.pathname, NOVELBUDDY_API + "/titles/search", "search endpoint");
      assertEqual(url.searchParams.get("genres"), "action,fantasy", "included genres");
      assertEqual(url.searchParams.get("exclude"), "horror", "excluded genre");
      assertEqual(url.searchParams.get("status"), "ongoing", "status param");
      assertEqual(url.searchParams.get("type"), "korean", "type param");
      assertEqual(url.searchParams.get("author"), "A New Author", "author param");
      assertEqual(url.searchParams.get("min_ch"), "20", "min_ch param");
      assertEqual(url.searchParams.get("max_ch"), "200", "max_ch param");
      assertEqual(url.searchParams.get("sort"), "rating", "rating sort param");
    });
  }
}
