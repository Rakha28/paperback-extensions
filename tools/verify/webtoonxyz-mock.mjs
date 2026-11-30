// Fixture router for www.webtoon.xyz (stock WordPress Madara theme, Cloudflare-fronted).
//
// Ground truth: .recon/dossier/WEBTOONXYZ.md + archived captures in .recon/sites/ and
// .recon/live/ (copied into tools/verify/fixtures/). No extension source was read.
//
// Routed endpoints:
//   GET  https://www.webtoon.xyz/                                  -> captured home page (66 page-item-detail)
//   GET  https://www.webtoon.xyz/?p=<id>                           -> captured detail page
//   GET  https://www.webtoon.xyz/read/<slug>/                      -> captured detail page (known slug) / shortlink stub
//   HEAD https://www.webtoon.xyz/read/<slug>/                      -> Link: <?p=...> for 0.8-style slug->post-id resolution
//   POST https://www.webtoon.xyz/read/<slug>/ajax/chapters         -> 72 chapter rows from the captured detail page
//   GET  https://www.webtoon.xyz/read/<slug>/chapter-<n>/          -> captured chapter page
//   GET  https://www.webtoon.xyz/?s=<q>&post_type=wp-manga         -> captured search page
//   GET  https://www.webtoon.xyz/page/<n>/?s=...                   -> captured search page
//   GET  https://www.webtoon.xyz/webtoon-genre/<slug>/             -> captured genre archive
//   POST https://www.webtoon.xyz/wp-admin/admin-ajax.php           -> madara_load_more archive rows / chapter list

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cheerio from "cheerio";

const here = path.dirname(fileURLToPath(import.meta.url));

export const DOMAIN = "https://www.webtoon.xyz";
export const DETAIL_SLUG = "relationship-reversal";
export const DETAIL_POST_ID = "11732";
export const CDN = "https://cdn8.webtoon.xyz";

export function loadFixture(name) {
  return fs.readFileSync(path.join(here, "fixtures", name), "utf8");
}

let cache;
function fixtures() {
  if (cache) return cache;
  const detailHtml = loadFixture("webtoonxyz_detail.html");
  const $ = cheerio.load(detailHtml);
  const chapterRows = $("li.wp-manga-chapter")
    .toArray()
    .map((element) => $.html(element));
  cache = {
    home: loadFixture("webtoonxyz_home.html"),
    detail: detailHtml,
    chapter: loadFixture("webtoonxyz_chapter.html"),
    search: loadFixture("webtoonxyz_search.html"),
    genre: loadFixture("webtoonxyz_genre.html"),
    chapterFragment: '<div class="listing-chapters_wrap"><ul class="main version-chap">' + chapterRows.join("\n") + "</ul></div>",
    chapterCount: chapterRows.length,
  };
  return cache;
}

function pathOf(url) {
  return new URL(url).pathname;
}

function parseForm(raw) {
  const values = {};
  if (!raw) return values;
  if (typeof raw === "object") return { ...raw };
  try {
    for (const [key, value] of new URLSearchParams(String(raw))) values[key] = value;
  } catch {
    /* ignore malformed bodies */
  }
  return values;
}

// Stable numeric post id per slug, used for the 0.8-style slug -> post id resolution.
export function postIdForSlug(slug) {
  let hash = 0;
  for (const character of String(slug)) hash = (hash * 31 + character.charCodeAt(0)) % 90000;
  return String(10000 + hash);
}

function shortlinkStub(slug, postId) {
  return (
    "<!doctype html><html><head>" +
    '<link rel="shortlink" href="' + DOMAIN + "/?p=" + postId + '">' +
    '<meta property="og:url" content="' + DOMAIN + "/read/" + slug + '/">' +
    "</head><body></body></html>"
  );
}

function sectionRows(metaKey, metaValue) {
  const key = String(metaKey || "latest");
  const value = String(metaValue || "any");
  const safe = (key + "-" + value).toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const rows = Array.from({ length: 6 }, (_, index) => {
    const id = String(60000 + index + (safe.length % 1000) * 10);
    const slug = "archive-" + safe + "-" + (index + 1);
    const title = "Archive " + key + " " + (index + 1);
    const cover = CDN + "/section/" + slug + ".jpg";
    return (
      '<div class="page-item-detail manga">' +
      '<div id="manga-item-' + id + '" class="item-thumb c-image-hover" data-post-id="' + id + '">' +
      '<a href="' + DOMAIN + "/read/" + slug + '/" title="' + title + '">' +
      '<img width="175" height="238" data-src="' + cover + '" src="' + DOMAIN + '/wp-content/themes/madara/images/dflazy.jpg" class="img-responsive lazyload" alt="' + title + '">' +
      "</a></div>" +
      '<div class="item-summary"><div class="post-title font-title"><h3 class="h5"><a href="' + DOMAIN + "/read/" + slug + '/">' + title + "</a></h3></div>" +
      '<div class="meta-item rating"><div class="post-total-rating allow_vote"><span class="score font-meta total_votes">4.' + (index % 5) + '</span></div></div>' +
      '<div class="meta-item"><span class="font-meta chapter">Chapter ' + (index + 11) + "</span></div></div></div>"
    );
  });
  return rows.join("\n");
}

export function createWebtoonXYZHandlers() {
  const state = { adminAjaxActions: [], requests: [], fallbackRequests: [] };

  const record = (req) => {
    state.requests.push({ method: req.method, url: req.url, body: req.body });
  };

  const handlers = [
    {
      name: "webtoon-admin-ajax",
      match: (req) => pathOf(req.url) === "/wp-admin/admin-ajax.php",
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        const url = new URL(req.url);
        const params = { ...Object.fromEntries(url.searchParams.entries()), ...parseForm(req.body) };
        const action = params["action"] || params.action || "";
        state.adminAjaxActions.push(action);
        if (action === "manga_get_chapters") return fixtures().chapterFragment;
        if (action === "madara_load_more") return sectionRows(params["vars[meta_key]"], params["vars[meta_value]"]);
        return "<div class=\"harness-empty\"></div>";
      },
    },
    {
      name: "webtoon-chapter-ajax",
      match: (req) => /\/read\/[^/]+\/ajax\/chapters\/?$/.test(pathOf(req.url)),
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        return fixtures().chapterFragment;
      },
    },
    {
      name: "webtoon-chapter-page",
      match: (req) => req.method === "GET" && /\/read\/[^/]+\/chapter[^/]*\/?$/.test(pathOf(req.url)),
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        return fixtures().chapter;
      },
    },
    {
      name: "webtoon-head",
      match: (req) => req.method === "HEAD" && /\/read\/[^/]+\/?$/.test(pathOf(req.url)),
      headers: {},
      body: (req) => {
        record(req);
        const slug = pathOf(req.url).split("/").filter(Boolean)[1] ?? DETAIL_SLUG;
        return "";
      },
    },
    {
      name: "webtoon-read-page",
      match: (req) => req.method === "GET" && /\/read\/[^/]+\/?$/.test(pathOf(req.url)),
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        const segments = pathOf(req.url).split("/").filter(Boolean);
        const slug = segments[1] ?? DETAIL_SLUG;
        if (slug === DETAIL_SLUG) return fixtures().detail;
        return shortlinkStub(slug, postIdForSlug(slug));
      },
    },
    {
      name: "webtoon-search",
      match: (req) => {
        if (req.method !== "GET") return false;
        const url = new URL(req.url);
        if (url.pathname === "/" && url.searchParams.has("s")) return true;
        return url.pathname.startsWith("/page/") && url.searchParams.has("s");
      },
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        // The captured search page carries no archive nav; add the live theme's
        // `div.nav-links` envelope so hasNextPage() paging is exercised.
        const url = new URL(req.url);
        const pageMatch = /^\/page\/(\d+)/.exec(url.pathname);
        const page = pageMatch ? Number(pageMatch[1]) : 1;
        const links =
          page === 1
            ? '<a class="page-numbers" href="/page/1/?s=secret">1</a><a class="next page-numbers" href="/page/2/?s=secret">2</a>'
            : '<a class="prev page-numbers" href="/?s=secret">1</a><a class="page-numbers current">2</a>';
        // The capture already ships its own pagination nav; replace it so each
        // mocked page describes itself instead of page 1 repeatedly.
        const $ = cheerio.load(fixtures().search);
        $("div.nav-links").remove();
        $("body").append('<div class="nav-links">' + links + "</div>");
        return $.html();
      },
    },
    {
      name: "webtoon-advanced-page",
      match: (req) => {
        const url = new URL(req.url);
        return req.method === "GET" && url.pathname === "/" && url.searchParams.get("post_type") === "wp-manga";
      },
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        return fixtures().search;
      },
    },
    {
      name: "webtoon-genre",
      match: (req) => req.method === "GET" && pathOf(req.url).startsWith("/webtoon-genre/"),
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        return fixtures().genre;
      },
    },
    {
      name: "webtoon-post-id",
      match: (req) => {
        if (req.method !== "GET") return false;
        const url = new URL(req.url);
        return url.pathname === "/" && url.searchParams.has("p");
      },
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        const url = new URL(req.url);
        const rawId = String(url.searchParams.get("p") ?? "").replace(/\/+$/, "");
        if (rawId === DETAIL_POST_ID) return fixtures().detail;
        return shortlinkStub("resolved-" + rawId, rawId || "0");
      },
    },
    {
      name: "webtoon-home",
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
      name: "webtoon-fallback",
      match: () => true,
      headers: { "Content-Type": "text/plain" },
      status: 404,
      body: (req) => {
        state.fallbackRequests.push(req.method + " " + req.url);
        return "Harness: no WebtoonXYZ fixture route for " + req.method + " " + req.url;
      },
    },
  ];

  return { handlers, state };
}
