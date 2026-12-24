# 0.9 port notes — the original six extensions

These notes cover the original six native Paperback **0.9** sources:
**HiperDex**, **MadaraDex**, **ManhwaToon**, **WebtoonXYZ**, **Mangahub** and **McReader**.
**NovelBuddy** was added later as the seventh source, **ToonTop** as the eighth (the recommended MadaraDex fallback) and **ManhwaClub** as the ninth. See the root [README.md](../README.md) for install/build/verify instructions, the feature table and its notes.

This file replaces the original Mangahub+McReader port note. It records how the three 2026 site changes were
handled and the limits of the verification.

## Layout

| Path | Purpose |
| --- | --- |
| `src/<Name>/` | TypeScript source of each 0.9 extension (`pbconfig.ts`, `main.ts`, `models.ts`, `network.ts`, `parsers.ts`, `forms.ts`, plus `polyfills.ts` for the cheerio sources) |
| `bundles/` | Built 0.9 repository: `versioning.json`, `index.html`, `<Name>/{index.js,info.json,static/}` |
| `<Name>/` (root) | The built 0.9 bundle for that extension; the original 0.8 bundle is kept as `source.0.8.js` |
| `tools/integrate.mjs` | Copies `bundles/<Name>/` into the root `<Name>/` folders |
| `tools/verify/` | VM harness + fixture routers + tests (`run-verify.mjs`) |
| `.recon/` | Development-only recon: captured site HTML, the HiperDex tRPC contract, extracted 0.8 sources, reference implementations (git-ignored) |
| `docs/API-0.9-PORTING.md` | The 0.9 API mapping used by all ports |

## What changed on each site (why the 0.8 versions broke)

**HiperDex** was relaunched as a client-rendered React SPA backed by tRPC; the HTML no longer contains any
catalogue data. The extension now calls `GET /api/trpc/<procedure>?input={"json":...}` with the site's
build-time `x-cfg-auth` header (superjson framing, payload at `result.data.json`). Procedures used:
`series.bySlugWithGenres`, `series.chapters`, `reader.chapterPages` (image URL = `webpUrl`), `search.query`,
`search.genres`, `recommendations.trending`, `recommendations.latestChapters`. Reverse-engineering evidence is
in `.recon/API-CONTRACT.md`; the API key is re-scraped from the site bundle and retried once on 401.

**MadaraDex** is still WordPress but with a heavily customised child theme (`madaradex-reader`): title pages
moved to `/title/<slug>/`, cards are `article.mdxr-card`, metadata lives in `data-detail-*`/`data-term-group`
attributes, the chapter list is server-paginated behind
`GET /title/<slug>/ajax/chapters/?mdxr_chapter_page=N`, and the index/search use `mdxr_*` query parameters.
Chapter page images are exposed in `data-mdx-protected-src` (the site hides `src` behind its Turnstile
image-protection plugin) — see the caveat below.

**WebtoonXYZ** is still a standard WordPress Madara install, so the 0.8 logic is preserved almost verbatim:
numeric post ids, `/read/<slug>/` paths, `POST /read/<slug>/ajax/chapters` (with a server-rendered fallback),
`div.page-break` images from whitespace-padded `data-src`, and `madara_load_more` home sections.

Mangahub and McReader were already 0.9 and are unchanged in this round.

## Verification

```bash
npm run tsc
npm run bundle
node tools/verify/run-verify.mjs --final
```

The suite builds a stubbed `Application` in a Node VM, loads each built bundle, and routes requests to
fixture routers:

- captured live/archived HTML for MadaraDex (home, detail, chapter, index, search, chapter-AJAX pages) and
  WebtoonXYZ (home, detail, chapter, search, genre);
- a tRPC fixture router for HiperDex implementing the contract's procedures, framing (batch and non-batch);
- mocks for the 0.8 Madara admin-ajax endpoints and for the MadaraDex CDN image probe, plus a ManhwaToon fixture
  (home rails, title page, `/ajax/chapters/`, chapter page, live-search JSON, Referer-gated CDN).
  ManhwaClub is covered separately by `tools/verify/manhwaclub-tests.mjs` and `fixtures-manhwaclub.mjs` (title,
  AJAX chapters, reader, four discover shelves, filters/paging, and the fallback/Cloudflare error paths).

It asserts the 0.9 object graph, field mappings, newest-first chapters with real dates, absolute non-empty
image URLs, discover pagination, advanced search round-trips, cookie storage and Cloudflare mapping.

**Limitation:** the development machine's DNS is unreliable, so these are not live
end-to-end tests. Ground truth is the sites' own current HTML (captured via archive/reader proxies) and, for
HiperDex, its own client bundle. Live drift is the residual risk.

## ManhwaToon: a new source the app can read (1.0.0, 2026-12-13)

MadaraDex's reader now requires an interactive Cloudflare Turnstile on every chapter grant — a real browser gets
`turnstileRequired: true` as well — and Paperback 0.9 can only run an offscreen web view that returns cookies.
No extension-side work can satisfy it, so the catalogue was re-homed. `www.manhwatoon.com` is a Madara-Ember
child theme with the reader left open, and it carries the same adult titles (verified through the site's own
`wp-manga-search-manga` action: *New Town Massage*, *Love and Risk*, *Wireless Onahole*).

What the port has to know, all measured on the live site:

- Chapter URLs are site-defined slugs (`/manhwa/<slug>/chapter12/`, sometimes `<slug>-chapter-8`), so chapter ids
  are the slugs and `getChapters` reads them from the chapter list rather than inventing `chapter-<n>`.
- The chapter list is `POST https://www.manhwatoon.com/manhwa/<slug>/ajax/chapters/` with an empty form body;
  `/wp-admin/admin-ajax.php?action=manga_get_chapters` answers 400 on this theme and `/ajax/chapters/` without the
  slug answers 404.
- Page images are plain Madara markup: `img.wp-manga-chapter-img` with the real URL in `data-src` and no `src`.
- `cdn.manhwatoon.com` answers 403 to a bare request and 200 to one carrying a `manhwatoon.com` `Referer`; an
  unknown path can come back as 200 HTML, so the interceptor pins the Referer and accepts only image responses.
- Search is only the live-search action `POST /wp-admin/admin-ajax.php` with `action=wp-manga-search-manga&title=…`;
  the theme renders no results into `/?s=`.
- Home has an `#ember-popular` rail, an `#ember-new` rail and a bottom Recently Updated rail whose cards carry
  chapter links; those become featured, simple and chapter-updates discover sections.

The extension declares CHAPTER/SEARCH/DISCOVER only — no Cloudflare intents, no settings form, no web view —
because nothing on the read path needs them.

## ToonTop: the recommended MadaraDex fallback (1.0.0, 2026-12-24)

MadaraDex's reader cannot pass its interactive Turnstile, so the catalogue was first re-homed to ManhwaToon
(2026-12-13). ToonTop (https://toontop.io) is now the recommended replacement: its live JSON API returns the
same adult titles — the title search for "new town" returns *New Town Massage*, which resolves to 40 chapters
and 18 page images — and every read path was exercised against the live site with the built bundle.

What the port has to know, all measured on the live site on 2026-12-24:

- The site is Next.js. `/home` embeds `"buildId":"…"`, and data lives at `/_next/data/<buildId>/<path>.json`
  (`latest.json`, `search.json?q=&page=`, `genres/<slug>.json?sort=&page=`, title and chapter routes). A stale
  build id answers 404 and is refreshed from `/home` once.
- Bare title/chapter slugs answer `pageProps.__N_REDIRECT` to `/titles/<hsid>-<slug>` (titles) and
  `/titles/<hsid>-<slug>/<chapterHsid>-<slug>` (chapters); the extension follows the redirect in the same build.
- Title props carry `initialManga` + `mangaHsid` but only a truncated chapter list; the full list is
  `GET https://api.toontop.io/titles/<mangaHsid>/chapters` (`data.chapters[]`). Chapter ids are the `chapter-<n>`
  slugs (the hsid-prefixed URL segment 404s as a page route), and `number` on the feed is a running index, so
  `chapNum` is read from the chapter name first and the slug second. Newest first, `sortingIndex = total - index`.
- Chapter page props carry `initialChapter.pages[].url` (or `images[]`); page images live on `tb.ttfiles.site`,
  covers on `rx.toontop.io`. Both CDNs answer 403 to a bare request and 200 `image/webp` only with
  `Referer: https://toontop.io/`, which the interceptor pins on every request together with the app User-Agent.
- Home rails come from `api.toontop.io/titles/home?sections=hero,trending,popular,rising,top_update` in
  snake_case (`is_adult`, `stats.chapters_count`, `bookmarks_count`), while listing rows are camelCase
  (`isAdult`, `stats.dayViews`, `updatedAt`). Top Today / Top Week / Top Month / Top Rated / Most Bookmarked are
  ranked locally from six pages of `latest.json` plus those rails (10-minute pool cache), because no listing
  endpoint sorts by views or bookmarks.
- Search by title uses `search.json` (paged, cannot be combined with a genre); an empty title browses
  `latest.json` or `genres/<slug>.json` with the `latest` / `popular` / `views` / `rating` sort option. The
  advanced form is a single-select genre picker over the 71 genres embedded in `latest.json`.
- The extension declares CHAPTER/SEARCH/DISCOVER and CLOUDFLARE_BYPASS_PROVIDING. No challenge was seen live;
  a `cf-mitigated: challenge` reply (or a 403/503 challenge page) raises `CloudflareError`, and
  `cloudflareBypassCompleted` stores returned cookies. It ships no settings row or web view.

`src/ToonTop/` is adapted from kitty-extensions-0.9 `src/ToonTop` (Copyright © 2026 kittycatgit,
GPL-3.0-or-later, commit 24b0cd7a) and each file keeps that SPDX/copyright notice. Offline coverage lives in
`tools/verify/toontop-tests.mjs` + `fixtures-toontop.mjs` and is wired into `tools/verify/run-verify.mjs`.

## ManhwaClub: the second adult-catalogue backup (1.0.0, 2026-12-25)

ManhwaClub was added as a new extension after the Similarweb audience comparison put manhwaclub.net second
behind the legacy toonily.me domain (which redirects to the already-supported ToonTop). It is a stock
WordPress Madara site with an adult catalogue, including New Town Massage, Love and Risk, Wireless Onahole and
Secret Class. It uses site slugs rather than WordPress post ids, so media and library entries are stable and
simple. There was no fitting source in this repository to adapt, and the inkdex Madara base was not imported;
`src/ManhwaClub/` is an original, self-contained port.

- The title page has details, genres and an embedded-chapter fallback, but normally no chapter list;
  `getChapters` sends an empty POST to `/manga/<slug>/ajax/chapters`. An empty reply, or a non-Cloudflare AJAX
  failure, can fall back to the embedded list. That fallback is accepted only when it yields rows; otherwise
  the original AJAX error is rethrown, so an outage never looks like an empty series. A Cloudflare challenge
  is rethrown immediately and never triggers the fallback. Cloudflare detection needs `cf-mitigated: challenge`
  or challenge markers on a 403/429/503 page; an ordinary 500/503 is a plain HTTP error.
  Chapter rows are deduplicated and sorted newest first, with stable order for ties such as raw releases.
- Chapter routes are `/manga/<slug>/<chapterId>/`; page images are read from `div.reading-content img` and
  `img.wp-manga-chapter-img`, preferring lazy `data-src` attributes over placeholder `src`, trimming, resolving
  relative URLs and dropping duplicates. A chapter page with no usable image errors with its URL.
- Discover: Popular (Most Viewed), Trending, Latest Updates (chapter-update cards) and New Releases, each with
  page tokens and a completed marker when the site has no next page. Search: title, genre and status
  multi-selects, plus Best Match, Most Viewed, Trending and Newest sorting; paging preserves every filter.
  The advanced form loads its checkboxes from the site's own form and caches them, showing loading/error states.
- Every request pins the manhwaclub.net Referer and app User-Agent, replacing case variants so no duplicate
  headers remain, and sends an image Accept value for image URLs or an HTML Accept value otherwise. The
  source declares `CLOUDFLARE_BYPASS_PROVIDING` and stores clearance cookies the app returns through
  `cloudflareBypassCompleted`; initial advanced-search selections are filtered to options the site actually
  offers. No challenge was observed live, so it ships no settings row or web view of its own. The original
  512px icon identifies the source; no third-party code or artwork was used. Live pages were captured through
  a reader proxy on 2026-12-25 because the development machine's DNS blocks the site, so on-device live
  validation is still unconfirmed. Offline coverage lives in `tools/verify/manhwaclub-tests.mjs` (64
  checks) and is wired into `tools/verify/run-verify.mjs`, `repo-tests.mjs`
  and `runtime-compat-tests.mjs`.

## MadaraDex chapter-image caveat

`cdn.madaradex.org` only serves chapter images after the site's image-protection JS completes a Cloudflare
Turnstile check and stores an `mdx_ready` cookie (the flow is reproduced in `.recon/live/image-protection.js`).
The extension returns the `data-mdx-protected-src` URLs, always sends the chapter page as `Referer`, and, once
a grant has been stored, sets `mdx_ready` on the CDN request itself. Since 3.4.0 `getChapterDetails` probes the
first image and, on a CDN 403, solves the site's own check in a web view (`src/MadaraDex/imageAuth.ts`, see the
3.4.0 note below); the bypass prompt and its settings row remain as the manual fallback when the web view cannot
solve it. Metadata, chapter lists, search and home are unaffected and fully tested.

## Known residual risks

- No live API/page validation was possible for the three sites (ISP block); the HiperDex tRPC contract is
  derived from the site's own client bundle.
- The HiperDex API key is embedded in the site bundle; if the site rotates it and changes the extraction
  pattern, the extension reports an informative 401 instead of self-healing.
- WebtoonXYZ's POST endpoints (chapter AJAX, `madara_load_more`) are exercised from fixtures and both paths
  have server-rendered fallbacks, but they could not be called live today.

## 3.3.1 hotfix (2026-11-28)

MadaraDex home shelves failed to paginate in the app with `Can't find variable: URLSearchParams`: the index/search URL
builders used `URLSearchParams`, which the Paperback JavaScript runtime does not provide (it worked in the Node test
harness, which did). `listingUrl()`/`searchUrl()` now build query strings with `encodeURIComponent`; the harness no
longer injects `URLSearchParams` so this class of bug fails in tests. MadaraDex 3.3.0 -> 3.3.1.

## 3.3.2 ratings (2026-11-30)

Source ratings are shown wherever the site publishes them. Discover/search card subtitles read the site's own
rating markup (HiperDex tRPC `score`, MadaraDex `span.mdxr-card-rating`, WebtoonXYZ `div.meta-item.rating`,
McReader `span.status`/`span.score`), and every detail page carries `MangaInfo.rating` plus a visible `Rating`
row in `additionalInfo` (McReader reads `div.rating-star > strong`; the schema.org meta value on that page is a
static placeholder and is ignored). Mangahub publishes no rating data, so it is unchanged (3.2.1). HiperDex
3.3.1 -> 3.3.2, MadaraDex 3.3.2 -> 3.3.3, WebtoonXYZ 3.3.0 -> 3.3.1, McReader 2.1.1 -> 2.1.2.

## 3.3.3 rating scale + McReader browse (2026-11-30)

The app renders `MangaInfo.rating` as a fraction of 1, so the 0-5 values from the previous build showed up as
400%+ on the detail page. Every source now converts the site's 0-5 score with `toUnitRating()` (divide by 5,
clamp to 0..1, drop 0/NaN); the `Rating` row in `additionalInfo` still shows the site scale. Card subtitles are
plain strings and are unchanged (e.g. "Chapter 325 - 4.4/5").

McReader (mcreader.net) redesigned its browse page, which broke "View more": the grid is now rendered by the
site's own JS from `GET /browse-comics/data/?page=N&sort=<sort>[&q=<query>][&include_genres=<name>]`. The
extension reads that JSON (`results_html` parsed with Cheerio; `page`/`num_pages` drive paging - the JSON's
`pagination_html` leaks raw Django tags and is ignored). Discover View-more maps `most_viewed` ->
`popular_all_time`, `new` -> `recently_added`, `updated` -> `latest`; title search uses `&q=` and genre search
`&include_genres=`, so both now page past page 1. The home `/jumbo/manga` sliders keep their legacy markup.

Search paging was re-checked against the live sites: MadaraDex honours WordPress `paged` (its `?s=` page links
the `/all/?mdxr_index=1&q=...&mdxr_page=N` index as soon as a query has more than one page), HiperDex pages by
`offset`/`totalHits`, Mangahub by GraphQL `offset`, WebtoonXYZ by its `.nav-links` next link. The Node harness
now covers page 2 for HiperDex, MadaraDex and WebtoonXYZ too (233 checks).

HiperDex 3.3.2 -> 3.3.3, MadaraDex 3.3.3 -> 3.3.4, WebtoonXYZ 3.3.1 -> 3.3.2, McReader 2.1.2 -> 2.1.3.

## 3.3.4 consistent McReader discover (2026-12-01)

McReader's "Latest Updated" section mixed two subtitle formats: the first page came from the legacy
`/jumbo/manga` list and showed "Added 12 hours..." while View-more pages came from the JSON grid and showed
the star rating ("3.9/5"). The two lists also repeated the same comics, because the legacy home list and
`/browse-comics/data/?sort=latest` return the same recency order. Discover now loads page 1 from the JSON
endpoint for every section, so all cards use the same rating label on every page and paging follows the
site's own order; the legacy home parsers stay only for the old markup. McReader 2.1.3 -> 2.1.4.

## 3.3.5 chapter-image CDN headers (2026-12-02)

Two chapter images failed in the app for header reasons, not parser reasons. HiperDex's image CDN
(`cloud-*.r2d2storage.com`) returns its Cloudflare 403 page to any request without a `hiperdex.com` `Referer`
and serves the image as soon as one is present, so `HiperDexInterceptor` now forces
`Referer: https://hiperdex.com/` on image requests (its `hasHeader()` also treats an empty header value as
absent, which is how an empty `Referer` slipped through). MadaraDex's CDN needs both the chapter `Referer` and
the `mdx_ready` cookie that the site's Turnstile image-protection plugin issues; `MadaraDexInterceptor` now
always sends the referer for `cdn.madaradex.org` and adds the stored cookie (read from the extension's
`CookieStorageInterceptor`) to the image request, merging it with any existing `Cookie` header. A CDN 403 now
surfaces as `CloudflareError` from both `interceptResponse` and the first-page probe, so the app offers its
bypass web view instead of showing a broken image; finishing Turnstile there remains a manual step.

The harness mocks both CDNs (image bytes for HiperDex, a 200 image and a Cloudflare 403 for MadaraDex) and
asserts the forced referers, the propagated `mdx_ready` cookie and the mapped `CloudflareError` (238 checks).
HiperDex 3.3.3 -> 3.3.4, MadaraDex 3.3.4 -> 3.3.5.
## 3.3.6 duplicate headers + bypass help (2026-12-02)

The forced `Referer` did not reach the CDNs intact: the app can pass a header whose name differs only in case
(`Referer` vs `referer`) or carries an empty value, and setting the lowercase key left the old one in place, so
two `Referer` headers went over the wire and the CDN still answered 403. Both interceptors now set headers
through a `setHeader()` that removes every case variant first; this covers `Referer`, the merged `Cookie`,
`User-Agent` and `Accept`, and the harness asserts exactly one referer key per request.

The bypass errors now say where the app's cloud button actually is: on the Discover tab, top-right corner.
HiperDex challenges recover from there; for MadaraDex the web view must open the chapter page and tap "Load
chapter" so the site's own JS runs Turnstile and sets `mdx_ready`, which the extension then forwards to
`cdn.madaradex.org`. That verification is per session and cannot be automated by the extension.

HiperDex 3.3.4 -> 3.3.5, MadaraDex 3.3.5 -> 3.3.6.

## 3.3.7 Cloudflare bypass settings row (2026-12-02)

0.9 removed the 0.8 Discover-tab cloud button, so the "press the cloud icon" recovery text had no matching
control. Both sources now declare `SETTINGS_FORM_PROVIDING` and expose a settings form with a `WebViewRow`
("Open HiperDex / MadaraDex to pass the check"): the app opens the site in its own web view, the user finishes
the check, and the cookies the web view collected are stored in the extension's `CookieStorageInterceptor`,
which is also what the request interceptors read. MadaraDex re-opens the last chapter page the user read so
"Load chapter" is right there, and the stored `mdx_ready` grant is forwarded to `cdn.madaradex.org` as before.
The Cloudflare error messages now name that settings row instead of the missing cloud icon.

The harness opens both settings forms, runs the web-view completion handler with a cookie and asserts the next
request carries it (240 checks). HiperDex 3.3.5 -> 3.3.6, MadaraDex 3.3.6 -> 3.3.7.
## 3.3.8 per-chapter image check (2026-12-03)

The site grants chapter images per chapter, but `assertChapterImagesAccessible` returned early whenever any
`mdx_ready` cookie was stored, so opening a new chapter skipped the probe and the reader failed with the raw
`Custom response serializer failed with error: CLOUDFLARE BYPASS ERROR ...` instead of offering the bypass web
view. The early return is gone: every `getChapterDetails` probes the first page and, when the CDN answers 403,
throws `CloudflareError` for that chapter page, which is the request the app turns into its bypass prompt. The
message now says why a stored grant is not enough ("the site grants images per chapter"). The stored cookie is
still forwarded to `cdn.madaradex.org`, so a chapter whose grant is still valid opens without any prompt.

The harness now opens a chapter with a stored grant and asserts the CDN probe still runs (241 checks).
MadaraDex 3.3.7 -> 3.3.8.

## 3.3.9 all five sources: settings row + bypass cookie jar (2026-12-03)

The settings row from 3.3.7 only existed for HiperDex and MadaraDex; Mangahub, McReader and WebtoonXYZ still
declared `CLOUDFLARE_BYPASS_PROVIDING` with no way to start a bypass on 0.9, and their errors still told the
user to press the 0.8 Discover-tab cloud icon. All three now declare `SETTINGS_FORM_PROVIDING` and expose the
same form: a label plus a `WebViewRow` ("Open Mangahub / McReader / WebtoonXYZ to pass the check") that opens the
site in the app's web view with the app user agent and site referer; completing it stores the collected cookies
through each source's `CookieStorageInterceptor`, and the recovery messages name that row instead of the icon.

Every source (all five) also gained a `BypassCookieJar`: a small name -> value copy of the bypass cookies in
application state, fed by the web view's completion handler and by `Set-Cookie` on every response, merged into
outgoing requests by the request interceptors. 0.9's cookie store only hands back cookies whose expiry it can
parse, and a clearance that disappears that way is indistinguishable from a fresh challenge, so the user was
asked to pass a check that had already passed. The jar skips and deletes expired or emptied cookies, and the
MadaraDex CDN request still sends only its `mdx_ready` grant. The approach mirrors the per-source session jar
the rest of the 0.9 ecosystem (kitty-extensions) uses for the same failure.

The harness now opens all five settings forms, runs the completion handler with a cookie, asserts the next
request carries it, deletes the cookie store entry and asserts the jar still applies it (244 checks).
HiperDex 3.3.6 -> 3.3.7, MadaraDex 3.3.8 -> 3.3.9, Mangahub 3.2.1 -> 3.2.2, McReader 2.1.4 -> 2.1.5,
WebtoonXYZ 3.3.2 -> 3.3.3.

## 3.4.0 MadaraDex: image unlock inside the extension (2026-12-05)

On device the app's own bypass web view never completed MadaraDex's image check: the app log shows its injected
script failing on every page with `SyntaxError: Return statements are only valid inside functions` and no
`mdx_ready` grant came back, so every chapter ended in the "MADARADEX IMAGE CHECK" prompt even after the check
had been "passed". The extension now performs the site's authorization flow itself, mirroring what
keiyoushi/extensions does on Android:

1. `getChapterDetails` keeps the chapter document and probes the first page; it acts only when
   `cdn.madaradex.org` answers 403.
2. `src/MadaraDex/imageAuth.ts` reads the plugin config from the page (`mdxImageProtection`: `refreshUrl`,
   `siteKey`, `action`) and the first `data-mdx-chapter-claim`, then POSTs `action=mdx_image_auth_refresh` with an
   empty Turnstile token, which answers `{success:false, data:{verificationRequired:true, challenge}}`.
3. It renders the site's Turnstile widget (same sitekey, `action` and `cData=challenge`) inside
   `Application.executeInWebView` with the chapter page as origin and base URL; the page POSTs the token back with
   `credentials:'include'`, so the grant's `Set-Cookie` lands in the web view cookie store. The returned cookies
   are copied into both the jar and the app cookie store.
4. The CDN is probed again; only if it is still blocked does the user get the bypass prompt, with the settings row
   as the manual fallback.

Two details matter. The inject is the bare expression `document.title` because a top-level `return` is exactly
what the app's web view chokes on; the page reports `mdx:ok` / `mdx:fail:<detail>` there, and it holds the load
event with a hidden iframe on an unroutable host that it removes when done, so the app reads the cookies after the
solve instead of before it. And `URLSearchParams` does not exist in the app's JSContext, so every form body is
encoded by hand (the harness' runtime-compatibility check fails on it).

Every stage logs `MadaraDex image auth: ...` so a failing device run can be traced from the app log. New harness
checks cover both paths: a chapter whose fixture images live under `mdx-gated/` (403 until `mdx_ready` 6.4242424242
is sent) is unlocked end-to-end, and a failing web view still raises the bypass prompt naming the settings row
(246 checks). MadaraDex 3.3.9 -> 3.4.0.

## 2.2.0 McReader: the site's filters, sorting and Safe Mode (2026-12-05)

The Inkdex `0.9/stable` **Mgeko** port reaches the same `/browse-comics/data/` endpoint this source already
used, but uses more of what that endpoint accepts. Its behaviour was ported here (the source names differ: the
site is served as mgeko.cc, the repository calls it McReader):

- Discover is now the site's own four shelves: **Popular All Time** (`featured`, `sort=popular_all_time`),
  **Top Rated** (`prominentCarousel`, `sort=rating`), **Latest Updates** (`simpleCarousel`, `sort=latest`) and a
  **Genres** grid built from the browse page. Paging still walks `page` while `page < num_pages`.
- `getSortingOptions()` exposes the site's nine sort values (Top Rated, Latest, Recently Added, Popular
  Daily/Weekly/Monthly/All Time, Title A-Z/Z-A); the chosen option is now sent as `sort` (it used to be ignored).
- The advanced search form is built from the page: genre chips (`button.chip[data-group='include_genres']`,
  spaces become underscores) as a multi-select, plus the `select#bf-status` and `select#bf-type` option lists.
  Metadata carries `{genres, status, type}`; `include_genres` is comma-joined, so several genres widen a search.
- **Safe Mode** is a `ToggleRow` in the settings form (state `McReader:safeMode`, on by default) and every browse
  call sends `safe_mode=1|0`, the same flag the site's own filter uses.

Filter options are cached in application state for a day, and a Cloudflare challenge during the scrape still
surfaces as the bypass prompt. Harness: 258 checks (up from 253), including the genre grid, the query
parameters, the sorting list and both Safe Mode states. McReader 2.1.5 -> 2.2.0.

## 3.4.0 WebtoonXYZ: solve the challenge inside the extension (2026-12-05)

The app-side bypass sheet has never worked on this build: on every page it opens, its own injected script throws
`SyntaxError: Return statements are only valid inside functions` (WKWebView `WKJavaScriptExceptionLineNumber=1`),
so no `cf_clearance` ever comes back and the same 403 is served again. The two public 0.9 ecosystems do not offer
a workaround either: all 39 kitty-extensions sources and the Inkdex `0.9/stable` bundles rely on
`CloudflareError` alone, and none contains Cloudflare code in a web view (`executeInWebView` appears only for
reader-token discovery and chapter-page scraping).

So WebtoonXYZ now attempts the solve itself before it raises the prompt:

1. `fetchPage()` in `src/WebtoonXYZ/network.ts` flags a page as challenged when the status is 403/503 or when
   the document is a Cloudflare interstitial served with 200 (`<title>just a moment`, `challenge-platform`,
   `attention required`), and calls the solver registered by `initialise()`.
2. `src/WebtoonXYZ/bypassWebView.ts` builds a tiny bootstrap document at the challenged URL's origin whose script
   navigates to that URL, so the site's real challenge runs in a normal top-level page with the extension's
   cookies as `storage.cookies`. The inject reports `document.title` plus the body text, so the solve knows
   whether a clearance arrived (the same top-level `return` form used by the Inkdex bundles also works here).
3. The returned cookies go into the bypass jar and the cookie store, the original request is replayed once, and
   only a replay that is still challenged raises `CloudflareError` (the Settings row stays the manual fallback).
   Every stage logs `WebtoonXYZ bypass: ...` for the device log.

Harness: 260 checks (up from 258). One runtime answers every request with the challenge page and supplies
`executeInWebView`; the checks assert the web view opens the challenged URL with `loadImages: false`, that the
clearance it returns is sent on the replay, and that the page then parses. The older 403-only run still asserts
`cloudflareError` reaches the app when the solve yields nothing. WebtoonXYZ 3.3.3 -> 3.4.0.


## 3.4.1 WebtoonXYZ: the bypass row is now a button (2026-12-12)

The 3.4.0 form used a `WebViewRow`, i.e. the app's own bypass sheet. A device log taken 2026-12-11 while the
extension was being used shows that sheet is the crash: right after `Initialised WebtoonXYZ` the app logs
`Error Domain=WKErrorDomain Code=4 "A JavaScript exception occurred" ... SyntaxError: Return statements are only
valid inside functions. ... WKJavaScriptExceptionSourceURL=https://www.webtoon.xyz/` and stops. That SourceURL is
exactly the row's `request.url`, and no HTTP request to the site is logged, so the app's injected script breaks
before the page is even useful. The same exception appears for `hiperdex.com` and `madaradex.org` pages in earlier
logs; it is app-side, not extension-side, and the 0.9 app is closed source (GitHub `Paperback-iOS/app` only has the
0.8 branches and an issue tracker), so it cannot be fixed there.

The row is therefore a `ButtonRow` ("Pass the check now") that calls the extension's own
`Application.executeInWebView` through `solveCloudflareChallenge()` from `src/WebtoonXYZ/bypassWebView.ts`. The
extension controls the inject there, so the crash cannot happen, and the settings section reports how many bypass
cookies are held. Automatic solving during requests is unchanged. The other four sources keep their
`WebViewRow`: the crash only happens when that sheet is opened, and their content is fetched over HTTP once the
cookies are held, so the row is still the place to complete a challenge by hand. For WebtoonXYZ the sheet was the
only working entry point, so it had to move into the extension.

Harness: 260 checks. The WebtoonXYZ settings check now finds the `buttonRow`, stubs `executeInWebView`, presses the
row through its `SelectorRegistry` selector, asserts the site root opens with `loadImages: false`, then asserts the
returned `cf_clearance` reaches later requests and survives the app cookie store being cleared. WebtoonXYZ
3.4.0 -> 3.4.1.

## 3.4.2 all five sources: the bypass entry is our own web view (2026-12-12)

The WebtoonXYZ button (3.4.1) proved that `Application.executeInWebView` works on device even though the app's own
bypass sheet throws `SyntaxError: Return statements are only valid inside functions` before it can return cookies.
Every source now uses the same entry point: a **Pass the check now** `ButtonRow` in
**Settings > Extensions > <name> > Cloudflare bypass**, which calls `solveCloudflareChallenge()` in
`src/<name>/bypassWebView.ts`, seeds the web view with the cookies the extension already holds
(`bypassSeedCookies()`), stores what comes back in the bypass jar and the cookie store, and logs
`<name> bypass: ...` with the page title and the cookie count. The `WebViewRow` (and with it the app's broken
inject) is gone from all five forms; `cloudflareBypassCompleted()` stays implemented because the app still calls it
if a sheet is opened from elsewhere.

MadaraDex keeps its chapter-page behaviour: the button opens the last chapter read (or the site root) because the
site's image check only runs there. McReader keeps its Safe Mode toggle in the same form as the button.

Harness: 260 checks. Each settings test now finds the `buttonRow`, stubs `executeInWebView`, presses the row
through its `SelectorRegistry` selector, asserts the site root opens with `loadImages: false`, and asserts the
returned cookie reaches later requests (MadaraDex: the CDN). Versions: HiperDex 3.3.7 -> 3.3.8, MadaraDex 3.4.0 ->
3.4.1, Mangahub 3.2.2 -> 3.2.3, McReader 2.2.0 -> 2.2.1, WebtoonXYZ 3.4.1 (unchanged).

## 3.4.2 MadaraDex: the signed reader, page keys and AES-GCM (2026-12-13)

The December 2026 site change removed `data-mdx-protected-src` and the `mdx_ready` cookie: chapter pages now carry
`mdxImageProtection` with `scheme`, `imagePrefix` and a signed-reader config, pages have no `src`, and the CDN answers
only through `/mdx-reader-cipher/v1/<path>?mdx_asset=<revision>.<ticket>`. `getChapterDetails` still prefers legacy
`<img src>` when a page has one, so older chapters keep working.

Otherwise `src/MadaraDex/readerAccess.ts` runs the protocol:

1. `authorizeChapter` generates a P-256 key (WebCrypto; the app VM has no `Buffer`/`URLSearchParams`, so the file
   carries its own hex/base64/DER helpers) and POSTs `reader_step=challenge` with the chapter claim and the
   base64url DER public key.
2. When the server asks for Turnstile, `turnstileToken` opens the chapter origin in `Application.executeInWebView`,
   renders the widget with the submitted `cData` and reads the token from `document.title`
   (`mdx-token:<token>`) — a top-level `return` is a SyntaxError on device.
3. The grant POST signs `reader-document-challenge-v1|<origin>|<claim>|<challenge>`; the answer carries the page
   paths, the cipher revision/tickets and the server time. Grants live in Application state
   (`MadaraDex:readerGrants`, max 6), and the private key is persisted with them so a recreated JS context can
   still decrypt.
4. Every page request is rewritten by the interceptor to the cipher URL and signed per request:
   `reader-cipher-key-v1|<grant>|<timestamp>.<nonce>.<ticket>` in `X-MDX-Reader-Proof`, plus the grant, asset and
   revision headers. Site cookies are stripped from those requests on purpose.
5. The response body is the image key (base64); `decryptReaderPage` splits `iv(12)` and AES-256-GCM-decrypts the
   image bytes, which the app then renders.

Logs: `MadaraDex reader: authorized N page(s) for <url> (expires in Ns)`, `MadaraDex reader: turnstile finished as
"<title>"`. A failed grant surfaces the Cloudflare prompt (`MADARADEX READER: ...`) rather than an empty page.

Fixture/tests: `tools/verify/madaradex-mock.mjs` now builds a reader-style chapter (claim, no `src`), verifies the
DER signature with Node `crypto`, and serves a page key + AES-GCM cipher body; the harness checks the signed URL list,
the challenge/grant exchange, the Turnstile web view (`inject: "document.title"`), decryption to the 34-byte RIFF
image, the absence of `mdx_ready`/`cf_clearance` on cipher requests, a failing Turnstile message, and the CDN 403 ->
`CloudflareError` path. Harness: 260 checks. Version: MadaraDex 3.4.1 -> 3.4.2.

## 3.4.3 MadaraDex: serialized reader authorization and refusal diagnostics (2026-12-13)

On device every reader exchange stopped at `MadaraDex reader: challenge answered HTTP 403`. The app asks for
several chapters at once, and the endpoint refuses a concurrent second challenge for the same reader, so
authorization is now serialized through a promise queue — one chapter at a time, like the reference client.

The refusal path is also diagnosable from the log now: `postAccess` keeps the content type and body, and a refusal
logs `MadaraDex reader: challenge answered HTTP <status> (<content-type>[, Cloudflare challenge]): <body>` (240
chars). The config is logged once per chapter (`scheme`, `action`, `refresh`, `prefix`). A refused challenge or
grant waits 1.5 s and retries once with `manual_verification=1` before failing. Version: MadaraDex 3.4.2 -> 3.4.3.

## 3.4.4 MadaraDex: the reader exchange runs from the site's origin (2026-12-13)

The 3.4.3 device log answered the question: the 403 is not Cloudflare and not the plugin — it is openresty's own
`403 Forbidden` HTML page, i.e. the origin refuses the POST when it comes from the app's HTTP client. The endpoint
accepts the same form from a browser.

`authorizeChapter` therefore keeps the signed exchange but gains a fallback transport: when the direct POST is
refused, the identical form (same claim, public key, step and signature) is posted from a page on the chapter's
origin with `fetch(..., {credentials: "include", mode: "same-origin"})` inside
`Application.executeInWebView`. A hidden iframe pointing at an unroutable host holds the page's load event until the
fetch settles, and `inject` returns the recorded `{status, contentType, body}` as JSON, so no top-level `return` is
needed. Both steps (challenge and grant) then use that transport for the rest of the chapter.

Logs: `the origin refused the HTTP client, retrying through the app web view`, `the web view exchange was accepted`,
and the same `challenge answered HTTP ...` lines for the fallback. Version: MadaraDex 3.4.3 -> 3.4.4.

## 3.4.7 MadaraDex: the exchange now looks exactly like the site's own reader (2026-12-13)

The site ships its reader client at `wp-content/plugins/madaradex-core/assets/image-protection.js`; reading it
settled the open questions:

- The endpoint in `mdxImageProtection.refreshUrl` is correct, and the request is a plain
  `application/x-www-form-urlencoded;charset=UTF-8` POST with **no** `X-Requested-With`, no custom accept and
  `mode: 'same-origin'`. Our extra headers were a bot signal, so they are gone on both transports.
- The challenge step answers **HTTP 202** (the grant answers 200). Ours required 200, so a successful challenge
  would have been read as a refusal. Any 2xx is accepted now.
- Cloudflare refuses the POST whenever the request does not belong to a cleared session. The exchange web view now
  receives the cookies the bypass stored (`storage.cookies`), so it loads the chapter inside the same session
  instead of in an empty one.
- A refused exchange now also reports what a plain GET of the same chapter returns from inside that web view
  (`chapter GET 200 text/html`), which separates "the endpoint is wrong" from "only the POST is refused".

Version: MadaraDex 3.4.6 -> 3.4.7 (262 checks).

## 3.4.5 MadaraDex: the web-view exchange reports a finished answer (2026-12-13)

The 3.4.4 device log showed the fallback starting and then reading nothing:
`challenge (web view) answered HTTP 0 (no content-type): empty body`. The page posted with an async `fetch` and
the app read `inject` when the document finished loading, which is before the fetch settled, so
`window.__mdxAccess` was still unset and the inject expression returned `null`.

The page no longer posts anything. `inject` now runs the exchange itself as a **synchronous XHR** — the web view's
JavaScript thread blocks until the origin answers, so the string `inject` returns already holds
`{status, contentType, body}`. The hidden-iframe load hold and the 20 s timeout are gone, so the fallback also lost
its two moving parts. Harness: a new check refuses every direct POST with the origin's `403 openresty` page and
asserts the challenge and the grant both travel through the web view's XHR (261 checks). Version: MadaraDex 3.4.4 -> 3.4.5.

## 3.4.6 all five sources: an inject has to return its value (2026-12-13)

The 3.4.5 device log showed the web view path running and still reading nothing — this time with no error line at all:
`challenge (web view) answered HTTP 0 (no content-type): empty body`. The bypass row told the same story:
`MadaraDex bypass: cf_clearance captured; title=\"\"; 4 cookie(s)` — the cookies came back, the title did not.

The app runs `inject` as a **function body**, not as an expression: a bare expression is evaluated and its value
thrown away, so `executeInWebView` resolved with nothing. (The kitty/Inkdex sources that read data this way all write
`return window.__allMangaResult__`, which is only legal inside a function body.) Every inject in this repository now
starts with `return`, so the browser-check solvers finally report the page title and the reader reads its exchange.

The reader keeps a second channel: the injected script also copies its answer into chunked `mdx_answer_<n>` cookies
(3000 encoded characters each, `max-age=120`), and `postAccessViaWebView` falls back to reassembling them when the
injected value comes back empty. The log says which channel answered:
`web view answered HTTP 200 through inject` or `through cookie chunks`, and
`the web view returned nothing (inject ..., N cookie(s))` when both are empty.

Harness: the Turnstile check now expects `return document.title`, every captured inject must start with `return `,
and a new check drops the injected value and answers from cookie chunks alone (262 checks).
Versions: HiperDex 3.3.8 -> 3.3.9, MadaraDex 3.4.5 -> 3.4.6, Mangahub 3.2.3 -> 3.2.4, McReader 2.2.1 -> 2.2.2,
WebtoonXYZ 3.4.1 -> 3.4.2.
## 3.4.13 MadaraDex: the Turnstile widget runs the way Cloudflare expects (2026-12-13)

The 3.4.11/3.4.12 device log showed the exchange itself working — **the 403 is gone**: the challenge was
answered with 202, the grant was attempted, and the only failure left was

    MadaraDex reader: turnstile finished after 4040ms as "mdx-fail:needs-interaction:executing:3611ms:holds=1"

A real-browser capture of the same site says `turnstileRequired: true` for ordinary pages too (the challenge
POST is `202 {"success":true,"data":{"challenge":"...","turnstileRequired":true}}`, 312-byte body, no
`cf_clearance` cookie needed), so a Turnstile token is mandatory and the widget has to be passed rather than
bypassed. Two things in our page pushed it onto the visible-tap path:

- we rendered with `execution: 'execute'` and then called `turnstile.execute()`; a programmatic start makes
  Cloudflare serve only the interactive checkbox. The widget now renders and starts by itself, like the
  reference client (keiyoushi's `TurnstileHelper`, which shows an overlay only when a tap is truly required).
- we handed the page the app's `getDefaultUserAgent()`, so the browser Turnstile saw did not match the WebKit
  engine actually running it (the reference helper's rule: "the claimed browser matches the engine"). The
  Turnstile web view now keeps the engine's own user agent and reports it in the log as `web view UA: ...`;
  the signed requests still use the app's UA.

The log line is now `MadaraDex reader: turnstile finished after <ms>ms as "<title>" (web view UA: <ua>)`. If it
still ends with `needs-interaction`, the site demands a real tap, which an offscreen web view cannot give — that
is the one case the extension cannot solve on its own. Version: MadaraDex 3.4.12 -> 3.4.13.

## 3.4.14 MadaraDex: the Turnstile answer is JSON, not two lines (2026-12-13)

The first 3.4.13 device log caught a bug in our own page rather than in the site: every Turnstile attempt
ended with

    MadaraDex reader: turnstile web view failed after 2456ms: Error Domain=WKErrorDomain Code=4
    "A JavaScript exception occurred" ... SyntaxError: Unexpected EOF

`Unexpected EOF` is an unterminated string literal, and the culprit was the inject itself. It was written as
`return document.title + '\n' + navigator.userAgent` — a real newline inside the single-quoted JavaScript
literal, so the injected script ended mid-string. (The bypass page uses `'\\n'`, which is why the same idea
works there.)

The page now reports `return JSON.stringify({ title: document.title, ua: navigator.userAgent })` and the
extension parses it, with the plain-string answer still accepted for older shapes. The harness asserts that the
inject contains no raw newline. Version: MadaraDex 3.4.13 -> 3.4.14.

## MadaraDex scheme 8 reader (2026-12-25)

The live site moved to reader scheme 8 with same-origin delivery: the reader config now uses
`/mdx-reader-access/`, the same-origin `/mdx-reader-image/` prefix and action `mdx_reader_document`. The challenge
answer is HTTP 202 with a 32-hex challenge; Turnstile is rendered with `execution: 'execute'` and started with
`window.turnstile.execute()`. The grant must match the site's four-part token, have a 10–300 second lifetime, and
carry a complete `pages` manifest plus either a valid cipher revision/ticket set or a direct-image fallback.

For cached delivery the app GETs `/mdx-reader-cipher/v1/<path>?mdx_asset=<revision>.<ticket>`, then POSTs the page
image URL for the raw key after the encrypted body arrives. The cached GET carries no proof header. The key POST
uses `reader-cipher-key-v1` and sends the grant, proof, asset and revision headers; the direct-image GET uses
`reader-image-v1`. The key response needs `X-MDX-Cipher-Key: 1` and the body response needs `X-MDX-Cipher-Image: 1` with
`application/octet-stream`. After AES-GCM decryption the first plaintext byte selects the image media type and is
removed. A 404/405 cache miss, bad key header or invalid cipher body falls back to a signed direct GET using the
`reader-image-v1` proof and the `X-MDX-Image-Scheme` response header. Same-origin reader requests keep the site's
cookies; a 429 on either cache delivery or a page-key POST is surfaced as rate limiting rather than bypassed.
Version: MadaraDex 3.4.14 -> 3.4.15.

## 3.4.3 WebtoonXYZ: the clearance now survives the app's web-view bridge (2026-12-25)

The WebtoonXYZ device log showed `WebtoonXYZ bypass: web view failed: [object NSError]` on every
attempt, and the app's own bypass sheet at `https://www.webtoon.xyz/` still threw the old
`SyntaxError: Return statements are only valid inside functions`. The app sheet is app-side and
known since 3.4.1; the NSError is ours. Two causes:

- **Session cookies had no Date expiry.** `executeInWebView` validates
  `storage.cookies[n].expires` (and `created`) as `Date`, but a cookie-store session cookie has
  `expires: undefined`, so the bridge rejected the call before any page loaded. On the 0.9 app
  this reads `Expected value of type Date, found undefined instead` for
  `storage.cookies.expires` (the same failure as karrot0/KakarotExtension#70). Cookies handed
  to the web view now get far-future Date expires/created (existing Dates are kept) through
  `toWebViewCookies` in `src/WebtoonXYZ/bypassWebView.ts`.
- **cf_clearance is bound to the UA that earned it.** The app's WKWebView runs with its own
  macOS Safari UA (seen in the MadaraDex log), not the iPad UA `Application.getDefaultUserAgent()`
  returns. Native requests using the latter would be challenged again even with a valid
  clearance. The extension now probes `navigator.userAgent` once in a bare web view with no
  cookies (the Kakarot ZipComic / Inkdex PR #213 approach), hands that UA to the challenge
  page, and uses it for every native request. If the probe fails it logs
  `WebtoonXYZ bypass: web view user agent unavailable: ...` and falls back to the app default.

Also: `errorMessage` now prints the name/code/message of NSError-shaped objects instead of
`[object Object]` (previously `[object NSError]`); the expiry checks in `storeBypassCookies` and
`cloudflareBypassCompleted` only skip real expired Dates, so a null/undefined expiry is a session
cookie rather than a crash; and the CloudflareError prompt names the current "Pass the check now"
button. Version: WebtoonXYZ 3.4.2 -> 3.4.3. Harness: 387/387 non-final checks pass; the new
WebtoonXYZ assertions (UA probe, per-request UA, Date fields on seeded cookies, repeated presses)
fail on the old 3.4.2 bundle. The 10 `--final` failures are the pre-existing missing root copies
of ManhwaToon, ToonTop and NovelBuddy, unrelated to this change.
