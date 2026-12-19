# Paperback 0.9 extensions

Native [Paperback](https://paperback.moe) **0.9** extensions (TypeScript, `@paperback/types` 1.0.0-alpha.95),
maintained by **Rakha28**. This repository carries the TypeScript sources for seven sources; the installable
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

Then install any of the seven sources from the repository.

The repository root is served from the `gh-pages` branch (built bundles: `versioning.json`, `index.html`,
`<Extension>/index.js`, `<Extension>/info.json`, `<Extension>/static/`).

## Sources

| Extension | Site | Version | Notes |
| --- | --- | --- | --- |
| **HiperDex** | https://hiperdex.com (also served on hiperdex.tv) | 3.3.9 | New client-rendered tRPC SPA; accepts 0.8-era chapter ids |
| **MadaraDex** | https://madaradex.org | 3.4.14 | Custom `madaradex-reader` Madara theme; signs the site's reader protocol, but the site now demands an interactive Cloudflare Turnstile on every chapter grant the app cannot pass — read the same titles on **ManhwaToon** |
| **ManhwaToon** | https://www.manhwatoon.com | 1.0.0 | Madara-Ember theme, no challenge on the reader; slug-scoped chapter lists, plain `data-src` page images behind a Referer-gated CDN |
| **WebtoonXYZ** | https://www.webtoon.xyz | 3.4.2 | Standard WordPress Madara theme; Cloudflare check passed from Settings in the extension's own web view |
| **Mangahub** | https://mangahub.io | 3.2.4 | GraphQL + `enc:v1` AES-GCM chapter decryption |
| **McReader** | https://mcreader.net | 2.2.2 | Cheerio scraping; JSON `/browse-comics/data/` grid, site filters and sorting options |
| **NovelBuddy** | https://novelbuddy.me | 1.0.0 | Novel reader: JSON API, completed titles, search and advanced filters, sanitized XHTML chapter bodies |

All seven provide chapter lists (newest first), chapter content, search and discover sections. The five
Cloudflare-protected ones also provide a bypass: 403/503 raises `CloudflareError`, and every source exposes a Cloudflare bypass section under
**Settings > Extensions > <name>** with a **Pass the check now** button. The button runs the site in the extension's
own `Application.executeInWebView` (`src/<name>/bypassWebView.ts`), keeps the cookies it returns, and reports how
many are held. The app's own `WebViewRow` is not used: on device the script the app injects into that sheet throws
(`SyntaxError: Return statements are only valid inside functions`), so it never returned a clearance. Each source
also keeps its own copy of the bypass cookies in application state, so requests still carry the clearance when the
app's cookie store drops it. WebtoonXYZ additionally solves the challenge automatically: on a 403/503 or an
interstitial served with 200 it runs the page in the web view, stores the `cf_clearance` it gets back, replays the
request once, and only raises the prompt when that fails.

**HiperDex** — the site was relaunched as a client-rendered SPA with no server HTML; everything is read from
its own tRPC API (`GET /api/trpc/<procedure>` with the site's build-time `x-cfg-auth` key, superjson framing).
Discover sections: trending (day/week/month), recent updates, latest manga/manhwa/manhua, genres. Advanced
search: multi-select genres, type, status, content rating, year. The API key is re-scraped from the site bundle
and retried once if the site rotates it.

**MadaraDex** — the site moved to `/title/<slug>/` with the custom `mdxr_*` theme, so stock-Madara selectors no
longer work. Detail metadata comes from the theme's data attributes, the chapter list is server-paginated
(`/title/<slug>/ajax/chapters/?mdxr_chapter_page=N`), the index/search use `mdxr_*` query parameters, and home
has Hot Popular / New / Latest updates shelves.

**ManhwaToon** — a Madara-Ember child theme with the reader left open: the chapter list is
`POST /manhwa/<slug>/ajax/chapters/`, chapter pages carry plain `wp-manga-chapter-img` markup with the real URL in
`data-src`, and search is the theme's own live-search action (`wp-manga-search-manga`). The image CDN answers 403
unless the request carries a `manhwatoon.com` `Referer`, which the interceptor always sends. Home is parsed into
Popular (featured), New Releases and Recently Updated (chapter updates) shelves. It holds the adult catalogue the
MadaraDex reader can no longer open, including *New Town Massage*, *Love and Risk* and *Wireless Onahole*.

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
- **MadaraDex chapter images.** Reading on MadaraDex needs an interactive Cloudflare Turnstile (the site asks
  for it on every signed chapter grant, and a browser gets it too), which Paperback 0.9 has no way to show: its web
  view is offscreen and returns cookies only. The extension still lists, searches and opens title metadata; use
  **ManhwaToon** for the same adult titles. Details of the signed reader follow.
- **MadaraDex signed reader.** Since December 2026 the site serves chapter pages with `data-mdx-reader-*`
  markup and no usable `<img src>`; the old `mdx_ready` cookie flow is gone. `getChapterDetails` therefore
  exchanges a signed grant (`src/MadaraDex/readerAccess.ts`): it reads the reader config and chapter claim from the
  page, signs the document challenge with a fresh P-256 key, renders the site's Turnstile widget in the app web view
  to mint the token, then stores the per-chapter grant. Each page is fetched from
  `/mdx-reader-cipher/v1/...` with an `X-MDX-Reader-Proof` header signed over the page path and asset, after
  which the returned key decrypts the AES-GCM payload. Image requests carry only those signed headers, never the
  site session. The Settings button stays as the manual fallback; metadata, chapter lists, search and home never
  depend on this.
- **ManhwaToon CDN.** `cdn.manhwatoon.com` rejects requests without a `manhwatoon.com` `Referer` (403),
  and an unknown path can come back as a 200 HTML "Page Not Found"; the interceptor pins the Referer on every
  request.
- **HiperDex domain.** The site serves the same app on `hiperdex.com` and `hiperdex.tv` today; the extension
  uses `hiperdex.com`. Change `DOMAIN` in `src/HiperDex/models.ts` if the canonical host changes.
- **Live-site validation.** The development machine's DNS is unreliable, so MadaraDex and ManhwaToon were
  checked against their live pages over DoH-pinned requests; the other ports were verified against each site's own
  current HTML (captured via archive/reader proxies) and, for HiperDex, its own client bundle. Live drift remains
  the main residual risk.

## Author

**Rakha28** — https://github.com/Rakha28
