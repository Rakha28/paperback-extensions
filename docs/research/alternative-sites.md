# MadaraDex alternatives — live site research (24 Dec 2026)

Task: t1 (site-research). Scope: research only; no extension source was modified.
Probe window: 2026-12-24 16:00–16:08 UTC (23:00–23:08 WIB). All timestamps in this report are UTC.
Target audience: Paperback 0.9 readers who found the ManhwaToon replacement weak, especially readers of
**New Town Massage**, **Love and Risk**, and **Wireless Onahole**.

> **Decision (captain, 2026-12-24): implement ToonTop (toontop.io). ToonVerse (manhwaverse.net) is the runner-up.**
> The ranking below was produced from live HTTP probes and is ordered accordingly.

## TL;DR ranking

| # | Site | Score /100 | Headliner overlap (NTT / L&R / WO) | Reachable from this machine? | Fetch model | One-line verdict |
|---|------|-----------:|--------------------------------------|------------------------------|-------------|------------------|
| 1 | **ToonTop** — `toontop.io` | **88** | **3/3** (New Town Massage; Love & Risk Raw; Wireless Onahole) | **Yes**, direct HTTP 200, no challenge | Server-rendered Next.js HTML with embedded JSON; chapter page embeds `pages[]` | Primary pick: all three headliners, best updates, easiest non-browser fetch. Image host enforces Referer. |
| 2 | **ToonVerse** — `manhwaverse.net` | **71** | **2/3** (New Town Massage, Wireless Onahole; Love and Risk absent) | Site yes (200); API hostname `api.toonverse.net` resolves to ISP blockpage locally | React SPA; clean open JSON API at `api.toonverse.net/api` | Strong runner-up: best structured API, but missing Love and Risk and needs the API subdomain to be reachable. |
| 3 | **MangaDistrict** — `mangadistrict.com` | **55** | Unverified (0 confirmed) | Only via DoH-resolved Cloudflare IP (`--resolve`); local DNS poisoned | WordPress + Madara theme (classic WP Manga) | Easiest style of extension to port (Madara already in repo), broad adult manhwa catalogue, but none of the three headliners confirmed. |
| 4 | **SpecterScans** — `specterscans.me` | **44** | 1/3 indexed (Wireless Onahole); others unknown | Intermittent: 403 Cloudflare challenge, once 200 | HTML, Cloudflare managed challenge | Has Wireless Onahole but is behind a hard Cloudflare JS challenge; weak overlap evidence. |
| 5 | **ToonGod** — `toongod.org` | **38** | 1/3 indexed (Love and Risk); others unknown | No: connect timeout / TLS reset; `toongod.com` 301 | Unknown (could not fetch) | Indexed for Love and Risk, but could not be live-verified at all from here. |

Scoring weights (max): headliner/catalogue overlap 30 · breadth & update speed 20 · reader reliability 15 ·
Cloudflare/JS/login barriers for Paperback 20 · data/API tractability 15.

Sub-scores: ToonTop 30/16/13/15/14 · ToonVerse 20/15/12/12/12 · MangaDistrict 6/15/12/8/14 ·
SpecterScans 12/10/8/4/10 · ToonGod 8/12/8/3/7.

### MadaraDex itself is still alive, but it is the thing being replaced
- Via remote reader (`r.jina.ai/https://madaradex.org/`): **HTTP 200**, title *"Read Free Manga, Manhwa & Manhua Online - MadaraDex"*, rendered home page with the **"Hot Popular this week"** shelf and links to titles such as *Secret Class (Uncensored)*.
- GitHub `keiyoushi/extensions-source` issue [#21490](https://github.com/keiyoushi/extensions-source/issues/21490) ("MadaraDex broken", opened and closed 2026-11-27): contributor comment — the site *"completely ditched madara and added turnstile on chapters images"*; a later comment says it is "still madara deep down" but a "Tap or Click to load chapter" dialog blocks the webview approach and image loading is cookie-based.
- Haruneko PR [#1951](https://github.com/manga-download/haruneko/pull/1951) "fix: Madaradex - recode everything" (opened/merged 2026-12-06; labels Cloudflare, Website Change) recodes the connector for a custom encrypted reader (AES, grants, Turnstile `mdxImageProtection`). This repo's existing 0.9 MadaraDex already implements that custom reader, but it confirms the upstream is custom, anti-scraping and fragile — a reason to look for a simpler replacement.

## Method & reachability caveat

This machine sits behind an Indonesian ISP that poisons DNS for many adult domains (they resolve to `blockpage.xlaxiata.id / 43.173.57.48`) and resets TLS by SNI for others; plain `curl`/Node `fetch`/the built-in `web_fetch` therefore returned `000` / `ECONNRESET` / timeouts for many candidates. To separate "site is down" from "site is blocked here":

1. **Direct `curl`** (Chrome UA, 20–25 s) for reachable hosts — used for ToonTop, ToonVerse, SpecterScans, and MangaDistrict.
2. **Cloudflare DoH lookup + `curl --resolve`** to the real origin IP for DNS-poisoned hosts. `mangadistrict.com` answered 200 this way; `madaradex.org`, `hiperdex.com`, `toongod.org` still reset (SNI filtering), so absence of a direct reply is not evidence the site is dead.
3. **`r.jina.ai` remote reader** for live fetches of hosts unreachable here (MadaraDex, ToonVerse's API host, SpecterScans). Jina's HTTP 200/403 reflects the target's live response; the ToonVerse API JSON was returned verbatim.

Candidates that could not be verified live and are not ranked: **HiperDex** (DNS/TLS reset; repo already ships a HiperDex extension), **Toongod** (timeout), **Manhwa18**, **Hentai20**, **Toonily.com/.net** (reset/unresolvable), **Toonily.org** (302 to an ad-feed `backtorr.com` — treated as dead/parked), **OmegaScans** (TLS cert name mismatch), **Kunmanga** and **ManhuaUS** (403 Cloudflare), **AsuraScans / Comick / MangaFire / Harimanga / Zinmanga** (reachable but no evidence of the MadaraDex headliners; general/mainstream catalogues). These are not recommendations.

## 1. ToonTop — `https://toontop.io` (PRIMARY) — 88/100

**Live evidence (direct HTTP from this machine, no proxy):**
- `GET /` → `200 OK`, 15,231 bytes, `text/html; charset=utf-8`, `Server: cloudflare`, `CF-RAY: a6f0d91c…-SIN`; no interstitial. Rendered title *"ToonTop — Read Manga & Webtoons Online Free, Updated Daily"*; marketing copy claims thousands of manga/manhwa/manhua titles, daily updates, reader with vertical/paged mode and no sign-up to read. Home HTML references `/browse`, `/home`, `/latest`, `/popular`, `/genres`, `/search` (Next.js app router, server-rendered; `/_next/static/chunks/*.js` loaded but page content is already in the HTML).
- `GET /search?q=new+town+massage` → **200**, 65,210 bytes. Embedded SSR search data (`"ssrItems":[…]`) includes:
  `{"id":"oDb3ld20","url":"/titles/oDb3ld20-new-town-massage","name":"New Town Massage","altName":"신도시 마사지","displayRating":"3.3","displayViews":"145K","displayBookmarks":"209","displayChapters":"40 chapters","displayUpdated":"5 days ago","slug":"new-town-massage"}`.
  Also `New Town Massage Raw` (`/titles/LDg1Mw8v-new-town-massage-raw`, 41 chapters, updated "1 hour ago"), `New Town Uncensored` (50 ch), `New Town` (108 ch) and other adult titles — clear adult-manhwa overlap.
- `GET /search?q=love+and+risk` → **200**, 95,125 bytes. Top result: `{"id":"02pz9KYR","url":"/titles/02pz9KYR-love-and-risk-raw","name":"Love & Risk Raw","displayRating":null,"displayViews":"58.7K","displayBookmarks":"93","displayChapters":"24 chapters","displayUpdated":"1 week ago","slug":"love-and-risk-raw"}`; `altNames` explicitly include **"Love and Risk"** ("A Game of Love and Risk", "러브 앤 리스크", "Juego de Amor y Riesgo"). Chapter links go up to `…-chapter-23` / `-chapter-22` / `-chapter-21`.
- `GET /search?q=wireless+onahole` → **200**, 46,942 bytes. Top results: **Wireless Onahole** `/titles/r8GbEp2P-wireless-onahole` — rating 5.0, 932.4K views, 1,600 bookmarks, **135 chapters**, updated "1 week ago", alt name "무선 연결 오나홀", chapter links `…-chapter-135/134/133`; and **Wireless Onahole Raw** `/titles/08AxaV2p-wireless-onahole-raw` with chapters up to 137.
- `GET /titles/oDb3ld20-new-town-massage` → **200**, 80,178 bytes, no challenge. Embedded page data: `"displayChapters":"40 chapters"`, `"status":"ONGOING"`, `"rating":3.3`, `"isAdult":true`; 40 chapter links matching `/titles/oDb3ld20-new-town-massage/<chapterId>-chapter-<n>` (e.g. `/titles/oDb3ld20-new-town-massage/9YrEj6V8-chapter-40`).
- `GET /titles/oDb3ld20-new-town-massage/9YrEj6V8-chapter-40` (with `Referer: https://toontop.io/titles/oDb3ld20-new-town-massage`) → **200**, 52,199 bytes. The HTML embeds `"pages":[{"url":"https://tb.ttfiles.site/r/p/cca0f589/b6033829/faab25c25c8f.webp","width":720,"height":7320},{"url":"https://tb.ttfiles.site/r/p/cca0f589/b6033829/d9a747814176.webp",…}, …]` — **24 page images**, all on `tb.ttfiles.site/r/p/…`; covers/avatars on `rx.toontop.io`.
- **Image hotlink rule (important):** `GET https://tb.ttfiles.site/r/p/cca0f589/b6033829/faab25c25c8f.webp` with `Referer: https://toontop.io/` → **200**, `image/webp`, 239,520 bytes. The same request **without Referer → 403** (HTML, 4,571 bytes, Cloudflare). The extension must attach a `Referer: https://toontop.io/` header to image requests (a request interceptor keyed on the image host) or pages will fail to load.
- Other routes: `GET /latest` → 200 (218,307 bytes), `GET /popular` → 200 (202,275 bytes); `GET /browse` → 404 (use `/search?q=`, `/home`, `/genres/<slug>`; `/genres/action` etc. are linked from home). `robots.txt` exists (Cloudflare content-signal preamble).

**Paperback 0.9 fetchability:** straightforward HTML/regex or Cheerio parsing — search, title page, chapters and page URLs are all in server HTML; no login, no JS execution, no Cloudflare challenge observed. Request interceptor adds the Referer for `tb.ttfiles.site` (and probably `rx.toontop.io` covers, untested). Recommended sections: popular (`/popular`), latest (`/latest`), search (`/search?q=`), chapter list from title page, pages from chapter page. Title URLs carry a stable short id + slug; chapter ids are opaque 8-char ids, so chapterId should be the full path or id+n.

**Risks / caveats:**
- Image CDN enforces Referer (403 without it) — the main technical trap; headers are not optional.
- Cloudflare fronts the origin (`Server: cloudflare`, `cf-cache-status: BYPASS`); only rate-limiting/challenge escalation is the risk, none seen during ~15 requests. Keep the rate limiter polite.
- Adult/piracy content, mixed general catalogue; `robots.txt` carries a Cloudflare content-signal preamble (operator restricts AI/data use). Long-term domain/DMCA risk applies to any free aggregator; no account/login was tested (not needed for reading/search).
- Page markup is Next.js RSC/HTML; a redesign can change class names/`pages` JSON shape — pin selectors and fail informatively.

## 2. ToonVerse — `https://manhwaverse.net` (RUNNER-UP) — 71/100

**Live evidence:**
- Direct `GET https://manhwaverse.net/` → **200 OK**, 19,637 bytes, `text/html; charset=utf-8`, `Server: cloudflare`, `CF-RAY: a6f0d3b0…-SIN`; title *"ToonVerse - Read Webtoons, Manhwa & Manhua Online Free"*. It is a **Vite/React SPA** (single module `/assets/index-B0k_qAAP.js`, 749,576 bytes) with no SSR content; links `preconnect` to `https://api.toonverse.net` and `https://cdn.toonverse.net`. API base is hard-coded as `https://api.toonverse.net/api` in the bundle.
- `api.toonverse.net` is DNS-poisoned on this ISP (`nslookup` aliases to `blockpage.xlaxiata.id`, 43.173.57.48), so direct curl/Node/web_fetch to the API failed here. Fetched the API live through `r.jina.ai` (returns the JSON verbatim):
  - `GET https://api.toonverse.net/api/series/search?q=new%20town%20massage` → `{"success":true,"data":[{"id":"bce642f9-6c6f-471b-b1d5-c8c6c2e3332e","title":"New Town Massage","slug":"new-town-massage","coverUrl":"https://cdn.toonverse.net/covers/new-town-massage.webp","author":"Basasak","score":1},…]}`.
  - `GET /api/series/slug/new-town-massage` → `success:true`, `id bce642f9…`, `title "New Town Massage"`, `slug "new-town-massage"`, `type "manhwa"`, `status "ongoing"`, **`isAdult true`**, `year "2026"`, `chapterCount 40`, `createdAt 2026-04-29T02:46:50Z`, **`updatedAt / lastChapterAt 2026-12-20T15:18:06Z`**, `genres:[Drama]`, `tags:[Work]`, description matching the MadaraDex title ("Ji Seongmin became a massage therapist…"). Render of `/series/new-town-massage` via Jina: *"40 chapters · 26.2K reads · 44 saved"*.
  - `GET /api/series/bce642f9-6c6f-471b-b1d5-c8c6c2e3332e/chapters?limit=3&order=desc` → `{"success":true,"data":{"chapters":[{"id":"7e89282e-…","number":40,"title":"Chapter 40","publishedAt":"2026-12-20T15:18:06.075Z","reads":27}, {"number":39,"publishedAt":"2026-12-15T16:54:19Z"}, {"number":38,"publishedAt":"2026-12-06T09:08:10Z"}],"chapterNumbers":[40,39,…,1],"total":40,"limit":3,"offset":0}}`.
  - `GET /api/series/search?q=wireless%20onahole` → exact match `{"id":"eec3c55f-1f5e-4b77-99c3-5b123ef4725c","title":"Wireless Onahole","slug":"wireless-onahole","author":"Swehwangjorongie","score":1}`; Jina render of `/series/wireless-onahole` → live page *"Wireless Onahole - Read Online Free on ToonVerse"* (9,406 bytes). Other adult titles seen: New Town Uncensored, I'm the Only Guy at the Massage Shop, Cleaning Service, Married Women's Exclusive Sauna, Banging My Way Through Sexpedia.
  - **Love and Risk is absent:** `q=love%20and%20risk` returned Another Love, Lovesick and Tired, I Love Amy… (no match); `/series/love-and-risk` rendered the generic ToonVerse landing shell, not a series page. Overlap is **2 of 3**.
- **Chapter pages (from the JS bundle, not yet live-verified):** `getChapterPages:(e,t)=>j(\`/reading/chapter/\${e}/\${t}\`).then(a=>a.chapter.pages)` where `e` is the series UUID and `t` the chapter number; `getChapters` calls `/series/{id}/chapters?limit&offset&order`. The SPA always sends `Authorization: Bearer <localStorage token>` when present, but search/series/chapters answered with no auth via the reader. Whether `/reading/chapter/{uuid}/{number}` returns `pages` anonymously, and whether those images are hotlink-protected, is the one open question before committing to ToonVerse.

**Paperback 0.9 fetchability:** would be a clean JSON extension (search → UUID/slug; details → `/series/slug/{slug}`; chapters → `/series/{uuid}/chapters` with pagination; pages → `/reading/chapter/{uuid}/{number}`). The API host is a separate subdomain that is blocked on some networks (observed here), while the web host is reachable — ironic failure mode for this machine, and a dependency on ToonVerse staying friendly to keyless API calls. Young platform with accounts/gamification in the bundle; catalogue overlap for Love and Risk missing; SPA HTML is useless for simple scraping.

## 3. MangaDistrict — `https://mangadistrict.com` — 55/100

- Local DNS for `mangadistrict.com` is poisoned/timed out; **DoH (Cloudflare) gave Cloudflare anycast IPs**, and `curl --resolve mangadistrict.com:443:104.21.9.252 -A "<Chrome UA>" https://mangadistrict.com/` → **200 OK**, 426,532 bytes, 14 s-ish, title *"HOME | MANGA DISTRICT - Read Scan - Manhwa"*.
- Home HTML contains **104 "madara"**, 141 "wp-manga", 71 "manga-title", 8 `wp-content/themes/madara`, 3 `wp-content/themes/madara-child` hits → it is a **WordPress Madara (child theme)** adult manhwa site, the same engine family as the legacy Mangahub/MadaraDex-adjacent stack (MadaraDex itself has diverged).
- The Yomu/Aidoku source list notes "mangadistrict.com is an adult manhwa site".
- **Overlap unverified:** `?s=new+town+massage&post_type=wp-manga` and `?s=wireless+onahole&post_type=wp-manga` returned `000` (connection reset/timeout on the search query during the probe), `?s=love+and+risk` returned 200 (351,331 bytes) but the first series links were Backlight Uncensored, Dragon Heat, etc. — no confirmed headliner match. None of the three titles appeared on the home page HTML.
- Verdict: attractive as an engineering target (classic Madara chapter AJAX endpoints, `/series/<slug>/`, well understood in this repo) and broad adult catalogue, but it does not yet satisfy the "same headliners" requirement; investigate only if ToonTop/ToonVerse both fail. Cloudflare + DNS barriers here; unknown image hotlinking.

## 4. SpecterScans — `https://specterscans.me` — 44/100

- `curl https://specterscans.me/` first returned **403** with a 4,574-byte *"Attention Required! | Cloudflare"* page, while a later probe reported 200 — intermittent challenge.
- Live remote fetch `r.jina.ai/https://specterscans.me/series/wireless-onahole` → **target returned 403**, page title **"Just a moment..."**, body "Performing security verification… This website uses a security service to protect itself against malicious bots" — a Cloudflare managed challenge on the actual series page.
- Search index shows the same series page: *"Wireless Onahole … Latest chapter Dec 3, 2026 … Korean manhwa by Swehwangjorongie and Ottogi, Drama and Romance, ongoing, 132 chapters"*. So **Wireless Onahole is indexed there**, but I could not read the page through the challenge.
- No evidence for New Town Massage or Love and Risk; looks like a smaller scanlation catalogue. Needs the repo's Cloudflare webview bypass and possibly cookie capture for every read; high reliability risk. Not recommended as primary.

## 5. ToonGod — `https://toongod.org` — 38/100

- Search index shows a Love and Risk page: `toongod.org/webtoon/love-and-risk/` — *"Love and Risk Manhwa … also known as 러브 앤 리스크 … on-going webtoon released in 2026 … written by Saekmashingong … Read the latest Manhwa Love and Risk all chapters in English at ToonGod"*. This is indexed/SEO text only, not a live fetch.
- `curl https://toongod.org/` → 000, SSL handshake timeout; `toongod.com` → 301 (172.67.150.202); Node fetch also timeout. Direct fetch from this ISP is blocked/unavailable, so search/details/chapters/pages could not be exercised. No live evidence for New Town Massage or Wireless Onahole. Unknown engine; likely a general webtoon aggregator. Not recommended.

## Other candidates screened and rejected

| Site | Result on 2026-12-24 |
|------|----------------------|
| `toonily.org` | 302 to `https://www.backtorr.com/feed/click/?…` ad-feed redirect — dead/parked domain. |
| `toonily.com`, `toonily.net`, `toonily.me` | Reset / untrusted cert / NXDOMAIN. |
| `hiperdex.com` | DoH-verified real IPs 104.21.9.252 / 172.67.131.50, but connection reset at SNI from here; no live catalogue evidence. Repo already contains a HiperDex extension, so it is not a new replacement. |
| `madaradex.org` | Alive (Jina render + GitHub issue/PR), but custom encrypted reader + Turnstile image protection (issue #21490, PR #1951); it is the incumbent being replaced. |
| `kunmanga.com`, `manhuaus.com` | 403 Cloudflare. |
| `omega-scans.com` | TLS certificate name mismatch (Node `ERR_TLS_CERT_ALTNAME_INVALID`). |
| `manhwa18.net` | Self-signed certificate. |
| `asurascans.com`, `comick.io`, `comick.dev`, `mangafire.to`, `harimanga.com`, `zinmanga.com`, `manhwatop.com`, `asuracomic.net`, `manhuascan.io` | Responded HTTP (200/301/302) but general/mainstream catalogues; no evidence of the three MadaraDex headliners and (except Zinmanga/Harimanga partly) not positioned for the same explicit adult-manhwa audience. Not ranked. |
| `18comic.vip`, `hentai20.io/.me`, `bato.to`, `nhentai.net`, `e-hentai.org`, `mangago.me`, `readmanhwa.com`, `manhwa-raw.com`, `hdporncomics.com`, `imhentai.xxx`, `manhwaid.com`, `manhwahand.com`, `manhwalist.com`, `manga18free.com`, `manhwaclan.com`, `mangabuddy.com`, `mangadex.org`, `mangareader.to` | Connection timeout / reset / DNS-blocked from this machine; no live evidence, not scored. |

## Recommendation

**Primary: ToonTop (`https://toontop.io`).** It is the only candidate with **all three MadaraDex headliners live**, direct, unchallenged, and with a fully observable read path: `/search?q=` (SSR JSON `ssrItems`) → `/titles/<id>-<slug>` (SSR chapter links, `isAdult:true`, status, 40 chapters for New Town Massage) → chapter page (embedded `"pages":[{url,width,height}…]`, 24 WebP images) → image CDN. Updates are competitive (New Town Massage ch. 40 on 2026-12-20, "5 days ago"; Raw variant updated "1 hour ago"; Wireless Onahole 135 ch / updated "1 week ago"; Love & Risk Raw 24 ch / "1 week ago"). Engineering notes for the implementation: plain HTML/Cheerio + JSON extraction; add Referer `https://toontop.io/` for `tb.ttfiles.site` image requests; rate-limit politely; no Cloudflare bypass or login needed unless a challenge appears later.

**Runner-up: ToonVerse (`https://manhwaverse.net`).** Cleanest API of any candidate (open JSON for search, series, chapters; UUID + chapter number; `isAdult`, `chapterCount`, timestamps, genres/tags all explicit), with New Town Massage (40 ch, updated 2026-12-20) and Wireless Onahole live. Choose it if ToonTop breaks or if Love and Risk is not required. Before committing, verify anonymous access to `GET /api/reading/chapter/{seriesUuid}/{chapterNumber}` → `chapter.pages` and whether those images need a Referer; also note `api.toonverse.net` was blocked by this ISP's DNS while `manhwaverse.net` worked.

**Not recommended now:** SpecterScans (Cloudflare "Just a moment" 403 on series pages), ToonGod (unreachable), MangaDistrict (port-friendly Madara stack but headliner overlap unconfirmed), and the remaining blocked/down candidates.

## Reproduction (key commands)

```bash
UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
# ToonTop — direct
curl -sS -m 25 -A "$UA" -o tt_search.html -w '%{http_code} %{size_download}\n' 'https://toontop.io/search?q=new+town+massage'
curl -sS -m 25 -A "$UA" -o tt_title.html  -w '%{http_code} %{size_download}\n' 'https://toontop.io/titles/oDb3ld20-new-town-massage'
curl -sS -m 25 -A "$UA" -e 'https://toontop.io/titles/oDb3ld20-new-town-massage' -o tt_ch.html \
     -w '%{http_code} %{size_download}\n' 'https://toontop.io/titles/oDb3ld20-new-town-massage/9YrEj6V8-chapter-40'
# page URL is inside tt_ch.html as "pages":[{"url":"https://tb.ttfiles.site/r/p/...webp",...}]
curl -sS -m 25 -A "$UA" -e 'https://toontop.io/' -o img.webp -w '%{http_code} %{size_download} %{content_type}\n' '<first page url>'   # 200 image/webp
curl -sS -m 25 -A "$UA" -o img_no_ref.tmp -w '%{http_code} %{size_download} %{content_type}\n' '<first page url>'                  # 403
# ToonVerse — site direct, API host via remote reader (API host is ISP-DNS-blocked here)
curl -sS -m 25 -A "$UA" -o mv_home.html -w '%{http_code} %{size_download}\n' 'https://manhwaverse.net/'
curl -sS -m 60 -A "$UA" -H 'X-Return-Format: text' 'https://r.jina.ai/https://api.toonverse.net/api/series/slug/new-town-massage'
curl -sS -m 60 -A "$UA" -H 'X-Return-Format: text' 'https://r.jina.ai/https://api.toonverse.net/api/series/bce642f9-6c6f-471b-b1d5-c8c6c2e3332e/chapters?limit=3&order=desc'
# MangaDistrict — DoH IP workaround
curl -sS -m 30 --resolve mangadistrict.com:443:104.21.9.252 -A "$UA" -o md_home.html -w '%{http_code} %{size_download}\n' 'https://mangadistrict.com/'
# SpecterScans / MadaraDex — live via remote reader
curl -sS -m 60 -A "$UA" 'https://r.jina.ai/https://specterscans.me/series/wireless-onahole'   # 403 Just a moment...
curl -sS -m 60 -A "$UA" 'https://r.jina.ai/https://madaradex.org/'                               # 200 MadaraDex home
# Status sources
curl -sS 'https://api.github.com/repos/keiyoushi/extensions-source/issues/21490'
curl -sS 'https://api.github.com/repos/manga-download/haruneko/pulls/1951/files'
```

### Sources
- [ToonTop home](https://toontop.io/) · [New Town Massage search](https://toontop.io/search?q=new+town+massage) · [New Town Massage title](https://toontop.io/titles/oDb3ld20-new-town-massage) · [New Town Massage ch. 40](https://toontop.io/titles/oDb3ld20-new-town-massage/9YrEj6V8-chapter-40) · [Love and Risk search](https://toontop.io/search?q=love+and+risk) · [Wireless Onahole search](https://toontop.io/search?q=wireless+onahole)
- [ToonVerse home](https://manhwaverse.net/) · [New Town Massage series](https://manhwaverse.net/series/new-town-massage) · [Wireless Onahole series](https://manhwaverse.net/series/wireless-onahole) · [ToonVerse API — series slug](https://api.toonverse.net/api/series/slug/new-town-massage)
- [MangaDistrict home](https://mangadistrict.com/)
- [SpecterScans Wireless Onahole](https://specterscans.me/series/wireless-onahole)
- [ToonGod Love and Risk](https://www.toongod.org/webtoon/love-and-risk/)
- [keiyoushi/extensions-source issue #21490 — MadaraDex broken](https://github.com/keiyoushi/extensions-source/issues/21490) · [haruneko PR #1951 — MadaraDex recode](https://github.com/manga-download/haruneko/pull/1951) · [MadaraDex](https://madaradex.org/) · [HiperDex](https://hiperdex.com/) · [Yomu/Aidoku sources list](https://github.com/Smexhy/yomu-aidoku-sources)
