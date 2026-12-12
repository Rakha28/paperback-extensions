# Paperback 0.9 extensions

Native [Paperback](https://paperback.moe) **0.9** extensions (TypeScript, `@paperback/types` 1.0.0-alpha.95),
maintained by **Rakha28**. This repository carries the TypeScript sources of five sources; the installable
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

Then install any of the five sources from the repository.

The repository root is served from the `gh-pages` branch (built bundles: `versioning.json`, `index.html`,
`<Extension>/index.js`, `<Extension>/info.json`, `<Extension>/static/`).

## Sources

| Extension | Site | Version | Notes |
| --- | --- | --- | --- |
| **HiperDex** | https://hiperdex.com (also served on hiperdex.tv) | 3.3.7 | New client-rendered tRPC SPA; accepts 0.8-era chapter ids |
| **MadaraDex** | https://madaradex.org | 3.4.0 | Custom `madaradex-reader` Madara theme; solves the site's Turnstile image check in a web view |
| **WebtoonXYZ** | https://www.webtoon.xyz | 3.4.1 | Standard WordPress Madara theme; Cloudflare check passed from Settings in the extension's own web view |
| **Mangahub** | https://mangahub.io | 3.2.2 | GraphQL + `enc:v1` AES-GCM chapter decryption |
| **McReader** | https://mcreader.net | 2.2.0 | Cheerio scraping; JSON `/browse-comics/data/` grid, site filters and sorting options |

All five provide chapter lists (newest first), chapter pages, search, discover sections, and a Cloudflare
bypass: 403/503 raises `CloudflareError`, and every source exposes a Cloudflare bypass section under
**Settings > Extensions > <name>**. HiperDex, MadaraDex, Mangahub and McReader open the site in the app's own web
view there ("Open <name> to pass the check"); WebtoonXYZ uses a **Pass the check now** button instead, because the
app's web view injects a script that throws on device (`SyntaxError: Return statements are only valid inside
functions`) and never returns cookies. Each source also keeps its own copy of the bypass cookies in application
state, so requests still carry the clearance when the app's cookie store drops it. WebtoonXYZ additionally solves
the challenge automatically (`src/WebtoonXYZ/bypassWebView.ts`): on a 403/503 or an interstitial served with 200 it
runs the page in `Application.executeInWebView` with its own inject, stores the `cf_clearance` it gets back, replays
the request once, and only raises the prompt when that fails.

**HiperDex** — the site was relaunched as a client-rendered SPA with no server HTML; everything is read from
its own tRPC API (`GET /api/trpc/<procedure>` with the site's build-time `x-cfg-auth` key, superjson framing).
Discover sections: trending (day/week/month), recent updates, latest manga/manhwa/manhua, genres. Advanced
search: multi-select genres, type, status, content rating, year. The API key is re-scraped from the site bundle
and retried once if the site rotates it.

**MadaraDex** — the site moved to `/title/<slug>/` with the custom `mdxr_*` theme, so stock-Madara selectors no
longer work. Detail metadata comes from the theme's data attributes, the chapter list is server-paginated
(`/title/<slug>/ajax/chapters/?mdxr_chapter_page=N`), the index/search use `mdxr_*` query parameters, and home
has Hot Popular / New / Latest updates shelves.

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
  WebtoonXYZ/ (index.js, info.json, static/icon.png)
  Mangahub/   (index.js, info.json, static/icon.png, static/placeholder.png)
  McReader/   (index.js, info.json, static/icon.png)
```

## Publishing

Every push to `main` runs GitHub Actions (see `.github/workflows/publish.yml`): it installs dependencies,
typechecks, rebuilds the bundles and force-pushes `bundles/` to the `gh-pages` branch, which is what GitHub
Pages serves. No manual deploy step is needed.

The extension version in each `pbconfig.ts` is bumped for every published change so the app offers the update
after the repository is refreshed.

## Notes and caveats

- **Cloudflare.** All three 2026 sites are Cloudflare-protected. If a request returns 403/503 the extension
  raises `CloudflareError`, and the clearance is normally obtained from the source's settings section.
  WebtoonXYZ also solves the challenge in its own web view first (see above) and only falls back to that prompt.
  A clearance is bound by Cloudflare to the User-Agent string and client IP that solved it, so it stops working
  after an app restart, an IP change, or a couple of days; pass the check again when that happens.
- **MadaraDex chapter images.** `cdn.madaradex.org` is guarded by the site's own Turnstile image-protection
  plugin: chapter pages expose the real URLs in `data-mdx-protected-src`, but the site only serves them once its
  JS completes a Turnstile check and sets a per-chapter `mdx_ready` cookie. `getChapterDetails` probes the first
  page and, on 403, runs that flow itself (`src/MadaraDex/imageAuth.ts`): it reads the plugin config and chapter
  claim from the page, asks the server for a challenge, renders the site's Turnstile widget in the app web view
  (origin = the chapter page) and stores the grant that comes back. The Settings row stays as the manual fallback
  if the web view cannot solve it. Metadata, chapter lists, search and home never depend on this.
- **HiperDex domain.** The site serves the same app on `hiperdex.com` and `hiperdex.tv` today; the extension
  uses `hiperdex.com`. Change `DOMAIN` in `src/HiperDex/models.ts` if the canonical host changes.
- **Live-site validation.** The development machine cannot reach the sites (ISP block), so the ports were
  verified against each site's own current HTML (captured via archive/reader proxies) and, for HiperDex, its
  own client bundle. Live drift remains the main residual risk.

## Author

**Rakha28** — https://github.com/Rakha28
