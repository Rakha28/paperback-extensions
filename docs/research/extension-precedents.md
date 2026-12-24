# Extension precedents: maintained adult-manhwa sources

**Audit date:** 2026-12-24 (Asia/Jakarta)  
**Author:** code-scout (task t2)  
**Scope:** research only. No extension source was changed.  
**Question:** what is the strongest *live* replacement for the MadaraDex catalogue now that its reader demands an interactive Cloudflare Turnstile, and what maintained code can we reuse?

## 1. Decision summary

**Selected candidate: ToonTop (`https://toontop.io`, formerly Toonily, Keiyoushi package `toonilyme`).**

- A live search of `https://api.toontop.io/titles/search` matched **52 of 53** MadaraDex fixture titles tested (section 4.1), including *Secret Class* (338 chapters), *New Town Massage*, *Wireless Onahole*, *Love and Risk*, *Sweet Ruin*, *Sticky Rangers*, *Deep City*, *In Her Place*, *Knot My Secret*, *True or False?*, *The Saintess's Petals Are Drenched* and *Someone Stop Her!*, plus normal/raw/uncensored variants of many entries.
- Its catalogue API is JSON. Chapters come from `/titles/<hsid>/chapters`; page URLs come from the Next.js page data of a chapter (`props.pageProps.initialChapter.images` or `.pages[].url`). No image decryption or interactive challenge was observed in the read path.
- `kittycatgit/kitty-extensions-0.9` already carries a complete Paperback **0.9** implementation at [`src/ToonTop/`](https://github.com/kittycatgit/kitty-extensions-0.9/tree/main/src/ToonTop), version `6.0.0`, last path commit `24b0cd7a5900508cb0b8f8acff0cc577e9c6472e` (2026-12-23T22:12:37Z).
- The one non-obvious hurdle is the **image CDN**: `tb.ttfiles.site` answers **403 text/html** to a bare request and **200 image/webp** with `Referer: https://toontop.io/`. The referer must be attached to image requests too, and the port should keep a retry/fallback path for CDN changes (section 4.4).

**Runner-up / easiest implementation: ManhwaOnline (`https://manhwaonline.org`).** Plain server-rendered HTML, no Cloudflare challenge or crypto seen, plain `<img src>` pages on a CDN that served images without a referer. It matched roughly **43 of 53** MadaraDex titles. `Nicartjay/PaperbackExt` already has a generated 0.9 `ManhwaOnline` source built on a shared `YiiMangaExtension` (section 5).

**Fallbacks if ToonTop changes:** ManhwaOnline, ManhwaHub.to (28/38 titles, stock Madara), ManhwaComics.com (7/38), ManhwaDen.com (4/38).

---

## 2. What this repo already covers

| Extension in repo | Site | Relationship to this audit |
| --- | --- | --- |
| MadaraDex | `madaradex.org` | The source being replaced. Its reader now requires interactive Turnstile on every chapter grant; metadata/search still work but reading does not. |
| ManhwaToon | `www.manhwatoon.com` | The current re-homing of the same catalogue in this repo (1.0.0). Same-operator Ember/Madara child theme, plain `data-src` pages behind a Referer-gated CDN. |
| HiperDex | `hiperdex.com` | Already covered; not part of this replacement. |
| WebtoonXYZ, Mangahub, McReader, NovelBuddy | — | Unrelated or general sources, already covered. |

`kittycatgit/kitty-extensions-0.9` and `Nicartjay/PaperbackExt` contain newer ManhwaToon hardening than this repo (section 7). That matters if ManhwaToon is kept as well as, or instead of, a new source.

---

## 3. Method and evidence limits

- **Live probes (2026-12-24):** HTTPS `GET`/`POST` with a desktop Chrome user-agent from this Windows host, using `curl` and Python's `urllib`; HTML was parsed with regex/JSON only (`__NEXT_DATA__`, links, forms, admin-ajax JSON). Probe scripts and raw responses lived under `/tmp/code-scout/` and are not part of the repo.
- **Source audit:** `keiyoushi/extensions-source` at `main` commit `80bf780bc2685b6fecbd197f5b0dcb22f8c3be1f` (2026-12-24T14:40:04+01:00), candidate Kotlin sources read directly; `keiyoushi/extensions` `repo` index (`index.json`, 1,744 extensions) for the published catalogue.
- **Paperback 0.9 community repos:** blobless shallow clones + per-path GitHub Atom feeds for last-commit dates (table in section 8).
- **MadaraDex title corpus:** titles taken from this repo's `tools/verify/fixtures/madaradex_home.html`, `madaradex_all.html`, `madaradex_search.html`, `madaradex_detail.html`; 53 distinct adult titles were used for the ToonTop/ManhwaOnline sweeps, 38 for the Madara sites' AJAX sweep.
- **Overlap numbers are search hits, not chapter-for-chapter equality.** A title can be present in raw/uncensored/alternate editions; a few search calls returned HTTP 500 under parallel load (ManhwaOnline) and are counted as *not matched*, not as absent.
- **Sites blocked from this host:** some candidates (Manhwa18.cc/.net/.today, Manhwa68.com, ManhwaClub.net, Toonily.com, ToonGod, OmegaScans, ManhwaRead.com, Pornhwa.me, ManhwaBuddy, ToonHey) failed TLS/connection or returned a challenge. They were not scored on catalogue overlap. This is a host/network limitation, not proof they are dead.

---

## 4. Selected candidate: ToonTop (`toontop.io`)

### 4.1 Identity, maintenance and catalogue overlap

| Item | Evidence |
| --- | --- |
| Public site | `https://toontop.io` (HTTP 200, title `ToonTop – Read Manga & Webtoons Online Free, Updated Daily`) |
| Upstream identity | Keiyoushi folder `src/en/toonilyme`; source class `ToonTop : MangaKSource()`; package `eu.kanade.tachiyomi.extension.en.toonilyme`; index entry `ToonTop | 1.6.16 | en | https://toontop.io | NSFW` |
| Keiyoushi last change | 2026-12-12T08:02:58Z — *Use genres and scanlators lists in extensions (#21940)* (`src/en/toonilyme`) |
| Paperback 0.9 reference | [`kittycatgit/kitty-extensions-0.9/src/ToonTop/`](https://github.com/kittycatgit/kitty-extensions-0.9/tree/main/src/ToonTop): `main.ts`, `models.ts`, `network.ts`, `forms.ts`, `pbconfig.ts`, `static/icon.png`; `pbconfig.ts` version `6.0.0`, `ContentRating.MATURE`, capabilities CHAPTER/SEARCH/DISCOVER/CLOUDFLARE_BYPASS |
| Reference commit | Path `src/ToonTop` last commit **`24b0cd7a5900508cb0b8f8acff0cc577e9c6472e`**, 2026-12-23T22:12:37Z, *“MangaK, ToonTop: follow titles to their new address and read the home rails from the API”*. This is also the repo HEAD (`2026-12-24T08:12:37+10:00`). |
| Earlier fixes worth reading | `7617ad8aceab686552b14114f27ecdbea9af6299` (2026-11-06, chapter numbers come from names, not the feed's `number`), `1482d56653e1c85e999802ecdfa2dd7a1f7da931` (2026-09-02, read the full chapter list instead of the embedded 50), `58d45faf68e1e4033d23a1e20e4a7c77a40f46f1` (2026-08-24, added) |
| Live search match | **52 / 53** MadaraDex titles returned by `GET https://api.toontop.io/titles/search?q=<title>&page=1&limit=20` on 2026-12-24. The only non-match was an edge-case title; variants of nearly every pornhwa title are present (normal, raw, uncensored). |
| Example counts | *Secret Class* `qr8GZg2P` 338 chapters; *New Town Massage* `oDb3ld20` 40; *MILF Hunting In Another World* `M2zA4GDA` 160; *Wireless Onahole* `r8GbEp2P` 135; *Love and Risk* `w80bPRDk` 23; *Sweet Ruin* `9YrAql8M` 22; *Sticky Rangers* `6YlaR9D7` 10; *Deep City* `g8jMRG2M` 9; *In Her Place* `KY5ellY9` 144; *Knot My Secret* `oDbZQED0` 57; *True or False?* `5Dy3Wo8O` 241 |

### 4.2 Live read-path contract (probed 2026-12-24)

| Purpose | Request | What comes back |
| --- | --- | --- |
| Search | `GET https://api.toontop.io/titles/search?q=<urlencoded>&page=1&limit=20` (Keiyoushi also sends `sort`, `genres`, `exclude`, `status`, `type`, `content_rating`, etc.) | JSON `{success:true,data:{items:[{id,url,name,slug,cover,status,rating,summary,is_adult,stats:{views,day_views,week_views,month_views,chapters_count,...},latest_chapters:[...]}],pagination:{...}}}`. `id` is the opaque title id (`qr8GZg2P`); `url` is `/titles/qr8GZg2P-secret-class`. |
| Title page (details) | `GET https://toontop.io/titles/<hsid>-<slug>` | HTML with `__NEXT_DATA__`; `props.pageProps.initialManga` holds `name`, `cover`, `summary`, `status`, `rating`, `genres[]`, `tags[]`, `authors[]`, `artists[]`, `altNames[{name,language}]`, `displayChapters/displayViews/displayUpdated`, `chapters` (truncated), `mangaHsid`. |
| Next.js data route | `GET https://toontop.io/_next/data/<buildId>/<path>.json[?query]`, `buildId` from `GET https://toontop.io/home` via `"buildId":"([^"]+)"` | `{pageProps: …}`. A stale build id returns 404 and must be resolved again. Page props can carry `__N_REDIRECT` (bare slug → `/titles/<hsid>-<slug>`), which the kitty source follows once. |
| Chapter feed | `GET https://api.toontop.io/titles/<hsid>/chapters` | JSON `{success:true,data:{chapters:[{id,url,name,slug,updated_at,number,views,...}]}}`. For *Secret Class*: **338** rows. The HTML title page only embeds a truncated subset (31 chapter links observed), so always use this feed for chapters. |
| Chapter page | `GET https://toontop.io/titles/<hsid>-<slug>/<chapterId>-chapter-<n>` (e.g. `/titles/qr8GZg2P-secret-class/oDbPaLQ8-chapter-325`) | HTTP 200, 64 KB, `__NEXT_DATA__` → `props.pageProps.initialChapter`. Page URLs are in `initialChapter.images: string[]`; if empty use `initialChapter.pages[].url`. Samples: chapter 325 = 39 pages, chapter 160 = 35, chapter 1 = 21. Kitty's data route is `_next/data/<buildId>/<mangaId>/<chapterId>.json` with `mangaId` = slug and `chapterId` = chapter slug. |
| Home rails | `GET https://api.toontop.io/titles/home?sections=hero,trending,popular,rising,top_update` | JSON `data.<feed>` arrays (`hero`, `trending`, `popular`, `rising`, `top_update`). |
| Discovery / genre | `_next/data/<buildId>/latest.json?page=N`, `genres/<genre>.json?sort=<sort>&page=N` (kitty), or API `titles/search` with `sort`/`genres` (Keiyoushi) | `items[]`, `pagination`. Keiyoushi sort values seen: `views_today`, `latest`; kitty exposes Latest / Popular / Most Viewed / Top Rated for genre listings only. |
| Genres | `_next/data/<buildId>/latest.json` → `pageProps.genres[]` (kitty) or `GET https://api.toontop.io/genres` (Keiyoushi) | `{id,name,slug}[]`. |

**Search/filter caveat from Keiyoushi `src/en/toonilyme/src/.../ToonTop.kt`:** a text query and a Tag filter sent together make ToonTop return an empty page. When text is present, drop the Tag filter (the text wins); a tag alone still filters. Kitty similarly notes title search cannot be combined with a genre (uses `search.json?q=&page=` when text is present, `genres/<slug>.json` otherwise).

### 4.3 Chapter-id and numbering details

- Use the chapter **slug** (`chapter-325`) or the final URL segment as the chapter id; it is unique within a title, but not globally unique, so keep the title's `hsid`/slug in the manga id or in state. Kitty's `mangaId` is the title slug; chapter pages are addressed with title path + chapter slug.
- Sort newest first using chapter numbers parsed from names; the feed's `number` is not the display chapter number (kitty commit `7617ad8…`, 2026-11-06: *“read chapter numbers off the names, the feed's number is a r…”*).
- Chapter dates are ISO in `updated_at`/`updatedAt` (kitty reads both spellings).
- Title ids (`hsid`) are opaque mixed-case alphanumerics; do not derive them from the slug. `/titles/<bare-slug>` redirects/marks the moved URL, so resolve via `url` or the `__N_REDIRECT` page prop.

### 4.4 Image CDN caveats (the main porting risk)

1. **Referer is mandatory.** Sample page image `https://tb.ttfiles.site/r/p/73da47e8/f6d699d6/9effd14f3e75.webp`: bare request with desktop Chrome UA → `403 text/html` (4,571 bytes CF/HTML error page); same request with `Referer: https://toontop.io/` → `200 image/webp` (166,902 bytes). Kitty's `ToonTopInterceptor` therefore stamps `referer: https://toontop.io/` on *every* request (API, HTML, covers, pages), plus a default UA and `accept: */*`.
2. **Image hosts differ from page hosts.** Cover images in search results are on `https://rx.toontop.io/covers/<hash>.webp`; page images sampled from three chapters (325, 160, 1) were all on `tb.ttfiles.site`. Do not gate the interceptor on one host; either stamp the referer globally or include every observed CDN.
3. **Keiyoushi's retry is for a different CDN family.** `lib-multisrc/mangak/.../MangaKSource.kt` adds `imageRetryInterceptor`: for URLs whose host matches `rx\.qvzr[a-z]\.org`, it tries the original URL, then the same URL with `?v=1`, then host `rx.rzyn.net`. That regex does **not** match `tb.ttfiles.site`. Port the *strategy* defensively but do not assume `rx.rzyn.net` is a valid fallback for today's `ttfiles` pages; verify each host before using a fallback.
4. **Validate image responses, not just status.** Treat non-image content types / HTML bodies as a failed page and retry (`?v=1`, then a known-good fallback host if one exists), with a short bounded retry so one broken CDN path does not hang a chapter. Covers and pages may need separate hosts.
5. **Cookie jar.** Kitty registers a `CookieStorageInterceptor` (stateManager) alongside its request interceptor. `pbconfig` declares `CLOUDFLARE_BYPASS_PROVIDING`; port the bypass completion path even though no challenge appeared in today's probes.

### 4.5 Cloudflare / JavaScript notes

- Kitty's `network.ts` comment: *“The site is fronted by Cloudflare. Raising a CloudflareError lets the app show its bypass webview; the cookies come back via cloudflareBypassCompleted.”* It treats `response.headers['cf-mitigated'] === 'challenge'` or a `403` whose body matches `/recaptcha|challenge-platform|Attention Required/i` as challenged and throws `CloudflareError` against `https://toontop.io/` (root, not the failing URL). Every other non-200 becomes an error.
- In our probes, `toontop.io`, `api.toontop.io` and the chapter image host all answered **without** a challenge using a desktop UA and referer. Keep the bypass path but do not expect it to be needed on a normal read.
- The site is Next.js. Two equivalent data paths exist: (a) the `/titles/...` HTML already contains `__NEXT_DATA__` (simplest, no build id; used in this audit's probes), or (b) kitty's `_next/data/<buildId>/...` with build-id refresh on 404 and `__N_REDIRECT` following. The direct JSON API handles search/chapters/home and avoids build-id churn entirely.
- Keiyoushi's `MangaKSource` also handles related titles via `https://api.toontop.io/recommendations/<id>`; optional.

### 4.6 Suggested port shape (when engineering starts)

1. **`pbconfig.ts`**: name ToonTop (or the agreed replacement name), `contentRating: ADULT` or `MATURE` (catalogue contains explicit adult content), capabilities `CHAPTER_PROVIDING`, `SEARCH_RESULT_PROVIDING`, `DISCOVER_SECTION_PROVIDING`, `CLOUDFLARE_BYPASS_PROVIDING`; version 1.0.0.
2. **`models.ts`**: `DOMAIN = https://toontop.io`, `API_DOMAIN = https://api.toontop.io`; typed DTOs for search items, chapter feed, page props.
3. **`network.ts`**: global default UA + `Referer: https://toontop.io/` + `Accept: */*`; CF detection → `CloudflareError` at root; image-aware retry (section 4.4); do not throw on the image bytes.
4. **Search**: `GET {API}/titles/search?q=&page=&limit=24` (length-limit query to ~50 chars as Keiyoushi does). With blank query, use the API/next-data listing with sort/genre; title search cannot be combined with genre/tag.
5. **Details**: fetch `https://toontop.io/titles/<hsid>-<slug>` HTML, parse `__NEXT_DATA__` → `pageProps.initialManga`; or resolve via `_next/data/<buildId>/<slug>.json` and follow `__N_REDIRECT`. Fields: `name`, `cover`, `summary`, `status`, `rating`, `isAdult`, `genres[]`, `tags[]`, `authors[]`, `artists[]`, `altNames[]` (objects → strings), `displayChapters/displayViews/displayUpdated`.
6. **Chapters**: `GET {API}/titles/<hsid>/chapters` → `data.chapters`; chapter id = `slug`; title index = chapter number parsed from `name`; newest first; `updated_at`; use full feed, never the truncated HTML list.
7. **Pages**: fetch chapter HTML → `__NEXT_DATA__` → `pageProps.initialChapter.images` (fallback `pages[].url`). Images require the interceptor's referer.
8. **Discover**: home rails from `GET {API}/titles/home?sections=hero,trending,popular,rising,top_update`; ranked rails can be computed client-side from `latest.json` pages (day/week/month views; only `latest` rows carry real counts per kitty). Keep `latest.json` and `genres/<slug>.json` as listing sources, or use API search with sort.
9. **Tests/fixtures**: record JSON/HTML fixtures for at least *Secret Class* (338 chapters, chapter 325 = 39 pages, first image example above), *New Town Massage* (40), *Wireless Onahole* (135), *Love and Risk* (23), *Sweet Ruin* (22), *Sticky Rangers* (10), *Deep City* (9), *In Her Place* (144), *Knot My Secret* (57), *True or False?* (241). Add a mock for the Referer-gated image CDN: 403 bare / 200 image with referer, and a retry case.

### 4.7 ToonTop risks

- No official API contract; `/titles/search` field names (`is_adult`, `stats.chapters_count`, `latest_chapters`) are reverse-engineered and can change. Keep parsers tolerant and test against live JSON before release.
- Cloudflare could start challenging; the kitty interceptor is the reference, but Paperback 0.9's webview bypass must be tested on-device.
- Image CDN host and hotlink policy are the most likely breakage; keep retry/fallback and a fixture covering 403/referer.
- Popular titles have raw/uncensored/alternate entries with near-identical names; search results should be preserved as returned rather than aggressively de-duplicated, and adult flags are inconsistent (`is_adult` false on some explicit entries).
- Rate limiting is left to the app in kitty's sources; Keiyoushi applies `rateLimit(2)` for the API host. Be polite with chapter-image bursts.

---

## 5. Runner-up: ManhwaOnline (`manhwaonline.org`)

**Why it matters:** the easiest 0.9 port found, with broad catalogue overlap and no reader challenge.

- Live `GET https://manhwaonline.org/` → 200 (title `ManhwaOnline - Read Webtoon (Korean Manhwa) in English Online Free!`).
- Search: `GET /search/?s=<query>` server-rendered; results link canonical `/manga/<slug>/`. Tests on 2026-12-24 matched ~43 of 53 MadaraDex titles: *Secret Class* (340 chapter links on `/manga/secret-class/`), *New Town Massage* (Ch. 40), *MILF Hunting In Another World* (147), *Wireless Onahole* (135), *Love and Risk* (23), *Sweet Ruin (Uncensored)* (20), *Sticky Rangers* (9), *Deep City* (9), *In Her Place* (143), *Knot My Secret (Uncensored)* (55), *Stop Smoking* (124), *Where Did All the Men Go?* (36), *Living with My Teacher!* (21), *Hypnotist Security Guard* (118), *Gacha Girl Next Door* (52), *Love Quest* (45), *Mind Control* (58), *Secret Lessons* (19), *I Know Your Secret* (9), *Pure Perverted Love* (35), *Her Naughty Habit* (2), *Secret Siblings* (52), *Secret Offer* (20), *KinkFolder.ZIP* (40), *The Wicked Shaman* (11), *Pleasure up!* (79), *Hero Manager* (28), *The Seed of Destiny* (50), *Operation Seduction* (11), *True or False?* (240), *Not Sober* (29), *Falling (DOG)* (82), *Magical Girl Wife* (39), *My Girlfriend Was Already Fully Trained* (54), *Right Under His Roof* (71), *The Secret Shampoo Room* (30), *Chamber of Secrets* (5), *A Dangerous Deal and The Girl Next Door* (75). A handful of queries returned transient HTTP 500 under parallel probing and were not counted.
- Detail page `/manga/secret-class/` (189 KB) is plain HTML with `<h1>`, chapter links `/manga/secret-class/chapter-325/`, cover `https://manhwaonline.org/uploads/secret-class-cover.jpg`.
- Chapter page `/manga/secret-class/chapter-325/` (105 KB) contains plain `.reading-content img` with absolute `src` on `https://img11.manhwaonline.org/chapters/483/325/1-014b9.jpg` etc. No `wp-manga-chapter-img`, no `data-src` requirement, no encryption markers, no inline reader scripts beyond jQuery/owl/cookie/star-rating.
- Image CDN: `GET https://img11.manhwaonline.org/chapters/483/325/1-014b9.jpg` with a browser UA returned **200 / 272,660 bytes** both bare and with a referer. No hotlink gate observed.
- **Source references:** Keiyoushi `src/en/manhwaonline` (last touched 2026-12-12T08:02:58Z) is a ~10-line `Yiimanga` subclass: `mangaPath = "manga"`, `popularPath = "webtoons"`. The `Yiimanga` multisrc uses `/search/?s=`, `/manga/<slug>/`, `ul.chapter-list li` / `.chapter-list`, and `.reading-content img` selectors.
- **Existing Paperback 0.9 code:** [`Nicartjay/PaperbackExt/src/ManhwaOnline/main.ts`](https://github.com/Nicartjay/PaperbackExt/blob/0.9/stable/src/ManhwaOnline/main.ts) is a configuration-only source over `../utils/public-html/yii` (`new YiiMangaExtension({ name:'ManhwaOnline', baseUrl:'https://manhwaonline.org', contentRating: MATURE, mangaPath:'manga', searchParam:'s', popularPath:'webtoons' })`). Repo HEAD `6dc24e3aeb92ed5a0751e9550f9cb62027cc4b59` (2026-12-22T01:29:32Z), auto-synced with Keiyoushi; per-path sync commit 2026-12-21T11:57:45Z. The shared template is ~64 lines for `yii.ts` plus `public-html/template.ts`; the `MadaraExtension` template is ~1,522 lines.
- **Caveats:** a `/site/detail/?slug=…` URL appeared in search markup and 404'd on direct fetch — use canonical `/manga/<slug>/`. Parallel search occasionally produced HTTP 500 responses (slow down/retry). The site is a different aggregator, so chapter numbering/editions may differ from MadaraDex (e.g. *Secret Class* 340 links vs 338 on ToonTop), and not every adult title was present in the tested set.

---

## 6. Fallbacks: stock-Madara and other candidates

### 6.1 ManhwaHub.to — strongest stock-Madara fallback

- Live `GET https://manhwahub.to/` → 200 (85 KB; title *“ManhwaHub - Read Manga Hentai, Manhwa 18+ Adult”*). Stock WordPress Madara forms (`?s=`, `post_type=wp-manga`).
- Search API: `POST https://manhwahub.to/wp-admin/admin-ajax.php` with `action=wp-manga-search-manga&title=<title>` → JSON `{success:true,data:[{title,url,type}]}`. **28 of 38** tested titles matched, with normal/raw/uncensored variants: *Secret Class*, *New Town Massage*, *MILF Hunting In Another World*, *Wireless Onahole*, *Love and Risk*, *Sweet Ruin*, *Sticky Rangers*, *Deep City*, *Holy Slave*, *In Her Place*, *Ahjumma's Secret Employment*, *I'm the Only Man on the Military Base*, *Mom and Daughter's Rural Return*, *Knot My Secret*, *Where Did All the Men Go?*, *The Saintess's Petals Are Drenched*, *Living with My Teacher!*, *Hypnotist Security Guard*, *Gacha Girl Next Door*, *Someone Stop Her!*, *Love Quest*, *Mind Control*, *Secret Lessons*, *I Know Your Secret*, *Pure Perverted Love*, *My Secretary*, *Secret Siblings*, *KinkFolder.ZIP*.
- URLs `/manhwa/<slug>/`; Keiyoushi `src/en/manhwahubto` (last changed 2026-12-10T04:42:32Z) is a 14-line `Madara()` subclass: `mangaSubString = "manhwa"`, `genreDirectory = "genre"`, `chapterMode = ChapterMode.AdminAjaxGetChapters`, `chapterDateFormat = "d MMM yy"`. The Dec 10 change *“Madara: load the full chapter list from wp-manga-get-chapters (#21815)”* matters: the old admin-ajax `manga_get_chapters` path is no longer the right one.
- Existing 0.9 config: `Nicartjay/PaperbackExt/src/ManhwaHubTo/main.ts` — `new MadaraExtension({ name:'ManhwaHub.to', baseUrl:'https://manhwahub.to', contentRating: MATURE, mangaSubString:'manhwa', chapterEndpoint:'wp-manga-get-chapters' })`.
- Risk: stock Madara is easy but chapter/image endpoints have drifted repeatedly (Dec 10 Keiyoushi fix), and the site was not tested for Cloudflare beyond plain GET/AJAX 200s. Lower catalogue breadth than ToonTop.

### 6.2 ManhwaComics.com — small stock-Madara fallback

- Live 200 (81 KB, WordPress 7.1.5 + Madara Core 1.7.2). `POST /wp-admin/admin-ajax.php` `wp-manga-search-manga` worked. **7 of 38** matched: *Secret Class*, *MILF Hunting in Another World*, *Wireless Onahole*, *Hypnotist Security Guard*, *Gacha Girl Next Door*, *Secret Siblings 2*, *The Seed of Destiny*.
- Keiyoushi `src/en/manhwacomics` (last changed 2026-12-06T17:12:37Z) is `Madara()` with `mangaSubString="manhwa"`, `chapterMode=MangaAjax`, date `d MMM yyyy`. No dedicated Paperback 0.9 folder found under that name in the repos audited (generic Madara template applies).

### 6.3 ManhwaDen.com — small MadaraNoAjax fallback

- Live 200 (177 KB). `wp-manga-search-manga` AJAX worked. **4 of 38** matched: *Wireless Onahole* (`/manga/wireless-onahole/`), *Knot My Secret* (Unedited), *Someone Stop Her!*, *Secret Siblings*.
- Keiyoushi `src/en/manhwaden` (2026-12-06) is `MadaraNoAjax()` with `chapterMode=MangaAjax`. No dedicated 0.9 folder found.

### 6.4 ManhwaZ.cc — custom HTML, coverage not fully measured

- Live 200; title page search `GET https://manhwaz.cc/search?s=Secret+Class` → 200 and `/webtoon/secret-class` links. `GET /` uses `/search?s=` forms (not WordPress).
- Keiyoushi `src/en/manhwaz` (last changed 2026-12-12T08:02:58Z) is a standalone `KeiSource` (no Madara): homepage `article.popular-card` (page 1 only), `/?page=N` `article.latest-card`, search `/search?s=`, details `section.profile-manga h1` + `div.series-facts dl`, chapters `a.release-row` with server pagination `?chapterPage=N`, pages `div.reader-pages figure.reader-page-image img`. It has a 2 req/s rate limit.
- Existing 0.9: `Nicartjay/PaperbackExt/src/ManhwaZ/main.ts` is a large standalone conversion with a live-port comment (52 cards home, 50 chapter rows, 97 pages; summary now falls back to meta description) — useful but heavier than using stock templates. Not enough overlap data to rank above ManhwaHub.

### 6.5 ManhwaH.com — JSON API, but Cloudflare-blocked from this host

- Every request from this host (homepage and `/api/comics?...`) returned Cloudflare **“Attention Required!”** HTML (403), so overlap could not be measured and live usability for Paperback users is uncertain.
- Keiyoushi `src/en/manhwah` (2026-12-12) is a standalone JSON source: `GET /api/comics?page=&limit=24&sort=popular|latest&search=&genres=`, `GET /api/comics/<id>`, `GET /api/chapters/<id>`, `GET /api/genres`. Pages use `page.image_url` + `pages[].page_order`; `backupUrl` host is carried in the URL fragment and the interceptor retries on it if the first host fails.
- Existing kitty 0.9 `src/ManhwaH` (last drawn from Keiyoushi on 2026-11-10) is short and clean. Keep as a later option only if the Cloudflare behavior changes or its bypass is verified.

### 6.6 Not recommended for this replacement

- **ToonHub** (`toon-hub.com`, live 200, Next.js): Keiyoushi `src/en/toonhub` has **no server search** (it loads all comics and filters titles client-side), uses locked/VIP episodes that require membership, and pages are only available when unlocked. Too fragile and not a catalogue match for MadaraDex's complete chapters.
- **WebtoonLib** (`webtoonlib.to`, live 200, Next.js + API `api.webtoonlib.to`): Keiyoushi `src/en/webtoonlib` needs a **Turnstile** token for `reader-content/access` and `search/access`, and even renders softsub lettering client-side via Android Canvas (`BubbleInterceptor`). Not portable to Paperback 0.9's offscreen webview and original-webtoon oriented.
- **PornhwaDB Reader** (`pornhwareader.com`, live 200, Next.js): Keiyoushi `src/en/pornhwadbreader` scrapes `/browse` and `/series/<id>` server HTML; no overlap measurements were taken from the small probe budget. Candidate only if ToonTop fails; not the 52/53 result.
- **Pornhwa.me / Pornhwaz** (`pornhwa.me`, `pornhwaz.com`): connection reset from this host; `PornhwaMe` is a standalone Keiyoushi source (2026-12-12), `Pornhwaz` a 7-line `Madara()`. Unverified.
- **Manhwa18.cc / .net / .today / .com, Manhwa68.com, ManhwaClub.net, Toonily.com, ToonGod, OmegaScans**: all failed TLS/connection or redirected from this host; Keiyoushi still maintains most of them but no live overlap evidence was obtained. In particular `manhwa18.cc` (`YiiMadara()`), `manhwa68` (`Madara()` with MangaAjax), `manhwaclubnet` (`MadaraNoAjax()`, archive instead of madara_load_more as of 2026-12-10) and `toonily` (MadaraNoAjax, mature cookie `toonily-mature`, search redirects to `/search/<slug>`) are easy *if* reachable from the target network. Do not select them without a live check.
- **ManhwaRead.com**: TLS failure from this host; custom Keiyoushi source (2026-12-12) whose directory pages and chapter parsing are large (custom JS/AES-adjacent logic reported in its source). Heavier than ManhwaOnline for no proven gain.
- **Keiyoushi MadaraDex** (`src/en/madaradex`, last commit 2026-12-10T04:45:38Z *“MadaraDex: match the site reader's two-step chapter access (#21868)”): a complete working Kotlin reference, not portable to Paperback 0.9 as-is. `ReaderInterceptor.kt` performs ECDSA P-256 (`secp256r1`) signing over `reader-document-challenge-v1` / `reader-cipher-key-v1`, obtains a Turnstile token through `getTurnstileToken(...)` in Android WebView (`begin.turnstileRequired`), then GETs `/mdx-reader-cipher/v1/...` and POSTs the key endpoint with `X-MDX-Reader-Grant`, `X-MDX-Reader-Proof`, `X-MDX-Cipher-Asset`, `X-MDX-Cipher-Revision`, decrypting AES-GCM images with a 12-byte IV. It confirms the blocker is the interactive Turnstile, not an unknown encryption algorithm.
- **HiperDex (Keiyoushi `src/en/hiperdex`, index 1.6.92)** is already in this repo and targets a different, mostly non-pornhwa catalogue.

---

## 7. Existing ManhwaToon hardening (context for keeping/replacing it)

- **Our repo:** `paperback-extensions` commit `422f9fe` (ManhwaToon 1.0.0, 2026-12-13) targets `https://www.manhwatoon.com`, uses `POST /manhwa/<slug>/ajax/chapters/`, `wp-manga-chapter-img` `data-src`, live-search `wp-manga-search-manga`, and a global Referer interceptor for `cdn.manhwatoon.com`. It rejects/does not retry when the CDN returns a 200 HTML “Page Not Found”.
- **Keiyoushi `src/en/manhwatoon`** (last commit 2026-12-10T04:45:19Z, *“follow the move to manhwatoon.com and its ember t…”*): `Madara()` with `chapterMode = MangaAjax`, `supportsPostId = false`, `mangaSubString = "manhwa"`, `genreDirectory = "manhwa-genre"`, Ember selectors (`article.ember-card`, `.mt-detail-info h1`, `.mt-information dt:containsOwn(Status) + dd`, etc.). Its distinct addition is an **image retry interceptor**: for requests containing `/WP-manga/data/`, if the response content type is not an image (the CDN answers some pages with its HTML “Page Not Found” document and a **200** for minutes), retry with `CacheControl.FORCE_NETWORK` after delays of **2s, 5s, 12s, 25s** (the site's own chapter loader schedule).
- **`kittycatgit/kitty-extensions-0.9/src/ManhwaToon/`** is version `4.0.0` (path last commit 2026-10-31T23:58:47Z *“Rebuild SilentQuill, ManhwaToon and CoffeeManga for their new sites”*). It uses `https://www.manhwatoon.me`; a live `GET https://www.manhwatoon.me/` on 2026-12-24 returned **301 → https://www.manhwatoon.com/**, and `.com` timed out from this host (consistent with existing repo notes about this host's DNS/network). Its 0.9 source adds: adult-gate cookie `wpmanga-adault=1` on every request; Cloudflare challenge detection (`cf-mitigated: challenge`, 403 + `just a moment|challenge-platform|cf-chl`); listing 404 → end of row; `m_orderby` sorts; genre/status/adult/author/artist/release filters; `?style=list` chapter URL; adult content rating; `CLOUDFLARE_BYPASS_PROVIDING`.
- If ManhwaToon remains in the repo beside ToonTop, those are concrete fixes to backport. If ToonTop fully replaces it, keep this section as the record of why the .com/.me host is volatile and why image retries matter.

---

## 8. Repository links, commits and dates

### 8.1 Keiyoushi extension sources

Repository: [`keiyoushi/extensions-source`](https://github.com/keiyoushi/extensions-source), default `main`, HEAD **`80bf780bc2685b6fecbd197f5b0dcb22f8c3be1f`**, 2026-12-24T14:40:04+01:00. Last path commits read from GitHub's per-path Atom feeds on 2026-12-24.

| Extension (source path) | Site | Last path commit (UTC) | Last commit subject | Type / notes |
| --- | --- | --- | --- | --- |
| `src/en/madaradex` | madaradex.org | 2026-12-10T04:45:38Z | MadaraDex: match the site reader's two-step chapter access (#21868) | MadaraNoAjax + P-256 reader/Turnstile; not portable |
| `src/en/manhwatoon` | manhwatoon.com | 2026-12-10T04:45:19Z | fix(en/manhwatoon): follow the move to manhwatoon.com and its ember theme | Madara + image retry on 200 HTML (2/5/12/25s) |
| `src/en/manhwaonline` | manhwaonline.org | 2026-12-12T08:02:58Z | Use genres and scanlators lists in extensions (#21940) | `Yiimanga` subclass; plain HTML |
| `src/en/manhwahubto` | manhwahub.to | 2026-12-10T04:42:32Z | Madara: load the full chapter list from wp-manga-get-chapters (#21815) | stock Madara, AdminAjaxGetChapters |
| `src/en/manhwacomics` | manhwacomics.com | 2026-12-06T17:12:37Z | Vendor extensions-lib as a stub module and drop libVersion (#21746) | Madara, MangaAjax |
| `src/en/manhwaden` | manhwaden.com | 2026-12-06T17:12:37Z | same | MadaraNoAjax, MangaAjax |
| `src/en/manhwaz` | manhwaz.cc | 2026-12-12T08:02:58Z | Use genres and scanlators lists in extensions (#21940) | standalone HTML |
| `src/en/manhwah` | manhwah.com | 2026-12-12T08:02:58Z | same | standalone JSON `/api/comics` |
| `src/en/toonilyme` | toontop.io | 2026-12-12T08:02:58Z | same | `MangaKSource` → **selected** |
| `src/en/toonily` | toonily.com | 2026-12-06T17:12:37Z | Vendor extensions-lib… | MadaraNoAjax, mature cookie, search `/search/<slug>` |
| `src/en/toonhub` | toon-hub.com | 2026-12-12T08:02:58Z | Use genres and scanlators lists… | Next.js; no server search; locked episodes |
| `src/en/webtoonlib` | webtoonlib.to | 2026-12-12T08:02:58Z | same | API + Turnstile reader access + androidside lettering |
| `src/en/manhwaread` | manhwaread.com | 2026-12-12T08:02:58Z | same | custom, large |
| `src/en/pornhwadbreader` | pornhwareader.com | 2026-12-12T08:02:58Z | same | server HTML browse/series |
| `src/en/pornhwame` | pornhwa.me | 2026-12-12T08:02:58Z | same | standalone, network reset on probe |
| `src/all/manhwa18cc` | manhwa18.cc | 2026-12-06T17:12:37Z | Vendor extensions-lib… | YiiMadara; TLS fail on probe |
| `src/all/manhwaclubnet` | manhwaclub.net | 2026-12-10T04:44:23Z | fix(all/manhwaclubnet): browse through archive pages instead of madara | MadaraNoAjax; TLS fail on probe |
| `src/en/manhwa68` | manhwa68.com | 2026-12-06T17:12:37Z | Vendor extensions-lib… | Madara, MangaAjax; TLS chain error on probe |
| `src/en/omegascans` | omegascans.org | 2026-12-06T17:12:37Z | same | HeanCms; TLS fail on probe |

Built index: [`keiyoushi/extensions` `repo` branch `index.json`](https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.json) (repo pushed 2026-12-24T13:44:00Z); 1,744 published extensions; `ToonTop` entry version 1.6.16, `MadaraDex` 1.6.78, `Manhwa Toon` 1.6.70, `ManhwaOnline` 1.6.2.

### 8.2 Paperback 0.9 community repositories

| Repository | Branch / HEAD | HEAD date | Relevant paths and per-path last commits |
| --- | --- | --- | --- |
| [`kittycatgit/kitty-extensions-0.9`](https://github.com/kittycatgit/kitty-extensions-0.9) | `main` @ `24b0cd7a5900508cb0b8f8acff0cc577e9c6472e` | 2026-12-24T08:12:37+10:00 (2026-12-23T22:12:37Z) | `src/ToonTop` **2026-12-23T22:12:37Z**; `src/ManhwaToon` 2026-10-31T23:58:47Z; `src/ManhwaH` 2026-11-10T11:24:24Z; `src/ToonTop` earlier 2026-11-06T10:52:17Z; `src/ManhwaRead` 2026-08-31T22:55:40Z; `src/Manga18Club` 2026-11-08T01:58:14Z; `src/Toonz` 2026-11-03T07:23:21Z; `src/WebtoonClub` 2026-11-03T15:11:35Z; `src/HiperDex` 2026-12-02T21:52:02Z |
| [`Nicartjay/PaperbackExt`](https://github.com/Nicartjay/PaperbackExt) | `0.9/stable` @ `6dc24e3aeb92ed5a0751e9550f9cb62027cc4b59` | 2026-12-22T01:29:32Z | Auto-sync of Keiyoushi: `src/ManhwaOnline` (2026-12-21T11:57:45Z), `src/ManhwaHubTo` (2026-12-21), `src/ManhwaToon` (2026-12-21), `src/Toonily` (2026-12-21), `src/ManhwaH` (2026-12-21), `src/ManhwaZ` (2026-12-21), `src/ToonHub` (2026-12-21), `src/PornhwaDBReader`, `src/PornhwaMe`, `src/Toonz` (2026-12-22T01:29:32Z). Shared templates under `src/utils/` (`madara/template.ts` 1,522 lines, `public-html/yii.ts` 64 lines, `public-data/template.ts` 335 lines). `src/MadaraDex` last sync 2026-11-06 (stale vs. Dec reader change). |
| [`inkdex/madara-extensions`](https://github.com/inkdex/madara-extensions) | `0.9/stable` @ `2715c42cc942339c99d833515bf4865f7634013a` | 2026-12-16T10:34:59+01:00 | `src/ManhwaClub` 2026-12-16T09:34:59Z (*fix(ManhwaClub): use the ajax/chapters endpoint*); `src/MadaraDex` 2026-04-26 (stale); `src/Toonily` 2026-07-07; `src/ManhwaTop` 2026-08-09; `src/ManhwaRaw` 2026-06-15; `src/ToonGod` 2026-04-26; `src/UToon` 2026-07-02 |
| [`mohamednahel2003-web/paperback-extensions`](https://github.com/mohamednahel2003-web/paperback-extensions) | `0.9/stable` @ `87001936130b24771a6965d28bb2bc18716fedb3` | 2026-12-10T16:38:25+02:00 | `src/Toonily` 2026-12-10T14:03:46Z (*Toonily: show title descriptions again*); `src/MadaraDex` 2026-12-09T04:12:41Z; `src/ManhwaRaw`, `src/ToonGod` 2026-12-09/10; also `MadaraGeneric`, `NHentai`, `MangaDot`, `MangaDex`, `Webtoon`. |
| [`PaperbackExtensionRepo/Paperback-Extension-Repo-Compilation-List`](https://github.com/PaperbackExtensionRepo/Paperback-Extension-Repo-Compilation-List) | `main` @ `4001c8e08d8ebe73090af60be0c1ef49aaa97d4d` | 2026-11-09T07:21:36-05:00 | Directory/list of community Paperback 0.8 and 0.9 repos; useful for future discovery, not source code. |

---

## 9. Implementation-difficulty ranking

| Rank | Candidate | Catalogue overlap (evidence) | Read path | Cloudflare / JS hurdle | Reusable 0.9 code | Difficulty |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **ToonTop** (selected) | **52/53** (live API sweep) | JSON title/chapter API + Next.js chapter page data; Referer-gated image CDN | Global Referer; CF challenge handling; Next build-id/redirect quirks; image retry | kitty `src/ToonTop` (v6.0.0, 2026-12-23); Keiyoushi `toonilyme` | **Medium** — mostly mechanical, but CDN + Next data need care |
| 2 | **ManhwaOnline** | ~43/53 (live HTML sweep) | Plain server HTML; direct `<img src>` | None observed | Nicartjay `src/ManhwaOnline` + `YiiMangaExtension`; Keiyoushi `manhwaonline` (10 lines) | **Easy** |
| 3 | **ManhwaHub.to** | 28/38 (live admin-ajax sweep) | Stock Madara HTML + admin-ajax chapter feed | None observed; full chapter list needs `wp-manga-get-chapters` | Nicartjay `MadaraExtension` config; Keiyoushi 14-line subclass | **Easy–Medium** |
| 4 | **ManhwaComics.com** | 7/38 | Stock Madara, MangaAjax | None observed | generic Madara template | **Easy** |
| 5 | **ManhwaDen.com** | 4/38 | MadaraNoAjax, MangaAjax | None observed | generic Madara template | **Easy** |
| 6 | **ManhwaZ.cc** | Secret Class confirmed; full count not measured | Custom server HTML, chapter pagination `?chapterPage=N` | None observed | Nicartjay standalone `src/ManhwaZ` | **Medium** |
| 7 | **ManhwaH.com** | Not measured | JSON API `/api/comics`, `/api/chapters` | **Cloudflare 403 “Attention Required” from this host** | kitty `src/ManhwaH` (2026-11-10), Nicartjay `src/ManhwaH` (2026-12-21) | **Medium–Hard** |
| 8 | ToonHub / WebtoonLib / PornhwaDB Reader / ManhwaRead / Pornhwa.me | Unknown or unmeasured | Next.js/API with locks or Turnstile, or custom scraper | Server search missing (ToonHub), Turnstile reader (WebtoonLib), etc. | partial | **Hard / not recommended** |
| — | MadaraDex (existing) | source itself | Signed reader + Turnstile | Interactive Turnstile on every grant — Paperback 0.9 cannot present it | Keiyoushi Kotlin only | **Blocked** |

---

## 10. Recommended next steps for engineering

1. Port [`kittycatgit/kitty-extensions-0.9/src/ToonTop`](https://github.com/kittycatgit/kitty-extensions-0.9/tree/main/src/ToonTop) at commit `24b0cd7a5900508cb0b8f8acff0cc577e9c6472e` (or reimplement in this repo's `src/<Name>/` style using `Application.scheduleRequest`, cheerio, and its own interceptor). Keep the commit in the PR description so reviewers can diff against the reference.
2. Immediately cover the **Referer-on-images** behaviour in code and fixtures: bare CDN request → 403 HTML; request with `Referer: https://toontop.io/` → 200 `image/webp`. Add a retry for `?v=1`/known fallback hosts, but only mark a host as a fallback after live validation.
3. Prefer the direct API for search/chapter feed/home (`api.toontop.io`) and the chapter HTML `__NEXT_DATA__` for pages; alternatively port kitty's build-id data-route code. Either way, test the `__N_REDIRECT` path for `/titles/<slug>` and the truncated-HTML-chapter-list trap.
4. Write the README / docs notes (ToonTop URL, Referer requirement, adult catalogue, Cloudflare bypass availability) and add the usual `tools/verify` fixture tests plus a `scripts`/mock for the image CDN response.
5. If time allows, add ManhwaOnline (easiest) or ManhwaHub.to as a secondary fallback only after ToonTop is green; do not delay the primary replacement for them.

---

## 11. Primary links

- Selected reference: [kitty-extensions-0.9 `src/ToonTop`](https://github.com/kittycatgit/kitty-extensions-0.9/tree/main/src/ToonTop) · [commit `24b0cd7`](https://github.com/kittycatgit/kitty-extensions-0.9/commit/24b0cd7a5900508cb0b8f8acff0cc577e9c6472e) · [repo](https://github.com/kittycatgit/kitty-extensions-0.9)
- Keiyoushi: [ToonTop source](https://github.com/keiyoushi/extensions-source/tree/main/src/en/toonilyme) · [MangaKSource](https://github.com/keiyoushi/extensions-source/blob/main/lib-multisrc/mangak/src/eu/kanade/tachiyomi/multisrc/mangak/MangaKSource.kt) · [MadaraDex ReaderInterceptor](https://github.com/keiyoushi/extensions-source/blob/main/src/en/madaradex/src/eu/kanade/tachiyomi/extension/en/madaradex/ReaderInterceptor.kt) · [ManhwaToon](https://github.com/keiyoushi/extensions-source/blob/main/src/en/manhwatoon/src/eu/kanade/tachiyomi/extension/en/manhwatoon/ManhwaToon.kt)
- Runner-up: [Nicartjay/PaperbackExt `src/ManhwaOnline`](https://github.com/Nicartjay/PaperbackExt/blob/0.9/stable/src/ManhwaOnline/main.ts) · [Yii template](https://github.com/Nicartjay/PaperbackExt/blob/0.9/stable/src/utils/public-html/yii.ts)
- Live sites: [toontop.io](https://toontop.io) · [api.toontop.io](https://api.toontop.io) · [manhwaonline.org](https://manhwaonline.org) · [manhwahub.to](https://manhwahub.to) · [manhwacomics.com](https://manhwacomics.com) · [manhwaden.com](https://www.manhwaden.com)
- Repo-internal context: [README](https://github.com/Rakha28/paperback-extensions/blob/main/README.md) · [0.9 docs](../README-0.9.md) · [API porting notes](../API-0.9-PORTING.md) · fixtures in `tools/verify/fixtures/madaradex_*.html`
