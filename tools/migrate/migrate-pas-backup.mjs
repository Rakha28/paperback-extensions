#!/usr/bin/env node
/**
 * migrate-pas-backup.mjs — migrate a Paperback V5 (.pas5) backup across extension ID changes.
 *
 * Older HiperDex/MadaraDex extensions saved library entries with different ids than the current
 * 0.9 extensions expect, so a restored backup shows entries that fail to load:
 *   - HiperDex  chapterId used to be "<slug>/chapter-01", "chapter-1", "1", "<slug>/1",
 *               "https://hiperdex.top/manga/<slug>/N", "<slug>/chapter-3-2", ...
 *               the 0.9 extension now uses String(chapNum), or "number::apiChapterId" for duplicate numbers.
 *   - MadaraDex mangaId used to be a numeric WordPress post id ("2834"); 0.9 uses the slug.
 *               its chapterId ("chapter-3") is unchanged.
 *
 * This tool rewrites the backup graph ids consistently:
 *   source-manga mangaId, chapter chapterId, the chapter graph id
 *   "$<sourceId>&<mangaId>+<chapterId>", and every chapter-progress marker referencing it.
 *
 * Usage:
 *   node tools/migrate/migrate-pas-backup.mjs --in <backup.pas5> [--out <out.pas5>]
 *        [--id-map tools/migrate/data/madaradex-id-map.json] [--dry-run] [--force]
 *        [--report <report.md>] [--csv <mapping.csv>] [--dump]
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// ---------------------------------------------------------------------------------------------
// minimal zip read / write (deflate, no zip64 — Paperback backups are small enough)
// ---------------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function readZip(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip archive (no end-of-central-directory record): " + file);
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let p = cdOffset;
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("corrupt central directory entry #" + n);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error("corrupt local header for " + name);
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    const data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
    if (data.length !== size) throw new Error("size mismatch for " + name);
    entries.push({ name, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function writeZip(file, entries) {
  const dosTime = 0x5f5c;
  const dosDate = 0x543c;
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const data = entry.data;
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, comp);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cdStart = offset;
  let cdSize = 0;
  for (const c of central) { chunks.push(c); cdSize += c.length; }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdStart, 16);
  eocd.writeUInt16LE(0, 20);
  chunks.push(eocd);
  fs.writeFileSync(file, Buffer.concat(chunks));
}

// ---------------------------------------------------------------------------------------------
// backup model helpers
// ---------------------------------------------------------------------------------------------

const BOX = {
  library: "__LIBRARY_MANGA_V5",
  tabs: "__LIBRARY_TAB_V5",
  managed: "__MANAGED_COLLECTION_SNAPSHOT_V5",
  mangaInfo: "__MANGA_INFO_V5",
  sourceManga: "__SOURCE_MANGA_V5",
  chapterPrefix: "__CHAPTER_V5",
  markerPrefix: "__CHAPTER_PROGRESS_MARKER_V5",
};

function parseArgs(argv) {
  const args = { dryRun: false, force: false, dump: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(a + " needs a value");
      i += 1;
      return v;
    };
    if (a === "--in") args.in = next();
    else if (a === "--out") args.out = next();
    else if (a === "--id-map") args.idMapFile = next();
    else if (a === "--madaradex-map") args.madaraDexMapFile = next();
    else if (a === "--hiperdex-map") args.hiperDexMapFile = next();
    else if (a === "--hiperdex-slug-map") args.hiperDexSlugMapFile = next();
    else if (a === "--report") args.report = next();
    else if (a === "--csv") args.csv = next();
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--force") args.force = true;
    else if (a === "--dump") args.dump = true;
    else if (a === "--help" || a === "-h") args.help = true;
    else throw new Error("unknown argument: " + a);
  }
  return args;
}

function loadBox(entry) {
  try {
    const value = JSON.parse(entry.data.toString("utf8"));
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("box is not a JSON object");
    return value;
  } catch (err) {
    throw new Error("cannot parse box " + entry.name + ": " + err.message);
  }
}

function loadIdMap(file) {
  if (!file || !fs.existsSync(file)) return new Map();
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const raw = JSON.parse(text);
  const map = new Map();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") map.set(key, value);
    else if (value && typeof value === "object" && typeof value.slug === "string") map.set(key, value.slug);
  }
  return map;
}

const CHAPTER_HREF_NUMBER = /(?:chapter|ch)[^0-9]*(\d+(?:[._-]\d+)?)/i;
const BARE_NUMBER = /^(\d+(?:[._-]\d+)?)$/;

function chapterNumberFromLegacyId(chapterId) {
  const id = String(chapterId === null || chapterId === undefined ? "" : chapterId).trim().replace(/\/+$/, "");
  if (id === "") return undefined;
  const lastSegment = id.split("/").pop() || "";
  const match = BARE_NUMBER.exec(lastSegment) || CHAPTER_HREF_NUMBER.exec(id);
  if (!match) return undefined;
  const numeric = Number(String(match[1]).replace(/[_-]/g, "."));
  return Number.isFinite(numeric) ? numeric : undefined;
}

/** Chapter number for a HiperDex row: the legacy chapterId is more reliable than the stored chapNum. */
function hiperDexChapterNumber(chapter) {
  const fromId = canonicalNumber(chapterNumberFromLegacyId(chapter.chapterId));
  if (fromId !== undefined) return fromId;
  return canonicalNumber(chapter.chapNum);
}

function canonicalNumber(value) {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return undefined;
  return String(numeric);
}

// ---------------------------------------------------------------------------------------------
// migration
// ---------------------------------------------------------------------------------------------

function migrate(input, output, idMaps, slugMap) {
  const entries = readZip(input);
  const names = entries.map((e) => e.name);
  const boxes = new Map();
  for (const entry of entries) if (entry.name.startsWith("__")) boxes.set(entry.name, loadBox(entry));

  const sourceMangaBox = boxes.get(BOX.sourceManga);
  const libraryBox = boxes.get(BOX.library);
  const mangaInfoBox = boxes.get(BOX.mangaInfo);
  if (!sourceMangaBox || !libraryBox || !mangaInfoBox) {
    throw new Error("not a V5 backup: expected " + BOX.sourceManga + ", " + BOX.library + " and " + BOX.mangaInfo);
  }

  const sourceMangaCount = Object.keys(sourceMangaBox).length;
  const chapterBoxNames = names.filter((n) => n.startsWith(BOX.chapterPrefix));
  const markerBoxNames = names.filter((n) => n.startsWith(BOX.markerPrefix));
  const chapterTotal = chapterBoxNames.reduce((sum, n) => sum + Object.keys(boxes.get(n)).length, 0);
  const markerTotal = markerBoxNames.reduce((sum, n) => sum + Object.keys(boxes.get(n)).length, 0);

  const chaptersBySourceManga = new Map();
  for (const boxName of chapterBoxNames) {
    for (const chapter of Object.values(boxes.get(boxName))) {
      const sourceMangaId = chapter.sourceManga && chapter.sourceManga.id;
      if (!sourceMangaId) continue;
      if (!chaptersBySourceManga.has(sourceMangaId)) chaptersBySourceManga.set(sourceMangaId, []);
      chaptersBySourceManga.get(sourceMangaId).push(chapter);
    }
  }

  const stats = { bySource: {}, hiperDexKeptLegacy: [], unresolvedMangaIds: [], duplicateSlugs: [], slugRemapped: 0, changedChapters: 0, changedSources: 0, mapping: [] };
  const bump = (sourceId, field) => {
    if (!stats.bySource[sourceId]) stats.bySource[sourceId] = { series: 0, chapters: 0, mangaIdChanged: 0, chapterIdChanged: 0, keptLegacy: 0 };
    stats.bySource[sourceId][field] += 1;
  };

  function titleOf(internalId) {
    const record = sourceMangaBox[internalId];
    const info = record && mangaInfoBox[record.mangaInfo && record.mangaInfo.id];
    if (!info) return "";
    if (typeof info.primaryTitle === "string") return info.primaryTitle;
    if (Array.isArray(info.titles) && typeof info.titles[0] === "string") return info.titles[0];
    return "";
  }

  // HiperDex duplicate chapter numbers (canonical id cannot be derived offline for those)
  const duplicateNumbers = new Map();
  for (const [sourceMangaId, chapters] of chaptersBySourceManga) {
    const record = sourceMangaBox[sourceMangaId];
    if (!record || record.sourceId !== "HiperDex") continue;
    const counts = new Map();
    for (const chapter of chapters) {
      const number = hiperDexChapterNumber(chapter);
      if (number === undefined) continue;
      counts.set(number, (counts.get(number) || 0) + 1);
    }
    const duplicates = new Set();
    for (const [number, count] of counts) if (count > 1) duplicates.add(number);
    duplicateNumbers.set(sourceMangaId, duplicates);
  }

  // source manga id mapping
  const candidates = [];
  for (const [internalId, record] of Object.entries(sourceMangaBox)) {
    const sourceId = record.sourceId;
    bump(sourceId, "series");
    const oldMangaId = String(record.mangaId);
    let newMangaId = oldMangaId;
    if ((sourceId === "MadaraDex" || sourceId === "HiperDex") && /^\d+$/.test(oldMangaId)) {
      const map = idMaps[sourceId];
      const slug = map ? map.get(oldMangaId) : undefined;
      if (slug) newMangaId = slug;
      else stats.unresolvedMangaIds.push({ sourceId, mangaId: oldMangaId, internalId, title: titleOf(internalId) });
    }
    // A stale slug saved by an older extension (site renames add hash suffixes / new names).
    if (sourceId === "HiperDex" && slugMap) {
      const remapped = slugMap.get(newMangaId);
      if (remapped && remapped !== newMangaId) {
        newMangaId = remapped;
        stats.slugRemapped += 1;
      }
    }
    candidates.push({ internalId, sourceId, oldMangaId, newMangaId });
  }
  // Several backup entries can collapse onto one live title (censored/uncensored duplicates, or a
  // numeric id whose live slug is already used by a slug-based entry). Every source manga must keep a
  // unique mangaId or their chapter graph ids collide. Keep an already-slug entry (otherwise the
  // lowest legacy id); leave the others on their numeric id - the extension resolves those at runtime.
  const targetGroups = new Map();
  for (const candidate of candidates) {
    const key = candidate.sourceId + "|" + candidate.newMangaId;
    if (!targetGroups.has(key)) targetGroups.set(key, []);
    targetGroups.get(key).push(candidate);
  }
  for (const [key, group] of targetGroups) {
    if (group.length < 2) continue;
    const keeper =
      group.find((candidate) => candidate.newMangaId === candidate.oldMangaId) ||
      group.slice().sort((a, b) => a.oldMangaId.localeCompare(b.oldMangaId, undefined, { numeric: true }))[0];
    const slug = key.slice(key.indexOf("|") + 1);
    for (const loser of group) {
      if (loser === keeper) continue;
      loser.newMangaId = loser.oldMangaId;
      stats.duplicateSlugs.push({ sourceId: loser.sourceId, mangaId: loser.oldMangaId, title: titleOf(loser.internalId), slug, keptMappedLegacyId: keeper.oldMangaId, inLibrary: libraryBox ? Object.values(libraryBox).some((entry) => (entry.attachedSources || []).some((ref) => ref && ref.id === loser.internalId)) : false });
    }
  }
  const sourceMangaNewId = new Map();
  for (const candidate of candidates) {
    sourceMangaNewId.set(candidate.internalId, candidate.newMangaId);
    if (candidate.newMangaId !== candidate.oldMangaId) {
      stats.changedSources += 1;
      bump(candidate.sourceId, "mangaIdChanged");
    }
  }

  // chapter id mapping
  const chapterNewId = new Map();
  for (const [sourceMangaId, chapters] of chaptersBySourceManga) {
    const record = sourceMangaBox[sourceMangaId];
    if (!record) continue;
    const sourceId = record.sourceId;
    const oldMangaId = String(record.mangaId);
    const newMangaId = sourceMangaNewId.get(sourceMangaId) || oldMangaId;
    const duplicates = duplicateNumbers.get(sourceMangaId);
    for (const chapter of chapters) {
      bump(sourceId, "chapters");
      const oldChapterId = String(chapter.chapterId === null || chapter.chapterId === undefined ? "" : chapter.chapterId);
      let newChapterId = oldChapterId;
      let keptLegacy = false;
      if (sourceId === "HiperDex") {
        const number = hiperDexChapterNumber(chapter);
        const isDuplicate = number !== undefined && duplicates !== undefined && duplicates.has(number);
        if (number === undefined) {
          keptLegacy = true;
          stats.hiperDexKeptLegacy.push({ mangaId: oldMangaId, chapterId: oldChapterId, reason: "no chapter number" });
        } else if (isDuplicate) {
          keptLegacy = true;
          stats.hiperDexKeptLegacy.push({ mangaId: oldMangaId, chapterId: oldChapterId, reason: "duplicate chapter number " + number });
        } else {
          newChapterId = number;
        }
      }
      if (keptLegacy) bump(sourceId, "keptLegacy");
      if (newChapterId !== oldChapterId) bump(sourceId, "chapterIdChanged");
      const oldGraphId = "$" + sourceId + "&" + oldMangaId + "+" + oldChapterId;
      const newGraphId = "$" + sourceId + "&" + newMangaId + "+" + newChapterId;
      const oldStoredId = typeof chapter.id === "string" && chapter.id !== "" ? chapter.id : oldGraphId;
      const changed = newGraphId !== oldStoredId || newChapterId !== oldChapterId;
      const mapping = { changed, newChapterId, newGraphId, sourceMangaId, oldGraphId: oldStoredId, keptLegacy };
      chapterNewId.set(oldGraphId, mapping);
      if (typeof chapter.id === "string" && chapter.id !== oldGraphId) chapterNewId.set(chapter.id, mapping);
    }
  }

  // apply source manga rewrite
  for (const [internalId, record] of Object.entries(sourceMangaBox)) {
    const newId = sourceMangaNewId.get(internalId);
    if (newId !== undefined) record.mangaId = newId;
  }

  // apply chapter rewrite
  for (const boxName of chapterBoxNames) {
    const box = boxes.get(boxName);
    const rewritten = {};
    for (const [key, chapter] of Object.entries(box)) {
      const mapping = chapterNewId.get(key) || chapterNewId.get(chapter.id);
      if (!mapping || !mapping.changed) { rewritten[key] = chapter; continue; }
      const updated = Object.assign({}, chapter, { chapterId: mapping.newChapterId, id: mapping.newGraphId });
      rewritten[mapping.newGraphId] = updated;
      stats.changedChapters += 1;
      stats.mapping.push({ source: sourceMangaBox[mapping.sourceMangaId] ? sourceMangaBox[mapping.sourceMangaId].sourceId : "", oldGraphId: mapping.oldGraphId, newGraphId: mapping.newGraphId });
    }
    boxes.set(boxName, rewritten);
  }

  // apply progress marker rewrite
  let markersRewritten = 0;
  for (const boxName of markerBoxNames) {
    const box = boxes.get(boxName);
    const rewritten = {};
    for (const [key, marker] of Object.entries(box)) {
      const ref = marker.chapter && typeof marker.chapter === "object" ? marker.chapter.id : undefined;
      const mapping = chapterNewId.get(key) || (typeof ref === "string" ? chapterNewId.get(ref) : undefined);
      if (!mapping || !mapping.changed) { rewritten[key] = marker; continue; }
      const updated = Object.assign({}, marker, { id: mapping.newGraphId, chapter: Object.assign({}, marker.chapter, { id: mapping.newGraphId }) });
      rewritten[mapping.newGraphId] = updated;
      markersRewritten += 1;
    }
    boxes.set(boxName, rewritten);
  }

  // validation
  const chapterIdSet = new Set();
  for (const boxName of chapterBoxNames) for (const key of Object.keys(boxes.get(boxName))) chapterIdSet.add(key);
  let danglingMarkersAfter = 0;
  for (const boxName of markerBoxNames) {
    for (const marker of Object.values(boxes.get(boxName))) {
      const ref = marker.chapter && marker.chapter.id;
      if (typeof ref === "string" && !chapterIdSet.has(ref)) danglingMarkersAfter += 1;
    }
  }
  let orphanChapters = 0;
  for (const boxName of chapterBoxNames) {
    for (const chapter of Object.values(boxes.get(boxName))) {
      const ref = chapter.sourceManga && chapter.sourceManga.id;
      if (typeof ref === "string" && !sourceMangaBox[ref]) orphanChapters += 1;
    }
  }
  let orphanLibrary = 0;
  for (const library of Object.values(libraryBox)) {
    for (const ref of library.attachedSources || []) {
      if (ref && typeof ref.id === "string" && !sourceMangaBox[ref.id]) orphanLibrary += 1;
    }
  }
  const chapterCountAfter = chapterBoxNames.reduce((sum, n) => sum + Object.keys(boxes.get(n)).length, 0);
  const markerCountAfter = markerBoxNames.reduce((sum, n) => sum + Object.keys(boxes.get(n)).length, 0);
  const validation = {
    sourceMangaCount: { before: sourceMangaCount, after: Object.keys(sourceMangaBox).length },
    chapters: { before: chapterTotal, after: chapterCountAfter },
    markers: { before: markerTotal, after: markerCountAfter, rewritten: markersRewritten },
    library: { count: Object.keys(libraryBox).length },
    orphanChapters,
    orphanLibraryEntries: orphanLibrary,
    danglingMarkersAfter,
  };
  const failed = orphanChapters > 0 || orphanLibrary > 0 || chapterCountAfter !== chapterTotal || markerCountAfter !== markerTotal;

  for (const entry of entries) {
    const box = boxes.get(entry.name);
    if (box) entry.data = Buffer.from(JSON.stringify(box), "utf8");
  }

  return {
    input, out: output, entries, stats, validation, failed,
    counts: { sourceMangaCount, chapterTotal, markerTotal, libraryCount: Object.keys(libraryBox).length },
  };
}

// ---------------------------------------------------------------------------------------------

function formatReport(result, options) {
  const stats = result.stats;
  const validation = result.validation;
  const counts = result.counts;
  const lines = [];
  lines.push("# .pas5 library migration report", "");
  lines.push("- Input: " + path.basename(result.input) + " (" + fs.statSync(result.input).size.toLocaleString() + " bytes)");
  lines.push("- Output: " + path.basename(result.out) + (options.dryRun ? " (dry run — not written)" : ""));
  lines.push("- Generated: " + new Date().toISOString(), "");
  lines.push("## Backup contents", "");
  lines.push("| box | records |", "| --- | ---: |");
  lines.push("| library mangas | " + counts.libraryCount + " |");
  lines.push("| source mangas | " + counts.sourceMangaCount + " |");
  lines.push("| chapters | " + counts.chapterTotal + " |");
  lines.push("| chapter progress markers | " + counts.markerTotal + " |");
  lines.push("", "## Transformations per source", "");
  lines.push("| source | series | chapters | mangaId rewritten | chapterId rewritten | kept legacy |", "| --- | ---: | ---: | ---: | ---: | ---: |");
  const sourceIds = Object.keys(stats.bySource).sort((a, b) => stats.bySource[b].chapters - stats.bySource[a].chapters);
  for (const sourceId of sourceIds) {
    const s = stats.bySource[sourceId];
    if (s.mangaIdChanged === 0 && s.chapterIdChanged === 0) continue;
    lines.push("| " + sourceId + " | " + s.series + " | " + s.chapters + " | " + s.mangaIdChanged + " | " + s.chapterIdChanged + " | " + s.keptLegacy + " |");
  }
  lines.push("", "Total chapter graph ids rewritten: " + stats.changedChapters + "; source manga ids rewritten: " + stats.changedSources + ".", "");
  if (stats.unresolvedMangaIds.length > 0) {
    lines.push("## Unresolved legacy ids (left unchanged)", "");
    lines.push("These ids could not be mapped to a current slug. The extension's runtime fallback still tries them:", "");
    for (const item of stats.unresolvedMangaIds) lines.push("- " + item.sourceId + " " + item.mangaId + (item.title ? " — " + item.title : ""));
    lines.push("");
  }
  if (stats.duplicateSlugs.length > 0) {
    lines.push("## Legacy entries collapsing onto one live title (left on their numeric id)", "");
    lines.push("Both backup entries point at the same current title. Only the entry that already had the slug keeps it; the duplicate stays on its numeric id so the two cannot fight over the same chapter keys.", "");
    lines.push("What this means in the app:", "");
    lines.push("- MadaraDex: the numeric duplicate is still resolvable at runtime by the extension (it maps /?p=<postId> to the slug), so both entries open; remove whichever you do not want.", "");
    lines.push("- HiperDex: the current extension has no numeric-id lookup, so the numeric duplicate will fail to open. Its slug twin works - delete the duplicate entry in the app. Reading progress recorded on the deleted duplicate is not transferred.", "");
    lines.push("Entries marked [library] are the ones currently bookmarked; they are the ones you will see in the library.", "");
    for (const item of stats.duplicateSlugs) lines.push("- [" + (item.inLibrary ? "library" : "not in library") + "] " + item.sourceId + " id " + item.mangaId + (item.title ? " (" + item.title + ")" : "") + " also maps to " + item.slug + " - kept by id " + item.keptMappedLegacyId);
    lines.push("");
  }
  if (stats.hiperDexKeptLegacy.length > 0) {
    lines.push("## HiperDex chapters kept on their legacy id", "");
    lines.push("These are duplicate chapter numbers (the 0.9 extension emits number::apiChapterId for those, which cannot be derived offline). They stay readable through the extension's legacy-id fallback; only refresh association may differ.", "");
    const groups = new Map();
    for (const item of stats.hiperDexKeptLegacy) {
      const key = item.mangaId + " — " + item.reason;
      groups.set(key, (groups.get(key) || 0) + 1);
    }
    for (const kv of Array.from(groups.entries()).sort((a, b) => b[1] - a[1])) lines.push("- " + kv[0] + " (" + kv[1] + " chapter(s))");
    lines.push("");
  }
  lines.push("## Validation", "");
  lines.push("| check | result |", "| --- | --- |");
  lines.push("| source manga count unchanged | " + (validation.sourceMangaCount.before === validation.sourceMangaCount.after ? "PASS" : "FAIL") + " |");
  lines.push("| chapter count unchanged | " + (validation.chapters.before === validation.chapters.after ? "PASS" : "FAIL") + " |");
  lines.push("| progress marker count unchanged | " + (validation.markers.before === validation.markers.after ? "PASS" : "FAIL") + " |");
  lines.push("| orphan chapters referencing missing source mangas | " + validation.orphanChapters + " (must be 0) |");
  lines.push("| library entries referencing missing source mangas | " + validation.orphanLibraryEntries + " (must be 0) |");
  lines.push("| progress markers referencing missing chapters | " + validation.danglingMarkersAfter + " |");
  lines.push("", "OVERALL: " + (result.failed ? "FAILED" : "OK"), "");
  lines.push("## Restore", "");
  lines.push("1. Copy " + path.basename(result.out) + " to the device.");
  lines.push("2. Share/open the file, choose Paperback, confirm Restore Backup.");
  lines.push("3. Open a HiperDex/MadaraDex library entry and check chapters + reading progress.", "");
  return lines.join("\n");
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("usage: node migrate-pas-backup.mjs --in <backup.pas5> [--out <out.pas5>] [--id-map <map.json>] [--dry-run] [--force] [--report <report.md>] [--csv <map.csv>]");
    return;
  }
  if (!options.in) { console.error("error: --in <backup.pas5> is required"); process.exit(2); }
  const dataDir = path.join(process.cwd(), "tools", "migrate", "data");
  const madaraDexMapFile = options.madaraDexMapFile || options.idMapFile || path.join(dataDir, "madaradex-id-map.json");
  const hiperDexMapFile = options.hiperDexMapFile || path.join(dataDir, "hiperdex-id-map.json");
  const hiperDexSlugMapFile = options.hiperDexSlugMapFile || path.join(dataDir, "hiperdex-slug-remap.json");
  const idMaps = { MadaraDex: loadIdMap(madaraDexMapFile), HiperDex: loadIdMap(hiperDexMapFile) };
  const slugMap = loadIdMap(hiperDexSlugMapFile);
  if (idMaps.MadaraDex.size === 0) console.warn("warning: MadaraDex id map is empty or missing (" + madaraDexMapFile + ") — numeric MadaraDex entries will stay unresolved");
  if (idMaps.HiperDex.size === 0) console.warn("warning: HiperDex id map is empty or missing (" + hiperDexMapFile + ") — numeric HiperDex entries will stay unresolved");
  const out = options.out || options.in.replace(/\.pas5$/i, "") + ".migrated.pas5";
  const result = migrate(options.in, out, idMaps, slugMap);
  const reportPath = options.report || path.join(path.dirname(out), "migration-report.md");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, formatReport(result, options));
  if (options.csv) {
    const rows = [["source", "old_graph_id", "new_graph_id"]].concat(result.stats.mapping.map((m) => [m.source, m.oldGraphId, m.newGraphId]));
    fs.writeFileSync(options.csv, rows.map((r) => r.map((cell) => '"' + String(cell).replace(/"/g, '""') + '"').join(",")).join("\n"));
  }
  if (result.failed && !options.force) {
    console.error("validation failed — output not written (re-run with --force to write anyway)");
    console.error("report: " + reportPath);
    process.exit(1);
  }
  if (!options.dryRun) {
    writeZip(out, result.entries);
    console.log("wrote " + out + " (" + fs.statSync(out).size.toLocaleString() + " bytes)");
  } else {
    console.log("dry run: no backup written");
  }
  console.log("report: " + reportPath);
  const summary = { changedSources: result.stats.changedSources, changedChapters: result.stats.changedChapters, slugRemapped: result.stats.slugRemapped, unresolvedMangaIds: result.stats.unresolvedMangaIds.length, keptLegacyHiperDex: result.stats.hiperDexKeptLegacy.length, duplicateSlugs: result.stats.duplicateSlugs.length, validation: result.validation, failed: result.failed };
  console.log(JSON.stringify(summary, null, 1));

}

main();
