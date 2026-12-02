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

  await checkAsync("Mangahub: settings form exposes the 0.9 Cloudflare bypass web view", async () => {
    const form = await ext.getSettingsForm();
    const rows = form.getSections().flatMap((section) => section.items);
    const row = rows.find((item) => item.type === "webViewRow");
    assert(row, "no webViewRow in the settings form; 0.9 has no Discover cloud button");
    assertEqual(row.request.url, DOMAIN + "/", "the web view should open the site root");
    assertEqual(row.request.method, "GET", "the web view request method");
    assertEqual(row.request.headers.referer, DOMAIN + "/", "the web view must not be blocked as a hotlink");
    const complete = runtime.Application.SelectorRegistry.selector(row.onComplete);
    await complete([{ name: "cf_clearance", value: "harness-token", domain: "mangahub.io", path: "/" }]);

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
    return row.request.url;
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
      assertEqual(sections.length, 5, "five sections");
      assertEqual(byId.popular_manga.type, 2, "popular_manga is prominentCarousel");
      assertEqual(byId.popular_update.type, 1, "popular_update is simpleCarousel");
      assertEqual(byId.latest_update.type, 1, "latest_update is simpleCarousel");
      assertEqual(byId.new_manga.type, 1, "new_manga is simpleCarousel");
      assertEqual(byId.completed_manga.type, 1, "completed_manga is simpleCarousel");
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
  }

  const form = await checkAsync("Mangahub: getAdvancedSearchForm builds a genre filter", async () => ext.getAdvancedSearchForm({ title: "", metadata: { genre: "action" } }));
  if (form) {
    check("Mangahub: search form metadata round-trip", () => {
      const sections = form.getSections();
      assert(Array.isArray(sections) && sections.length >= 1, "form sections");
      const serialized = JSON.stringify(sections);
      assertIncludes(serialized, "Action", "genre options include Action");
      assertIncludes(serialized, "Any", "genre options include Any");
      const metadata = form.getSearchQueryMetadata();
      assertEqual(metadata.genre, "action", "initial metadata genre");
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
