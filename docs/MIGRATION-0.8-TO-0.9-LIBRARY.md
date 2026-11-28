# Migrating a 0.8-era library to the 0.9 extensions

_Last checked: 2026-11-28 against the user's Paperback-Archive.28-11-2026.12-54-40.pas5 (V5 backup)._

## 1. How the old (0.8) extensions saved the library

The old library entries came from Netsky's Madara-template extensions. Two facts from the 0.8 code
(.recon/madara-0.8-base.js, .recon/madaradex-0.8-shim.js, .recon/source.original.js):

- MadaraDex extended Madara without overriding usePostIds, so the template default applied:
  usePostIds = true (.recon/madara-0.8-base.js:114). The library therefore stored
  numeric WordPress post ids as mangaId (String(postId)), and the extension converted slug -> post id
  on demand, caching both directions in SourceStateManager.
- HiperDex did the same in the stock 0.8 build (chapterEndpoint = 1, no usePostIds override): numeric
  post-id mangaId, chapter id = last segment of the chapter URL.
- In 0.8 the chapter id is the href tail (idCleaner -> chapter-1) and the stored graph ids are
  $<sourceId>&<mangaId>+<chapterId>.

Conclusion: the old extensions did not use slugs as the primary library id - they used numeric post
ids and resolved slugs on the fly.

## 2. What the 0.9 extensions use

| Source | 0.9 mangaId | 0.9 chapterId |
| --- | --- | --- |
| MadaraDex | slug (love-quest) | chapter URL tail (chapter-3, unchanged from 0.8) |
| HiperDex | slug (unchanged from 0.8) | String(chapNum); number::apiChapterId only for duplicate chapter numbers |
| WebtoonXYZ | numeric post id, but slug ids are accepted for migrated entries | chapter URL tail |
| Mangahub / McReader | slug | unchanged |

The 0.9 app itself keeps stable UUIDs internally (__MANGA_INFO_V5, __SOURCE_MANGA_V5.id,
__LIBRARY_MANGA_V5), so a migration only has to fix the extension-level ids inside
__SOURCE_MANGA_V5.mangaId, __CHAPTER_V5.chapterId, the chapter graph ids and the progress markers
that reference them.

## 3. What the user's actual V5 backup contained

Parsed from Paperback-Archive.28-11-2026.12-54-40.pas5 (39 zip boxes, 3,432 source mangas, 84,729
chapters / progress markers, 1,409 library entries):

| source | entries | library state found | verdict |
| --- | ---: | --- | --- |
| HiperDex | 783 series / 10,179 chapters | 448 slug mangaId + 335 numeric post-id mangaId; chapter ids are six different legacy formats (chapter-N, <slug>/chapter-N, <slug>/N, N, absolute hiperdex.top URLs, <slug>/chapter-3-2) | chapter rows do not match 0.9 -> chapters do not open / progress lost; numeric entries also 404 |
| MadaraDex | 190 series / 2,721 chapters | mangaId is the numeric post id (188 of 190; 2 are slugs); chapter ids are chapter-N | detail pages 404 -> title does not open |
| WebtoonXYZ | 678 / 15,814 | slug mangaId | already accepted by the 0.9 extension |
| Mangahub | 200 / 12,109 | slug mangaId, numeric chapter ids | compatible |
| McReader | 958 / 27,810 | slug mangaId, legacy *-chapter-N-eng-li chapter ids | extension-specific; not part of this migration |

This is exactly the "many does not work for HiperDex and MadaraDex" symptom: the entries open with a
broken chapter list (HiperDex) or fail on the detail request (MadaraDex).

## 4. Migration strategy (two layers)

### Layer A - extension compatibility (no backup change required)

- HiperDex: getChapterDetails falls back to chapter.chapNum when the stored chapterId is a legacy
  format, so old rows stay readable.
- MadaraDex: a numeric mangaId is resolved to the current slug through
  GET https://madaradex.org/?p=<postId> (WordPress 301 -> /title/<slug>/), cached in app state; the
  returned SourceManga.mangaId keeps the original numeric id so the stored chapter/progress keys stay
  stable.

Layer A alone makes the existing library usable; chapter rows keep their legacy ids until the next
chapter-list refresh.

### Layer B - verified backup migration (the clean path)

Stale-slug check: the site renames titles and rewrites slugs (adding hash suffixes such as
`secret-class-2189798d`, or completely new names). Every HiperDex slug in the backup is validated against
the live sitemap (`https://hiperdex.com/sitemap-series.xml`, 5,131 slugs, fetched through the reader
proxy). Slugs that no longer exist are remapped from the sitemap (same base + hash suffix) or the site
search (stored title vs result title), and the remap is applied by the migration tool
(`--hiperdex-slug-map`, default `tools/migrate/data/hiperdex-slug-remap.json`).

tools/migrate/migrate-pas-backup.mjs rewrites the ids to the canonical 0.9 values and writes a new
.pas5; tools/migrate/verify-backup.mjs independently validates the result:

- MadaraDex mangaId: numeric -> slug via tools/migrate/data/madaradex-id-map.json (?p=<id>
  resolution through the r.jina.ai reader proxy, because the site is ISP-blocked here).
- HiperDex mangaId: numeric post id -> slug via tools/migrate/data/hiperdex-id-map.json (the new
  SPA has no post-id URL, so the resolver matches the stored title against the site's rendered
  /search results and keeps exact/containment confidence in the map).
- HiperDex chapterId: legacy format -> the chapter number derived from the legacy id
  (chapter-10_1 -> 10.1), falling back to chapNum.
- Chapter graph ids and every progress marker rewritten consistently; counts, references and library
  links validated before writing. Duplicate-number chapters (4 in this backup) are kept on their
  legacy id and listed in the report - they stay readable via Layer A.

## 5. Running it

See tools/migrate/README.md. Short version:

~~~powershell
node tools/migrate/resolve-madaradex-ids.mjs
node tools/migrate/migrate-pas-backup.mjs --in "<backup>.pas5" --dry-run
node tools/migrate/migrate-pas-backup.mjs --in "<backup>.pas5" --out "<backup>.migrated.pas5"
node tools/migrate/verify-backup.mjs --in "<backup>.migrated.pas5"
~~~

Restore the generated file through Paperback -> Settings -> Backups. Keep the original backup file;
the tool never overwrites it.

## 6. Result on this backup (2026-11-28)

```
input : Paperback-Archive.28-11-2026.12-54-40.pas5          9,063,281 bytes
output: Paperback-Archive.28-11-2026.12-54-40.migrated.pas5 8,096,703 bytes
```

| result | value |
| --- | --- |
| source mangas | 3,432 (unchanged) |
| chapters / progress markers | 84,729 / 84,729 (unchanged, 13,864 graph ids rewritten) |
| library entries | 1,409 (unchanged) |
| orphan / dangling references | 0 |
| MadaraDex mangaIds migrated | 187 of 188 numeric (1 collides with an existing slug entry) |
| HiperDex mangaIds migrated | 283 (329 resolved; 46 collide with existing slug entries) |
| HiperDex chapterIds canonicalised | 9,765 (4 duplicate-number chapters kept on legacy id) |
| unresolved legacy ids | 6 (4 are bookmarked; they are listed in the local migration report) |
| stale slugs remapped (site renames) | 225 of 289 |
| slugs still invalid | 135 total, only 35 bookmarked (31 are duplicates of a working entry, 4 need re-adding) |

Every library entry now opens with the current extensions except:

- **30 HiperDex duplicate entries** that collapse onto a title already bookmarked under its current
  slug. The slug entries work; delete the numeric duplicate in the app (the report lists them).
- **3 HiperDex titles** whose new slug could not be determined (the site search has no match; the
  titles may have been removed or renamed). Re-add them from search.

These numbers come from `migration-report.md` (regenerate it with the tool) and the independent
`verify-backup.mjs` run (PASS).

## 7. Caveats

- Extension ids are per-extension: if a source is later replaced by another implementation its ids may
  change again; re-run the verifier after restoring and spot-check a few entries.
- MadaraDex chapter URL tails are kept verbatim. The current site mixes chapter-40 and chapter41 href
  styles; a chapter whose old tail does not exist on the new site will 404 even though the title and
  chapter list work (the majority of tails match).
- Duplicate chapter numbers (HiperDex side stories) cannot be mapped offline; they are reported.
- The .pas5 boxes use JSON for every map; the writer keeps the same box names/order, so the app
  restore path is unchanged.