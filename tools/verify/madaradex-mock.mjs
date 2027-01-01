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

import crypto from "node:crypto";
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

  // 2026-12 reader chapter page: it no longer lists image URLs. It carries the reader
  // config and one chapter claim; the page list only comes from the signed exchange.
  const readerConfig =
    '<script>var mdxImageProtection = {"refreshUrl":"' + DOMAIN + '/mdx-reader-access/","imagePrefix":"/mdx-reader-image/","siteKey":"' +
    READER_SITE_KEY + '","action":"mdx_reader_document","configured":"1","scheme":"8"};</script>';
  const chapterHtml =
    '<!doctype html><html><head><meta charset="utf-8"><title>Wireless Onahole - Chapter 129</title>' +
    readerConfig +
    '</head><body><div class="reading-content"><div class="page-break">' +
    '<img id="image-0" class="wp-manga-chapter-img" data-mdx-chapter-claim="' + READER_CLAIM + '" alt="Page 1">' +
    "</div></div></body></html>";
  cache = {
    home: loadFixture("madaradex_home.html"),
    detail: detailHtml,
    chapter: chapterHtml,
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

export const READER_SITE_KEY = "0x4AAAAAAGNLR_CpM-A7cc8i";
export const READER_CLAIM = "harness-reader-claim";
export const READER_TOKEN = "harness-reader-token";
export const READER_CHALLENGE = "a".repeat(32);
export const READER_GRANT = "1900000000." + "b".repeat(32) + "." + "c".repeat(122) + "." + "d".repeat(32);
export const READER_REVISION = "1".repeat(32);
export const READER_REVISION_PROOF = "p".repeat(32);
export const READER_CACHE_TICKETS = ["c".repeat(32), "d".repeat(32)];
export const READER_SERVER_TIME = 1900000000;
export const READER_EXPIRES_AT = READER_SERVER_TIME + 250;
/** The signed pages the reader grants (paths as the site returns them). */
export const READER_PAGES = [
  ["/mdx-reader-image/manga_6883c2688d44f/chapter-1/0001.webp", "t".repeat(32)],
  ["/mdx-reader-image/manga_6883c2688d44f/chapter-1/0002.webp", "u".repeat(32)],
];
const READER_KEY = Buffer.alloc(32, 7);
const READER_IV = Buffer.from("00112233445566778899aabb", "hex");
const READER_IMAGE = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
/** Scheme 8 prefixes the decrypted bytes with the image-type index (5 = image/webp). */
const READER_IMAGE_TYPE = 5;

/** iv(12) || AES-256-GCM(type byte + image) + tag: the shape the reader serves. */
function encryptReaderImage() {
  const cipher = crypto.createCipheriv("aes-256-gcm", READER_KEY, READER_IV);
  const body = Buffer.concat([cipher.update(Buffer.from([READER_IMAGE_TYPE])), cipher.update(READER_IMAGE), cipher.final()]);
  return Buffer.concat([READER_IV, body, cipher.getAuthTag()]);
}

function fromBase64Url(value) {
  return Buffer.from(String(value).replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/** Verify an ECDSA P-256 / SHA-256 DER signature against a DER SPKI public key. */
export function verifyReaderSignature(publicKey, message, signature) {
  try {
    const key = crypto.createPublicKey({ key: fromBase64Url(publicKey), format: "der", type: "spki" });
    return crypto.verify("sha256", Buffer.from(String(message), "utf8"), { key, dsaEncoding: "der" }, fromBase64Url(signature));
  } catch {
    return false;
  }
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
  const state = {
    ajaxPages: [],
    requests: [],
    legacyRequests: [],
    fallbackRequests: [],
    reader: {
      challenge: [],
      grant: [],
      key: [],
      events: [],
      cipherDelayMs: 0,
      pageCount: 0,
      pageChapter: "",
      image: [],
      omitCipher: false,
      badKey: false,
      cipherStatus: 0,
      keyStatus: 0,
      publicKeys: [],
      ownSolverRequests: [],
      ownSolverFails: false,
      ownSolverThrowsOnce: false,
      solverRequests: [],
      solverFails: false,
    },
  };

  const record = (req) => {
    state.requests.push({ method: req.method, url: req.url, body: req.body });
  };

  const readerTicket = (kind, index) => {
    const buffer = Buffer.alloc(24);
    const value = ((kind << 24) | (index + 1)) >>> 0;
    for (let offset = 0; offset < 24; offset += 4) buffer.writeUInt32BE(value, offset);
    return buffer.toString("base64url");
  };

  /** Reader pages for the current fixture, optionally a large synthetic chapter. */
  const readerPages = () => {
    const count = state.reader.pageCount;
    if (!Number.isInteger(count) || count <= 0) return READER_PAGES;
    const chapter = state.reader.pageChapter || "chapter-1";
    return Array.from({ length: count }, (_, index) => [
      "/mdx-reader-image/manga_6883c2688d44f/" + chapter + "/" + String(index + 1).padStart(4, "0") + ".webp",
      readerTicket(1, index),
    ]);
  };
  const readerCipherTickets = () => {
    const pages = readerPages();
    if (pages === READER_PAGES) return READER_CACHE_TICKETS;
    return pages.map((_, index) => readerTicket(2, index));
  };

  const validPageProof = (req, expectsAsset) => {
    const proof = headerOf(req.headers, "x-mdx-reader-proof").split(".");
    if (proof.length !== 4 || state.reader.publicKeys.length === 0) return false;
    const [timestamp, nonce, ticket, signature] = proof;
    const grantId = headerOf(req.headers, "x-mdx-reader-grant").split(".")[1] ?? "";
    const asset = expectsAsset ? headerOf(req.headers, "x-mdx-cipher-asset") : "";
    const parts = [expectsAsset ? "reader-cipher-key-v1" : "reader-image-v1", grantId, timestamp, nonce, pathOf(req.url)];
    if (expectsAsset) parts.push(asset);
    const granted = readerPages().find(([, pageTicket]) => pageTicket === ticket);
    return (
      granted !== undefined &&
      state.reader.publicKeys.some((publicKey) => verifyReaderSignature(publicKey, parts.join("|"), signature))
    );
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
      name: "madaradex-own-turnstile-solver",
      match: (req) => req.method === "POST" && req.url === "https://31-59-109-113.sslip.io/solve",
      headers: { "Content-Type": "application/json" },
      body: (req) => {
        state.reader.ownSolverRequests.push({ body: String(req.body ?? ""), headers: req.headers, cookies: req.cookies });
        if (state.reader.ownSolverThrowsOnce) {
          state.reader.ownSolverThrowsOnce = false;
          throw new Error("simulated connection lost (-1005)");
        }
        if (state.reader.ownSolverFails) {
          return JSON.stringify({ success: false, error: "harness_self_hosted_failure" });
        }
        return JSON.stringify({ success: true, token: READER_TOKEN, elapsed_ms: 1, solver: "proofofbot-local" });
      },
    },
    {
      name: "madaradex-turnstile-solver",
      match: (req) => req.method === "POST" && req.url === "https://api.proofofbot.de/v1/turnstile",
      headers: { "Content-Type": "application/json" },
      body: (req) => {
        state.reader.solverRequests.push({ body: String(req.body ?? ""), headers: req.headers, cookies: req.cookies });
        if (state.reader.solverFails) {
          return JSON.stringify({ error: "proxy_failed", message: "harness solver failure" });
        }
        return JSON.stringify({ token: READER_TOKEN, verdict: "success" });
      },
    },
    {
      name: "madaradex-proxy-lists",
      match: (req) =>
        req.method === "GET" &&
        (req.url.indexOf("proxifly/free-proxy-list") !== -1 ||
          req.url.indexOf("TheSpeedX/PROXY-List") !== -1 ||
          req.url.indexOf("api.proxyscrape.com") !== -1),
      headers: { "Content-Type": "text/plain" },
      body: "1.2.3.4:8080\n5.6.7.8:3128\n",
    },
    {
      name: "madaradex-reader-challenge",
      // Step 1 of the reader exchange: claim + public key -> challenge (Turnstile required).
      match: (req) =>
        req.method === "POST" &&
        pathOf(req.url) === "/mdx-reader-access/" &&
        String(req.body ?? "").indexOf("reader_step=challenge") !== -1,
      headers: { "Content-Type": "application/json" },
      status: 202,
      cookies: [
        {
          name: "__Host-mdx_challenge_harness",
          value: "harness-challenge-cookie",
          domain: "madaradex.org",
          path: "/",
          expires: new Date(Date.now() + 300_000),
        },
      ],
      body: (req) => {
        state.reader.challenge.push({ body: String(req.body ?? ""), referer: headerOf(req.headers, "referer") });
        return JSON.stringify({
          success: true,
          data: { turnstileRequired: true, challenge: READER_CHALLENGE, scheme: "8" },
        });
      },
    },
    {
      name: "madaradex-reader-grant",
      // Step 2: the signed challenge (+ the Turnstile token) -> grant, pages and cipher data.
      match: (req) =>
        req.method === "POST" &&
        pathOf(req.url) === "/mdx-reader-access/" &&
        String(req.body ?? "").indexOf("reader_step=grant") !== -1,
      headers: { "Content-Type": "application/json" },
      body: (req) => {
        const form = new URLSearchParams(String(req.body ?? ""));
        const referer = headerOf(req.headers, "referer") || DOMAIN + "/";
        const message = [
          "reader-document-challenge-v1",
          new URL(referer).origin,
          form.get("chapter_claim") ?? "",
          form.get("chapter_challenge") ?? "",
        ].join("|");
        const valid =
          verifyReaderSignature(form.get("reader_public_key"), message, form.get("reader_signature")) &&
          form.get("cf-turnstile-response") === READER_TOKEN;
        state.reader.grant.push({
          valid,
          token: form.get("cf-turnstile-response") ?? "",
          referer,
          cookie: headerOf(req.headers, "cookie"),
        });
        if (!valid) {
          return JSON.stringify({
            success: false,
            data: { verificationRequired: true, challenge: READER_CHALLENGE, retryChallenge: false },
          });
        }
        state.reader.publicKeys.push(form.get("reader_public_key") ?? "");
        const data = {
          grant: READER_GRANT,
          scheme: 8,
          serverTime: READER_SERVER_TIME,
          expiresAt: READER_EXPIRES_AT,
          pages: readerPages(),
        };
        if (!state.reader.omitCipher) {
          data.cipher = {
            revision: READER_REVISION,
            revisionProof: READER_REVISION_PROOF,
            tickets: readerCipherTickets(),
          };
        }
        return JSON.stringify({
          success: true,
          data,
        });
      },
    },
    {
      name: "madaradex-chapter-page",
      match: (req) => req.method === "GET" && /\/title\/[^/]+\/chapter[^/]*\/?$/.test(pathOf(req.url)),
      headers: { "Content-Type": "text/html" },
      body: (req) => {
        record(req);
        return fixtures().chapter;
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
      name: "madaradex-reader-cache-unavailable",
      match: (req) =>
        state.reader.cipherStatus === 404 &&
        req.method === "GET" &&
        req.url.indexOf("/mdx-reader-cipher/v1/") !== -1,
      status: 404,
      headers: { "Content-Type": "text/html" },
      body: "<html><body>cached reader delivery unavailable</body></html>",
    },
    {
      name: "madaradex-reader-cache-rate-limited",
      match: (req) =>
        state.reader.cipherStatus === 429 &&
        req.method === "GET" &&
        req.url.indexOf("/mdx-reader-cipher/v1/") !== -1,
      status: 429,
      headers: { "Content-Type": "text/plain", "Retry-After": "2" },
      body: "slow down",
    },
    {
      name: "madaradex-reader-key-rate-limited",
      match: (req) =>
        state.reader.keyStatus === 429 &&
        req.method === "POST" &&
        req.url.indexOf(DOMAIN + "/mdx-reader-image/") === 0,
      status: 429,
      headers: { "Content-Type": "text/plain", "Retry-After": "2" },
      body: "slow down",
    },
    {
      name: "madaradex-reader-page-key",
      // Reader step 3: a signed proof for one page -> its AES key (POST, empty body).
      match: (req) =>
        req.method === "POST" &&
        req.url.indexOf(DOMAIN + "/mdx-reader-image/") === 0 &&
        req.url.indexOf("/mdx-reader-cipher/v1/") === -1,
      headers: { "Content-Type": "text/plain", "X-MDX-Cipher-Key": "1" },
      body: (req) => {
        state.reader.events.push("key");
        state.reader.key.push({
          proof: headerOf(req.headers, "x-mdx-reader-proof"),
          proofValid: validPageProof(req, true),
          grant: headerOf(req.headers, "x-mdx-reader-grant"),
          asset: headerOf(req.headers, "x-mdx-cipher-asset"),
          revision: headerOf(req.headers, "x-mdx-cipher-revision"),
          referer: headerOf(req.headers, "referer"),
        });
        return (state.reader.badKey ? Buffer.alloc(31, 7) : READER_KEY).toString("base64");
      },
    },
    {
      name: "madaradex-reader-cipher-page",
      // Reader step 4: the encrypted page body (iv || GCM ciphertext + tag).
      match: (req) => req.method === "GET" && req.url.indexOf("/mdx-reader-cipher/v1/") !== -1,
      headers: { "Content-Type": "application/octet-stream", "X-MDX-Cipher-Image": "1" },
      body: async () => {
        if (state.reader.cipherDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, state.reader.cipherDelayMs));
        }
        state.reader.events.push("cipher-response");
        return encryptReaderImage();
      },
    },
    {
      name: "madaradex-reader-signed-image",
      // No valid cipher cache: the reader's direct image GET is itself signed (no asset).
      match: (req) =>
        req.method === "GET" &&
        req.url.indexOf(DOMAIN + "/mdx-reader-image/") === 0 &&
        headerOf(req.headers, "x-mdx-reader-proof") !== "",
      headers: { "Content-Type": "image/webp", "X-MDX-Image-Scheme": "8" },
      body: (req) => {
        state.reader.image.push({
          proof: headerOf(req.headers, "x-mdx-reader-proof"),
          proofValid: validPageProof(req, false),
          grant: headerOf(req.headers, "x-mdx-reader-grant"),
          asset: headerOf(req.headers, "x-mdx-cipher-asset"),
          revision: headerOf(req.headers, "x-mdx-cipher-revision"),
          referer: headerOf(req.headers, "referer"),
        });
        return READER_IMAGE;
      },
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
