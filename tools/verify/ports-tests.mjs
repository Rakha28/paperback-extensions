// Independent, fixture-driven behaviour tests for the three new Paperback 0.9 ports.
//
// Expectations are derived from the recon dossier (.recon/dossier/*, .recon/API-CONTRACT.md,
// the 0.8 Madara base/parser) and the captured HTML fixtures only - never from reading the
// dev source. Each extension is driven through tools/verify/runtime.mjs with a fixture router.

import {
  createRuntime,
  loadExtension,
  check,
  checkAsync,
  assert,
  assertEqual,
  assertIncludes,
} from "./runtime.mjs";
import { createHash } from "node:crypto";
import {
  createHiperdexHandlers,
  CDN as HIPERDEX_CDN,
  API_BASE as HIPERDEX_API_BASE,
  API_KEY as HIPERDEX_API_KEY,
  DUPLICATE_SERIES_SLUG,
} from "./hiperdex-mock.mjs";
import {
  createMadaraDexHandlers,
  DOMAIN as MADARADEX_DOMAIN,
  SLUG as MADARADEX_SLUG,
  POST_ID as MADARADEX_POST_ID,
  HTML_CANONICAL_POST_ID as MADARADEX_HTML_CANONICAL_POST_ID,
  NO_SLUG_POST_ID as MADARADEX_NO_SLUG_POST_ID,
  READER_PAGES as MADARADEX_READER_PAGES,
  READER_GRANT as MADARADEX_READER_GRANT,
  READER_REVISION as MADARADEX_READER_REVISION,
  READER_REVISION_PROOF as MADARADEX_READER_REVISION_PROOF,
  READER_CACHE_TICKETS as MADARADEX_READER_CACHE_TICKETS,
  READER_SERVER_TIME as MADARADEX_READER_SERVER_TIME,
  READER_EXPIRES_AT as MADARADEX_READER_EXPIRES_AT,
  READER_CHALLENGE as MADARADEX_READER_CHALLENGE,
} from "./madaradex-mock.mjs";
import {
  createWebtoonXYZHandlers,
  DOMAIN as WEBTOON_DOMAIN,
  DETAIL_SLUG as WEBTOON_SLUG,
} from "./webtoonxyz-mock.mjs";

// ---------------------------------------------------------------------------
// Expected values, typed from the captured fixtures / recon (independent of src/).
// ---------------------------------------------------------------------------

// Scheme 8 serves pages through the same-origin cipher endpoint with a 32-char asset token.
const MADARADEX_PAGES = MADARADEX_READER_PAGES.map(
  ([path], index) =>
    "https://madaradex.org/mdx-reader-cipher/v1/" +
    path.slice("/mdx-reader-image/".length) +
    "?mdx_asset=" + MADARADEX_READER_REVISION + "." + MADARADEX_READER_CACHE_TICKETS[index],
);
const madaradexReaderGrant = (omitCipher = false) => {
  const data = {
    grant: MADARADEX_READER_GRANT,
    scheme: 8,
    serverTime: MADARADEX_READER_SERVER_TIME,
    expiresAt: MADARADEX_READER_EXPIRES_AT,
    pages: MADARADEX_READER_PAGES,
  };
  if (!omitCipher) {
    data.cipher = {
      revision: MADARADEX_READER_REVISION,
      revisionProof: MADARADEX_READER_REVISION_PROOF,
      tickets: MADARADEX_READER_CACHE_TICKETS,
    };
  }
  return data;
};

// .recon/live/madaradex_detail.html: [data-term-group='genres'] a.mdxr-detail-term
const MADARADEX_GENRES = ["Drama", "Fantasy", "Harem", "Mature", "School Life", "Supernatural"];

// .recon/live/webtoonxyz_chapter.html: div.page-break > img[data-src], trimmed
const WEBTOON_PAGES = [
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/01.jpg",
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/02.jpg",
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/03.jpg",
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/04.jpg",
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/05.jpg",
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/06.jpg",
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/07.jpg",
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/08.jpg",
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/09.jpg",
  "https://cdn8.webtoon.xyz/manga_6609615f151c9/814fad62188a9a78e0a6e82e5ec84c08/10.jpg",
];

const WEBTOON_SEARCH_FIRST_IMAGE =
  WEBTOON_DOMAIN + "/wp-content/uploads/2025/11/The-Wandering-Knights-Survival-Manual-193x278.jpg";

const DISCOVER_TYPES = [
  "featuredCarouselItem",
  "simpleCarouselItem",
  "prominentCarouselItem",
  "chapterUpdatesCarouselItem",
  "genresCarouselItem",
];

// ---------------------------------------------------------------------------
// Small assertion helpers
// ---------------------------------------------------------------------------

function headerValue(headers, name) {
  if (!headers) return undefined;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key];
  }
  return undefined;
}

function isAbsoluteHttpUrl(value) {
  return typeof value === "string" && /^https?:\/\/\S+$/.test(value);
}

function isRealDate(value) {
  return Object.prototype.toString.call(value) === "[object Date]" && !Number.isNaN(value.getTime());
}

function lastCall(calls, procedure) {
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    if (calls[index].procedure === procedure) return calls[index];
  }
  return undefined;
}

function assertSearchItems(items) {
  assert(Array.isArray(items), "search items must be an array");
  for (const item of items) {
    assert(item && typeof item === "object", "search item must be an object");
    assert(
      typeof item.mangaId === "string" && item.mangaId.length > 0,
      "search item mangaId must be a non-empty string, got " + JSON.stringify(item.mangaId),
    );
    assert(
      typeof item.title === "string" && item.title.length > 0,
      "search item title must be a non-empty string for " + JSON.stringify(item.mangaId),
    );
    assert(
      isAbsoluteHttpUrl(item.imageUrl),
      "search item imageUrl must be a non-empty absolute http(s) URL, got " +
        JSON.stringify(item.imageUrl) +
        " for " +
        item.mangaId,
    );
  }
}

function assertDiscoverItems(items) {
  assert(Array.isArray(items), "discover items must be an array");
  for (const item of items) {
    assert(item && typeof item === "object", "discover item must be an object");
    assert(
      DISCOVER_TYPES.indexOf(item.type) !== -1,
      "unknown DiscoverSectionItem.type " + JSON.stringify(item.type),
    );
    if (item.type === "genresCarouselItem") {
      assert(typeof item.name === "string" && item.name.length > 0, "genresCarouselItem.name");
      assert(
        item.searchQuery && typeof item.searchQuery.title === "string",
        "genresCarouselItem.searchQuery.title",
      );
      continue;
    }
    assert(
      typeof item.mangaId === "string" && item.mangaId.length > 0,
      "discover item mangaId must be a non-empty string for " + JSON.stringify(item.title),
    );
    assert(
      typeof item.title === "string" && item.title.length > 0,
      "discover item title must be a non-empty string for " + JSON.stringify(item.mangaId),
    );
    assert(
      isAbsoluteHttpUrl(item.imageUrl),
      "discover item imageUrl must be a non-empty absolute http(s) URL, got " +
        JSON.stringify(item.imageUrl) +
        " for " +
        item.mangaId,
    );
    if (item.publishDate !== undefined) {
      assert(isRealDate(item.publishDate), "chapterUpdatesCarouselItem.publishDate must be a real Date");
    }
  }
}

function findSelectRow(sections, optionTitle) {
  for (const section of sections ?? []) {
    for (const element of section?.items ?? []) {
      const params = element?.form?.params;
      if (!params || !Array.isArray(params.items) || typeof params.onValueChange !== "string") continue;
      const option = params.items.find((candidate) => candidate && (candidate.title === optionTitle || candidate.id === optionTitle));
      if (option) return { params, option };
    }
  }
  return null;
}

async function assertDiscoverSections(ext, label, expectations = {}) {
  const sections = await checkAsync(label + ": getDiscoverSections()", async () => {
    const value = await ext.getDiscoverSections();
    assert(Array.isArray(value) && value.length > 0, "expected at least one discover section");
    return value;
  });
  if (!sections) return;
  check(label + ": discover sections are well formed", () => {
    for (const section of sections) {
      assert(typeof section.id === "string" && section.id.length > 0, "discover section id");
      assert(typeof section.title === "string" && section.title.length > 0, "discover section title");
      assert(typeof section.type === "number", "discover section type must be a DiscoverSectionType number, got " + JSON.stringify(section.type));
    }
    return sections.map((section) => section.id);
  });
  const subtitles = [];
  for (const section of sections) {
    const page = await checkAsync(label + ": getDiscoverSectionItems('" + section.id + "')", async () => {
      const value = await ext.getDiscoverSectionItems(section, undefined);
      assert(value && Array.isArray(value.items), "getDiscoverSectionItems must return { items: [] }");
      assert(value.items.length > 0, "discover section '" + section.id + "' returned no items");
      return value;
    });
    if (page) {
      check(label + ": discover items for '" + section.id + "' are valid", () => {
        assertDiscoverItems(page.items);
        for (const item of page.items) {
          if (typeof item.subtitle === "string" && item.subtitle.trim() !== "") {
            subtitles.push({ section: section.id, subtitle: item.subtitle.trim() });
          }
        }
        return page.items.length;
      });
    }
  }
  if (expectations.ratingSubtitle === true || expectations.ratingSubtitle === "all") {
    check(label + ": discover subtitles carry the site rating", () => {
      const rated = subtitles.filter((entry) => entry.subtitle.endsWith("/5"));
      const ok = expectations.ratingSubtitle === "all" ? subtitles.length > 0 && rated.length === subtitles.length : rated.length > 0;
      assert(ok, "rating labels are missing from discover subtitles: " + JSON.stringify(subtitles.slice(0, 8)));
      return rated.slice(0, 3);
    });
  }
}

// The app's scroll-more path: the user scrolls a discover shelf and the app calls
// getDiscoverSectionItems(section, firstPage.metadata). This is what used to crash with
// "Can't find variable: URLSearchParams" inside MadaraDex listingUrl().
async function assertMadaraDexScrollMore(ext, runtime) {
  const sections = await checkAsync("MadaraDex: getDiscoverSections() for scroll-more", async () => {
    const value = await ext.getDiscoverSections();
    assert(Array.isArray(value) && value.length > 0, "no discover sections to scroll");
    return value;
  });
  if (!sections) return;

  const expectedOrder = { hot_popular: "popular", new_titles: "new", latest_updates: null };

  for (const section of sections) {
    const expected = expectedOrder[section.id];
    const beforePage1 = runtime.requests.length;
    const first = await checkAsync(
      "MadaraDex: discover '" + section.id + "' page 1 provides scroll-more metadata",
      async () => {
        const value = await ext.getDiscoverSectionItems(section, undefined);
        assert(value && Array.isArray(value.items) && value.items.length > 0, "page 1 of '" + section.id + "' is empty");
        assert(
          value.metadata && typeof value.metadata === "object",
          "section '" + section.id + "' returned no pagination metadata, so the app cannot scroll for more",
        );
        return value;
      },
    );
    if (!first) continue;

    const page2 = await checkAsync(
      "MadaraDex: discover '" + section.id + "' scroll-more page 2 returns items",
      async () => {
        const value = await ext.getDiscoverSectionItems(section, first.metadata);
        assert(value && Array.isArray(value.items), "page 2 must resolve to { items }");
        assert(value.items.length > 0, "page 2 of '" + section.id + "' returned no items");
        assertDiscoverItems(value.items);
        return value;
      },
    );

    if (page2) {
      await checkAsync(
        "MadaraDex: discover '" + section.id + "' page 2 requests the /all/ listing with its order",
        async () => {
          const urls = runtime.requests.slice(beforePage1).map((request) => request.url);
          const listing = urls.find((url) => /\/all\//.test(url));
          assert(listing, "page 2 made no /all/ listing request; requests: " + JSON.stringify(urls));
          assert(listing.indexOf("mdxr_index=1") !== -1, "continuation URL must carry mdxr_index=1: " + listing);
          if (expected) {
            assert(
              listing.indexOf("order=" + expected) !== -1,
              "continuation URL must carry order=" + expected + ": " + listing,
            );
          }
          return listing;
        },
      );

      if (page2.metadata) {
        await checkAsync(
          "MadaraDex: discover '" + section.id + "' deeper continuation requests mdxr_page",
          async () => {
            const beforePage3 = runtime.requests.length;
            const page3 = await ext.getDiscoverSectionItems(section, page2.metadata);
            assert(page3 && Array.isArray(page3.items), "page 3 must resolve to { items }");
            assert(page3.items.length > 0, "page 3 of '" + section.id + "' returned no items");
            assertDiscoverItems(page3.items);
            const urls = runtime.requests.slice(beforePage3).map((request) => request.url);
            const paginated = urls.find((url) => /[?&]mdxr_page=/.test(url));
            assert(paginated, "deeper continuation made no mdxr_page request; requests: " + JSON.stringify(urls));
            assert(/[?&]mdxr_page=2(&|$)/.test(paginated), "expected mdxr_page=2, got " + paginated);
            assert(paginated.indexOf("mdxr_index=1") !== -1, "continuation URL must carry mdxr_index=1: " + paginated);
            if (expected) {
              assert(
                paginated.indexOf("order=" + expected) !== -1,
                "continuation URL must carry order=" + expected + ": " + paginated,
              );
            }
            return { items: page3.items.length, url: paginated };
          },
        );
      }
    }
  }
}

async function assertWebtoonScrollMore(ext, runtime) {
  const sections = await checkAsync("WebtoonXYZ: getDiscoverSections() for scroll-more", async () => {
    const value = await ext.getDiscoverSections();
    assert(Array.isArray(value) && value.length > 0, "no discover sections to scroll");
    return value;
  });
  if (!sections) return;

  for (const section of sections) {
    const first = await checkAsync(
      "WebtoonXYZ: discover '" + section.id + "' page 1 provides scroll-more metadata",
      async () => {
        const value = await ext.getDiscoverSectionItems(section, undefined);
        assert(value && Array.isArray(value.items) && value.items.length > 0, "page 1 of '" + section.id + "' is empty");
        assert(
          value.metadata && typeof value.metadata === "object",
          "section '" + section.id + "' returned no pagination metadata, so the app cannot scroll for more",
        );
        return value;
      },
    );
    if (!first) continue;
    await checkAsync("WebtoonXYZ: discover '" + section.id + "' scroll-more page 2 returns items", async () => {
      const before = runtime.requests.length;
      const value = await ext.getDiscoverSectionItems(section, first.metadata);
      assert(value && Array.isArray(value.items), "page 2 must resolve to { items }");
      assert(value.items.length > 0, "page 2 of '" + section.id + "' returned no items");
      assertDiscoverItems(value.items);
      const urls = runtime.requests.slice(before).map((request) => request.url);
      assert(urls.length > 0, "page 2 made no request");
      assert(
        urls.some((url) => url.indexOf("/wp-admin/admin-ajax.php") !== -1),
        "page 2 must continue via the madara_load_more admin-ajax endpoint; requests: " + JSON.stringify(urls),
      );
      return value;
    });
  }
}

async function assertHiperDexScrollMore(ext) {
  await checkAsync("HiperDex: discover scroll-more continuation is safe for every paginated section", async () => {
    const sections = await ext.getDiscoverSections();
    assert(Array.isArray(sections) && sections.length > 0, "no discover sections to scroll");
    let continued = 0;
    for (const section of sections) {
      const first = await ext.getDiscoverSectionItems(section, undefined);
      assert(first && Array.isArray(first.items), "page 1 of '" + section.id + "' is malformed");
      if (!first.metadata) continue;
      const second = await ext.getDiscoverSectionItems(section, first.metadata);
      assert(second && Array.isArray(second.items), "page 2 of '" + section.id + "' must resolve to { items }");
      if (second.items.length > 0) assertDiscoverItems(second.items);
      continued += 1;
    }
    assert(continued > 0, "no HiperDex discover section returned pagination metadata");
    return continued;
  });
}

async function assertAdvancedSearchFormRoundTrip(ext, runtime, label, requestPattern) {
  const form = await checkAsync(label + ": getAdvancedSearchForm()", async () => {
    const value = await ext.getAdvancedSearchForm({ title: "", metadata: undefined });
    assert(value && typeof value.getSections === "function", "form must expose getSections()");
    return value;
  });
  if (!form) return;
  await checkAsync(label + ": genre selection round-trips into a genre-filtered request", async () => {
    const sections = form.getSections();
    const serialized = JSON.stringify(sections);
    assertIncludes(serialized, "\u0022Action\u0022", "Action genre option");
    const row = findSelectRow(sections, "Action");
    assert(row, "no SelectRow containing an 'Action' genre option");
    const selector = runtime.Application.SelectorRegistry.selector(row.params.onValueChange);
    await selector([row.option.id]);
    const metadata = form.getSearchQueryMetadata();
    const result = await ext.getSearchResults({ title: "", metadata }, undefined, undefined);
    assert(result && Array.isArray(result.items) && result.items.length > 0, "genre-filtered search returned no items");
    assertSearchItems(result.items);
    const request = runtime.requests.find((candidate) => requestPattern.test(candidate.url));
    assert(
      request,
      "no request matching " + requestPattern + " was made; requests: " + JSON.stringify(runtime.requests.map((entry) => entry.url)),
    );
    return { metadata, count: result.items.length, url: request.url };
  });
}

async function assertCloudflareError(bundlePath, label, callMethod) {
  const runtime = createRuntime({
    handlers: [
      {
        match: () => true,
        status: 403,
        headers: { "Content-Type": "text/html" },
        body: "<html><head><title>Just a moment...</title></head><body>cloudflare challenge</body></html>",
      },
    ],
  });
  let loaded = null;
  try {
    loaded = loadExtension(bundlePath, runtime);
    await loaded.extension.initialise();
  } catch {
    loaded = null;
  }
  if (!loaded) return;
  await checkAsync(label + ": HTTP 403 maps to CloudflareError", async () => {
    let caught = null;
    try {
      await callMethod(loaded.extension);
    } catch (error) {
      caught = error;
    }
    assert(caught, "expected the request to reject with a CloudflareError on HTTP 403");
    assertEqual(caught.type, "cloudflareError", "error type");
    assert(caught.resolutionRequest && caught.resolutionRequest.url, "CloudflareError.resolutionRequest missing");
    return caught.type;
  });
}

function fallbackHits(fixture) {
  const fallback = fixture.handlers.find((handler) => String(handler.name).indexOf("fallback") !== -1);
  return fallback ? fallback.hits ?? 0 : 0;
}

function assertNoUnmockedRequests(fixture) {
  const hits = fallbackHits(fixture);
  const urls = (fixture.state && fixture.state.fallbackRequests) || [];
  assertEqual(
    hits,
    0,
    "the extension requested URLs the fixture router does not model: " + JSON.stringify(urls),
  );
}

// ---------------------------------------------------------------------------
// HiperDex
// ---------------------------------------------------------------------------

export async function verifyHiperDex(bundlePath) {
  const fixture = createHiperdexHandlers();
  const runtime = createRuntime({ handlers: fixture.handlers });
  let loaded = null;

  check("HiperDex: bundle loads and exports the HiperDex const", () => {
    loaded = loadExtension(bundlePath, runtime);
    assertEqual(loaded.name, "HiperDex", "exported extension name");
    return loaded.name;
  });
  if (!loaded) return;
  const ext = loaded.extension;

  await checkAsync("HiperDex: initialise() registers interceptors", async () => {
    await ext.initialise();
    assert(runtime.interceptors.length >= 1, "no interceptors registered");
    return runtime.interceptors.map((entry) => entry.id);
  });

  await checkAsync("HiperDex: image requests always carry the site Referer", async () => {
    await runtime.Application.scheduleRequest({
      url: "https://cloud-7.r2d2storage.com/series/manga_test/chapter/0001.webp",
      method: "GET",
      headers: { Referer: "https://example.com/" },
    });
    const recorded = runtime.requests.filter((entry) => entry.url.indexOf("r2d2storage.com") !== -1);
    assert(recorded.length === 1, "the image request was not recorded");
    const referers = Object.keys(recorded[0].headers).filter((key) => key.toLowerCase() === "referer");
    assertEqual(referers.length, 1, "a case-variant duplicate Referer would reach the CDN twice");
    assertEqual(recorded[0].headers.referer, "https://hiperdex.com/", "the CDN rejects foreign Referer values");
    return recorded[0].headers.referer;
  });

  await checkAsync("HiperDex: settings form runs the bypass in the extension's own web view", async () => {
    const form = await ext.getSettingsForm();
    const rows = form.getSections().flatMap((section) => section.items);
    const button = rows.find((item) => item.type === "buttonRow");
    assert(button, "no buttonRow in the settings form; the app web view crashes on device");
    const contexts = [];
    runtime.Application.executeInWebView = async (context) => {
      contexts.push(context);
      return {
        result: "HiperDex",
        storage: {
          cookies: [{ name: "cf_clearance", value: "harness-token", domain: "hiperdex.com", path: "/" }],
        },
      };
    };
    const press = runtime.Application.SelectorRegistry.selector(button.onSelect);
    await press();
    assertEqual(contexts.length, 1, "expected exactly one executeInWebView call");
    assertEqual(contexts[0].source.baseUrl, "https://hiperdex.com/", "the button opens the site root");
    assert(contexts[0].source.loadImages === false, "the solve must not load images");
    assert(contexts[0].inject.indexOf("document.title") !== -1, "the inject must report the page title");
    await runtime.Application.scheduleRequest({ url: "https://hiperdex.com/", method: "GET" });
    const homeRequests = runtime.requests.filter((entry) => entry.url === "https://hiperdex.com/");
    const last = homeRequests[homeRequests.length - 1];
    const cookieHeader = String(last.headers.Cookie ?? last.headers.cookie ?? "");
    assert(
      cookieHeader.indexOf("cf_clearance=harness-token") !== -1,
      "cookies from the bypass web view must reach later requests, got: " + cookieHeader,
    );
    for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
    return button.id;
  });

  const details = await checkAsync("HiperDex: getMangaDetails('solo-leveling')", async () => {
    const value = await ext.getMangaDetails("solo-leveling");
    assert(value && value.mangaInfo, "getMangaDetails must return a SourceManga with mangaInfo");
    return value;
  });

  if (details) {
    check("HiperDex: manga details map the tRPC series payload", () => {
      const info = details.mangaInfo;
      assertEqual(details.mangaId, "solo-leveling", "mangaId");
      assertEqual(info.primaryTitle, "Solo Leveling", "primaryTitle");
      assertIncludes(info.synopsis, "gates opened", "synopsis from series.synopsis");
      assertEqual(
        info.thumbnailUrl,
        HIPERDEX_CDN + "/uploads/series/8123/cover.webp",
        "thumbnailUrl from coverUrl",
      );
      assert(isAbsoluteHttpUrl(info.thumbnailUrl), "thumbnailUrl must be an absolute http(s) URL");
      assert(
        /^completed$/i.test(String(info.status ?? "")),
        "status should normalise 'completed', got " + JSON.stringify(info.status),
      );
      assert(Array.isArray(info.tagGroups) && info.tagGroups.length > 0, "tagGroups missing");
      const tags = info.tagGroups.flatMap((group) => group.tags ?? []);
      const titles = tags.map((tag) => tag.title);
      for (const genre of ["Action", "Adventure", "Fantasy"]) {
        assert(titles.indexOf(genre) !== -1, "missing genre tag " + genre + " in " + JSON.stringify(titles));
      }
      assert(
        tags.every((tag) => typeof tag.id === "string" && tag.id.length > 0),
        "every Tag.id must be a non-empty string: " + JSON.stringify(tags.map((tag) => tag.id)),
      );
      assert(typeof info.rating === "number" && Math.abs(info.rating - 0.94) < 1e-6, "MangaInfo.rating from series.score normalized to 0..1, got " + JSON.stringify(info.rating));
      assertIncludes(String(info.additionalInfo?.Rating ?? ""), "/ 5", "additionalInfo Rating");
      return titles;
    });

    check("HiperDex: alternativeTitles become secondaryTitles", () => {
      const secondary = details.mangaInfo.secondaryTitles;
      assert(Array.isArray(secondary), "secondaryTitles must be an array");
      assert(
        secondary.indexOf("Na Honjaman Level Up") !== -1,
        "expected the API alternativeTitles in secondaryTitles, got " + JSON.stringify(secondary),
      );
      return secondary;
    });

    check("HiperDex: every tRPC request carries the x-cfg-auth key", () => {
      const apiRequests = runtime.requests.filter((request) => request.url.indexOf(HIPERDEX_API_BASE) === 0);
      assert(apiRequests.length > 0, "no tRPC requests were recorded");
      for (const request of apiRequests) {
        assertEqual(
          headerValue(request.headers, "x-cfg-auth"),
          HIPERDEX_API_KEY,
          "x-cfg-auth header on " + request.url.split("?")[0],
        );
      }
      return apiRequests.length;
    });

    await checkAsync("HiperDex: null coverUrl does not break getMangaDetails", async () => {
      const value = await ext.getMangaDetails("no-cover");
      assert(value && value.mangaInfo, "missing mangaInfo for a series without a cover");
      assertEqual(typeof value.mangaInfo.thumbnailUrl, "string", "thumbnailUrl must still be a string");
      assertEqual(value.mangaInfo.primaryTitle, "No Cover Title", "primaryTitle");
      return value.mangaInfo.thumbnailUrl;
    });

    const chapters = await checkAsync("HiperDex: getChapters('solo-leveling')", async () => ext.getChapters(details));
    if (chapters) {
      check("HiperDex: chapters are newest-first with fractional chapter numbers", () => {
        assert(
          Array.isArray(chapters) && chapters.length === 4,
          "expected 4 chapters from series.chapters, got " + (Array.isArray(chapters) ? chapters.length : typeof chapters),
        );
        const numbers = chapters.map((chapter) => chapter.chapNum);
        assertEqual(JSON.stringify(numbers), JSON.stringify([27.5, 27, 26.5, 1]), "chapNum order (newest first)");
        assertEqual(
          JSON.stringify(chapters.map((chapter) => chapter.chapterId)),
          JSON.stringify(["27.5", "27", "26.5", "1"]),
          "canonical chapterId is the bare chapter number when it is unique in the series",
        );
        for (const chapter of chapters) {
          assert(Number.isFinite(chapter.chapNum), "chapNum is NaN/undefined for chapterId " + JSON.stringify(chapter.chapterId));
          assertEqual(chapter.langCode, "en", "langCode for chapter " + chapter.chapNum);
          assert(
            typeof chapter.chapterId === "string" && chapter.chapterId.length > 0,
            "chapterId must be a non-empty string",
          );
        }
        assertEqual(chapters[0].title, "Side Story", "newest chapter title from the API");
        return numbers;
      });

      check("HiperDex: chapter publishDate values are real Dates", () => {
        for (const chapter of chapters) {
          assert(
            isRealDate(chapter.publishDate),
            "publishDate is not a valid Date for chapter " + chapter.chapNum + ": " + JSON.stringify(chapter.publishDate),
          );
        }
        return true;
      });

      const chapterDetails = await checkAsync(
        "HiperDex: getChapterDetails(newest chapter)",
        async () => ext.getChapterDetails(chapters[0]),
      );
      if (chapterDetails) {
        check("HiperDex: chapter pages use webpUrl in reading order", () => {
          assertEqual(chapterDetails.pages.length, 3, "three pages from reader.chapterPages");
          const expected = [1, 2, 3].map((order) => HIPERDEX_CDN + "/library/99123/" + order + ".webp");
          assertEqual(JSON.stringify(chapterDetails.pages), JSON.stringify(expected), "page URL order");
          for (const page of chapterDetails.pages) assert(isAbsoluteHttpUrl(page), "page must be absolute: " + page);
          return chapterDetails.pages;
        });
        check("HiperDex: reader.chapterPages receives the fractional chapter number", () => {
          const call = lastCall(fixture.state.calls, "reader.chapterPages");
          assert(call, "reader.chapterPages was never requested");
          assertEqual(call.input.chapterNumber, 27.5, "reader.chapterPages input.chapterNumber");
          assertEqual(call.input.seriesSlug, "solo-leveling", "reader.chapterPages input.seriesSlug");
          return call.input;
        });
      }
    }

    // Canonical chapterId rule: a duplicate chapter number keeps the ::apiChapterId
    // disambiguator, every unique number is a bare string.
    const duplicateDetails = await checkAsync(
      "HiperDex: getMangaDetails('" + DUPLICATE_SERIES_SLUG + "')",
      async () => {
        const value = await ext.getMangaDetails(DUPLICATE_SERIES_SLUG);
        assert(value && value.mangaInfo, "the duplicate-number series must load");
        return value;
      },
    );
    if (duplicateDetails) {
      const duplicateChapters = await checkAsync("HiperDex: getChapters(duplicate-number series)", async () =>
        ext.getChapters(duplicateDetails),
      );
      if (duplicateChapters) {
        check("HiperDex: duplicate numbers keep ::apiChapterId, unique numbers stay bare", () => {
          const ids = duplicateChapters.map((chapter) => chapter.chapterId);
          assertEqual(ids.length, 3, "three readable chapters in the duplicate fixture");
          assert(ids.indexOf("5::7002") !== -1, "newer chapter 5 must keep its id: " + JSON.stringify(ids));
          assert(ids.indexOf("5::7001") !== -1, "older chapter 5 must keep its id: " + JSON.stringify(ids));
          assert(ids.indexOf("4") !== -1, "unique chapter 4 must use the bare number: " + JSON.stringify(ids));
          assert(ids.indexOf("4::7003") === -1, "unique chapter 4 must not carry an id: " + JSON.stringify(ids));
          return ids;
        });

        check("HiperDex: duplicate-number chapters are still newest-first", () => {
          assertEqual(
            JSON.stringify(duplicateChapters.map((chapter) => chapter.chapNum)),
            JSON.stringify([5, 5, 4]),
            "chapNum order in the duplicate series",
          );
          return true;
        });

        await checkAsync("HiperDex: getChapterDetails(duplicate chapter 5::7002)", async () => {
          const target = duplicateChapters.find((chapter) => chapter.chapterId === "5::7002");
          assert(target, "no 5::7002 chapter in the duplicate series");
          const value = await ext.getChapterDetails(target);
          assert(value && Array.isArray(value.pages) && value.pages.length > 0, "duplicate chapter produced no pages");
          const call = lastCall(fixture.state.calls, "reader.chapterPages");
          assert(call, "reader.chapterPages was never requested");
          assertEqual(call.input.chapterNumber, 5, "reader.chapterPages chapterNumber");
          assertEqual(call.input.chapterId, 7002, "reader.chapterPages chapterId from the ::id form");
          return call.input;
        });
      }
    }

    // 0.8-era library chapterIds (every form observed in the user's .pas5 backup).
    const legacyChapterIds = [
      { raw: "chapter-27", expected: 27 },
      { raw: "solo-leveling/chapter-27", expected: 27 },
      { raw: "solo-leveling/27", expected: 27 },
      { raw: "27", expected: 27 },
      { raw: "https://hiperdex.top/manga/solo-leveling/27", expected: 27 },
      { raw: "solo-leveling/chapter-3-2", expected: 3.2 },
    ];
    for (const form of legacyChapterIds) {
      await checkAsync("HiperDex: getChapterDetails decodes legacy chapterId " + JSON.stringify(form.raw), async () => {
        // chapNum deliberately disagrees: the decoded legacy chapterId must win.
        const target = { ...chapters[0], chapterId: form.raw, chapNum: 123.4 };
        const value = await ext.getChapterDetails(target);
        assert(value && Array.isArray(value.pages) && value.pages.length > 0, "legacy chapterId produced no pages");
        const call = lastCall(fixture.state.calls, "reader.chapterPages");
        assert(call, "reader.chapterPages was never requested");
        assertEqual(call.input.chapterNumber, form.expected, "chapterNumber decoded from " + form.raw);
        return { expected: form.expected, pages: value.pages.length };
      });
    }

    await checkAsync(
      "HiperDex: getChapterDetails falls back to chapter.chapNum when the legacy chapterId cannot be decoded",
      async () => {
        const target = { ...chapters[0], chapterId: "solo-leveling/chapter-special", chapNum: 27.5 };
        const value = await ext.getChapterDetails(target);
        assertEqual(value.pages.length, 3, "pages for chapter 27.5 from chapter.chapNum");
        const call = lastCall(fixture.state.calls, "reader.chapterPages");
        assert(call, "reader.chapterPages was never requested");
        assertEqual(call.input.chapterNumber, 27.5, "chapterNumber must come from chapter.chapNum");
        return call.input;
      },
    );

    await checkAsync("HiperDex: getChapterDetails without a usable number throws an informative error", async () => {
      let caught = null;
      try {
        await ext.getChapterDetails({ ...chapters[0], chapterId: "solo-leveling/chapter-special", chapNum: Number.NaN });
      } catch (error) {
        caught = error;
      }
      assert(caught, "expected an error for a chapterId without a usable number");
      assert(caught.name !== "TypeError", "must not crash with a TypeError, got " + caught.name);
      assertIncludes(String(caught.message), "chapter-special", "error must name the chapterId");
      assertIncludes(String(caught.message), "solo-leveling", "error must name the mangaId");
      return caught.message;
    });

    await checkAsync("HiperDex: canonical number::apiChapterId ids still decode", async () => {
      const target = { ...chapters[0], chapterId: "27.5::99123", chapNum: 27.5 };
      const value = await ext.getChapterDetails(target);
      assertEqual(value.pages.length, 3, "fractional chapter pages");
      const call = lastCall(fixture.state.calls, "reader.chapterPages");
      assert(call, "reader.chapterPages was never requested");
      assertEqual(call.input.chapterNumber, 27.5, "chapterNumber");
      assertEqual(call.input.chapterId, 99123, "apiChapterId");
      return call.input;
    });

  }

  await assertDiscoverSections(ext, "HiperDex", { ratingSubtitle: true });
  await assertHiperDexScrollMore(ext);

  const form = await checkAsync("HiperDex: getAdvancedSearchForm()", async () => {
    const value = await ext.getAdvancedSearchForm({ title: "", metadata: undefined });
    assert(value && typeof value.getSections === "function", "form must expose getSections()");
    return value;
  });
  if (form) {
    check("HiperDex: search form exposes genres from search.genres()", () => {
      const sections = form.getSections();
      assert(Array.isArray(sections) && sections.length > 0, "form has no sections");
      const serialized = JSON.stringify(sections);
      assertIncludes(serialized, "\u0022Action\u0022", "genre option label Action");
      assertIncludes(serialized, "\u0022Fantasy\u0022", "genre option label Fantasy");
      const row = findSelectRow(sections, "Action");
      assert(row, "no SelectRow containing a 'Action' option in the advanced search form");
      return row.option;
    });

    await checkAsync("HiperDex: genre selection round-trips into search.query filters", async () => {
      const sections = form.getSections();
      const row = findSelectRow(sections, "Action");
      if (!row) throw new Error("no SelectRow containing an 'Action' genre option");
      const selector = runtime.Application.SelectorRegistry.selector(row.params.onValueChange);
      await selector([row.option.id]);
      const metadata = form.getSearchQueryMetadata();
      const result = await ext.getSearchResults({ title: "", metadata }, undefined, undefined);
      assert(result && Array.isArray(result.items), "getSearchResults must return { items }");
      const call = lastCall(fixture.state.calls, "search.query");
      assert(call, "search.query was never requested");
      const genres = call.input && call.input.filters ? call.input.filters.genres : undefined;
      assert(Array.isArray(genres) && genres.length > 0, "search.query input.filters.genres missing: " + JSON.stringify(call.input));
      assert(
        genres.indexOf("Action") !== -1,
        "filters.genres must carry the genre NAME 'Action' (contract 2.6), got " + JSON.stringify(genres),
      );
      return { metadata, genres };
    });
  }

  const search = await checkAsync("HiperDex: getSearchResults({ title: 'solo' })", async () =>
    ext.getSearchResults({ title: "solo" }, undefined, undefined),
  );
  if (search) {
    check("HiperDex: search results are valid SearchResultItems", () => {
      assert(search.items.length >= 2, "expected at least 2 search items, got " + search.items.length);
      assertSearchItems(search.items);
      assert(
        search.items.some((item) => item.mangaId === "solo-leveling"),
        "solo-leveling missing from search hits: " + JSON.stringify(search.items.map((item) => item.mangaId)),
      );
      const call = lastCall(fixture.state.calls, "search.query");
      assert(call, "search.query was never requested");
      assertEqual(call.input.q, "solo", "search.query input.q");
      assert(
        search.items.some((item) => typeof item.subtitle === "string" && item.subtitle.trim().endsWith("/5")),
        "no search subtitle carries a rating label: " + JSON.stringify(search.items.slice(0, 3).map((item) => item.subtitle)),
      );
      return search.items.map((item) => item.mangaId);
    });
  }

  const searchMore = await checkAsync("HiperDex: getSearchResults page 2", async () =>
    ext.getSearchResults({ title: "solo" }, search ? search.metadata : { offset: 30 }, undefined),
  );
  if (searchMore) {
    check("HiperDex: search paging advances by offset and completes", () => {
      assertEqual(searchMore.items.length, 2, "the fixture exposes 32 hits, so page 2 holds 2 items");
      assert(searchMore.metadata && searchMore.metadata.completed === true, "page 2 must report completed");
      const call = lastCall(fixture.state.calls, "search.query");
      assert(call, "search.query was never requested");
      assertEqual(call.input.offset, 30, "page 2 must send offset 30");
      assertEqual(call.input.limit, 30, "page size stays 30");
      return true;
    });
  }

  check("HiperDex: only documented tRPC procedures were requested", () => {
    assertEqual(
      JSON.stringify(fixture.state.unknownProcedures),
      "[]",
      "unmodelled tRPC procedures were requested",
    );
    return true;
  });

  await assertCloudflareError(bundlePath, "HiperDex", (extension) => extension.getMangaDetails("solo-leveling")).catch(
    () => undefined,
  );
}

// ---------------------------------------------------------------------------
// MadaraDex
// ---------------------------------------------------------------------------

export async function verifyMadaraDex(bundlePath) {
  const fixture = createMadaraDexHandlers();
  const runtime = createRuntime({ handlers: fixture.handlers });
  let loaded = null;

  check("MadaraDex: bundle loads and exports the MadaraDex const", () => {
    loaded = loadExtension(bundlePath, runtime);
    assertEqual(loaded.name, "MadaraDex", "exported extension name");
    return loaded.name;
  });
  if (!loaded) return;
  const ext = loaded.extension;

  await checkAsync("MadaraDex: initialise() registers interceptors", async () => {
    await ext.initialise();
    assert(runtime.interceptors.length >= 1, "no interceptors registered");
    return runtime.interceptors.map((entry) => entry.id);
  });

  await checkAsync("MadaraDex: CDN image requests always carry a site Referer", async () => {
    await runtime.Application.scheduleRequest({
      url: "https://cdn.madaradex.org/manga_test/chapter-1/0.webp",
      method: "GET",
      headers: { Referer: "https://example.com/" },
    });
    const recorded = runtime.requests.filter((entry) => entry.url.indexOf("https://cdn.madaradex.org/") === 0);
    assert(recorded.length === 1, "the image request was not recorded");
    const referers = Object.keys(recorded[0].headers).filter((key) => key.toLowerCase() === "referer");
    assertEqual(referers.length, 1, "a case-variant duplicate Referer would reach the CDN twice");
    assert(
      recorded[0].headers.referer.indexOf("https://madaradex.org/") === 0,
      "the CDN Referer must be the site, got: " + recorded[0].headers.referer,
    );
    return recorded[0].headers.referer;
  });

  await checkAsync("MadaraDex: settings form runs the bypass in the extension's own web view", async () => {
    const form = await ext.getSettingsForm();
    const rows = form.getSections().flatMap((section) => section.items);
    const button = rows.find((item) => item.type === "buttonRow");
    assert(button, "no buttonRow in the settings form; the app web view crashes on device");
    const contexts = [];
    runtime.Application.executeInWebView = async (context) => {
      contexts.push(context);
      return {
        result: "MadaraDex",
        storage: {
          cookies: [{ name: "mdx_ready", value: "6.1234567890", domain: ".madaradex.org", path: "/" }],
        },
      };
    };
    const press = runtime.Application.SelectorRegistry.selector(button.onSelect);
    await press();
    assertEqual(contexts.length, 1, "expected exactly one executeInWebView call");
    assertEqual(
      contexts[0].source.baseUrl,
      "https://madaradex.org/",
      "with no chapter read yet the web view opens the site root",
    );
    await runtime.Application.scheduleRequest({
      url: "https://cdn.madaradex.org/manga_test/chapter-1/0.webp",
      method: "GET",
    });
    const recorded = runtime.requests.filter((entry) => entry.url.indexOf("https://cdn.madaradex.org/") === 0);
    const last = recorded[recorded.length - 1];
    const cookieHeader = String(last.headers.cookie ?? last.headers.Cookie ?? "");
    assert(
      cookieHeader.indexOf("mdx_ready=6.1234567890") !== -1,
      "the grant stored from the web view must reach the CDN, got: " + cookieHeader,
    );
    for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
    ext.jar.clear();
    return button.id;
  });

  await checkAsync("MadaraDex: CDN requests carry the stored image-verification cookie", async () => {
    await ext.cloudflareBypassCompleted(
      { url: "https://madaradex.org/", method: "GET" },
      [
        {
          name: "mdx_ready",
          value: "6.9999999999",
          domain: ".madaradex.org",
          path: "/",
          expires: new Date(Date.now() + 3600 * 1000),
        },
      ],
      {},
    );
    await runtime.Application.scheduleRequest({
      url: "https://cdn.madaradex.org/manga_test/chapter-1/1.webp",
      method: "GET",
      headers: { cookie: "cf_clearance=abc" },
    });
    const recorded = runtime.requests[runtime.requests.length - 1];
    assert(
      String(recorded.headers.cookie).indexOf("mdx_ready=6.9999999999") !== -1,
      "the CDN request must carry mdx_ready, got: " + recorded.headers.cookie,
    );
    return recorded.headers.cookie;
  });

  await checkAsync("MadaraDex: a blocked CDN image raises the bypass CloudflareError", async () => {
    let message = "";
    try {
      await runtime.Application.scheduleRequest({
        url: "https://cdn.madaradex.org/manga_test/chapter-1/mdx-blocked.webp",
        method: "GET",
      });
    } catch (error) {
      message = String(error && error.message ? error.message : error);
    }
    assert(message.indexOf("CLOUDFLARE BYPASS ERROR") !== -1, "expected the bypass prompt, got: " + message);
    return message;
  });

  const details = await checkAsync("MadaraDex: getMangaDetails('wireless-onahole')", async () => {
    const value = await ext.getMangaDetails("wireless-onahole");
    assert(value && value.mangaInfo, "getMangaDetails must return a SourceManga with mangaInfo");
    return value;
  });

  if (details) {
    check("MadaraDex: manga details map the live detail page", () => {
      const info = details.mangaInfo;
      assertEqual(details.mangaId, "wireless-onahole", "mangaId must be the /title/<slug>/ slug");
      assertEqual(info.primaryTitle, "Wireless Onahole", "primaryTitle from #mdxr-series-title");
      assertIncludes(info.synopsis, "onahole", "synopsis from #mdxr-summary-text");
      assertEqual(
        info.thumbnailUrl,
        MADARADEX_DOMAIN + "/wp-content/uploads/391.webp",
        "thumbnailUrl from .mdxr-series-cover img",
      );
      assert(isAbsoluteHttpUrl(info.thumbnailUrl), "thumbnailUrl must be absolute");
      assert(
        /^ongoing$/i.test(String(info.status ?? "")),
        "status from [data-series-status='on-going'] should be Ongoing, got " + JSON.stringify(info.status),
      );
      const author = String(info.author ?? "");
      assert(author.indexOf("HARU") !== -1, "author should include HARU, got " + JSON.stringify(author));
      assert(author.indexOf("Kestrel orc") !== -1, "author should include the second author Kestrel orc, got " + JSON.stringify(author));
      assertIncludes(String(info.artist ?? ""), "Ottugi", "artist");
      assert(typeof info.rating === "number" && Math.abs(info.rating - 0.94) < 1e-6, "MangaInfo.rating from .mdxr-title-stats[data-rating-value] normalized to 0..1, got " + JSON.stringify(info.rating));
      assertIncludes(String(info.additionalInfo?.Rating ?? ""), "4.7 / 5", "additionalInfo Rating");
      const tags = (info.tagGroups ?? []).flatMap((group) => group.tags ?? []);
      const titles = tags.map((tag) => tag.title);
      for (const genre of MADARADEX_GENRES) {
        assert(titles.indexOf(genre) !== -1, "missing genre " + genre + " in " + JSON.stringify(titles));
      }
      assert(
        tags.every((tag) => typeof tag.id === "string" && tag.id.length > 0),
        "every Tag.id must be non-empty",
      );
      return { title: info.primaryTitle, genres: titles };
    });

    const chapters = await checkAsync("MadaraDex: getChapters(details)", async () => ext.getChapters(details));
    if (chapters) {
      check("MadaraDex: chapters are newest-first from the live detail page", () => {
        assert(
          Array.isArray(chapters) && chapters.length >= 80,
          "expected at least the 80 server-rendered chapters, got " +
            (Array.isArray(chapters) ? chapters.length : typeof chapters),
        );
        assertEqual(chapters[0].chapNum, 129, "newest chapter is 129");
        for (let index = 1; index < chapters.length; index += 1) {
          assert(
            chapters[index].chapNum <= chapters[index - 1].chapNum,
            "chapters must be newest-first at index " +
              index +
              " (" +
              chapters[index - 1].chapNum +
              " -> " +
              chapters[index].chapNum +
              ")",
          );
        }
        for (const chapter of chapters) {
          assert(Number.isFinite(chapter.chapNum), "chapNum is NaN/undefined for chapterId " + JSON.stringify(chapter.chapterId));
          assertEqual(chapter.langCode, "en", "langCode for chapter " + chapter.chapNum);
          assert(typeof chapter.chapterId === "string" && chapter.chapterId.length > 0, "chapterId must be a non-empty string");
        }
        assert(chapters.some((chapter) => chapter.chapNum === 125.5), "fractional chapter 125.5 is missing");
        assert(chapters.some((chapter) => chapter.chapNum === 51), "last server-rendered chapter (51) is missing");
        const ids = chapters.map((chapter) => chapter.chapterId);
        assertEqual(new Set(ids).size, ids.length, "duplicate chapterIds in the chapter list");
        return { count: chapters.length, first: chapters[0].chapNum };
      });

      check("MadaraDex: chapter dates are real Dates (relative and absolute formats)", () => {
        for (const chapter of chapters) {
          assert(
            isRealDate(chapter.publishDate),
            "publishDate is not a valid Date for chapter " +
              chapter.chapNum +
              " (source text uses '1 day ago' and 'November 21, 2026'): " +
              JSON.stringify(chapter.publishDate),
          );
        }
        return true;
      });

      const ajaxRequests = runtime.requests.filter((request) => /\/ajax\/chapters/.test(request.url));
      if (ajaxRequests.length > 0) {
        check("MadaraDex: chapter AJAX pagination uses the theme endpoint", () => {
          for (const request of ajaxRequests) {
            const url = new URL(request.url);
            assertEqual(
              url.origin + url.pathname.replace(/\/+$/, ""),
              MADARADEX_DOMAIN + "/title/" + MADARADEX_SLUG + "/ajax/chapters",
              "chapter AJAX URL",
            );
            assert(
              url.searchParams.has("mdxr_chapter_page"),
              "chapter AJAX must send mdxr_chapter_page, got " + request.url,
            );
          }
          const requestedPages = fixture.state.ajaxPages.map(String);
          assert(
            requestedPages.indexOf("2") !== -1,
            "the extension never requested AJAX page 2, so older chapters are missing. Requested pages: " +
              JSON.stringify(requestedPages),
          );
          return requestedPages;
        });

        check("MadaraDex: AJAX pages are merged without duplicates", () => {
          assert(
            chapters.length >= 120,
            "expected the 80 rendered chapters plus the older AJAX page, got " + chapters.length,
          );
          assert(
            chapters.some((chapter) => chapter.chapNum === 2),
            "older AJAX-page chapters (e.g. chapter 2) are missing from the merged list",
          );
          return chapters.length;
        });
      } else {
        check("MadaraDex: falls back to the server-rendered chapter list", () => {
          assertEqual(chapters.length, 80, "server-rendered chapter count");
          assertEqual(chapters[0].chapNum, 129, "newest chapter");
          assertEqual(chapters[chapters.length - 1].chapNum, 51, "oldest visible chapter");
          return true;
        });
      }

      // When the detail toolbar exposes "Page 1 of N", remaining AJAX pages are fetched together.
      {
        const events = [];
        const rowHtml = (number) =>
          '<li class="wp-manga-chapter"><a href="' +
          MADARADEX_DOMAIN +
          "/title/parallel-series/chapter-" +
          number +
          '/"><span class="mdxr-chapter-name" data-chapter-number="' +
          number +
          '">Chapter ' +
          number +
          "</span></a></li>";
        const parallelDetail = {
          name: "parallel-series-detail",
          match: (req) => req.method === "GET" && new URL(req.url).pathname === "/title/parallel-series/",
          headers: { "Content-Type": "text/html" },
          body:
            '<html><body><div class="listing-chapters_wrap"><ul class="main version-chap">' +
            [20, 19, 18, 17, 16].map(rowHtml).join("") +
            '</ul></div><nav class="mdxr-chapter-toolbar"><span>Page 1 of 3 (20 chapters)</span><a rel="next" href="' +
            MADARADEX_DOMAIN +
            '/title/parallel-series/?mdxr_chapter_page=2">Next page</a></nav></body></html>',
        };
        const parallelAjax = {
          name: "parallel-series-ajax",
          match: (req) => /\/title\/parallel-series\/ajax\/chapters\/?$/.test(new URL(req.url).pathname),
          headers: { "Content-Type": "text/html" },
          body: async (req) => {
            const page = Number(new URL(req.url).searchParams.get("mdxr_chapter_page") ?? "1");
            events.push("start:" + page);
            await new Promise((resolve) => setTimeout(resolve, page === 2 ? 40 : 5));
            const numbers = page === 2 ? [15, 14, 13, 12, 11, 10] : [9, 8, 7, 6, 5, 4, 3, 2, 1];
            events.push("end:" + page);
            return (
              '<ul class="mdxr-chapter-rows">' +
              numbers.map(rowHtml).join("") +
              '</ul><nav class="mdxr-chapter-toolbar"><span>Page ' +
              page +
              " of 3</span>" +
              (page < 3
                ? '<a rel="next" href="' +
                  MADARADEX_DOMAIN +
                  "/title/parallel-series/?mdxr_chapter_page=" +
                  (page + 1) +
                  '">Next page</a>'
                : "") +
              "</nav>"
            );
          },
        };
        fixture.handlers.unshift(parallelDetail, parallelAjax);
        try {
          await checkAsync("MadaraDex: chapter AJAX pages after a known page count load in parallel", async () => {
            const parallelChapters = await ext.getChapters({ ...details, mangaId: "parallel-series" });
            assertEqual(parallelChapters.length, 20, "parallel AJAX pagination merges every chapter");
            assertEqual(
              new Set(parallelChapters.map((chapter) => chapter.chapterId)).size,
              20,
              "no duplicate chapter ids",
            );
            for (let number = 1; number <= 20; number += 1) {
              assert(
                parallelChapters.some((chapter) => chapter.chapNum === number),
                "missing chapter " + number,
              );
            }
            const page2Start = events.indexOf("start:2");
            const page2End = events.indexOf("end:2");
            const page3Start = events.indexOf("start:3");
            assert(
              page2Start !== -1 && page2End !== -1 && page3Start !== -1,
              "both AJAX pages should be requested: " + JSON.stringify(events),
            );
            assert(
              page3Start < page2End,
              "page 3 should start before the slow page 2 finishes: " + JSON.stringify(events),
            );
            return events.join(",");
          });
        } finally {
          for (const handler of [parallelDetail, parallelAjax]) {
            const index = fixture.handlers.indexOf(handler);
            if (index >= 0) fixture.handlers.splice(index, 1);
          }
        }
      }

      // The reader asks the web view for entropy and for the Turnstile token, so the stub
      // answers both and records what the extension built.
      const originalWebView = runtime.Application.executeInWebView;
      const webViews = [];
      runtime.Application.executeInWebView = async (context) => {
        webViews.push(context);
        const html = String(context.source.html ?? "");
        if (html.indexOf("MadaraDex entropy") !== -1) {
          return { result: "ab".repeat(32), storage: { cookies: [] } };
        }
        return { result: "mdx-token:harness-reader-token", storage: { cookies: [] } };
      };

      let chapterDetails = null;
      const hostedBefore = fixture.state.reader.solverRequests.length;
      const ownBefore = fixture.state.reader.ownSolverRequests.length;
      try {
        chapterDetails = await checkAsync("MadaraDex: getChapterDetails(newest chapter)", async () =>
          ext.getChapterDetails(chapters[0]),
        );
      } finally {
        runtime.Application.executeInWebView = originalWebView;
      }

      if (chapterDetails) {
        check("MadaraDex: the reader returns its signed cipher page URLs", () => {
          assertEqual(chapterDetails.pages.length, 2, "two reader pages on the signed chapter");
          assertEqual(JSON.stringify(chapterDetails.pages), JSON.stringify(MADARADEX_PAGES), "page URLs and order");
          for (const page of chapterDetails.pages) {
            assert(isAbsoluteHttpUrl(page), "page must be absolute: " + page);
            assertIncludes(page, "/mdx-reader-cipher/v1/", "pages must go through the cipher endpoint");
          }
          return chapterDetails.pages.length;
        });

        check("MadaraDex: reader grants are persisted as JSON text, not a nested object", () => {
          const stored = runtime.Application.getState("MadaraDex:readerGrants");
          assertEqual(typeof stored, "string", "grant state type on iOS/Android");
          const parsed = JSON.parse(stored);
          assertEqual(parsed.version, 1, "grant state version");
          assert(parsed.grants && parsed.grants["https://madaradex.org/title/" + MADARADEX_SLUG + "/chapter129/"], "the authorized chapter grant must be stored");
          return stored.length;
        });

        await checkAsync("MadaraDex: a fresh JS context decrypts a page from the persisted grant text", async () => {
          const stored = runtime.Application.getState("MadaraDex:readerGrants");
          const freshRuntime = createRuntime({ handlers: fixture.handlers });
          freshRuntime.Application.setState(stored, "MadaraDex:readerGrants");
          const fresh = loadExtension(bundlePath, freshRuntime);
          await fresh.extension.initialise();
          fresh.extension.jar.record([{ name: "mdx_ready", value: "8.harness-session", domain: "madaradex.org", path: "/" }]);
          const [, data] = await freshRuntime.Application.scheduleRequest({ url: chapterDetails.pages[0], method: "GET" });
          const bytes = new Uint8Array(data);
          assertEqual(bytes.length, 34, "decrypted image length after a context restart");
          assertEqual(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), "RIFF", "the fresh context must decrypt the page from the stored grant");
          return bytes.length;
        });

        check("MadaraDex: chapter request preserves the source href tail (chapter129)", () => {
          const chapterRequests = runtime.requests.filter((request) => /\/title\/[^/]+\/chapter/.test(request.url));
          assert(chapterRequests.length > 0, "no chapter page request was recorded");
          const request = chapterRequests[chapterRequests.length - 1];
          const pathname = new URL(request.url).pathname;
          assert(
            /\/chapter129\/?$/.test(pathname),
            "getChapterDetails must request the captured href tail verbatim (.../chapter129/), got " + request.url,
          );
          return request.url;
        });

        check("MadaraDex: the reader exchange is signed and bound to the chapter", () => {
          const challenge = fixture.state.reader.challenge.at(-1);
          assert(challenge, "the claim challenge POST was never made");
          assertIncludes(challenge.body, "chapter_claim=harness-reader-claim", "the challenge must carry the page claim");
          assertIncludes(challenge.body, "reader_public_key=", "the challenge must carry the signing key");
          assertIncludes(challenge.body, "reader_step=challenge", "the challenge step must be explicit");
          assertIncludes(challenge.referer, "/title/wireless-onahole/chapter129/", "the challenge must come from the chapter page");

          const grant = fixture.state.reader.grant.at(-1);
          assert(grant, "the signed grant POST was never made");
          assert(grant.valid, "the fixture rejected the extension's signature: " + JSON.stringify(grant));
          assertEqual(grant.token, "harness-reader-token", "the grant must carry the Turnstile token");

          const turnstile = webViews.filter((context) => String(context.source.html).indexOf("MadaraDex entropy") === -1);
          assertEqual(turnstile.length, 0, "the self-hosted solver is primary, so no Turnstile web view is opened when it succeeds");
          assertEqual(fixture.state.reader.solverRequests.length, hostedBefore, "the hosted API is only a fallback when the self-hosted solver succeeds");
          assertEqual(fixture.state.reader.ownSolverRequests.length, ownBefore + 1, "the self-hosted solver must be called once for the chapter");
          const solver = fixture.state.reader.ownSolverRequests.at(-1);
          assert(solver, "the self-hosted Turnstile solver was never called");
          const solverBody = JSON.parse(solver.body);
          assertEqual(solverBody.url, "https://madaradex.org/title/" + MADARADEX_SLUG + "/chapter129/", "solver chapter URL");
          assertEqual(solverBody.sitekey, "0x4AAAAAAGNLR_CpM-A7cc8i", "solver site key");
          assertEqual(solverBody.action, "mdx_reader_document", "solver action");
          assert(/^[A-Za-z0-9_-]{43}$/.test(solverBody.cdata), "solver must receive the base64url SHA-256 of the signature as cData");
          assertEqual(solverBody.proxy, undefined, "the self-hosted solver uses the VPS connection, not a client-supplied proxy");
          assertEqual(
            headerValue(solver.headers, "authorization"),
            "Bearer 3e16c3b48a56fbce66942149dc18cd9ad2018ad030661491",
            "self-hosted solver must receive its bearer token",
          );
          assertEqual(headerValue(solver.headers, "referer"), undefined, "a third-party solver must not receive the site Referer");
          assertEqual(headerValue(solver.headers, "cookie"), undefined, "a third-party solver must not receive site cookies");
          assertIncludes(grant.cookie, "__Host-mdx_challenge_harness=harness-challenge-cookie", "the grant must echo the session cookie set by the challenge");
          return grant.token;
        });

        await checkAsync("MadaraDex: reopening a chapter reuses its unexpired grant without another solve", async () => {
          const ownSolves = fixture.state.reader.ownSolverRequests.length;
          const hostedSolves = fixture.state.reader.solverRequests.length;
          const challenges = fixture.state.reader.challenge.length;
          const reopened = await ext.getChapterDetails(chapters[0]);
          assertEqual(JSON.stringify(reopened.pages), JSON.stringify(MADARADEX_PAGES), "cached page URLs and order");
          assertEqual(fixture.state.reader.ownSolverRequests.length, ownSolves, "reopening must not call the self-hosted solver again");
          assertEqual(fixture.state.reader.solverRequests.length, hostedSolves, "reopening must not call the hosted solver again");
          assertEqual(fixture.state.reader.challenge.length, challenges, "reopening must not start another challenge");
          return reopened.pages.length;
        });

        await checkAsync("MadaraDex: a page key is signed and the cipher bytes decrypt to the image", async () => {
          ext.jar.record([{ name: "mdx_ready", value: "8.harness-session", domain: "madaradex.org", path: "/" }]);
          const [cipherResponse, data] = await runtime.Application.scheduleRequest({ url: chapterDetails.pages[0], method: "GET" });
          const bytes = new Uint8Array(data);
          assertEqual(bytes.length, 34, "decrypted image length");
          assertEqual(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), "RIFF", "the page must decrypt to the image");
          assertEqual(
            String(cipherResponse.headers["Content-Type"] ?? cipherResponse.headers["content-type"] ?? "").toLowerCase(),
            "image/webp",
            "the decrypted page must be returned with its real image MIME type",
          );
          assertEqual(cipherResponse.mimeType, "image/webp", "the response MIME type must match the decrypted image");
          assertEqual(
            cipherResponse.headers["X-MDX-Cipher-Image"] ?? cipherResponse.headers["x-mdx-cipher-image"],
            undefined,
            "the cipher marker must be removed once the body is decrypted",
          );

          const key = fixture.state.reader.key.at(-1);
          assert(key, "the page key request was never made");
          assertEqual(key.grant, MADARADEX_READER_GRANT, "the key request must carry the grant");
          assertEqual(
            key.asset,
            MADARADEX_READER_REVISION + "." + MADARADEX_READER_CACHE_TICKETS[0],
            "the key request must carry the per-page asset",
          );
          assertEqual(key.revision, MADARADEX_READER_REVISION_PROOF, "the key request must carry the revision proof");
          assertEqual(key.proof.split(".").length, 4, "the proof is <timestamp>.<nonce>.<ticket>.<signature>");
          assertEqual(key.proofValid, true, "the cached key proof must use reader-cipher-key-v1 and include the asset");
          assertIncludes(key.referer, "/title/wireless-onahole/chapter129/", "the key request must come from the chapter page");

          const cipherRequest = runtime.requests.filter((request) => request.url === chapterDetails.pages[0]).pop();
          assert(cipherRequest, "the cipher page was never requested");
          const cookieHeader = String(cipherRequest.headers.cookie ?? cipherRequest.headers.Cookie ?? "");
          assertIncludes(cookieHeader, "mdx_ready=8.harness-session", "the same-origin cipher GET must use the site session");
          const keyRequest = runtime.requests
            .filter((request) => request.method === "POST" && request.url.indexOf("https://madaradex.org/mdx-reader-image/") === 0)
            .pop();
          assert(keyRequest, "the signed page-key POST was never made");
          assertIncludes(
            String(keyRequest.headers.cookie ?? keyRequest.headers.Cookie ?? ""),
            "mdx_ready=8.harness-session",
            "the same-origin page-key POST must use the site session",
          );

          for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
          ext.jar.clear();
          return bytes.length;
        });

        // The fixture grants share image paths across chapters. Exercise cached fallback before
        // the direct-only grant below, so its findReaderPage entry cannot shadow the key URL.
        await checkAsync("MadaraDex: cached delivery failure falls back to a signed direct image", async () => {
          const imagesBefore = fixture.state.reader.image.length;
          const keysBefore = fixture.state.reader.key.length;
          fixture.state.reader.badKey = true;
          let bytes = new Uint8Array(0);
          try {
            const [, data] = await runtime.Application.scheduleRequest({ url: chapterDetails.pages[1], method: "GET" });
            bytes = new Uint8Array(data);
          } finally {
            fixture.state.reader.badKey = false;
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assertEqual(bytes.length, 34, "fallback image length");
          assertEqual(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), "RIFF", "fallback image bytes");
          assertEqual(fixture.state.reader.key.length, keysBefore + 1, "the cached key request should happen before fallback");
          assertEqual(fixture.state.reader.key.at(-1).proofValid, true, "the cached key proof should be valid");
          assertEqual(fixture.state.reader.image.length, imagesBefore + 1, "the fallback signed image should be requested");
          const signed = fixture.state.reader.image.at(-1);
          assertEqual(signed.proofValid, true, "the fallback proof must use reader-image-v1 without a cipher asset");
          assertEqual(signed.asset, "", "fallback must not send a cipher asset");
          assertEqual(signed.revision, "", "fallback must not send a cipher revision");
          return bytes.length;
        });

        await checkAsync("MadaraDex: a page key is requested while its cipher image is still downloading", async () => {
          fixture.state.reader.events.length = 0;
          fixture.state.reader.cipherDelayMs = 40;
          let bytes = new Uint8Array(0);
          try {
            const [, data] = await runtime.Application.scheduleRequest({ url: chapterDetails.pages[1], method: "GET" });
            bytes = new Uint8Array(data);
          } finally {
            fixture.state.reader.cipherDelayMs = 0;
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assertEqual(bytes.length, 34, "prefetched page decrypts to the fixture image");
          const keyAt = fixture.state.reader.events.indexOf("key");
          const cipherAt = fixture.state.reader.events.indexOf("cipher-response");
          assert(
            keyAt !== -1 && cipherAt !== -1 && keyAt < cipherAt,
            "the key POST must start before the cipher response arrives: " + JSON.stringify(fixture.state.reader.events),
          );
          return fixture.state.reader.events.join(",");
        });

        await checkAsync("MadaraDex: an unavailable cipher cache falls back to the signed direct image", async () => {
          const imagesBefore = fixture.state.reader.image.length;
          const keysBefore = fixture.state.reader.key.length;
          fixture.state.reader.cipherStatus = 404;
          let bytes = new Uint8Array(0);
          try {
            const [, data] = await runtime.Application.scheduleRequest({ url: chapterDetails.pages[1], method: "GET" });
            bytes = new Uint8Array(data);
            // Let the key prefetch started for the cipher GET settle before counting keys.
            await new Promise((resolve) => setTimeout(resolve, 0));
          } finally {
            fixture.state.reader.cipherStatus = 0;
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assertEqual(bytes.length, 34, "direct fallback image length");
          assertEqual(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), "RIFF", "direct fallback image bytes");
          assertEqual(
            fixture.state.reader.key.length,
            keysBefore + 1,
            "the cipher GET prefetches exactly one page key alongside the body",
          );
          assertEqual(fixture.state.reader.image.length, imagesBefore + 1, "the signed direct image should be requested");
          const signed = fixture.state.reader.image.at(-1);
          assertEqual(signed.proofValid, true, "the cache-miss proof must use reader-image-v1 without an asset");
          assertEqual(signed.asset, "", "cache miss must not send a cipher asset");
          assertEqual(signed.revision, "", "cache miss must not send a cipher revision");
          return bytes.length;
        });

        await checkAsync("MadaraDex: a rate-limited page key is not bypassed with a direct image request", async () => {
          const imagesBefore = fixture.state.reader.image.length;
          fixture.state.reader.keyStatus = 429;
          let message = "";
          try {
            await runtime.Application.scheduleRequest({ url: chapterDetails.pages[1], method: "GET" });
          } catch (error) {
            message = String(error?.message ?? error);
          } finally {
            fixture.state.reader.keyStatus = 0;
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assertIncludes(message, "rate limiting", "a 429 page-key response must surface as rate limiting");
          assertIncludes(message, "429", "the rate-limit error should retain its HTTP status");
          assertEqual(fixture.state.reader.image.length, imagesBefore, "rate limiting must not trigger extra signed image traffic");
          return message.length;
        });

        await checkAsync("MadaraDex: a rate-limited cached response is not bypassed with a direct image request", async () => {
          const imagesBefore = fixture.state.reader.image.length;
          fixture.state.reader.cipherStatus = 429;
          let message = "";
          try {
            await runtime.Application.scheduleRequest({ url: chapterDetails.pages[1], method: "GET" });
          } catch (error) {
            message = String(error?.message ?? error);
          } finally {
            fixture.state.reader.cipherStatus = 0;
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assertIncludes(message, "rate limiting", "a 429 cached GET must surface as rate limiting");
          assertIncludes(message, "429", "the rate-limit error should retain its HTTP status");
          assertEqual(fixture.state.reader.image.length, imagesBefore, "rate limiting must not trigger extra signed image traffic");
          return message.length;
        });

        await checkAsync("MadaraDex: without cipher data the reader uses signed direct images", async () => {
          const originalWebView = runtime.Application.executeInWebView;
          runtime.Application.executeInWebView = async (context) => {
            const html = String(context.source.html ?? "");
            if (html.indexOf("MadaraDex entropy") !== -1) return { result: "ab".repeat(32), storage: { cookies: [] } };
            return { result: "mdx-token:harness-reader-token", storage: { cookies: [] } };
          };
          fixture.state.reader.omitCipher = true;
          let details = null;
          try {
            details = await ext.getChapterDetails({ ...chapters[0], chapterId: "chapter133" });
          } finally {
            runtime.Application.executeInWebView = originalWebView;
            fixture.state.reader.omitCipher = false;
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assert(details, "the chapter without cipher data produced no pages");
          const expected = MADARADEX_READER_PAGES.map(([path]) => "https://madaradex.org" + path);
          assertEqual(JSON.stringify(details.pages), JSON.stringify(expected), "direct signed page URLs");
          const before = fixture.state.reader.image.length;
          const [, data] = await runtime.Application.scheduleRequest({ url: details.pages[0], method: "GET" });
          const bytes = new Uint8Array(data);
          assertEqual(bytes.length, 34, "direct signed image length");
          assertEqual(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), "RIFF", "direct signed image bytes");
          assertEqual(fixture.state.reader.image.length, before + 1, "the signed image request was not recorded");
          const signed = fixture.state.reader.image.at(-1);
          assertEqual(signed.asset, "", "a direct image proof must not send a cipher asset");
          assertEqual(signed.revision, "", "a direct image proof must not send a cipher revision");
          assertEqual(signed.proof.split(".").length, 4, "the direct proof is <timestamp>.<nonce>.<ticket>.<signature>");
          assertEqual(signed.proofValid, true, "the direct proof must use reader-image-v1 without a cipher asset");
          assertEqual(signed.grant, MADARADEX_READER_GRANT, "the direct image must carry the grant");
          assert(fixture.state.reader.key.length > 0, "the cached page key request should still have happened earlier");
          return bytes.length;
        });

        const originRefusal = () => ({
          name: "madaradex-origin-refuses-client",
          match: (request) => request.method === "POST" && /mdx-reader-access|admin-ajax\.php/.test(String(request.url)),
          status: 403,
          headers: { "content-type": "text/html" },
          body: "<html><head><title>403 Forbidden</title></head><body><center><h1>403 Forbidden</h1></center><hr><center>openresty</center></body></html>",
        });
        const webViewGrantBody = madaradexReaderGrant();

        await checkAsync("MadaraDex: a refused client falls back to the exchange from the site origin", async () => {
          // The live origin answers 403 `openresty` to the app's HTTP client, so the test refuses
          // every direct POST and lets only the web view answer.
          const guard = originRefusal();
          fixture.handlers.unshift(guard);
          const stub = runtime.Application.executeInWebView;
          const exchanges = [];
          const grantBody = madaradexReaderGrant();
          runtime.Application.executeInWebView = async (context) => {
            const html = String(context.source.html ?? "");
            const inject = String(context.inject ?? "");
            if (html.indexOf("MadaraDex entropy") !== -1) return { result: "ef".repeat(32), storage: { cookies: [] } };
            if (inject.indexOf("XMLHttpRequest") !== -1) {
              exchanges.push({ baseUrl: context.source.baseUrl, inject, loadImages: context.source.loadImages });
              const isGrant = inject.indexOf("reader_step=grant") !== -1;
              const payload = isGrant
                ? { success: true, data: grantBody }
                : { success: true, data: { turnstileRequired: true, challenge: MADARADEX_READER_CHALLENGE, scheme: "8" } };
              return {
                result: JSON.stringify({ status: 200, contentType: "application/json", body: JSON.stringify(payload) }),
                storage: { cookies: [] },
              };
            }
            return { result: "mdx-token:harness-reader-token", storage: { cookies: [] } };
          };
          let fallenBack = null;
          try {
            fallenBack = await ext.getChapterDetails({ ...chapters[0], chapterId: "chapter131" });
          } finally {
            runtime.Application.executeInWebView = stub;
            fixture.handlers.shift();
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assert(fallenBack, "the fallback chapter produced no pages");
          assertEqual(fallenBack.pages.length, 2, "two pages through the web view exchange");
          assertEqual(JSON.stringify(fallenBack.pages), JSON.stringify(MADARADEX_PAGES), "the same cipher URLs");
          assertEqual(exchanges.length, 2, "the challenge and the grant both go through the web view");
          assertEqual(exchanges[0].baseUrl.indexOf("https://madaradex.org/"), 0, "the page must run on the site origin");
          assertEqual(exchanges[0].loadImages, false, "the exchange page must not load images");
          assertIncludes(exchanges[0].inject, "XMLHttpRequest", "the exchange must be an XHR from the page");
          assertIncludes(exchanges[0].inject, "chapter_claim=harness-reader-claim", "the form must carry the claim");
          assertIncludes(exchanges[0].inject, "reader_step=challenge", "the first step is the challenge");
          assertIncludes(exchanges[1].inject, "reader_step=grant", "the second step is the grant");
          for (const exchange of exchanges) {
            assertEqual(exchange.inject.indexOf("return ") === 0, true, "the injected exchange must return its answer");
            assertIncludes(exchange.inject, "mdx_answer_", "the answer must also be left in cookies");
          }
          return exchanges.length;
        });

        await checkAsync("MadaraDex: an answer lost by the inject channel is read back from the page cookies", async () => {
          const guard = originRefusal();
          fixture.handlers.unshift(guard);
          const stub = runtime.Application.executeInWebView;
          runtime.Application.executeInWebView = async (context) => {
            const html = String(context.source.html ?? "");
            const inject = String(context.inject ?? "");
            if (html.indexOf("MadaraDex entropy") !== -1) return { result: "34".repeat(32), storage: { cookies: [] } };
            if (inject.indexOf("XMLHttpRequest") === -1) {
              return { result: "mdx-token:harness-reader-token", storage: { cookies: [] } };
            }
            const isGrant = inject.indexOf("reader_step=grant") !== -1;
            const payload = isGrant
              ? { success: true, data: webViewGrantBody }
              : { success: true, data: { turnstileRequired: true, challenge: MADARADEX_READER_CHALLENGE, scheme: "8" } };
            const encoded = encodeURIComponent(
              JSON.stringify({ status: 200, contentType: "application/json", body: JSON.stringify(payload) }),
            );
            const cookies = [];
            for (let index = 0; index * 3000 < encoded.length; index++) {
              cookies.push({
                name: "mdx_answer_" + index,
                value: encoded.slice(index * 3000, (index + 1) * 3000),
                domain: "madaradex.org",
                path: "/",
              });
            }
            return { result: "", storage: { cookies } };
          };
          let recovered = null;
          try {
            recovered = await ext.getChapterDetails({ ...chapters[0], chapterId: "chapter132" });
          } finally {
            runtime.Application.executeInWebView = stub;
            fixture.handlers.shift();
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assert(recovered, "the cookie-channel chapter produced no pages");
          assertEqual(recovered.pages.length, 2, "two pages through the cookie channel");
          assertEqual(JSON.stringify(recovered.pages), JSON.stringify(MADARADEX_PAGES), "the same cipher URLs");
          return recovered.pages.length;
        });

        await checkAsync("MadaraDex: the hosted API takes over when the self-hosted solver fails", async () => {
          fixture.state.reader.ownSolverFails = true;
          const hostedBefore = fixture.state.reader.solverRequests.length;
          let fallbackDetails = null;
          try {
            fallbackDetails = await ext.getChapterDetails({ ...chapters[0], chapterId: "chapter135" });
          } finally {
            fixture.state.reader.ownSolverFails = false;
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assert(fallbackDetails, "the hosted fallback chapter produced no pages");
          assertEqual(fallbackDetails.pages.length, 2, "two pages through the hosted fallback");
          assert(
            fixture.state.reader.solverRequests.length > hostedBefore,
            "the hosted API must be called as fallback",
          );
          const hosted = fixture.state.reader.solverRequests.at(-1);
          const hostedBody = JSON.parse(hosted.body);
          assertEqual(hostedBody.url, "https://madaradex.org/title/" + MADARADEX_SLUG + "/chapter135/", "hosted fallback chapter URL");
          assertEqual(hostedBody.sitekey, "0x4AAAAAAGNLR_CpM-A7cc8i", "hosted fallback site key");
          assertEqual(hostedBody.action, "mdx_reader_document", "hosted fallback action");
          assert(hostedBody.proxy && hostedBody.proxy.type === "http" && hostedBody.proxy.host === "1.2.3.4", "hosted fallback must use a fresh public proxy");
          return fallbackDetails.pages.length;
        });

        await checkAsync("MadaraDex: a failed Turnstile check stops the read with a clear message", async () => {
          fixture.state.reader.ownSolverFails = true;
          fixture.state.reader.solverFails = true;
          const failing = runtime.Application.executeInWebView;
          runtime.Application.executeInWebView = async (context) => {
            const html = String(context.source.html ?? "");
            if (html.indexOf("MadaraDex entropy") !== -1) return { result: "cd".repeat(32), storage: { cookies: [] } };
            return { result: "mdx-fail:timeout", storage: { cookies: [] } };
          };
          let message = "";
          try {
            await ext.getChapterDetails({ ...chapters[0], chapterId: "chapter130" });
          } catch (error) {
            message = String(error && error.message ? error.message : error);
          } finally {
            fixture.state.reader.ownSolverFails = false;
            fixture.state.reader.solverFails = false;
            runtime.Application.executeInWebView = failing;
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assertIncludes(message, "MadaraDex", "expected a MadaraDex reader error");
          assertIncludes(message, "did not complete", "the message must name the failed check");
          return message;
        });

        await checkAsync("MadaraDex: a dropped self-hosted solve is retried once without the hosted fallback", async () => {
          const ownBefore = fixture.state.reader.ownSolverRequests.length;
          const hostedBefore = fixture.state.reader.solverRequests.length;
          fixture.state.reader.ownSolverThrowsOnce = true;
          let retried = null;
          try {
            retried = await ext.getChapterDetails({ ...chapters[0], chapterId: "chapter134" });
          } finally {
            fixture.state.reader.ownSolverThrowsOnce = false;
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          assert(retried, "the retried chapter produced no pages");
          assertEqual(retried.pages.length, 2, "two pages after retrying the dropped solve");
          assertEqual(fixture.state.reader.ownSolverRequests.length, ownBefore + 2, "the self-hosted solver must be retried exactly once");
          assertEqual(fixture.state.reader.solverRequests.length, hostedBefore, "the hosted fallback must not run when the retry succeeds");
          return retried.pages.length;
        });

        await checkAsync("MadaraDex: grant storage keeps more than six active chapters", async () => {
          const chapterIds = ["chapter140", "chapter141", "chapter142", "chapter143", "chapter144", "chapter145", "chapter146"];
          for (const chapterId of chapterIds) {
            const details = await ext.getChapterDetails({ ...chapters[0], chapterId });
            assertEqual(details.pages.length, 2, "reader pages for " + chapterId);
            for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
            ext.jar.clear();
          }
          const stored = JSON.parse(runtime.Application.getState("MadaraDex:readerGrants"));
          for (const chapterId of chapterIds) {
            const url = MADARADEX_DOMAIN + "/title/" + MADARADEX_SLUG + "/" + chapterId + "/";
            assert(stored.grants[url], "grant must still be stored for active " + chapterId);
          }
          return chapterIds.length;
        });

        await checkAsync("MadaraDex: a fresh context recovers a chapter after the combined grant store is overwritten", async () => {
          const scopeKey = "MadaraDex:readerGrant:" + createHash("sha256").update("manga_6883c2688d44f/chapter-1").digest("hex");
          const scoped = runtime.Application.getState(scopeKey);
          assert(typeof scoped === "string" && scoped.length > 0, "the per-chapter grant copy must be persisted");
          const freshRuntime = createRuntime({ handlers: fixture.handlers });
          freshRuntime.Application.setState(JSON.stringify({ version: 1, grants: {} }), "MadaraDex:readerGrants");
          freshRuntime.Application.setState(scoped, scopeKey);
          const fresh = loadExtension(bundlePath, freshRuntime);
          await fresh.extension.initialise();
          fresh.extension.jar.record([{ name: "mdx_ready", value: "8.harness-session", domain: "madaradex.org", path: "/" }]);
          const [, data] = await freshRuntime.Application.scheduleRequest({ url: MADARADEX_PAGES[0], method: "GET" });
          const bytes = new Uint8Array(data);
          assertEqual(bytes.length, 34, "decrypted image length after losing the combined grant store");
          assertEqual(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), "RIFF", "the per-chapter copy must recover the page and its key");
          return bytes.length;
        });

        await checkAsync("MadaraDex: large grants stay below the iOS 128 KiB state limit and recover from per-chapter keys", async () => {
          const originalSetState = runtime.Application.setState;
          const originalPageCount = fixture.state.reader.pageCount;
          const originalPageChapter = fixture.state.reader.pageChapter;
          const big = [
            { chapterId: "chapter150", pages: 360 },
            { chapterId: "chapter151", pages: 80 },
            { chapterId: "chapter152", pages: 80 },
            { chapterId: "chapter153", pages: 80 },
            { chapterId: "chapter154", pages: 80 },
          ];
          const checksum = (value) => createHash("sha256").update(value).digest("hex");
          const stateWrites = [];
          runtime.Application.setState = (value, key) => {
            const text = String(value ?? "");
            const bytes = Buffer.byteLength(text, "utf8");
            stateWrites.push({ key, bytes });
            if (bytes >= 131072) throw new Error("not supported data must be less than 131072 bytes in size");
            originalSetState(value, key);
          };
          const detailsByChapter = [];
          try {
            for (let index = 0; index < big.length; index++) {
              const entry = big[index];
              fixture.state.reader.pageCount = entry.pages;
              fixture.state.reader.pageChapter = "big-" + index;
              const details = await ext.getChapterDetails({ ...chapters[0], chapterId: entry.chapterId });
              assertEqual(details.pages.length, entry.pages, "large reader page count for " + entry.chapterId);
              detailsByChapter.push(details);
              for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
              ext.jar.clear();
            }
          } finally {
            runtime.Application.setState = originalSetState;
            fixture.state.reader.pageCount = originalPageCount;
            fixture.state.reader.pageChapter = originalPageChapter;
          }
          assert(stateWrites.length > 0, "the large grants must be written to state");
          assert(stateWrites.every((write) => write.bytes < 131072), "every state value must be below the iOS limit");
          const storedText = runtime.Application.getState("MadaraDex:readerGrants");
          assert(Buffer.byteLength(storedText, "utf8") < 131072, "the combined grant store must respect the iOS limit");
          const stored = JSON.parse(storedText);
          const oldestUrl = MADARADEX_DOMAIN + "/title/" + MADARADEX_SLUG + "/chapter150/";
          const newestUrl = MADARADEX_DOMAIN + "/title/" + MADARADEX_SLUG + "/chapter154/";
          assert(!stored.grants[oldestUrl], "the huge oldest grant must be trimmed out of the combined store");
          assert(stored.grants[newestUrl], "the newest large grant should still be in the combined store");
          const firstScope = "manga_6883c2688d44f/big-0";
          const firstScopeKey = "MadaraDex:readerGrant:" + checksum(firstScope);
          const firstManifest = JSON.parse(runtime.Application.getState(firstScopeKey));
          assertEqual(firstManifest.version, 2, "a chapter larger than one state value must use a chunked manifest");
          assert(firstManifest.chunkCount > 1, "the huge chapter must be split into multiple page chunks");
          for (let index = 0; index < firstManifest.chunkCount; index++) {
            const chunk = runtime.Application.getState(firstScopeKey + ":" + index);
            assert(Array.isArray(JSON.parse(chunk)), "every page chunk must be a JSON array");
            assert(Buffer.byteLength(chunk, "utf8") < 131072, "every page chunk must be below the iOS limit");
          }
          const freshRuntime = createRuntime({ handlers: fixture.handlers });
          freshRuntime.Application.setState(storedText, "MadaraDex:readerGrants");
          for (const suffix of ["MadaraDex:readerScopes", firstScopeKey, "MadaraDex:readerChapter:" + checksum(oldestUrl)]) {
            const value = runtime.Application.getState(suffix);
            assert(value !== undefined, "missing persisted state key " + suffix);
            freshRuntime.Application.setState(value, suffix);
          }
          for (let index = 0; index < firstManifest.chunkCount; index++) {
            const key = firstScopeKey + ":" + index;
            freshRuntime.Application.setState(runtime.Application.getState(key), key);
          }
          const fresh = loadExtension(bundlePath, freshRuntime);
          await fresh.extension.initialise();
          fresh.extension.jar.record([{ name: "mdx_ready", value: "8.harness-session", domain: "madaradex.org", path: "/" }]);
          const solvesBefore = fixture.state.reader.ownSolverRequests.length + fixture.state.reader.solverRequests.length;
          const reused = await fresh.extension.getChapterDetails({ ...chapters[0], chapterId: "chapter150" });
          assertEqual(reused.pages.length, 360, "the fresh context must reuse the chunked grant");
          assertEqual(
            fixture.state.reader.ownSolverRequests.length + fixture.state.reader.solverRequests.length,
            solvesBefore,
            "reusing a grant from a per-chapter key must not solve Turnstile again",
          );
          fixture.state.reader.pageCount = 360;
          fixture.state.reader.pageChapter = "big-0";
          let bytes;
          try {
            const [, data] = await freshRuntime.Application.scheduleRequest({ url: reused.pages[359], method: "GET" });
            bytes = new Uint8Array(data);
          } finally {
            fixture.state.reader.pageCount = originalPageCount;
            fixture.state.reader.pageChapter = originalPageChapter;
          }
          assertEqual(bytes.length, 34, "decrypted image length from the last page chunk");
          assertEqual(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]), "RIFF", "the chunked grant must restore every page");
          assertEqual(fixture.state.reader.key.at(-1).proofValid, true, "the last chunk page key proof must be valid");
          return storedText.length;
        });
      }
    }
  }

  // --- Legacy numeric WordPress post ids stored by 0.8-era extensions. ---
  const numericDetails = await checkAsync(
    "MadaraDex: getMangaDetails(legacy numeric mangaId " + MADARADEX_POST_ID + ")",
    async () => {
      const value = await ext.getMangaDetails(MADARADEX_POST_ID);
      assert(value && value.mangaInfo, "getMangaDetails must return a SourceManga");
      return value;
    },
  );
  if (numericDetails) {
    check("MadaraDex: numeric mangaId resolves to the slug but stays numeric in SourceManga", () => {
      assertEqual(numericDetails.mangaId, MADARADEX_POST_ID, "SourceManga.mangaId must stay the stored numeric id");
      assertEqual(numericDetails.mangaInfo.primaryTitle, "Wireless Onahole", "title from the resolved detail page");
      assertEqual(
        numericDetails.mangaInfo.shareUrl,
        MADARADEX_DOMAIN + "/title/" + MADARADEX_SLUG + "/",
        "shareUrl must use the resolved slug",
      );
      const resolutionRequests = fixture.state.legacyRequests.filter(
        (url) => url.indexOf("p=" + MADARADEX_POST_ID) !== -1,
      );
      assertEqual(
        resolutionRequests.length,
        1,
        "expected exactly one /?p=<id> resolution request, got " + JSON.stringify(fixture.state.legacyRequests),
      );
      return { mangaId: numericDetails.mangaId, resolutionRequests: resolutionRequests.length };
    });

    await checkAsync("MadaraDex: a second numeric-id call uses the instance cache (no extra request)", async () => {
      const before = fixture.state.legacyRequests.length;
      const value = await ext.getMangaDetails(MADARADEX_POST_ID);
      assertEqual(value.mangaId, MADARADEX_POST_ID, "mangaId on the cached call");
      assertEqual(fixture.state.legacyRequests.length, before, "the cache must avoid another /?p=<id> request");
      const stateCache = runtime.state.get("MadaraDex:legacyMangaIds");
      assert(
        stateCache && stateCache[MADARADEX_POST_ID] === MADARADEX_SLUG,
        "Application state must cache id -> slug, got " + JSON.stringify(stateCache),
      );
      return true;
    });

    await checkAsync("MadaraDex: a fresh extension instance reuses the Application-state cache", async () => {
      const before = fixture.state.legacyRequests.length;
      const second = loadExtension(bundlePath, runtime);
      await second.extension.initialise();
      const value = await second.extension.getMangaDetails(MADARADEX_POST_ID);
      assertEqual(value.mangaId, MADARADEX_POST_ID, "mangaId on the state-cached call");
      assertEqual(
        fixture.state.legacyRequests.length,
        before,
        "Application state must avoid another /?p=<id> request after a restart",
      );
      return true;
    });

    const numericChapters = await checkAsync(
      "MadaraDex: getChapters with the numeric id reads the resolved slug",
      async () => ext.getChapters(numericDetails),
    );
    if (numericChapters) {
      check("MadaraDex: numeric-id chapters keep the numeric SourceManga id and use the slug", () => {
        assert(numericChapters.length >= 80, "chapter list from the resolved detail page");
        assertEqual(numericChapters[0].sourceManga.mangaId, MADARADEX_POST_ID, "chapter sourceManga.mangaId");
        const urls = runtime.requests.map((request) => request.url);
        assert(
          urls.some((url) => url.indexOf("/title/" + MADARADEX_SLUG + "/") !== -1),
          "chapter requests must use the resolved slug",
        );
        assert(
          !urls.some((url) => url.indexOf("/title/" + MADARADEX_POST_ID + "/") !== -1),
          "no request may target /title/<numeric id>/",
        );
        return numericChapters[0].sourceManga.mangaId;
      });

      const numericWebView = runtime.Application.executeInWebView;
      runtime.Application.executeInWebView = async (context) => {
        const html = String(context.source.html ?? "");
        if (html.indexOf("MadaraDex entropy") !== -1) return { result: "ef".repeat(32), storage: { cookies: [] } };
        return { result: "mdx-token:harness-reader-token", storage: { cookies: [] } };
      };
      let numericChapterDetails = null;
      try {
        numericChapterDetails = await checkAsync(
          "MadaraDex: getChapterDetails with the numeric id reads the slug chapter page",
          async () => ext.getChapterDetails(numericChapters[0]),
        );
      } finally {
        runtime.Application.executeInWebView = numericWebView;
      }
      if (numericChapterDetails) {
        check("MadaraDex: numeric-id ChapterDetails stays numeric and the pages load", () => {
          assertEqual(numericChapterDetails.mangaId, MADARADEX_POST_ID, "ChapterDetails.mangaId");
          assertEqual(numericChapterDetails.pages.length, 2, "pages from the resolved chapter page");
          const chapterRequests = runtime.requests.filter(
            (request) => request.url.indexOf("/title/" + MADARADEX_SLUG + "/chapter") !== -1,
          );
          assert(chapterRequests.length > 0, "no resolved-slug chapter page request was recorded");
          return { mangaId: numericChapterDetails.mangaId, pages: numericChapterDetails.pages.length };
        });
      }
    }

    await checkAsync("MadaraDex: slug mangaId behaviour is unchanged and makes no resolution request", async () => {
      const before = fixture.state.legacyRequests.length;
      const value = await ext.getMangaDetails(MADARADEX_SLUG);
      assertEqual(value.mangaId, MADARADEX_SLUG, "slug input must keep returning the slug");
      assertEqual(fixture.state.legacyRequests.length, before, "slug input must not trigger /?p=<id>");
      return value.mangaId;
    });

    await checkAsync(
      "MadaraDex: slug falls back to canonical/og:url when the response URL is the ?p= URL",
      async () => {
        const value = await ext.getMangaDetails(MADARADEX_HTML_CANONICAL_POST_ID);
        assertEqual(value.mangaId, MADARADEX_HTML_CANONICAL_POST_ID, "mangaId stays the stored numeric id");
        assertEqual(value.mangaInfo.primaryTitle, "Wireless Onahole", "detail page parsed after the slug fallback");
        const stateCache = runtime.state.get("MadaraDex:legacyMangaIds");
        assert(
          stateCache && stateCache[MADARADEX_HTML_CANONICAL_POST_ID] === MADARADEX_SLUG,
          "canonical-derived slug must be cached, got " + JSON.stringify(stateCache),
        );
        return true;
      },
    );

    await checkAsync("MadaraDex: unresolvable numeric id reports the id and the URL", async () => {
      const unknownId = "999999";
      let caught = null;
      try {
        await ext.getMangaDetails(unknownId);
      } catch (error) {
        caught = error;
      }
      assert(caught, "expected getMangaDetails to reject for an unresolvable numeric id");
      assert(caught.name !== "TypeError", "must not crash with a TypeError, got " + caught.name);
      assertIncludes(String(caught.message), unknownId, "error must name the numeric id");
      assertIncludes(String(caught.message), "?p=" + unknownId, "error must include the resolution URL");
      return caught.message;
    });

    await checkAsync("MadaraDex: a page without a slug hint reports a clear resolution error", async () => {
      let caught = null;
      try {
        await ext.getMangaDetails(MADARADEX_NO_SLUG_POST_ID);
      } catch (error) {
        caught = error;
      }
      assert(caught, "expected getMangaDetails to reject when the page exposes no slug");
      assert(caught.name !== "TypeError", "must not crash with a TypeError, got " + caught.name);
      assertIncludes(String(caught.message), MADARADEX_NO_SLUG_POST_ID, "error must name the numeric id");
      assertIncludes(String(caught.message), "?p=" + MADARADEX_NO_SLUG_POST_ID, "error must include the resolution URL");
      return caught.message;
    });
  }

  const search = await checkAsync("MadaraDex: getSearchResults({ title: 'secret' })", async () =>
    ext.getSearchResults({ title: "secret" }, undefined, undefined),
  );
  if (search) {
    check("MadaraDex: search results parse article.mdxr-card", () => {
      assertEqual(search.items.length, 24, "24 cards on the captured search page");
      assertSearchItems(search.items);
      assert(
        search.items.some((item) => item.mangaId === "holy-slave"),
        "the first captured search result (holy-slave) is missing: " + JSON.stringify(search.items.map((item) => item.mangaId)),
      );
      assert(
        search.items.some((item) => typeof item.subtitle === "string" && item.subtitle.trim().endsWith("/5")),
        "no search subtitle carries a rating label: " + JSON.stringify(search.items.slice(0, 3).map((item) => item.subtitle)),
      );
      const request = runtime.requests.find((candidate) => /[?&]s=secret/.test(candidate.url));
      assert(request, "no search request containing s=secret was recorded");
      assertIncludes(String(request.url), "post_type=wp-manga", "search request must target wp-manga posts");
      return search.items.map((item) => item.mangaId);
    });
  }

  const searchMore = await checkAsync("MadaraDex: getSearchResults page 2", async () =>
    ext.getSearchResults({ title: "secret" }, search ? search.metadata : { page: 2 }, undefined),
  );
  if (searchMore) {
    check("MadaraDex: search paging follows nav.mdxr-index-pagination and completes", () => {
      assertEqual(searchMore.items.length, 24, "page 2 reuses the captured cards");
      assert(searchMore.metadata && searchMore.metadata.completed === true, "page 2 of 2 must report completed");
      const request = runtime.requests.find((candidate) => /[?&]paged=2/.test(candidate.url));
      assert(request, "page 2 request must send paged=2, got " + JSON.stringify(runtime.requests.map((r) => r.url).slice(-5)));
      return true;
    });
  }

  await assertAdvancedSearchFormRoundTrip(ext, runtime, "MadaraDex", /genre/i);

  await assertDiscoverSections(ext, "MadaraDex", { ratingSubtitle: true });
  await assertMadaraDexScrollMore(ext, runtime);

  check("MadaraDex: all requests matched a modelled fixture route", () => {
    assertNoUnmockedRequests(fixture);
    return true;
  });

  await assertCloudflareError(bundlePath, "MadaraDex", (extension) => extension.getMangaDetails("wireless-onahole"));

  // Image protection: when the guarded reader key endpoint refuses the page (403), the extension
  // must throw CloudflareError so the app can open the chapter web view.
  const cdnFixture = createMadaraDexHandlers();
  const cdnRuntime = createRuntime({
    handlers: [
      {
        name: "reader-key-403",
        match: (req) => req.url.indexOf("https://madaradex.org/mdx-reader-image/") === 0,
        status: 403,
        headers: { "Content-Type": "text/html" },
        body: "<html><body>cdn blocked</body></html>",
      },
      ...cdnFixture.handlers,
    ],
  });
  // The reader flow asks the web view for its Turnstile token before any page key is
  // requested, so a working web view is needed for the CDN 403 to surface.
  cdnRuntime.Application.executeInWebView = async (context) => {
    const html = String(context.source.html ?? "");
    if (html.indexOf("MadaraDex entropy") !== -1) return { result: "ab".repeat(32), storage: { cookies: [] } };
    return { result: "mdx-token:harness-reader-token", storage: { cookies: [] } };
  };
  let cdnLoaded = null;
  try {
    cdnLoaded = loadExtension(bundlePath, cdnRuntime);
    await cdnLoaded.extension.initialise();
  } catch {
    cdnLoaded = null;
  }
  if (cdnLoaded) {
    await checkAsync("MadaraDex: guarded reader key 403 maps to CloudflareError", async () => {
      const loadedDetails = await cdnLoaded.extension.getMangaDetails("wireless-onahole");
      const loadedChapters = await cdnLoaded.extension.getChapters(loadedDetails);
      const loadedChapter = await cdnLoaded.extension.getChapterDetails(loadedChapters[0]);
      assert(loadedChapter.pages.length > 0, "the reader must still return the granted pages");
      let caught = null;
      try {
        // The app's image loader issues this request; the reader key endpoint answers 403.
        await cdnRuntime.Application.scheduleRequest({ url: loadedChapter.pages[0], method: "GET" });
      } catch (error) {
        caught = error;
      }
      assert(caught, "expected the page request to fail when the guarded CDN returns 403");
      assertEqual(caught.type, "cloudflareError", "error type");
      assert(caught.resolutionRequest && caught.resolutionRequest.url, "CloudflareError.resolutionRequest missing");
      return caught.message;
    });
  }

}

// ---------------------------------------------------------------------------
// WebtoonXYZ
// ---------------------------------------------------------------------------

export async function verifyWebtoonXYZ(bundlePath) {
  const fixture = createWebtoonXYZHandlers();
  const runtime = createRuntime({ handlers: fixture.handlers });
  let loaded = null;

  check("WebtoonXYZ: bundle loads and exports the WebtoonXYZ const", () => {
    loaded = loadExtension(bundlePath, runtime);
    assertEqual(loaded.name, "WebtoonXYZ", "exported extension name");
    return loaded.name;
  });
  if (!loaded) return;
  const ext = loaded.extension;

  await checkAsync("WebtoonXYZ: initialise() registers interceptors", async () => {
    await ext.initialise();
    assert(runtime.interceptors.length >= 1, "no interceptors registered");
    return runtime.interceptors.map((entry) => entry.id);
  });

  await checkAsync("WebtoonXYZ: settings form runs the bypass in the extension's own web view", async () => {
    const form = await ext.getSettingsForm();
    const rows = form.getSections().flatMap((section) => section.items);
    const button = rows.find((item) => item.type === "buttonRow");
    assert(button, "no buttonRow in the settings form; the app web view crashes on device");
    // The real app's cookie store holds session cookies: expiry undefined. They used to be handed
    // to executeInWebView as-is, which the 0.9 bridge rejects ("Expected value of type Date").
    ext.cookieStorage.setCookie({
      name: "wordpress_test_cookie",
      value: "WP Cookie check",
      domain: ".webtoon.xyz",
      path: "/",
    });
    const webViewUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    const contexts = [];
    runtime.Application.executeInWebView = async (context) => {
      contexts.push(context);
      if (context.inject === "return navigator.userAgent") {
        return { result: webViewUserAgent, storage: { cookies: [] } };
      }
      return {
        result: "WebtoonXYZ",
        storage: {
          cookies: [
            { name: "cf_clearance", value: "harness-token", domain: ".webtoon.xyz", path: "/" },
          ],
        },
      };
    };
    const press = runtime.Application.SelectorRegistry.selector(button.onSelect);
    await press();
    assertEqual(contexts.length, 2, "expected one user-agent probe then one solve in executeInWebView");
    const probe = contexts[0];
    const solve = contexts[1];
    assertEqual(probe.source.baseUrl, "https://www.webtoon.xyz/", "the UA probe must run on the site origin");
    assert(probe.source.loadImages === false, "the UA probe must not load images");
    assertEqual((probe.storage && probe.storage.cookies ? probe.storage.cookies : []).length, 0, "the UA probe needs no cookies");
    assertEqual(solve.source.baseUrl, "https://www.webtoon.xyz/", "the button opens the site root");
    assert(solve.source.loadImages === false, "the solve must not load images");
    assertEqual(solve.source.userAgent, webViewUserAgent, "the web view must keep the user agent that earns the clearance");
    const seeded = solve.storage && solve.storage.cookies ? solve.storage.cookies : [];
    const seededSession = seeded.find((cookie) => cookie.name === "wordpress_test_cookie");
    assert(seededSession, "a held session cookie must be seeded into the web view");
    assertEqual(seededSession.value, "WP Cookie check", "seeded session cookie value");
    assert(isRealDate(seededSession.expires), "the 0.9 bridge needs a real Date expires on every seeded cookie, got: " + JSON.stringify(seededSession.expires));
    assert(isRealDate(seededSession.created), "the 0.9 bridge needs a real Date created on every seeded cookie, got: " + JSON.stringify(seededSession.created));
    assert(seededSession.expires.getTime() > Date.now(), "a session cookie seeded into the web view needs a future expiry");

    await runtime.Application.scheduleRequest({ url: "https://www.webtoon.xyz/", method: "GET" });
    let recorded = runtime.requests.filter((entry) => entry.url === "https://www.webtoon.xyz/").pop();
    let cookieHeader = String(recorded.headers.Cookie ?? recorded.headers.cookie ?? "");
    assertEqual(recorded.headers["user-agent"], webViewUserAgent, "requests must use the web view's UA, not the app default that Cloudflare did not see");
    assert(
      cookieHeader.indexOf("cf_clearance=harness-token") !== -1,
      "cookies from the bypass web view must reach later requests, got: " + cookieHeader,
    );

    // The extension keeps its own copy, so losing the app cookie store entry keeps the clearance.
    for (const cookie of ext.cookieStorage.cookies) ext.cookieStorage.deleteCookie(cookie);
    await runtime.Application.scheduleRequest({ url: "https://www.webtoon.xyz/", method: "GET" });
    recorded = runtime.requests.filter((entry) => entry.url === "https://www.webtoon.xyz/").pop();
    cookieHeader = String(recorded.headers.Cookie ?? recorded.headers.cookie ?? "");
    assert(
      cookieHeader.indexOf("cf_clearance=harness-token") !== -1,
      "the bypass jar must survive the cookie store dropping the cookie, got: " + cookieHeader,
    );

    // Pressing again (the "every time" case) must seed the clearance the first solve stored,
    // again with real Dates, and reuse the cached probe instead of launching a second one.
    const beforeRepeat = contexts.length;
    await press();
    assertEqual(contexts.length, beforeRepeat + 1, "a repeated check should only open the solve web view");
    const again = contexts[contexts.length - 1];
    const reseeded = (again.storage && again.storage.cookies ? again.storage.cookies : []).find(
      (cookie) => cookie.name === "cf_clearance",
    );
    assert(reseeded, "a stored clearance must be seeded into the next web view");
    assertEqual(reseeded.value, "harness-token", "reseeded clearance value");
    assert(isRealDate(reseeded.expires) && isRealDate(reseeded.created), "a reseeded session clearance needs real Date expires/created");
    assertEqual(again.source.userAgent, webViewUserAgent, "a repeated solve keeps the web view's own user agent");
    ext.jar.clear();
    return "cloudflareBypassButton";
  });
  // The extension tries its own web-view solve before it raises the app's bypass prompt: the
  // app's own bypass sheet injects a script that throws on device, so nothing comes back from it.
  {
    const backing = createWebtoonXYZHandlers();
    const challengeHtml =
      "<html><head><title>Just a moment...</title></head><body>cloudflare challenge</body></html>";
    const guardHandlers = [
      {
        name: "webtoon-challenge-guard",
        match: (req) =>
          String(req.headers.Cookie ?? req.headers.cookie ?? "").indexOf("cf_clearance=") === -1,
        status: 403,
        headers: { "Content-Type": "text/html" },
        body: () => challengeHtml,
      },
      ...backing.handlers,
    ];
    const solveRuntime = createRuntime({ handlers: guardHandlers });
    const webViewUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
    const webViews = [];
    const uaProbes = [];
    solveRuntime.Application.executeInWebView = async (context) => {
      if (context.inject === "return navigator.userAgent") {
        uaProbes.push(context);
        return { result: webViewUserAgent, storage: { cookies: [] } };
      }
      webViews.push(context);
      return {
        result: "Relationship Reversal",
        storage: {
          cookies: [
            { name: "cf_clearance", value: "harness-clearance", domain: "www.webtoon.xyz", path: "/" },
          ],
        },
      };
    };
    const solveLoaded = loadExtension(bundlePath, solveRuntime);
    await solveLoaded.extension.initialise();
    const solved = await checkAsync(
      "WebtoonXYZ: a blocked page is solved by the extension's own web view",
      async () => solveLoaded.extension.getMangaDetails("11732"),
    );
    if (solved) {
      check("WebtoonXYZ: the self-solve asks the web view for the challenged page", () => {
        assertEqual(uaProbes.length, 1, "expected exactly one web-view user-agent probe");
        assertEqual(uaProbes[0].source.baseUrl, "https://www.webtoon.xyz/", "UA probe baseUrl");
        assert(uaProbes[0].source.loadImages === false, "the UA probe must not load images");
        assertEqual(webViews.length, 1, "expected exactly one executeInWebView call");
        const context = webViews[0];
        const pageUrl = "https://www.webtoon.xyz/?p=11732";
        assertEqual(context.source.baseUrl, pageUrl, "web view baseUrl");
        assert(context.source.loadImages === false, "the solve must not load images");
        assertEqual(context.source.userAgent, webViewUserAgent, "the solve must keep the web view's own UA");
        assert(context.inject.indexOf("document.title") !== -1, "inject must read the final document");
        assert(
          String(context.source.html).indexOf('location.replace("' + pageUrl + '")') !== -1,
          "the bootstrap document must navigate to the challenged page",
        );
        assert(
          solveRuntime.requests.some(
            (entry) =>
              String(entry.headers.Cookie ?? entry.headers.cookie ?? "").indexOf(
                "cf_clearance=harness-clearance",
              ) !== -1,
          ),
          "the clearance from the web view must be sent on the replayed request",
        );
        const pageRequests = solveRuntime.requests.filter((entry) => entry.url === pageUrl);
        assert(pageRequests.length >= 2, "expected the challenged request and its replay");
        assert(
          pageRequests.every((entry) => entry.headers["user-agent"] === webViewUserAgent),
          "the challenged request and its replay must both present the web-view UA that earns cf_clearance",
        );
        assertEqual(solved.mangaInfo.primaryTitle, "Relationship Reversal", "the replayed page must parse");
        return webViews.length;
      });
    }
  }

  const details = await checkAsync("WebtoonXYZ: getMangaDetails('11732')", async () => {
    const value = await ext.getMangaDetails("11732");
    assert(value && value.mangaInfo, "getMangaDetails must return a SourceManga with mangaInfo");
    return value;
  });

  if (details) {
    check("WebtoonXYZ: manga details map the archived detail page", () => {
      const info = details.mangaInfo;
      assertEqual(info.primaryTitle, "Relationship Reversal", "primaryTitle from div.post-title h1");
      assertIncludes(info.synopsis, "arrogant female senior", "synopsis from div.description-summary");
      assertEqual(
        info.thumbnailUrl,
        WEBTOON_DOMAIN + "/wp-content/uploads/2024/03/Relationship-Reversal-193x278.jpg",
        "thumbnailUrl must come from img[data-src], not the dflazy placeholder",
      );
      assert(isAbsoluteHttpUrl(info.thumbnailUrl), "thumbnailUrl must be absolute");
      assert(
        /^ongoing$/i.test(String(info.status ?? "")),
        "status from the last div.post-content_item ('OnGoing') should be Ongoing, got " + JSON.stringify(info.status),
      );
      const tags = (info.tagGroups ?? []).flatMap((group) => group.tags ?? []);
      const titles = tags.map((tag) => tag.title);
      for (const genre of ["Drama", "Mature", "Romance"]) {
        assert(titles.indexOf(genre) !== -1, "missing genre " + genre + " in " + JSON.stringify(titles));
      }
      assert(tags.every((tag) => typeof tag.id === "string" && tag.id.length > 0), "every Tag.id must be non-empty");
      assert(typeof info.rating === "number" && Math.abs(info.rating - 0.92) < 1e-6, "MangaInfo.rating from the Rating row normalized to 0..1, got " + JSON.stringify(info.rating));
      assertIncludes(String(info.additionalInfo?.Rating ?? ""), "4.6 / 5", "additionalInfo Rating");
      return { title: info.primaryTitle, genres: titles };
    });

    const chapters = await checkAsync("WebtoonXYZ: getChapters(details)", async () => ext.getChapters(details));
    if (chapters) {
      check("WebtoonXYZ: chapters are newest-first with valid fields", () => {
        assertEqual(chapters.length, 72, "72 chapters on the captured detail page");
        const numbers = chapters.map((chapter) => chapter.chapNum);
        assertEqual(numbers[0], 72, "newest chapter 72");
        assertEqual(numbers[numbers.length - 1], 1, "oldest chapter 1");
        for (let index = 1; index < numbers.length; index += 1) {
          assert(numbers[index] <= numbers[index - 1], "chapters must be newest-first at index " + index);
        }
        for (const chapter of chapters) {
          assert(Number.isFinite(chapter.chapNum), "chapNum is NaN/undefined for chapterId " + JSON.stringify(chapter.chapterId));
          assertEqual(chapter.langCode, "en", "langCode for chapter " + chapter.chapNum);
          assert(typeof chapter.chapterId === "string" && chapter.chapterId.length > 0, "chapterId must be a non-empty string");
        }
        const ids = chapters.map((chapter) => chapter.chapterId);
        assertEqual(new Set(ids).size, ids.length, "duplicate chapterIds in the chapter list");
        return numbers;
      });

      check("WebtoonXYZ: chapter dates are real Dates", () => {
        for (const chapter of chapters) {
          assert(
            isRealDate(chapter.publishDate),
            "publishDate is not a valid Date for chapter " + chapter.chapNum + ": " + JSON.stringify(chapter.publishDate),
          );
        }
        return true;
      });

      const ajaxRequests = runtime.requests.filter((request) => /\/ajax\/chapters/.test(request.url));
      if (ajaxRequests.length > 0) {
        check("WebtoonXYZ: chapter list uses POST /read/<slug>/ajax/chapters (endpoint=1)", () => {
          for (const request of ajaxRequests) {
            assertEqual(request.method, "POST", "chapter AJAX must be a POST");
            const pathname = new URL(request.url).pathname.replace(/\/+$/, "");
            assertEqual(pathname, "/read/" + WEBTOON_SLUG + "/ajax/chapters", "chapter AJAX path");
          }
          return ajaxRequests.length;
        });
      } else {
        check("WebtoonXYZ: falls back to the server-rendered chapter list", () => {
          assertEqual(chapters.length, 72, "server-rendered chapter count");
          return true;
        });
      }

      const chapterDetails = await checkAsync("WebtoonXYZ: getChapterDetails(newest chapter)", async () =>
        ext.getChapterDetails(chapters[0]),
      );
      if (chapterDetails) {
        check("WebtoonXYZ: chapter pages come from data-src, whitespace trimmed", () => {
          assertEqual(chapterDetails.pages.length, 10, "10 div.page-break > img on the captured chapter page");
          assertEqual(JSON.stringify(chapterDetails.pages), JSON.stringify(WEBTOON_PAGES), "page URLs and order");
          for (const page of chapterDetails.pages) {
            assert(!/^\s|\s$/.test(page), "page URL must be trimmed, got " + JSON.stringify(page));
            assert(isAbsoluteHttpUrl(page), "page must be absolute: " + page);
          }
          return chapterDetails.pages.length;
        });

        check("WebtoonXYZ: chapter page URL keeps the /read/<slug>/<chapterId>/ shape", () => {
          const chapterRequests = runtime.requests.filter((request) => /\/read\/[^/]+\/chapter/.test(request.url));
          assert(chapterRequests.length > 0, "no chapter page request was recorded");
          const request = chapterRequests[chapterRequests.length - 1];
          const pathname = new URL(request.url).pathname.replace(/\/+$/, "");
          assertEqual(pathname, "/read/" + WEBTOON_SLUG + "/chapter-72", "chapter page URL");
          return request.url;
        });
      }
    }
  }

  const search = await checkAsync("WebtoonXYZ: getSearchResults({ title: 'secret' })", async () =>
    ext.getSearchResults({ title: "secret" }, undefined, undefined),
  );
  if (search) {
    check("WebtoonXYZ: search results parse div.c-tabs-item__content", () => {
      assertEqual(search.items.length, 20, "20 search cards on the captured search page");
      assertSearchItems(search.items);
      const first = search.items.find((item) => String(item.title).indexOf("Wandering Knight") !== -1);
      assert(first, "the first captured search result (Wandering Knight) is missing");
      assertEqual(
        first.imageUrl,
        WEBTOON_SEARCH_FIRST_IMAGE,
        "search image must come from img[data-src], not the dflazy placeholder",
      );
      assert(
        search.items.some((item) => typeof item.subtitle === "string" && item.subtitle.trim().endsWith("/5")),
        "no search subtitle carries a rating label: " + JSON.stringify(search.items.slice(0, 3).map((item) => item.subtitle)),
      );
      const request = runtime.requests.find((candidate) => /[?&]s=secret/.test(candidate.url));
      assert(request, "no search request containing s=secret was recorded");
      assertIncludes(String(request.url), "post_type=wp-manga", "search request must target wp-manga posts");
      return search.items.map((item) => item.mangaId);
    });
  }

  const searchMore = await checkAsync("WebtoonXYZ: getSearchResults page 2", async () =>
    ext.getSearchResults({ title: "secret" }, search ? search.metadata : { page: 2 }, undefined),
  );
  if (searchMore) {
    check("WebtoonXYZ: search paging follows the archive nav and completes", () => {
      assertEqual(searchMore.items.length, 20, "page 2 reuses the captured cards");
      assert(searchMore.metadata && searchMore.metadata.completed === true, "the last page must report completed");
      const request = runtime.requests.find((candidate) => /\/page\/2\/\?s=secret/.test(candidate.url));
      assert(request, "page 2 request must use /page/2/?s=secret, got " + JSON.stringify(runtime.requests.map((r) => r.url).slice(-5)));
      return true;
    });
  }

  await assertAdvancedSearchFormRoundTrip(ext, runtime, "WebtoonXYZ", /webtoon-genre\/action/);

  await assertDiscoverSections(ext, "WebtoonXYZ", { ratingSubtitle: "all" });
  await assertWebtoonScrollMore(ext, runtime);

  check("WebtoonXYZ: all requests matched a modelled fixture route", () => {
    assertNoUnmockedRequests(fixture);
    return true;
  });

  await assertCloudflareError(bundlePath, "WebtoonXYZ", (extension) => extension.getMangaDetails("11732"));
}
