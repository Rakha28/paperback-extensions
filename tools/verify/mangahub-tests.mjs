import { createRuntime, loadExtension, check, checkAsync, assert, assertEqual, assertIncludes } from "./runtime.mjs";
import { createMangahubHandlers, DOMAIN, PLACEHOLDER } from "./fixtures-mangahub.mjs";

function headerValue(headers, name) {
  if (!headers) return undefined;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return undefined;
}

export async function verifyMangahub(bundlePath) {
  const fixture = createMangahubHandlers();
  const runtime = createRuntime({ handlers: fixture.handlers });
  let loaded = null;

  check("Mangahub: bundle loads and exports the extension", () => {
    loaded = loadExtension(bundlePath, runtime);
    assertEqual(loaded.name, "Mangahub", "exported extension name");
    return loaded.name;
  });
  if (!loaded) return;
  const ext = loaded.extension;

  await checkAsync("Mangahub: initialise() registers interceptors", async () => {
    await ext.initialise();
    assert(runtime.interceptors.length >= 2, "at least 2 interceptors registered, got " + runtime.interceptors.length);
    return runtime.interceptors.map((entry) => entry.id);
  });

  await checkAsync("Mangahub: settings form runs the bypass in the extension's own web view", async () => {
    const form = await ext.getSettingsForm();
    const rows = form.getSections().flatMap((section) => section.items);
    const button = rows.find((item) => item.type === "buttonRow");
    assert(button, "no buttonRow in the settings form; the app web view crashes on device");
    const contexts = [];
    runtime.Application.executeInWebView = async (context) => {
      contexts.push(context);
      return {
        result: "Mangahub",
        storage: {
          cookies: [{ name: "cf_clearance", value: "harness-token", domain: "mangahub.io", path: "/" }],
        },
      };
    };
    const press = runtime.Application.SelectorRegistry.selector(button.onSelect);
    await press();
    assertEqual(contexts.length, 1, "expected exactly one executeInWebView call");
    assertEqual(contexts[0].source.baseUrl, DOMAIN + "/", "the button opens the site root");

    await runtime.Application.scheduleRequest({ url: DOMAIN + "/", method: "GET" });
    let recorded = runtime.requests.filter((entry) => entry.url === DOMAIN + "/").pop();
    let cookieHeader = String(recorded.headers.Cookie ?? recorded.headers.cookie ?? "");
    assert(
      cookieHeader.indexOf("cf_clearance=harness-token") !== -1,
      "cookies from the bypass web view must reach later requests, got: " + cookieHeader,
    );

    // The extension keeps its own copy, so losing the app cookie store entry keeps the clearance.
    for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
    await runtime.Application.scheduleRequest({ url: DOMAIN + "/", method: "GET" });
    recorded = runtime.requests.filter((entry) => entry.url === DOMAIN + "/").pop();
    cookieHeader = String(recorded.headers.Cookie ?? recorded.headers.cookie ?? "");
    assert(
      cookieHeader.indexOf("cf_clearance=harness-token") !== -1,
      "the bypass jar must survive the cookie store dropping the cookie, got: " + cookieHeader,
    );

    ext.jar.clear();
    return button.id;
  });
  await checkAsync("Mangahub: mints an access token until the site issues one", async () => {
    const before = runtime.requests.filter((request) => request.url.endsWith("/graphql")).length;
    await ext.getMangaDetails("solo-leveling");
    const requests = runtime.requests.filter((request) => request.url.endsWith("/graphql")).slice(before);
    const minted = requests.find((request) => {
      const header = String(headerValue(request.headers, "x-mhub-access") ?? "");
      const cookie = String(headerValue(request.headers, "Cookie") ?? "");
      return header.length > 0 && cookie.indexOf("mhub_access=" + header) !== -1;
    });
    assert(minted, "no GraphQL request carried a self-minted token in x-mhub-access and the mhub_access cookie");
    return String(headerValue(minted.headers, "x-mhub-access")).length;
  });

  const details = await checkAsync("Mangahub: getMangaDetails returns a SourceManga", async () => {
    const value = await ext.getMangaDetails("solo-leveling");
    assert(value && value.mangaInfo, "missing mangaInfo");
    return value;
  });
  if (details) {
    check("Mangahub: mangaInfo field mapping", () => {
      const info = details.mangaInfo;
      assertEqual(details.mangaId, "solo-leveling", "mangaId");
      assertEqual(info.primaryTitle, "Solo Leveling", "primaryTitle");
      assert(Array.isArray(info.secondaryTitles) && info.secondaryTitles.length === 2, "two secondary titles, got " + JSON.stringify(info.secondaryTitles));
      assertEqual(info.thumbnailUrl, "https://thumb.mghcdn.com/mh/solo-leveling.jpg", "thumbnailUrl");
      assertEqual(info.status, "Completed", "status");
      assertEqual(info.author, "Chugong", "author");
      assertEqual(info.artist, "Dubu", "artist");
      assertEqual(info.contentRating, "MATURE", "contentRating");
      assert(info.tagGroups && info.tagGroups[0] && info.tagGroups[0].tags.length === 3, "three genre tags");
      assertEqual(info.tagGroups[0].tags[0].id, "action", "first tag id");
      assertEqual(info.tagGroups[0].tags[0].title, "Action", "first tag title");
      assertIncludes(info.synopsis, "the gates", "decoded synopsis");
      assertEqual(info.shareUrl, DOMAIN + "/manga/solo-leveling", "shareUrl");
      return info.primaryTitle;
    });

    await checkAsync("Mangahub: details without a cover use the placeholder", async () => {
      const noCover = await ext.getMangaDetails("no-cover");
      assertEqual(noCover.mangaInfo.thumbnailUrl, PLACEHOLDER, "placeholder thumbnail");
      assert(/^https:\/\//.test(noCover.mangaInfo.thumbnailUrl), "thumbnail is an absolute URL");
    });

    const chapters = await checkAsync("Mangahub: getChapters", async () => {
      const value = await ext.getChapters(details);
      assert(Array.isArray(value) && value.length === 3, "three chapters, got " + (Array.isArray(value) ? value.length : typeof value));
      return value;
    });
    if (chapters) {
      check("Mangahub: chapters newest-first and mapped", () => {
        assertEqual(chapters[0].chapNum, 2.5, "newest first chapNum");
        assertEqual(chapters[1].chapNum, 2, "second chapNum");
        assertEqual(chapters[2].chapNum, 1, "third chapNum");
        assertEqual(chapters[0].chapterId, "2.5", "chapterId is string(number)");
        assertEqual(chapters[0].title, "Side Story", "chapter title");
        assertEqual(chapters[1].title, "Chapter 2", "fallback chapter title");
        assertEqual(chapters[0].langCode, "en", "langCode");
        assert(chapters[0].sourceManga === details, "sourceManga reference");
        assert(Object.prototype.toString.call(chapters[0].publishDate) === "[object Date]", "publishDate Date");
        return chapters.map((chapter) => chapter.chapNum);
      });

      const plain = await checkAsync("Mangahub: getChapterDetails (plain JSON pages)", async () => ext.getChapterDetails(chapters[1]));
      if (plain) {
        check("Mangahub: plain page URL mapping", () => {
          assertEqual(plain.id, "2", "chapter details id");
          assertEqual(plain.mangaId, "solo-leveling", "chapter details mangaId");
          assertEqual(plain.pages.length, 2, "two pages");
          assertEqual(plain.pages[0], "https://imgx.mghcdn.com/library/1234/10.webp", "first page URL");
          return plain.pages;
        });
      }

      const encrypted = await checkAsync("Mangahub: getChapterDetails (enc:v1 AES-GCM pages)", async () => ext.getChapterDetails(chapters[0]));
      if (encrypted) {
        check("Mangahub: encrypted pages decrypted", () => {
          assertEqual(encrypted.pages.length, 3, "three decrypted pages");
          assertEqual(encrypted.pages[0], "https://imgx.mghcdn.com/library/99888/001.webp", "first decrypted page");
          assertEqual(encrypted.pages[2], "https://imgx.mghcdn.com/library/99888/003.webp", "third decrypted page");
          assert(fixture.state.cryptoHits >= 1, "chapter-crypto endpoint called");
          return encrypted.pages;
        });
      }

      const arrayPages = await checkAsync("Mangahub: getChapterDetails (array pages)", async () => ext.getChapterDetails(chapters[2]));
      if (arrayPages) {
        check("Mangahub: array page URL normalization", () => {
          assertEqual(arrayPages.pages.length, 2, "two pages");
          assertEqual(arrayPages.pages[0], "https://imgx.mghcdn.com/a/1.jpg", "absolute page kept");
          assertEqual(arrayPages.pages[1], "https://imgx.mghcdn.com/a/2.jpg", "relative page prefixed");
          return arrayPages.pages;
        });
      }
      check("Mangahub: mhub_access cookie was captured and sent", () => {
        const apiRequests = runtime.requests.filter((req) => req.url.endsWith("/graphql"));
        const sent = apiRequests.some((req) => {
          const header = headerValue(req.headers, "x-mhub-access");
          const cookie = headerValue(req.headers, "Cookie") ?? "";
          return header === "test-key" || cookie.indexOf("mhub_access=test-key") !== -1;
        });
        assert(sent, "no API request carried the refreshed mhub access key");
        return true;
      });
    }
  }

  const sections = await checkAsync("Mangahub: getDiscoverSections", async () => ext.getDiscoverSections());
  if (sections) {
    check("Mangahub: discover section ids/types", () => {
      const byId = Object.fromEntries(sections.map((section) => [section.id, section]));
      assertEqual(sections.length, 7, "seven sections");
      assertEqual(byId.popular_manga.type, 2, "popular_manga is prominentCarousel");
      assertEqual(byId.popular_update.type, 1, "popular_update is simpleCarousel");
      assertEqual(byId.latest_update.type, 1, "latest_update is simpleCarousel");
      assertEqual(byId.new_manga.type, 1, "new_manga is simpleCarousel");
      assertEqual(byId.completed_manga.type, 1, "completed_manga is simpleCarousel");
      assertEqual(byId.latest_updates.type, 3, "latest_updates is chapterUpdates");
      assertEqual(byId.genres.type, 4, "genres is the genres grid");
      return sections.map((section) => section.id);
    });

    const firstPage = await checkAsync("Mangahub: discover page 1 returns items and next metadata", async () => {
      if (!sections) return undefined;
      return ext.getDiscoverSectionItems(sections.find((section) => section.id === "popular_manga"), undefined);
    });
    if (firstPage) {
      check("Mangahub: discover pagination metadata", () => {
        assertEqual(firstPage.items.length, 30, "30 items on page 1");
        assertEqual(firstPage.items[0].type, "prominentCarouselItem", "item type");
        assertEqual(firstPage.items[0].mangaId, "discover-0", "item mangaId");
        assertEqual(firstPage.items[0].imageUrl, "https://thumb.mghcdn.com/mh/discover-0.jpg", "item image");
        assert(firstPage.metadata && firstPage.metadata.offset === 30, "offset metadata 30, got " + JSON.stringify(firstPage.metadata));
        assert(
          firstPage.items.every((item) => /^https:\/\//.test(item.imageUrl)),
          "every discover item has an absolute http(s) imageUrl: " + JSON.stringify(firstPage.items.map((item) => item.imageUrl)),
        );
        assertEqual(firstPage.items[1].imageUrl, PLACEHOLDER, "empty cover row -> placeholder");
        assertEqual(firstPage.items[2].imageUrl, PLACEHOLDER, "null cover row -> placeholder");
        return firstPage.metadata;
      });
    }
    const secondPage = await checkAsync("Mangahub: discover page 2 ends pagination", async () => {
      if (!sections || !firstPage?.metadata) return undefined;
      return ext.getDiscoverSectionItems(sections.find((section) => section.id === "popular_manga"), firstPage.metadata);
    });
    if (secondPage) {
      check("Mangahub: discover page 2 payload", () => {
        assertEqual(secondPage.items.length, 5, "5 items on page 2");
        assert(secondPage.metadata === undefined || secondPage.metadata.completed === true, "pagination ended, got " + JSON.stringify(secondPage.metadata));
        return true;
      });
    }
    await checkAsync("Mangahub: popular_update section has fixed items", async () => {
      if (!sections) return;
      const result = await ext.getDiscoverSectionItems(sections.find((section) => section.id === "popular_update"), undefined);
      assertEqual(result.items.length, 2, "two popular-update items");
      assertEqual(result.items[0].mangaId, "popular-update-1", "first popular-update mangaId");
    });

    const latest = await checkAsync("Mangahub: latest_updates section returns chapter updates", async () => {
      if (!sections) return undefined;
      return ext.getDiscoverSectionItems(sections.find((section) => section.id === "latest_updates"), undefined);
    });
    if (latest) {
      check("Mangahub: latest_updates items", () => {
        assertEqual(latest.items.length, 2, "two chapter updates");
        assertEqual(latest.items[0].type, "chapterUpdatesCarouselItem", "item type");
        assertEqual(latest.items[0].mangaId, "update-one", "mangaId is the slug");
        assertEqual(latest.items[0].chapterId, "7", "newest chapter id");
        assertEqual(latest.items[0].subtitle, "Chapter 7", "subtitle names the chapter");
        assertEqual(latest.items[0].imageUrl, "https://thumb.mghcdn.com/mh/update-one.jpg", "image");
        assertEqual(latest.items[1].chapterId, "3", "falls back to latestChapter");
        assert(latest.metadata && latest.metadata.completed === true, "short page ends pagination");
        return latest.items.map((item) => item.chapterId);
      });
    }

    await checkAsync("Mangahub: genres section returns genre search shortcuts", async () => {
      if (!sections) return;
      const result = await ext.getDiscoverSectionItems(sections.find((section) => section.id === "genres"), undefined);
      assertEqual(result.items.length, 3, "three genres");
      assertEqual(result.items[0].type, "genresCarouselItem", "item type");
      assertEqual(result.items[0].name, "Action", "genre name");
      assertEqual(JSON.stringify(result.items[0].searchQuery.metadata.genres), JSON.stringify(["action"]), "genre search metadata");
    });
  }

  const sortingOptions = await checkAsync("Mangahub: getSortingOptions exposes the site mods", async () => ext.getSortingOptions());
  if (sortingOptions) {
    check("Mangahub: sorting option ids", () => {
      assertEqual(
        sortingOptions.map((option) => option.id).join(","),
        "POPULAR,LATEST,NEW,COMPLETED,ALPHABET",
        "sorting option ids",
      );
      return sortingOptions.length;
    });
  }

  const form = await checkAsync("Mangahub: getAdvancedSearchForm builds the filter form", async () => ext.getAdvancedSearchForm({ title: "", metadata: { genres: ["action"] } }));
  if (form) {
    check("Mangahub: search form metadata round-trip", () => {
      const sections = form.getSections();
      assert(Array.isArray(sections) && sections.length >= 2, "form sections");
      const serialized = JSON.stringify(sections);
      assertIncludes(serialized, "Action", "genre options include Action");
      assertIncludes(serialized, '"flow"', "genres are a multi-select flow row");
      assertIncludes(serialized, "Hide NSFW", "exclude toggles are present");
      const metadata = form.getSearchQueryMetadata();
      assertEqual(JSON.stringify(metadata.genres), JSON.stringify(["action"]), "initial metadata genres");
      return metadata;
    });
  }

  const search = await checkAsync("Mangahub: getSearchResults merges alt-title queries", async () => {
    const result = await ext.getSearchResults({ title: "solo", metadata: { genre: "action" } }, undefined, undefined);
    assert(Array.isArray(result.items), "items array");
    return result;
  });
  if (search) {
    check("Mangahub: search results deduped and typed", () => {
      const ids = search.items.map((item) => item.mangaId).sort();
      assertEqual(ids.join(","), "alpha,beta,gamma", "deduped union");
      assertEqual(search.items[0].type, undefined, "SearchResultItem has no type field");
      assertEqual(search.items[0].imageUrl, "https://thumb.mghcdn.com/mh/alpha.jpg", "search image");
      assert(
        search.items.every((item) => /^https:\/\//.test(item.imageUrl)),
        "every search item has an absolute http(s) imageUrl",
      );
      assertEqual(search.items[1].imageUrl, PLACEHOLDER, "empty search cover -> placeholder");
      const searchBodies = runtime.requests.filter((req) => req.url.endsWith("/graphql")).map((req) => String(req.body ?? ""));
      assert(searchBodies.some((body) => body.indexOf("alt: false") !== -1 || body.indexOf("alt:false") !== -1), "alt:false query sent");
      assert(searchBodies.some((body) => body.indexOf("alt: true") !== -1 || body.indexOf("alt:true") !== -1), "alt:true query sent");
      return ids;
    });
    const next = await checkAsync("Mangahub: search page 2", async () => ext.getSearchResults({ title: "solo" }, search.metadata ?? { offset: 30 }, undefined));
    if (next) {
      check("Mangahub: search page 2 items", () => {
        assertEqual(next.items.length, 1, "one item on page 2");
        assertEqual(next.items[0].mangaId, "delta", "page 2 mangaId");
        return true;
      });
    }
  }

  await checkAsync("Mangahub: search sends multi-genre, sort and hide filters", async () => {
    await ext.getSearchResults(
      { title: "solo", metadata: { genres: ["action", "fantasy"], hideNSFW: true } },
      undefined,
      { id: "NEW", label: "Newest" },
    );
    const requests = runtime.requests.filter((request) => request.url.endsWith("/graphql")).slice(-2);
    const bodies = requests.map((request) => String(request.body ?? ""));
    assert(bodies.length === 2, "two alt-title queries, got " + bodies.length);
    assert(bodies.some((body) => body.indexOf("action,fantasy") !== -1), "genres are comma-joined: " + bodies[0]);
    assert(bodies.every((body) => body.indexOf("mod: NEW") !== -1), "the sorting option id becomes mod");
    assert(bodies.every((body) => body.indexOf("hideNSFW: true") !== -1), "hideNSFW forwarded");
    assert(bodies.every((body) => body.indexOf("count: true") !== -1), "the total count is requested");
  });

  await checkAsync("Mangahub: cloudflareBypassCompleted stores cookies", async () => {
    await ext.cloudflareBypassCompleted?.({ url: DOMAIN, method: "GET" }, [{ name: "cf_clearance", value: "clear123", domain: "mangahub.io", path: "/", expires: new Date(Date.now() + 3600000) }], {});
    await ext.getMangaDetails("solo-leveling");
    const sent = runtime.requests.some((req) => String(headerValue(req.headers, "Cookie") ?? "").indexOf("cf_clearance=clear123") !== -1);
    assert(sent, "no request carried the bypass cookie");
  });

  // Cloudflare rejection path uses a fresh bundle instance + 403 fixture
  const cloudflareRuntime = createRuntime({ handlers: [{ match: () => true, status: 403, body: "<html>blocked</html>" }] });
  const cloudflareLoaded = loadExtension(bundlePath, cloudflareRuntime);
  await cloudflareLoaded.extension.initialise();
  await checkAsync("Mangahub: 403 maps to CloudflareError", async () => {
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
