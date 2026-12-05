// Fixture router for the current MadaraDex (custom "mdxr" WordPress theme).
//
// Ground truth for URLs/markup: .recon/dossier/MADARADEX.md and the live captures in
// .recon/live/madaradex_*.html (copied into tools/verify/fixtures/). No extension source
// was read to build this router.
//
// Routed endpoints:
//   GET  https://madaradex.org/                                  -> captured home page
//   GET  https://madaradex.org/?s=<q>&post_type=wp-manga         -> captured search page
//   GET  https://madaradex.org/all/?...                          -> captured /all/ listing
//   GET  https://madaradex.org/title/<slug>/                     -> captured detail page
//   GET  https://madaradex.org/title/<slug>/chapter-<n>/         -> captured chapter page
//   POST https://madaradex.org/title/<slug>/ajax/chapters/?mdxr_chapter_page=<n>
//        page 1 = the 80 server-rendered chapter rows from the live detail page,
//        page 2 = the older chapters (50..1) that the capture does not contain,
//        page 3+ = 404 (the theme contract: 404 means "no more pages").

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";

const here = path.dirname(fileURLToPath(import.meta.url));

export const DOMAIN = "https://madaradex.org";
export const SLUG = "wireless-onahole";
export const POST_ID = "391";
/**
 * Id that only resolves through the page's own <link rel="canonical"> / og:url:
 * the mock does not model the followed redirect for it, so the app reports the
 * requested `/?p=` URL and the extension must parse the document head.
 */
export const HTML_CANONICAL_POST_ID = "392";
/** Id whose `/?p=` page (200) exposes no /title/<slug>/ hint in URL or markup. */
export const NO_SLUG_POST_ID = "111111";

export function loadFixture(name) {
  return fs.readFileSync(path.join(here, "fixtures", name), "utf8");
}

let cache;
function fixtures() {
  if (cache) return cache;
  const detailHtml = loadFixture("madaradex_detail.html");
  const $ = cheerio.load(detailHtml);
  const realChapters = $("li.wp-manga-chapter")
    .toArray()
    .map((element) => $.html(element));
  const page1 = '<div class="listing-chapters_wrap"><ul class="main version-chap">' + realChapters.join("\n") + "</ul></div>";

  // Older chapters that the live detail capture does not include (it only shows 80 of 129);
  // same markup contract as the captured rows.
  const older = Array.from({ length: 50 }, (_, index) => {
    const number = 50 - index;
    const day = String((index % 27) + 1).padStart(2, "0");
    return (
      '<li class="wp-manga-chapter"><a data-local-series="' + POST_ID + '" href="' + DOMAIN + "/title/" + SLUG + "/chapter-" + number + '/">' +
      '<span class="mdxr-chapter-name" data-chapter-number="' + number + '">Chapter ' + number + "</span>" +
      '<time class="chapter-release-date" datetime="2025-09-' + day + ' 12:00:00">September ' + day + ", 2025</time></a></li>"
    );
  });
  const page2 = '<div class="listing-chapters_wrap"><ul class="main version-chap">' + older.join("\n") + "</ul></div>";

  const chapterHtml = loadFixture("madaradex_chapter.html");
  cache = {
    home: loadFixture("madaradex_home.html"),
    detail: detailHtml,
    chapter: chapterHtml,
    // Same chapter page, but every image sits behind the Turnstile gate (mdx-gated/...),
    // so getChapterDetails has to run the site's image-authorization flow.
    gatedChapter: chapterHtml.replace(/manga_6883c2688d44f\/chapter-1\//g, "manga_6883c2688d44f/mdx-gated/"),
    all: loadFixture("madaradex_all.html"),
    search: loadFixture("madaradex_search.html"),
    page1,
    page2,
    realChapterCount: realChapters.length,
  };
  return cache;
}

function pathOf(url) {
  return new URL(url).pathname;
}

/** Case-insensitive header lookup (the app may send lower- or upper-case names). */
function headerOf(headers, name) {
  const wanted = String(name).toLowerCase();
  for (const key of Object.keys(headers ?? {})) {
    if (key.toLowerCase() === wanted) return String(headers[key] ?? "");
  }
  return "";
}

function pageOf(url) {
  const value = new URL(url).searchParams.get("mdxr_chapter_page");
  const page = Number(value ?? "1");
  return Number.isFinite(page) ? page : 1;
}

export function createMadaraDexHandlers() {
  const state = { ajaxPages: [], requests: [], legacyRequests: [], fallbackRequests: [], imageAuth: [] };

  const record = (req) => {
    state.requests.push({ method: req.method, url: req.url, body: req.body });
  };

  const handlers = [
    {
      name: "madaradex-chapter-ajax-end",
      match: (req) => /\/title\/[^/]+\/ajax\/chapters\/?$/.test(pathOf(req.url)) && pageOf(req.url) >= 3,
      headers: { "Content-Type": "text/html" },
      status: 404,
      body: () => {
        state.ajaxPages.push(3);
        return "<html><body><h1>404 Not Found</h1></body></html>";
      },
    },
    {
      name: "madaradex-chapter-ajax",
      match: (req) => /\/title\/[^/]+\/ajax\/chapters\/?$/.test(pathOf(req.url)),
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        const page = pageOf(req.url);
        state.ajaxPages.push(page);
        const data = fixtures();
        return page <= 1 ? data.page1 : data.page2;
      },
    },
    {
      name: "madaradex-image-auth-challenge",
      // First POST of the site's image plugin: no Turnstile token yet -> 403 + challenge.
      match: (req) =>
        req.method === "POST" &&
        pathOf(req.url) === "/wp-admin/admin-ajax.php" &&
        String(req.body ?? "").indexOf("cf-turnstile-response=harness-turnstile-token") === -1,
      headers: { "Content-Type": "application/json" },
      status: 403,
      body: (req) => {
        state.imageAuth.push({ body: String(req.body ?? ""), referer: headerOf(req.headers, "referer"), status: 403 });
        return JSON.stringify({ success: false, data: { verificationRequired: true, challenge: "harness-turnstile-challenge" } });
      },
    },
    {
      name: "madaradex-image-auth-grant",
      // Second POST (from the web view): valid token -> success + the mdx_ready grant.
      match: (req) =>
        req.method === "POST" &&
        pathOf(req.url) === "/wp-admin/admin-ajax.php" &&
        String(req.body ?? "").indexOf("cf-turnstile-response=harness-turnstile-token") !== -1,
      headers: { "Content-Type": "application/json" },
      cookies: [{ name: "mdx_ready", value: "6.4242424242", domain: ".madaradex.org", path: "/" }],
      body: (req) => {
        state.imageAuth.push({ body: String(req.body ?? ""), referer: headerOf(req.headers, "referer"), status: 200 });
        return JSON.stringify({ success: true, data: { scheme: "6", expiresAt: 1900000000 } });
      },
    },
    {
      name: "madaradex-chapter-page",
      match: (req) => req.method === "GET" && /\/title\/[^/]+\/chapter[^/]*\/?$/.test(pathOf(req.url)),
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        return /\/chapter-gated\/?$/.test(pathOf(req.url)) ? fixtures().gatedChapter : fixtures().chapter;
      },
    },
    {
      name: "madaradex-search",
      match: (req) => {
        const url = new URL(req.url);
        return req.method === "GET" && url.pathname === "/" && url.searchParams.has("s");
      },
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        // The captured page is a single result page; wrap it in the live theme's
        // `nav.mdxr-index-pagination` envelope so readListingPagination() paging is
        // exercised. The live site renders "Page 1 of 57" for a broad query.
        const url = new URL(req.url);
        const pageMatch = /^\/page\/(\d+)/.exec(url.pathname);
        const paged = url.searchParams.get("paged");
        const parsed = pageMatch ? Number(pageMatch[1]) : Number(paged ?? "1");
        const current = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
        const totalPages = 2;
        const next =
          current < totalPages
            ? '<a rel="next" href="' + DOMAIN + "/page/" + (current + 1) + '/?s=x&amp;post_type=wp-manga">&raquo;</a>'
            : "";
        const nav =
          '<nav class="mdxr-index-pagination"><span class="mdxr-index-page-count">Page ' +
          current +
          " of " +
          totalPages +
          "</span>" +
          next +
          "</nav>";
        // The capture already ships its own pagination nav; replace it so each
        // mocked page describes itself (Page N of 2) instead of page 1 repeatedly.
        const $ = cheerio.load(fixtures().search);
        $("nav.mdxr-index-pagination").remove();
        $("a[rel='next']").remove();
        $("body").append(nav);
        return $.html();
      },
    },
    {
      name: "madaradex-listings",
      match: (req) => {
        if (req.method !== "GET") return false;
        const pathname = pathOf(req.url);
        return (
          pathname === "/all" ||
          pathname.startsWith("/all/") ||
          pathname.startsWith("/genre/") ||
          pathname.startsWith("/authors/") ||
          pathname === "/page" ||
          pathname.startsWith("/page/")
        );
      },
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        return fixtures().all;
      },
    },
    {
      name: "madaradex-detail",
      match: (req) => req.method === "GET" && /\/title\/[^/]+\/?$/.test(pathOf(req.url)),
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        return fixtures().detail;
      },
    },
    // A legacy 0.8-era library stores the WordPress post id as mangaId; the extension
    // resolves it with GET /?p=<id>, which the live site 301s to /title/<slug>/.
    // The handler returns the detail page and the final URL a followed redirect gives.
    {
      name: "madaradex-legacy-id",
      match: (req) => {
        if (req.method !== "GET") return false;
        const url = new URL(req.url);
        return url.pathname === "/" && url.searchParams.get("p") === POST_ID;
      },
      headers: { "Content-Type": "text/html" },
      url: () => DOMAIN + "/title/" + SLUG + "/",
      body: (req) => {
        record(req);
        state.legacyRequests.push(req.url);
        return fixtures().detail;
      },
    },
    // Same redirect in reality, but the harness reports the requested ?p= URL (like an
    // older app build): the slug must come from the document head instead.
    {
      name: "madaradex-legacy-id-html-canonical",
      match: (req) => {
        if (req.method !== "GET") return false;
        const url = new URL(req.url);
        return url.pathname === "/" && url.searchParams.get("p") === HTML_CANONICAL_POST_ID;
      },
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        state.legacyRequests.push(req.url);
        return fixtures().detail;
      },
    },
    // A 200 page that carries no /title/<slug>/ hint at all (URL, canonical, og:url or
    // title links): the extension must report a clear resolution error, not crash.
    {
      name: "madaradex-legacy-id-no-slug",
      match: (req) => {
        if (req.method !== "GET") return false;
        const url = new URL(req.url);
        return url.pathname === "/" && url.searchParams.get("p") === NO_SLUG_POST_ID;
      },
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        state.legacyRequests.push(req.url);
        return "<!doctype html><html><head><title>Untitled</title></head><body><p>no permalink here</p></body></html>";
      },
    },
    // An id the site cannot resolve: a plain 404 (the extension wraps it informatively).
    {
      name: "madaradex-legacy-id-404",
      match: (req) => {
        if (req.method !== "GET") return false;
        const url = new URL(req.url);
        const postId = url.searchParams.get("p");
        return (
          url.pathname === "/" &&
          postId !== null &&
          postId !== POST_ID &&
          postId !== HTML_CANONICAL_POST_ID &&
          postId !== NO_SLUG_POST_ID
        );
      },
      headers: { "Content-Type": "text/html" },
      status: 404,
      body: (req) => {
        record(req);
        state.legacyRequests.push(req.url);
        return "<html><body><h1>404 Not Found</h1></body></html>";
      },
    },
    {
      name: "madaradex-home",
      match: (req) => {
        const url = new URL(req.url);
        return req.method === "GET" && (url.pathname === "/" || url.pathname === "");
      },
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        return fixtures().home;
      },
    },
    {
      name: "madaradex-head",
      match: (req) => req.method === "HEAD",
      headers: {},
      body: () => "",
    },
    {
      name: "madaradex-cdn-gated",
      // The mdx-gated images only render once the image-auth flow granted mdx_ready.
      match: (req) =>
        req.url.indexOf("https://cdn.madaradex.org/") === 0 &&
        req.url.indexOf("/mdx-gated/") !== -1 &&
        headerOf(req.headers, "cookie").indexOf("mdx_ready=6.4242424242") === -1,
      headers: { "Content-Type": "text/html" },
      status: 403,
      body: () => "<html><head><title>Attention Required! | Cloudflare</title></head><body>cf-chl-bypass</body></html>",
    },
    {
      name: "madaradex-cdn-blocked",
      match: (req) => req.url.indexOf("https://cdn.madaradex.org/") === 0 && req.url.indexOf("mdx-blocked") !== -1,
      headers: { "Content-Type": "text/html" },
      status: 403,
      body: () =>
        "<html><head><title>Attention Required! | Cloudflare</title></head><body>cf-chl-bypass</body></html>",
    },
    {
      name: "madaradex-cdn-image",
      match: (req) => req.url.indexOf("https://cdn.madaradex.org/") === 0,
      headers: { "Content-Type": "image/webp" },
      body: () => {
        // Minimal 1x1 lossy WebP so an image probe gets a 200 without the CDN auth wall.
        return Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
      },
    },
    {
      name: "madaradex-fallback",
      match: () => true,
      headers: { "Content-Type": "text/plain" },
      status: 404,
      body: (req) => {
        state.fallbackRequests.push(req.method + " " + req.url);
        return "Harness: no MadaraDex fixture route for " + req.method + " " + req.url;
      },
    },
  ];

  return { handlers, state };
}
