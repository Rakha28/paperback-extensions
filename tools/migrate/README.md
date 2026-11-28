# tools/migrate — .pas5 library migration

Two small Node scripts (no dependencies) that fix a Paperback V5 backup (.pas5) whose library entries
were saved by older HiperDex/MadaraDex extension versions.

| script | purpose |
| --- | --- |
| migrate-pas-backup.mjs | rewrite legacy extension ids to the ids the current 0.9 extensions return, then write a restorable .pas5 |
| verify-backup.mjs | structural validator: zip integrity, JSON boxes, graph-id consistency, reference integrity |
| resolve-madaradex-ids.mjs | build data/madaradex-id-map.json (legacy WordPress post id -> current /title/<slug>/ slug) |
| resolve-hiperdex-ids.mjs | build data/hiperdex-id-map.json (legacy post id -> slug via the site search page) |
| data/*-id-map.json | cached id maps produced by the resolvers |

## Why this is needed

Paperback backups store extension-level ids inside the app's internal graph ids
($<sourceId>&<mangaId>+<chapterId>). Older extensions used different ids than the 0.9 ones:

| source | old id | current 0.9 id |
| --- | --- | --- |
| MadaraDex | mangaId = numeric WordPress post id ("2834") | mangaId = slug ("love-quest") |
| HiperDex | mangaId numeric for 335 of 783 entries (post ids); chapterId mixed: chapter-1, <slug>/chapter-01, <slug>/1, 1, full URLs, <slug>/chapter-3-2 | mangaId = slug; chapterId String(chapNum) ("1", "10.1"); number::apiChapterId only for duplicate chapter numbers |

Restoring an unmigrated backup therefore leaves MadaraDex entries that 404 and HiperDex chapter
rows whose ids no longer match.

## Usage

~~~powershell
# 1. resolve MadaraDex legacy post ids once (writes tools/migrate/data/madaradex-id-map.json)
node tools/migrate/resolve-madaradex-ids.mjs

# 2. dry run first: report only, no output backup
node tools/migrate/migrate-pas-backup.mjs --in "C:\path\Paperback-Archive.pas5" --dry-run

# 3. write the migrated backup + report + optional audit CSV
node tools/migrate/migrate-pas-backup.mjs --in "C:\path\Paperback-Archive.pas5" --out "C:\path\Paperback-Archive.migrated.pas5" --report "C:\path\migration-report.md" --csv "C:\path\mapping.csv"

# 4. independently validate the result
node tools/migrate/verify-backup.mjs --in "C:\path\Paperback-Archive.migrated.pas5"
~~~

Options: --id-map <file> (default tools/migrate/data/madaradex-id-map.json), --force (write even if
validation fails), --dump (JSON summary on stdout). Exit codes: 0 ok, 1 validation failed, 2 bad args.

The original backup is never modified. Restore the generated file in Paperback through
Settings -> Backups / share-to-app, and keep a copy of the original backup.

## What the tool rewrites

- __SOURCE_MANGA_V5: mangaId for numeric MadaraDex entries.
- __CHAPTER_V5-*: chapter chapterId, the chapter graph id (id) and the box key.
- __CHAPTER_PROGRESS_MARKER_V5-*: the marker id / chapter reference when its chapter moved.
- Everything else (__MANGA_INFO_V5, __LIBRARY_MANGA_V5, __LIBRARY_TAB_V5,
  __MANAGED_COLLECTION_SNAPSHOT_V5) is preserved at the JSON value level.

Chapter numbers are taken from the legacy chapterId first (chapter-10_1 -> 10.1, full URLs -> their
trailing number) and only then from the stored chapNum, because older extensions sometimes stored a
wrong chapNum.

Known residual: chapters whose number genuinely repeats inside one series cannot be mapped offline
(the 0.9 extension appends ::apiChapterId for those). They are left on their legacy id, stay readable
through the extension's legacy-id fallback, and are listed in the report.

## Stale slugs (site renames)

HiperDex renames titles and rewrites slugs (hash suffixes, new names). The migration tool applies a slug
remap by default (`data/hiperdex-slug-remap.json`). To rebuild it:

~~~powershell
# fetch the live sitemap and list every HiperDex id that is not valid anymore
node tools/migrate/validate-sitemap.mjs

# remap those ids from the sitemap / site search (resumable)
node tools/migrate/remap-hiperdex-slugs.mjs

# optional: second pass with site search for the leftovers
node tools/migrate/remap-hiperdex-lastchance.mjs
~~~

Review `data/hiperdex-slug-remap.unresolved.json` for ids that could not be matched; add manual entries
to `data/hiperdex-slug-remap.json` (`{"old-slug": {"slug": "new-slug"}}`) and re-run the migration.
`tools/migrate/append-report-appendix.mjs` appends the duplicate/unique breakdown to the report.

## Collisions, unresolved ids and the report

If a numeric legacy id resolves to a slug that already exists as a separate backup entry, the two
entries would end up with the same mangaId and their chapter graph ids would collide. The tool keeps
the entry that already had the slug and leaves the duplicate on its numeric id (both are listed in the
report, marked [library] when bookmarked). MadaraDex duplicates still open because the extension
resolves numeric ids at runtime; HiperDex duplicates do not - delete the duplicate entry in the app,
the slug entry is the working one.

Ids that could not be resolved at all stay unchanged and are listed under "Unresolved legacy ids".
Re-running the resolvers is idempotent and only fills gaps, so an unresolved id can be fixed later by
adding it to the appropriate data/*-id-map.json and re-running the migration.
