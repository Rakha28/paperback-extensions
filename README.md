# Paperback 0.9 extensions

Native [Paperback](https://paperback.moe) **0.9** extensions (TypeScript, `@paperback/types` 1.0.0-alpha.95),
maintained by **Rakha28**. This repository carries the TypeScript sources for nine sources; the installable
repository is built by CI and served from the `gh-pages` branch.

## Install in the Paperback app

Repository URL:

```
https://rakha28.github.io/paperback-extensions
```

In Paperback, open the sources/extensions screen and add that repository URL (or open the URL above in a
browser and tap **Add Repository to Paperback**).

Deep link:

```
paperback://addRepo?displayName=Paperback%20Extensions%20(0.9)&url=https%3A%2F%2Frakha28.github.io%2Fpaperback-extensions
```

Then install any of the nine sources from the repository.

The repository root is served from the `gh-pages` branch (built bundles: `versioning.json`, `index.html`,
`<Extension>/index.js`, `<Extension>/info.json`, `<Extension>/static/`).

## Sources

| Extension | Site | Version | Notes |
| --- | --- | --- | --- |
| **HiperDex** | https://hiperdex.com (also served on hiperdex.tv) | 3.3.9 | New client-rendered tRPC SPA; accepts 0.8-era chapter ids |
| **MadaraDex** | https://madaradex.org | 3.4.22 | Custom `madaradex-reader` theme; scheme 8 signed reader with automatic Turnstile solving through a self-hosted ProofOfBot solver (hosted API and app web view as fallbacks). **ToonTop** is still the alternative |
| **ToonTop** | https://toontop.io | 1.0.0 | **Recommended MadaraDex fallback.** Next.js data routes + JSON API: full chapter feed, home rails, local Top Today/Week/Month/Rated/Bookmarked rankings, genre search and 71 genres; page images on a Referer-gated CDN |
| **ManhwaToon** | https://www.manhwatoon.com | 1.0.0 | Madara-Ember theme, no challenge on the reader; slug-scoped chapter lists, plain `data-src` page images behind a Referer-gated CDN (kept as a second fallback)
| **ManhwaClub** | https://manhwaclub.net | 1.0.0 | Adult WordPress Madara catalogue; AJAX chapter list, slug-scoped chapters, lazy page images, four discover shelves and paged title/genre/status search. Strongest backup to ToonTop from the audience comparison |
| **WebtoonXYZ** | https://www.webtoon.xyz | 3.4.2 | Standard WordPress Madara theme; Cloudflare check passed from Settings in the extension's own web view |
| **Mangahub** | https://mangahub.io | 3.2.4 | GraphQL + `enc:v1` AES-GCM chapter decryption |
| **McReader** | https://mcreader.net | 2.2.2 | Cheerio scraping; JSON `/browse-comics/data/` grid, site filters and sorting options |
| **NovelBuddy** | https://novelbuddy.me | 1.0.0 | Novel reader: JSON API, completed titles, search and advanced filters, sanitized XHTML chapter bodies |

All nine provide chapter lists (newest first), chapter content, search and discover sections. The five
Cloudflare-protected ones (HiperDex, MadaraDex, WebtoonXYZ, Mangahub and McReader) also provide a bypass: 403/503 raises
`CloudflareError`, and every source exposes a Cloudflare bypass section under
**Settings > Extensions > <name>** with a **Pass the check now** button. The button runs the site in the extension's
own `Application.executeInWebView` (`src/<name>/bypassWebView.ts`), keeps the cookies it returns, and reports how
many are held. The app's own `WebViewRow` is not used: on device the script the app injects into that sheet throws
(`SyntaxError: Return statements are only valid inside functions`), so it never returned a clearance. Each source
also keeps its own copy of the bypass cookies in application state, so requests still carry the clearance when the
app's cookie store drops it. WebtoonXYZ additionally solves the challenge automatically: on a 403/503 or an
interstitial served with 200 it runs the page in the web view, stores the `cf_clearance` it gets back, replays the
request once, and only raises the prompt when that fails. **ToonTop** and **ManhwaClub** also declare the Cloudflare bypass intent and
keep bypass cookies the app returns, but live probes met no challenge on either site, so they ship no settings row or
web view of their own; a `cf-mitigated: challenge` reply (or a 403/429/503 challenge page) still raises `CloudflareError`.

**HiperDex** — the site was relaunched as a client-rendered SPA with no server HTML; everything is read from
its own tRPC API (`GET /api/trpc/<procedure>` with the site's build-time `x-cfg-auth` key, superjson framing).
Discover sections: trending (day/week/month), recent updates, latest manga/manhwa/manhua, genres. Advanced
search: multi-select genres, type, status, content rating, year. The API key is re-scraped from the site bundle
and retried once if the site rotates it.

**MadaraDex** — the site moved to `/title/<slug>/` with the custom `mdxr_*` theme, so stock-Madara selectors no
longer work. Detail metadata comes from the theme's data attributes, the chapter list is server-paginated
(`/title/<slug>/ajax/chapters/?mdxr_chapter_page=N`), the index/search use `mdxr_*` query parameters, and home
has Hot Popular / New / Latest updates shelves.

**ToonTop** — the recommended alternative if the MadaraDex reader's Turnstile solvers are unavailable, and a maintained Paperback 0.9 source
in its own right. The site is a Next.js app: `/home` embeds a `buildId`, page data lives at
`/_next/data/<buildId>/<path>.json` (latest, search, genre listings, titles, chapters), and a stale build id is
refreshed once after a 404. Bare title/chapter slugs answer `pageProps.__N_REDIRECT` to the canonical
`/titles/<hsid>-<slug>` routes, which are followed. Discover has the API-driven home rails (Featured, Trending,
Popular, Rising, Top Updates), locally ranked Top Today / Top Week / Top Month / Top Rated / Most Bookmarked rails,
paged Latest Updates and a 71-entry Genres rail; search is the paged `search.json` route plus a single-genre picker
with four sorting options. The page props embed a truncated chapter list, so the full list is read from
`api.toontop.io/titles/<mangaHsid>/chapters`; chapter ids are the `chapter-<n>` slugs, numbers are read from the
chapter names (the feed's `number` is a running index), and chapters are returned newest first with
`sortingIndex` `total..1`. Chapter pages come from the title props' `pages[].url` (or `images[]` when present).
Live-checked 2026-12-24: *New Town Massage* resolves to 40 chapters and 18 page images, and both the page images
(`tb.ttfiles.site`) and covers (`rx.toontop.io`) load only with `Referer: https://toontop.io/`, which the
interceptor pins on every request. The port is adapted from
[kitty-extensions-0.9 `src/ToonTop`](https://github.com/kittycatgit/kitty-extensions-0.9/tree/main/src/ToonTop)
(Copyright © 2026 kittycatgit, GPL-3.0-or-later, commit `24b0cd7a`). Each TypeScript file in `src/ToonTop/` carries an SPDX licence identifier and copyright notice, and `src/ToonTop/LICENSE` is the upstream GPL-3.0 text; the bundled `static/icon.png` is upstream's icon under the same licence. The rest of this repository is unchanged and carries no new licence.

**ManhwaToon** — a Madara-Ember child theme with the reader left open: the chapter list is
`POST /manhwa/<slug>/ajax/chapters/`, chapter pages carry plain `wp-manga-chapter-img` markup with the real URL in
`data-src`, and search is the theme's own live-search action (`wp-manga-search-manga`). The image CDN answers 403
unless the request carries a `manhwatoon.com` `Referer`, which the interceptor always sends. Home is parsed into
Popular (featured), New Releases and Recently Updated (chapter updates) shelves. It holds the adult catalogue,
including *New Town Massage*, *Love and Risk* and *Wireless Onahole*, and is kept as a second fallback behind
**ToonTop**.

**ManhwaClub** — the strongest backup to ToonTop on the adult catalogue: an independent Similarweb audience
comparison ranked manhwaclub.net second behind the redirecting legacy toonily.me domain (now ToonTop), and live
(proxy) page checks found *New Town Massage*, *Love and Risk*, *Wireless Onahole* and *Secret Class* there.
It is a standard WordPress Madara site, so this is an original source using its own markup: details and genre
links come from the title page, chapters from an empty `POST /manga/<slug>/ajax/chapters`, chapters use `/manga/<slug>/<chapterId>/`, and
reader images are read from `div.reading-content` with `data-src` preferred over placeholder `src` values.
An empty response or a non-Cloudflare AJAX failure can fall back to server-rendered title-page chapters, but
the fallback is only used when it yields rows: if the live-shaped chapterless page comes back instead, the
original AJAX error is rethrown rather than presenting an empty series.
Discover has Popular, Trending, Latest Updates and New Releases shelves; search supports a title, multi-select
genres/statuses and Best Match, Most Viewed, Trending or Newest sorting. It sees no Cloudflare challenge in
testing but declares `CLOUDFLARE_BYPASS_PROVIDING` and stores clearance cookies returned by the app's bypass
flow. A `cf-mitigated: challenge` reply, or a 403/429/503 page with challenge markers, raises `CloudflareError`;
an ordinary 500/503 is reported as a plain HTTP error instead of being blamed on Cloudflare. The interceptor
pins the site `Referer` and app User-Agent, replacing header names case-insensitively, sends an image Accept
header for image URLs, and calls no API outside manhwaclub.net.
The icon is original artwork; the source carries no upstream licence.

**WebtoonXYZ** — still a standard WordPress Madara install: numeric post ids, `/read/<slug>/` paths, the
`/read/<slug>/ajax/chapters` chapter list (with a server-rendered fallback), `div.page-break` page images and
`madara_load_more` home sections.

**Mangahub** — GraphQL lists/search/details, chapters newest first, `enc:v1` AES-GCM chapter decryption via
`@noble/ciphers` with the `mhub_access` key refresh flow, and a bundled placeholder cover for titles the site
has no image for (the 0.9 app rejects an empty `imageUrl`).

**McReader** — cheerio scraping of mcreader.net (currently redirecting to mgeko.cc), page resolution, and the
site's own browse API: Popular All Time / Top Rated / Latest Updates shelves, a Genres grid, nine sorting
options, and advanced search with multi-genre, status and type filters. A Safe Mode toggle in the settings form
sends the site's `safe_mode` flag (on by default, matching the site).

**NovelBuddy** — a novel reader on novelbuddy.me's JSON API (`api.novelbuddy.me`), separate from the manga
sources. Titles use `contentType: novel`, and each chapter is returned as a complete, sanitized XHTML
document (`type: html`). Discover has Trending Today, Popular This Week, Trending Chapters and a 45-genre
Browse Genres shelf. Search offers sort options plus an advanced form with included/excluded genres, status,
origin, author and minimum/maximum chapter count; `best_match` is omitted because the API wants no sort
parameter for it. At research time the API reported 10,000+ completed titles (its catalogue total is
capped). NovelBuddy is not Cloudflare-protected and needs no web-view bypass.

## Migrating an old (0.8-era) library

Entries saved by the old Madara-template extensions used different extension ids (numeric
WordPress post ids for MadaraDex, legacy chapter-id shapes for HiperDex), so a restored backup can
show titles that fail to load. Both 0.9 extensions now also accept those legacy ids directly, and
`tools/migrate/` contains a verified backup migration CLI (`migrate-pas-backup.mjs` +
`verify-backup.mjs`) that rewrites a `.pas5` backup to the canonical 0.9 ids. See
`docs/MIGRATION-0.8-TO-0.9-LIBRARY.md` and `tools/migrate/README.md`.

## Build locally

```bash
npm ci
npm run tsc
npm run bundle
```

The toolchain scans `src/<Name>/` (each folder needs `pbconfig.ts` and `main.ts`) and writes the installable
repository to `bundles/`:

```
bundles/
  versioning.json
  index.html
  HiperDex/   (index.js, info.json, static/icon.png)
  MadaraDex/  (index.js, info.json, static/icon.png)
  ManhwaToon/ (index.js, info.json, static/icon.png)
  ManhwaClub/ (index.js, info.json, static/icon.png)
  ToonTop/    (index.js, info.json, static/icon.png)
  WebtoonXYZ/ (index.js, info.json, static/icon.png)
  Mangahub/   (index.js, info.json, static/icon.png, static/placeholder.png)
  McReader/   (index.js, info.json, static/icon.png)
  NovelBuddy/ (index.js, info.json, static/icon.png)
```

## Publishing

Every push to `main` runs GitHub Actions (see `.github/workflows/publish.yml`): it installs dependencies,
typechecks, rebuilds the bundles and force-pushes `bundles/` to the `gh-pages` branch, which is what GitHub
Pages serves. No manual deploy step is needed.

The extension version in each `pbconfig.ts` is bumped for every published change so the app offers the update
after the repository is refreshed.

## Notes and caveats

- **Cloudflare.** The five Cloudflare-protected sources (HiperDex, MadaraDex, WebtoonXYZ, Mangahub and McReader) use the extension's own web-view clearance. If a request returns 403/503 the extension
  raises `CloudflareError`, and the clearance is normally obtained from the source's settings section.
  WebtoonXYZ also solves the challenge in its own web view first (see above) and only falls back to that prompt.
  A clearance is bound by Cloudflare to the User-Agent string and client IP that solved it, so it stops working
  after an app restart, an IP change, or a couple of days; pass the check again when that happens.
- **MadaraDex chapter images.** Reading on MadaraDex uses the site's signed reader and a Cloudflare Turnstile
  challenge. The extension first asks the self-hosted ProofOfBot browserless solver at
  `https://31-59-109-113.sslip.io/solve` (bearer-token protected; `cf-solve` runs in a V8 isolate on the VPS and
  uses its own connection, so no browser or proxy is needed). If the endpoint is unreachable it falls back to the
  free hosted ProofOfBot API in a real browser, rotating fresh public HTTP proxies, and then to executing the
  widget in the app web view. The self-hosted service files live in `tools/turnstile-solver/`.
- **MadaraDex signed reader.** Since December 2026 the site serves chapter pages with `data-mdx-reader-*`
  markup and no usable `<img src>`; the old `mdx_ready` cookie flow is gone. `getChapterDetails` therefore
  exchanges a signed grant (`src/MadaraDex/readerAccess.ts`): it reads the reader config and chapter claim from the
  page, signs the document challenge with a fresh P-256 key, obtains a Turnstile token (self-hosted solver first,
  free hosted API and app web view as fallbacks), validates the grant lifetime and page manifest, then stores the per-chapter grant. The
  challenge cookie is carried explicitly through the grant, and on the web-view path the cookies returned by the
  exchange are persisted and seeded into later stages. Under
  scheme 8 each cached page (`/mdx-reader-cipher/v1/...?mdx_asset=...`) is a same-origin GET; after its encrypted
  body arrives, a signed POST to the image URL returns the 32-byte key. The proof header is used on that POST and
  on the direct-image GET, not the cached GET. The extension checks the cipher response
  headers, decrypts AES-GCM and strips the media-type byte. If cached delivery is unavailable it falls back to a
  signed direct image GET; HTTP 429 rate limits are surfaced without adding fallback traffic. The Settings button
  stays as the manual fallback; metadata, chapter lists, search and home never depend on this.
- **ToonTop CDN and build id.** `rx.toontop.io` covers and `tb.ttfiles.site` chapter pages answer 403 to a
  bare request and 200 (`image/webp`) only with `Referer: https://toontop.io/`; the interceptor pins that Referer
  and the app User-Agent on every request, image requests included. The Next.js build id changes on every deploy;
  when a cached id starts answering 404 the extension re-reads `/home` once and retries the data route. There is
  no settings form: a challenge raises `CloudflareError` and cookies returned through `cloudflareBypassCompleted`
  are kept in the extension's cookie storage.
- **ManhwaToon CDN.** `cdn.manhwatoon.com` rejects requests without a `manhwatoon.com` `Referer` (403),
  and an unknown path can come back as a 200 HTML "Page Not Found"; the interceptor pins the Referer on every
  request.
- **ManhwaClub chapter requests.** The title page hides its chapter list when the AJAX endpoint is on, so
  `getChapters` POSTs to `/manga/<slug>/ajax/chapters` and tries embedded title-page chapters only when the
  reply is empty or the AJAX request failed without a Cloudflare challenge. The fallback is accepted only if
  it yields rows; otherwise the original AJAX error is rethrown. A challenge (`cf-mitigated: challenge`, or
  challenge markers on a 403/429/503 page) raises `CloudflareError` at once, while an ordinary 500/503 is
  reported as a plain HTTP failure. The development machine's DNS blocked manhwaclub.net directly, so the fixtures
  come from live pages fetched through a reader proxy on 2026-12-25; a direct on-device live read has not been
  confirmed.
- **HiperDex domain.** The site serves the same app on `hiperdex.com` and `hiperdex.tv` today; the extension
  uses `hiperdex.com`. Change `DOMAIN` in `src/HiperDex/models.ts` if the canonical host changes.
- **Live-site validation.** The development machine's DNS is unreliable, so MadaraDex and ManhwaToon were
  checked against their live pages over DoH-pinned requests; the other ports were verified against each site's own
  current HTML (captured via archive/reader proxies) and, for HiperDex, its own client bundle. **ToonTop** was
  checked live on 2026-12-24: its built bundle was loaded in the verifier VM with requests routed through real
  HTTP — home rails, rankings, Latest Updates paging, the 71-genre rail, title search, genre search, the advanced
  genre form, *New Town Massage* (40 chapters) and its 18 chapter pages, a second title with 108 chapters, and the
  Referer-gated page image and cover (both 200 `image/webp`) all resolved. The offline fixture suite keeps that
  flow deterministic; live drift remains the main residual risk.

## Author

**Rakha28** — https://github.com/Rakha28
