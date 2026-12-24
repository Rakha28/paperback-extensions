// Offline verification of the ManhwaClub 0.9 bundle against deterministic HTML fixtures.
import {
  createRuntime,
  loadExtension,
  check,
  checkAsync,
  assert,
  assertEqual,
  assertIncludes,
} from "./runtime.mjs";
import { createManhwaClubHandlers, DOMAIN, IMAGE_BASE, FILTER_URL } from "./fixtures-manhwaclub.mjs";

const TITLE_URL = DOMAIN + "/manga/wireless-onahole/";
const CHAPTERS_URL = TITLE_URL + "ajax/chapters";
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, label, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(5);
  }
  throw new Error("Timed out waiting for " + label);
}

async function expectRejection(run) {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the call to reject, but it resolved");
}

function requestsTo(runtime, url, method) {
  return runtime.requests.filter((entry) => entry.url === url && (method === undefined || entry.method === method));
}

export async function verifyManhwaClub(bundlePath) {
  const fixture = createManhwaClubHandlers();
  const runtime = createRuntime({ handlers: fixture.handlers });
  let loaded = null;

  check("ManhwaClub: bundle loads and exports the extension", () => {
    loaded = loadExtension(bundlePath, runtime);
    assertEqual(loaded.name, "ManhwaClub", "exported extension name");
    return loaded.name;
  });
  if (!loaded) return;
  const ext = loaded.extension;

  await checkAsync("ManhwaClub: initialise() registers the rate limiter, cookie store and request interceptor", async () => {
    await ext.initialise();
    assertEqual(runtime.interceptors.length, 3, "three interceptors registered");
    const ids = runtime.interceptors.map((entry) => entry.id);
    assert(ids.includes("main"), "main interceptor is registered: " + ids.join(","));
    return ids;
  });

  await checkAsync("ManhwaClub: Cloudflare clearance cookies are kept for following requests", async () => {
    await ext.cloudflareBypassCompleted(
      { url: DOMAIN, method: "GET" },
      [{ name: "cf_clearance", value: "fixture-clearance", domain: "manhwaclub.net", path: "/" }],
      {},
    );
    await runtime.Application.scheduleRequest({ url: DOMAIN + "/cookie-check/", method: "GET" });
    const last = runtime.requests[runtime.requests.length - 1];
    assertIncludes(headerValue(last.headers, "cookie") ?? "", "cf_clearance=fixture-clearance", "cookie sent on the next request");
    return headerValue(last.headers, "cookie");
  });

  await checkAsync("ManhwaClub: header overrides replace case variants and image requests prefer image Accept", async () => {
    await runtime.Application.scheduleRequest({
      url: IMAGE_BASE + "/1.webp",
      method: "GET",
      headers: {
        Referer: "https://wrong.invalid/",
        referer: "https://wrong.invalid/",
        "User-Agent": "",
        "user-agent": "stale-agent",
        Accept: "",
        ACCEPT: "text/plain",
      },
    });
    const request = runtime.requests[runtime.requests.length - 1];
    for (const name of ["referer", "user-agent", "accept"]) {
      const variants = Object.keys(request.headers).filter((key) => key.toLowerCase() === name);
      assertEqual(variants.length, 1, "exactly one " + name + " header remains");
    }
    assertEqual(headerValue(request.headers, "referer"), DOMAIN + "/", "Referer replaced case-insensitively");
    assertEqual(headerValue(request.headers, "user-agent"), "PaperBack/0.9 (harness)", "blank UA replaced");
    assertIncludes(headerValue(request.headers, "accept"), "image/webp", "image Accept sent for an image URL");
    assert(!headerValue(request.headers, "accept").includes("text/html"), "image request does not prefer HTML");
    return request.headers;
  });

  // ---------------------------------------------------------------- title details
  const details = await checkAsync("ManhwaClub: getMangaDetails parses a Madara title page", async () =>
    ext.getMangaDetails("wireless-onahole"),
  );
  if (details) {
    const info = details.mangaInfo;
    check("ManhwaClub: title, cover, synopsis, rating and adult metadata", () => {
      assertEqual(details.mangaId, "wireless-onahole", "manga id");
      assertEqual(info.primaryTitle, "Wireless Onahole", "single-line title");
      assertEqual(info.thumbnailUrl, IMAGE_BASE + "/cover.webp", "lazy cover resolved");
      assertEqual(info.synopsis, "First line of the synopsis. Second paragraph here.", "summary content normalized");
      assertEqual(info.contentRating, "ADULT", "content rating");
      assertEqual(info.status, "Ongoing", "status");
      assertEqual(info.rating, 0.9, "4.5 / 5 normalized to 0.9");
      return info.primaryTitle;
    });
    check("ManhwaClub: author is read, missing artist is undefined and share URL is canonical", () => {
      assertEqual(info.author, "Studio K", "author");
      assertEqual(info.artist, undefined, "no artist in the information table");
      assertEqual(info.shareUrl, TITLE_URL, "share URL");
      return info.author;
    });
    check("ManhwaClub: alternative titles are split, deduped and the primary title is removed", () => {
      assertEqual(info.secondaryTitles.join("|"), "ワイヤレスオナホール|Portable Toy", "secondary titles");
      return info.secondaryTitles;
    });
    check("ManhwaClub: genres become one tag group while additionalInfo keeps non-rating facts", () => {
      assertEqual(info.tagGroups.length, 1, "one genre group");
      assertEqual(info.tagGroups[0].id, "genres", "group id");
      assertEqual(info.tagGroups[0].tags.map((tag) => tag.id).join(","), "action,adult,romance", "genre ids in site order");
      assertEqual(info.tagGroups[0].tags.map((tag) => tag.title).join(","), "Action,Adult,Romance", "genre titles");
      assertEqual(info.additionalInfo.Status, "Ongoing", "status kept as fact");
      assertEqual(info.additionalInfo.Release, "2024", "release fact");
      assertEqual(info.additionalInfo["Author (s)"], "Studio K", "author fact keeps the site heading");
      assert(!("Rating" in info.additionalInfo), "Rating is represented by the rating field, not repeated in additionalInfo");
      return info.additionalInfo;
    });
    await checkAsync("ManhwaClub: title requests carry the site Referer, app User-Agent and HTML Accept", async () => {
      const request = requestsTo(runtime, TITLE_URL, "GET")[0];
      assert(request, "title request recorded");
      assertEqual(headerValue(request.headers, "referer"), DOMAIN + "/", "Referer pinned to the site root");
      assertEqual(headerValue(request.headers, "user-agent"), "PaperBack/0.9 (harness)", "default app user agent");
      assertIncludes(headerValue(request.headers, "accept"), "text/html", "Accept prefers HTML");
      return request.headers;
    });
  }

  // ---------------------------------------------------------------- chapters
  let chapters;
  if (details) {
    const callStarted = Date.now();
    chapters = await checkAsync("ManhwaClub: getChapters reads the Madara AJAX fragment", async () => ext.getChapters(details, undefined));
    const callEnded = Date.now();
    if (chapters) {
      check("ManhwaClub: chapter rows are deduped, number-sorted, stable on raw ties and indexed newest-last", () => {
        assertEqual(chapters.length, 6, "duplicate chapter 138 collapsed");
        assertEqual(chapters.map((chapter) => chapter.chapterId).join(","), "chapter-138,chapter-137-raw,chapter-137,chapter-136,chapter-135-5,chapter-special", "chapter ids");
        assertEqual(chapters.map((chapter) => chapter.chapNum).join(","), "138,137,137,136,135.5,0", "chapter numbers");
        assertEqual(chapters.map((chapter) => chapter.sortingIndex).join(","), "6,5,4,3,2,1", "stable sortingIndex");
        assertEqual(chapters[1].title, "Chapter 137 - Raw", "raw release remains before the normal release with equal chapNum");
        assertEqual(chapters[5].title, "chapter-special", "empty label falls back to chapter id");
        assert(chapters.every((chapter) => chapter.langCode === "en"), "all rows are English");
        assert(chapters.every((chapter) => chapter.sourceManga === details), "every chapter points at the source manga");
        return chapters.map((chapter) => chapter.chapterId);
      });
      check("ManhwaClub: relative and absolute release dates are parsed", () => {
        const near = (actual, expected, tolerance, label) => {
          assert(typeof actual === "number" && Number.isFinite(actual), label + " date parsed");
          assert(Math.abs(actual - expected) <= tolerance, label + " within tolerance: " + actual + " vs " + expected);
        };
        near(chapters[0].publishDate?.getTime(), (callStarted - 2 * HOUR), 3000, "2 hours ago");
        near(chapters[1].publishDate?.getTime(), (callStarted - 7 * DAY), 3000, "1 week ago");
        near(chapters[2].publishDate?.getTime(), callStarted, 3000, "Just now");
        near(chapters[3].publishDate?.getTime(), (callStarted - 3 * DAY), 3000, "3 days ago");
        assertEqual(chapters[4].publishDate, undefined, "invalid date is omitted");
        near(chapters[5].publishDate?.getTime(), (callStarted - 30 * DAY), 3000, "1 month ago");
        assert(callEnded >= callStarted, "clock sanity");
        return chapters.map((chapter) => chapter.publishDate?.toISOString());
      });
      await checkAsync("ManhwaClub: chapter list is an empty POST to ajax/chapters and does not refetch the title page", async () => {
        const posts = requestsTo(runtime, CHAPTERS_URL, "POST");
        assertEqual(posts.length, 1, "one POST to the exact no-trailing-slash endpoint");
        const request = posts[0];
        assertEqual(request.body, "", "empty form body");
        assertEqual(headerValue(request.headers, "referer"), DOMAIN + "/", "AJAX Referer");
        assertEqual(headerValue(request.headers, "user-agent"), "PaperBack/0.9 (harness)", "AJAX user agent");
        assertIncludes(headerValue(request.headers, "content-type"), "application/x-www-form-urlencoded", "form content type");
        assertEqual(requestsTo(runtime, TITLE_URL, "GET").length, 1, "the title page was fetched only for details");
        return request.headers;
      });

      const chapterDetails = await checkAsync("ManhwaClub: getChapterDetails parses lazy and relative page images", async () =>
        ext.getChapterDetails(chapters[0]),
      );
      if (chapterDetails) {
        check("ManhwaClub: page images prefer lazy sources, resolve URLs, trim whitespace and dedupe", () => {
          assertEqual(chapterDetails.id, "chapter-138", "details id");
          assertEqual(chapterDetails.mangaId, "wireless-onahole", "details manga id");
          assertEqual(
            chapterDetails.pages.join(","),
            [
              IMAGE_BASE + "/1.webp",
              "https://img.manhwaclub.net/manga/wireless-onahole/2.webp",
              DOMAIN + "/wp-content/uploads/page3.webp",
              "https://img.manhwaclub.net/manga/wireless-onahole/5.webp",
              "https://cdn.manhwaclub.net/pages/p6.jpg",
            ].join(","),
            "page image list",
          );
          return chapterDetails.pages;
        });
      }

      await checkAsync("ManhwaClub: a chapter page with no usable images rejects with its URL", async () => {
        const chapter = { ...chapters[0], chapterId: "chapter-empty" };
        const error = await expectRejection(() => ext.getChapterDetails(chapter));
        assert(error !== undefined && error !== null, "an error is thrown");
        assertIncludes(error.message, "carried no page images", "informative empty-reader error");
        assertIncludes(error.message, DOMAIN + "/manga/wireless-onahole/chapter-empty/", "chapter URL in error");
        return error.message;
      });
      await checkAsync("ManhwaClub: ordinary chapter HTTP failures report status and URL", async () => {
        const error = await expectRejection(() => ext.getChapterDetails({ ...chapters[0], chapterId: "chapter-404" }));
        assertEqual(error.message, "ManhwaClub request failed with HTTP 404: GET " + DOMAIN + "/manga/wireless-onahole/chapter-404/", "HTTP 404 error");
        return error.message;
      });
      await checkAsync("ManhwaClub: an ordinary HTTP 503 maintenance failure stays a plain error", async () => {
        const error = await expectRejection(() => ext.getChapterDetails({ ...chapters[0], chapterId: "chapter-503" }));
        assertEqual(error.message, "ManhwaClub request failed with HTTP 503: GET " + DOMAIN + "/manga/wireless-onahole/chapter-503/", "ordinary 503 keeps its HTTP context");
        assert(!error.message.includes("CLOUDFLARE"), "maintenance is not misreported as a Cloudflare challenge");
        return error.message;
      });
      await checkAsync("ManhwaClub: an HTTP 200 cf-mitigated challenge raises CloudflareError", async () => {
        const url = DOMAIN + "/manga/wireless-onahole/chapter-challenge/";
        const error = await expectRejection(() => ext.getChapterDetails({ ...chapters[0], chapterId: "chapter-challenge" }));
        assertEqual(error.message, "CLOUDFLARE BYPASS ERROR: manhwaclub.net answered GET " + url + " with a Cloudflare challenge (HTTP 200). Open the site to pass the check, then retry.", "200 challenge still triggers the bypass flow");
        return error.message;
      });
      await checkAsync("ManhwaClub: an HTTP 403 Cloudflare challenge page raises CloudflareError", async () => {
        const url = DOMAIN + "/manga/wireless-onahole/chapter-403-challenge/";
        const error = await expectRejection(() => ext.getChapterDetails({ ...chapters[0], chapterId: "chapter-403-challenge" }));
        assertEqual(error.message, "CLOUDFLARE BYPASS ERROR: manhwaclub.net answered GET " + url + " with a Cloudflare challenge (HTTP 403). Open the site to pass the check, then retry.", "403 interstitial triggers the bypass flow");
        return error.message;
      });
    }
  }

  // ---------------------------------------------------------------- discover
  const sections = await checkAsync("ManhwaClub: four discover sections are exposed", async () => ext.getDiscoverSections());
  if (sections) {
    check("ManhwaClub: discover section ids, titles and types", () => {
      assertEqual(sections.map((section) => section.id).join(","), "popular,trending,latest,new-releases", "section ids");
      assertEqual(sections.map((section) => section.title).join(","), "Popular,Trending,Latest Updates,New Releases", "section titles");
      assertEqual(sections.map((section) => section.type).join(","), "0,1,3,1", "featured, simple, chapterUpdates, simple");
      return sections.map((section) => section.id);
    });

    const popular = await checkAsync("ManhwaClub: Popular reads the most-viewed catalogue as featured cards", async () =>
      ext.getDiscoverSectionItems(sectionById(sections, "popular"), undefined),
    );
    if (popular) {
      check("ManhwaClub: featured cards and the next-page token", () => {
        assertEqual(requestsTo(runtime, DOMAIN + "/manga/?m_orderby=views", "GET").length, 1, "popular URL");
        assertEqual(popular.items.length, 2, "two popular cards");
        assertEqual(popular.items.map((item) => item.type).join(","), "featuredCarouselItem,featuredCarouselItem", "featured item types");
        assertEqual(popular.items.map((item) => item.mangaId).join(","), "popular-newer,popular-older", "popular order");
        assertEqual(popular.items[0].title, "Popular Newer", "title");
        assertEqual(popular.items[0].imageUrl, IMAGE_BASE + "/popular-newer.jpg", "cover");
        assertEqual(popular.items[0].supertitle, "Popular at ManhwaClub", "supertitle");
        assertEqual(popular.items[0].contentRating, "ADULT", "adult featured rating");
        assertEqual(popular.metadata.page, 2, "next page metadata");
        return popular.metadata;
      });
      const popularMore = await checkAsync("ManhwaClub: discover pagination fetches the next catalogue page", async () =>
        ext.getDiscoverSectionItems(sectionById(sections, "popular"), popular.metadata),
      );
      if (popularMore) {
        check("ManhwaClub: popular page 2 completes without another page marker", () => {
          assertEqual(requestsTo(runtime, DOMAIN + "/manga/page/2/?m_orderby=views", "GET").length, 1, "popular page 2 URL");
          assertEqual(popularMore.items.map((item) => item.mangaId).join(","), "popular-last", "page 2 items");
          assertEqual(popularMore.metadata.completed, true, "no further pages");
          return popularMore.metadata;
        });
      }
      await checkAsync("ManhwaClub: completed discover metadata short-circuits without a request", async () => {
        const before = runtime.requests.length;
        const done = await ext.getDiscoverSectionItems(sectionById(sections, "popular"), { completed: true });
        assertEqual(done.items.length, 0, "no items");
        assertEqual(runtime.requests.length, before, "no request issued");
        return done;
      });
    }

    const trending = await checkAsync("ManhwaClub: Trending uses the simple carousel with optional latest chapter", async () =>
      ext.getDiscoverSectionItems(sectionById(sections, "trending"), undefined),
    );
    if (trending) {
      check("ManhwaClub: trending card fields and tab-card parsing", () => {
        assertEqual(requestsTo(runtime, DOMAIN + "/manga/?m_orderby=trending", "GET").length, 1, "trending URL");
        assertEqual(trending.items.map((item) => item.type).join(","), "simpleCarouselItem,simpleCarouselItem", "simple item types");
        assertEqual(trending.items.map((item) => item.mangaId).join(","), "trending-no-chapter,trending-with-chapter", "trending order");
        assertEqual(trending.items[0].subtitle, undefined, "no subtitle without a latest chapter");
        assertEqual(trending.items[1].title, "Trending With Chapter", "tab card title");
        assertEqual(trending.items[1].subtitle, "Chapter 3", "latest chapter subtitle");
        assertEqual(trending.items[1].imageUrl, IMAGE_BASE + "/trending-two.jpg", "tab card cover");
        assertEqual(trending.metadata.completed, true, "single page completed");
        return trending.items;
      });
    }

    const latest = await checkAsync("ManhwaClub: Latest Updates only emits cards with a chapter link", async () =>
      ext.getDiscoverSectionItems(sectionById(sections, "latest"), undefined),
    );
    if (latest) {
      check("ManhwaClub: chapter-update card fields and dates", () => {
        assertEqual(requestsTo(runtime, DOMAIN + "/manga/", "GET").length, 1, "latest URL");
        assertEqual(latest.items.map((item) => item.type).join(","), "chapterUpdatesCarouselItem,chapterUpdatesCarouselItem", "chapter update types");
        assertEqual(latest.items.map((item) => item.mangaId).join(","), "latest-first,latest-second", "cards without a chapter are skipped");
        assertEqual(latest.items[0].chapterId, "chapter-40", "latest chapter id");
        assertEqual(latest.items[0].subtitle, "Chapter 40", "latest chapter title");
        assertEqual(latest.items[0].publishDate?.getTime(), new Date("December 24, 2026").getTime(), "absolute publish date");
        assertEqual(latest.items[1].chapterId, "chapter-1-raw", "raw chapter id");
        assert(Math.abs((latest.items[1].publishDate?.getTime() ?? 0) - Date.now()) < 3000, "Just now publish date");
        assertEqual(latest.items[0].contentRating, "ADULT", "adult update card");
        assertEqual(latest.metadata.completed, true, "single page completed");
        return latest.items[0];
      });
    }

    const newReleases = await checkAsync("ManhwaClub: New Releases reads the new-manga sort", async () =>
      ext.getDiscoverSectionItems(sectionById(sections, "new-releases"), undefined),
    );
    if (newReleases) {
      check("ManhwaClub: new-release carousel items", () => {
        assertEqual(requestsTo(runtime, DOMAIN + "/manga/?m_orderby=new-manga", "GET").length, 1, "new releases URL");
        assertEqual(newReleases.items.map((item) => item.type).join(","), "simpleCarouselItem", "simple carousel item");
        assertEqual(newReleases.items.map((item) => item.mangaId).join(","), "new-one", "new release id");
        assertEqual(newReleases.items[0].subtitle, "Chapter 1", "latest chapter subtitle");
        assertEqual(newReleases.metadata.completed, true, "single page completed");
        return newReleases.items[0];
      });
    }

    await checkAsync("ManhwaClub: an unknown discover section completes empty without a request", async () => {
      const before = runtime.requests.length;
      const unknown = await ext.getDiscoverSectionItems({ id: "not-a-section", title: "Unknown", type: 1 }, undefined);
      assertEqual(unknown.items.length, 0, "no items");
      assertEqual(unknown.metadata.completed, true, "completed");
      assertEqual(runtime.requests.length, before, "no request");
      return unknown;
    });
  }

  // ---------------------------------------------------------------- sorting + search
  const sorting = await checkAsync("ManhwaClub: sorting options are exposed", async () => ext.getSortingOptions({ title: "" }));
  if (sorting) {
    check("ManhwaClub: sorting option ids and labels", () => {
      assertEqual(sorting.map((option) => option.id).join(","), "relevance,views,trending,new-manga", "sort ids");
      assertEqual(sorting.map((option) => option.label).join(","), "Best Match,Most Viewed,Trending,Newest Series", "sort labels");
      return sorting.length;
    });
  }

  const titleSearch = await checkAsync("ManhwaClub: title search uses WordPress search and reports the next page", async () =>
    ext.getSearchResults({ title: "  secret class  " }, undefined, undefined),
  );
  if (titleSearch) {
    check("ManhwaClub: title search URL, result cards and next-page metadata", () => {
      assertEqual(requestsTo(runtime, DOMAIN + "/?s=secret%20class&post_type=wp-manga", "GET").length, 1, "title search URL");
      assertEqual(titleSearch.items.map((item) => item.mangaId).join(","), "secret-class,secret-search-tab", "search results");
      assertEqual(titleSearch.items[0].title, "Secret Class", "first title");
      assertEqual(titleSearch.items[0].imageUrl, IMAGE_BASE + "/secret-class.jpg", "first cover");
      assertEqual(titleSearch.items[0].subtitle, "Chapter 338", "latest chapter subtitle");
      assertEqual(titleSearch.items[0].contentRating, "ADULT", "adult result rating");
      assertEqual(titleSearch.items[1].imageUrl, IMAGE_BASE + "/secret-tab.jpg", "tab result cover");
      assertEqual(titleSearch.metadata.page, 2, "next page metadata");
      return titleSearch.items[0];
    });
    const titlePage2 = await checkAsync("ManhwaClub: title search page 2 keeps the query and sorting, then completes", async () =>
      ext.getSearchResults({ title: "secret class" }, titleSearch.metadata, { id: "views", label: "Most Viewed" }),
    );
    if (titlePage2) {
      check("ManhwaClub: paginated title search URL and final page", () => {
        assertEqual(requestsTo(runtime, DOMAIN + "/page/2/?s=secret%20class&post_type=wp-manga&m_orderby=views", "GET").length, 1, "title search page 2 URL");
        assertEqual(titlePage2.items.map((item) => item.mangaId).join(","), "secret-last", "page 2 results");
        assertEqual(titlePage2.metadata.completed, true, "search completed");
        return titlePage2.metadata;
      });
    }
    await checkAsync("ManhwaClub: completed search metadata short-circuits without a request", async () => {
      const before = runtime.requests.length;
      const done = await ext.getSearchResults({ title: "should not be fetched" }, { completed: true }, { id: "views" });
      assertEqual(done.items.length, 0, "no results");
      assertEqual(runtime.requests.length, before, "no request");
      return done;
    });
    await checkAsync("ManhwaClub: an unknown sorting id safely falls back to best match", async () => {
      await ext.getSearchResults({ title: "secret class" }, undefined, { id: "not-a-sort", label: "Unknown" });
      assertEqual(requestsTo(runtime, DOMAIN + "/?s=secret%20class&post_type=wp-manga", "GET").length, 2, "URL has no m_orderby for an unknown sort");
    });
  }

  const filtered = await checkAsync("ManhwaClub: search combines title, genres, statuses and sorting", async () =>
    ext.getSearchResults(
      { title: "  Love & Risk  ", metadata: { genres: ["action", " adult ", "action", ""], statuses: ["ongoing", "ongoing"] } },
      undefined,
      { id: "trending", label: "Trending" },
    ),
  );
  const FILTERED_PAGE1 = DOMAIN + "/?s=Love%20%26%20Risk&post_type=wp-manga&genre%5B0%5D=action&genre%5B1%5D=adult&status%5B0%5D=ongoing&m_orderby=trending";
  const FILTERED_PAGE2 = DOMAIN + "/page/2/?s=Love%20%26%20Risk&post_type=wp-manga&genre%5B0%5D=action&genre%5B1%5D=adult&status%5B0%5D=ongoing&m_orderby=trending";
  if (filtered) {
    check("ManhwaClub: indexed filter URL, encoded title and preserved paging metadata", () => {
      assertEqual(requestsTo(runtime, FILTERED_PAGE1, "GET").length, 1, "filtered search URL with trims/dedupe/encoding");
      assertEqual(filtered.items.map((item) => item.mangaId).join(","), "love-and-risk", "filtered item");
      assertEqual(filtered.items[0].title, "Love and Risk", "filtered title");
      assertEqual(filtered.metadata.page, 2, "next page");
      assertEqual(filtered.metadata.genres.join(","), "action,adult", "genres preserved");
      assertEqual(filtered.metadata.statuses.join(","), "ongoing", "statuses preserved");
      return filtered.metadata;
    });
    const filteredPage2 = await checkAsync("ManhwaClub: paginated filtered search carries filters into the next URL and completes", async () =>
      ext.getSearchResults({ title: "Love & Risk" }, filtered.metadata, { id: "trending", label: "Trending" }),
    );
    if (filteredPage2) {
      check("ManhwaClub: filtered search page 2", () => {
        assertEqual(requestsTo(runtime, FILTERED_PAGE2, "GET").length, 1, "filtered page 2 URL");
        assertEqual(filteredPage2.items.map((item) => item.mangaId).join(","), "love-and-risk-end", "page 2 item");
        assertEqual(filteredPage2.metadata.completed, true, "completed metadata");
        return filteredPage2.metadata;
      });
    }
  }

  const filterOnly = await checkAsync("ManhwaClub: filters work without a title and keep an empty s parameter", async () =>
    ext.getSearchResults({ title: "   ", metadata: { genres: ["adult"], statuses: ["completed"] } }, undefined, undefined),
  );
  if (filterOnly) {
    check("ManhwaClub: filter-only search URL and results", () => {
      assertEqual(requestsTo(runtime, DOMAIN + "/?s=&post_type=wp-manga&genre%5B0%5D=adult&status%5B0%5D=completed", "GET").length, 1, "filter-only URL");
      assertEqual(filterOnly.items.map((item) => item.mangaId).join(","), "completed-adult", "filter-only item");
      assertEqual(filterOnly.items[0].subtitle, undefined, "optional subtitle omitted");
      assertEqual(filterOnly.metadata.completed, true, "single page completed");
      return filterOnly.items[0];
    });
  }

  const browse = await checkAsync("ManhwaClub: no title or filters browses the catalogue with sort and page metadata", async () =>
    ext.getSearchResults({ title: "   " }, { page: 2, genres: [], statuses: [], ignored: "junk" }, { id: "new-manga", label: "Newest Series" }),
  );
  if (browse) {
    check("ManhwaClub: browse page URL and items", () => {
      assertEqual(requestsTo(runtime, DOMAIN + "/manga/page/2/?m_orderby=new-manga", "GET").length, 1, "browse page 2 URL");
      assertEqual(browse.items.map((item) => item.mangaId).join(","), "new-browse", "browse item");
      assertEqual(browse.metadata.completed, true, "browse page completed");
      return browse.items[0];
    });
  }

  // ---------------------------------------------------------------- advanced search form
  const filterRequestCountBefore = requestsTo(runtime, FILTER_URL, "GET").length;
  const form = await checkAsync("ManhwaClub: getAdvancedSearchForm returns while filters load asynchronously", async () =>
    ext.getAdvancedSearchForm({ title: "", metadata: { genres: ["action", "bogus-genre", "action"], statuses: ["completed", "retired-status", "completed"] } }),
  );
  if (form) {
    check("ManhwaClub: the form starts in a loading state", () => {
      const loading = form.getSections();
      assertEqual(loading.length, 1, "one loading section");
      assertEqual(loading[0].id, "loading", "loading section id");
      assertEqual(loading[0].items[0].title, "Loading search filters", "loading label");
      return loading[0].items[0];
    });
    const loadedForm = await checkAsync("ManhwaClub: the form loads genre and status options from the site form", async () => {
      await waitFor(() => form.getSections().some((section) => section.id === "genres"), "filter options");
      return form.getSections();
    });
    if (loadedForm) {
      check("ManhwaClub: filter sections expose parsed options and initial selections", () => {
        assertEqual(loadedForm.map((section) => section.id).join(","), "genres,statuses", "filter sections");
        const genreRow = findRow(form, "genres");
        const statusRow = findRow(form, "statuses");
        assert(genreRow && statusRow, "both select rows present");
        assertEqual(genreRow.form.params.items.map((entry) => entry.id).join(","), "action,adult,romance,slice-of-life", "genre option ids");
        assertEqual(genreRow.form.params.items.map((entry) => entry.title).join(","), "Action,Adult,Romance,Slice of Life", "genre option titles");
        assertEqual(genreRow.form.params.layout, "flow", "genre layout");
        assertEqual(genreRow.form.params.minItemCount, 0, "zero genres allowed");
        assertEqual(genreRow.form.params.maxItemCount, 4, "all genres allowed");
        assertEqual(genreRow.form.params.value.join(","), "action", "initial genre selection");
        assertEqual(form.getSearchQueryMetadata().genres.join(","), "action", "stale/duplicate initial genres are filtered out");
        assertEqual(statusRow.form.params.items.map((entry) => entry.id).join(","), "ongoing,completed", "status option ids");
        assertEqual(statusRow.form.params.items.map((entry) => entry.title).join(","), "Ongoing,Completed", "status option titles");
        assertEqual(statusRow.form.params.value.join(","), "completed", "initial status selection");
        assertEqual(form.getSearchQueryMetadata().statuses.join(","), "completed", "stale/duplicate initial statuses are filtered out");
        assertEqual(requestsTo(runtime, FILTER_URL, "GET").length - filterRequestCountBefore, 1, "one filter request");
        assertEqual(fixture.state.filterCalls, 1, "one parsed filter page");
        return form.getSearchQueryMetadata();
      });
    }
    await checkAsync("ManhwaClub: changing the selections rewrites the form query metadata and ignores unknown ids", async () => {
      const genreRow = findRow(form, "genres");
      const changeGenres = runtime.Application.SelectorRegistry.selector(genreRow.form.params.onValueChange);
      await changeGenres(["adult", "bogus", "action", "adult"]);
      let metadata = form.getSearchQueryMetadata();
      assertEqual(metadata.genres.join(","), "adult,action", "genres follow the callback and invalid values are dropped");
      assertEqual(metadata.statuses.join(","), "completed", "status selection untouched");
      assertEqual(findRow(form, "genres").form.params.value.join(","), "adult,action", "genre row reflects the new selection");
      const statusRow = findRow(form, "statuses");
      const changeStatuses = runtime.Application.SelectorRegistry.selector(statusRow.form.params.onValueChange);
      await changeStatuses(["ongoing"]);
      metadata = form.getSearchQueryMetadata();
      assertEqual(metadata.statuses.join(","), "ongoing", "status follows the callback");
      await changeStatuses([]);
      metadata = form.getSearchQueryMetadata();
      assertEqual(metadata.statuses, undefined, "empty status selection is omitted");
      await changeGenres([]);
      metadata = form.getSearchQueryMetadata();
      assertEqual(Object.keys(metadata).length, 0, "empty filters yield empty metadata");
      return metadata;
    });
    await checkAsync("ManhwaClub: form metadata arrays are defensive copies", async () => {
      const row = findRow(form, "genres");
      const changeGenres = runtime.Application.SelectorRegistry.selector(row.form.params.onValueChange);
      await changeGenres(["action"]);
      const first = form.getSearchQueryMetadata();
      first.genres.push("romance");
      assertEqual(form.getSearchQueryMetadata().genres.join(","), "action", "mutating returned metadata does not alter form state");
    });
    const secondForm = await checkAsync("ManhwaClub: a second form reuses the cached filter options", async () => {
      const next = await ext.getAdvancedSearchForm({ title: "", metadata: undefined });
      await waitFor(() => next.getSections().some((section) => section.id === "genres"), "cached filter options");
      return next;
    });
    if (secondForm) {
      check("ManhwaClub: cached options are loaded without another request", () => {
        assertEqual(fixture.state.filterCalls, 1, "filter page fetched only once");
        assertEqual(requestsTo(runtime, FILTER_URL, "GET").length - filterRequestCountBefore, 1, "one filter HTTP request total");
        assertEqual(findRow(secondForm, "genres").form.params.value.length, 0, "new form starts with no selection");
        return secondForm.getSearchQueryMetadata();
      });
    }
  }

  await checkAsync("ManhwaClub: a failed filter fetch shows an error and the next form retries", async () => {
    const errorFixture = createManhwaClubHandlers({ failFilterOnce: true });
    const errorRuntime = createRuntime({ handlers: errorFixture.handlers });
    const errorLoaded = loadExtension(bundlePath, errorRuntime);
    const errorExt = errorLoaded.extension;
    await errorExt.initialise();
    const failed = await errorExt.getAdvancedSearchForm({ title: "" });
    await waitFor(() => failed.getSections().some((section) => section.id === "error"), "form error state");
    const errorSections = failed.getSections();
    assertEqual(errorSections.length, 1, "one error section");
    assertEqual(errorSections[0].id, "error", "error section id");
    assertEqual(errorSections[0].items[0].title, "Could not load search filters", "error label");
    assertIncludes(errorSections[0].items[0].subtitle, "HTTP 500", "error detail keeps the HTTP failure");
    assertEqual(errorFixture.state.filterFailureHits, 1, "one failed filter fetch");
    assertEqual(errorFixture.state.filterCalls, 0, "no successful fetch yet");
    const retried = await errorExt.getAdvancedSearchForm({ title: "" });
    await waitFor(() => retried.getSections().some((section) => section.id === "genres"), "retried form options");
    assertEqual(errorFixture.state.filterFailureHits, 1, "failed fetch not repeated after reset");
    assertEqual(errorFixture.state.filterCalls, 1, "retry fetched the filter page");
    assertEqual(findRow(retried, "genres").form.params.items.length, 4, "retry populates genres");
    return errorSections[0].items[0];
  });

  // ---------------------------------------------------------------- chapter fallback and Cloudflare handling
  await checkAsync("ManhwaClub: an empty chapter AJAX fragment falls back to chapters embedded in the title page", async () => {
    const fallbackFixture = createManhwaClubHandlers({ chaptersMode: "empty" });
    const fallbackRuntime = createRuntime({ handlers: fallbackFixture.handlers });
    const fallbackExt = loadExtension(bundlePath, fallbackRuntime).extension;
    await fallbackExt.initialise();
    const list = await fallbackExt.getChapters({ mangaId: "wireless-onahole" }, undefined);
    assertEqual(list.map((chapter) => chapter.chapterId).join(","), "chapter-fallback-2,chapter-fallback-1", "embedded chapter list sorted newest first");
    assertEqual(list.map((chapter) => chapter.sortingIndex).join(","), "2,1", "fallback sortingIndex");
    assertEqual(fallbackRuntime.requests.map((entry) => entry.method + " " + entry.url).join("|"), "POST " + CHAPTERS_URL + "|GET " + TITLE_URL, "POST tried first, then GET title page");
    return list.map((chapter) => chapter.chapterId);
  });

  await checkAsync("ManhwaClub: a non-Cloudflare AJAX failure also falls back to the title page", async () => {
    const fallbackFixture = createManhwaClubHandlers({ chaptersMode: "error" });
    const fallbackRuntime = createRuntime({ handlers: fallbackFixture.handlers });
    const fallbackExt = loadExtension(bundlePath, fallbackRuntime).extension;
    await fallbackExt.initialise();
    const list = await fallbackExt.getChapters({ mangaId: "wireless-onahole" }, undefined);
    assertEqual(list.map((chapter) => chapter.chapterId).join(","), "chapter-fallback-2,chapter-fallback-1", "embedded chapter list");
    assertEqual(fallbackRuntime.requests[0].method, "POST", "AJAX attempted first");
    assertEqual(fallbackRuntime.requests.length, 2, "POST plus fallback title GET");
    assertEqual(fallbackRuntime.requests[1].method, "GET", "fallback is a GET");
    assertEqual(fallbackRuntime.requests[1].url, TITLE_URL, "fallback URL");
    return list.map((chapter) => chapter.chapterId);
  });

  await checkAsync("ManhwaClub: a failed AJAX request with a live-shaped chapterless fallback rethrows the original error", async () => {
    const emptyFixture = createManhwaClubHandlers({ chaptersMode: "error", titleHasChapters: false });
    const emptyRuntime = createRuntime({ handlers: emptyFixture.handlers });
    const emptyExt = loadExtension(bundlePath, emptyRuntime).extension;
    await emptyExt.initialise();
    const error = await expectRejection(() => emptyExt.getChapters({ mangaId: "wireless-onahole" }, undefined));
    assertEqual(error.message, "ManhwaClub request failed with HTTP 500: POST " + CHAPTERS_URL, "original AJAX error preserved, not an empty chapter list");
    assertEqual(emptyRuntime.requests.map((entry) => entry.method + " " + entry.url).join("|"), "POST " + CHAPTERS_URL + "|GET " + TITLE_URL, "POST tried first, then GET title page");
    return error.message;
  });

  await checkAsync("ManhwaClub: a Cloudflare refusal on the chapter AJAX is rethrown, never treated as an empty list", async () => {
    const blockedFixture = createManhwaClubHandlers({ chaptersMode: "forbidden", chaptersStatus: 403 });
    const blockedRuntime = createRuntime({ handlers: blockedFixture.handlers });
    const blockedExt = loadExtension(bundlePath, blockedRuntime).extension;
    await blockedExt.initialise();
    const error = await expectRejection(() => blockedExt.getChapters({ mangaId: "wireless-onahole" }, undefined));
    assertEqual(error.message, "CLOUDFLARE BYPASS ERROR: manhwaclub.net answered POST " + CHAPTERS_URL + " with a Cloudflare challenge (HTTP 403). Open the site to pass the check, then retry.", "bypass message");
    assertEqual(blockedRuntime.requests.length, 1, "only the POST is attempted");
    assertEqual(blockedRuntime.requests[0].method, "POST", "POST attempted");
    return error.message;
  });
}
