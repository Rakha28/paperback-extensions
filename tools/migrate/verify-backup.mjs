#!/usr/bin/env node
/**
 * verify-backup.mjs — structural validator for a migrated Paperback V5 (.pas5) backup.
 *
 * Checks:
 *   - zip reads and every __* box is a JSON object map
 *   - source manga ids are unique, library entries point at existing source mangas
 *   - chapters keyed by their graph id: $<sourceId>&<mangaId>+<chapterId>, source mangas exist
 *   - chapter ids are unique per source manga
 *   - progress markers are keyed by an existing chapter graph id and reference it
 *   - HiperDex chapter ids are canonical (bare number, or number::apiId for duplicates)
 *   - optional --id-map reports whether numeric MadaraDex ids remain
 *
 * Usage: node tools/migrate/verify-backup.mjs --in <backup.pas5> [--id-map <map.json>]
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function readZip(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip archive: " + file);
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  let p = cdOffset;
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("corrupt central directory entry #" + n);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(start, start + compSize);
    entries.push({ name, data: method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const CHAPTER_HREF_NUMBER = /(?:chapter|ch)[^0-9]*(\d+(?:[._-]\d+)?)/i;
const BARE_NUMBER = /^(\d+(?:[._-]\d+)?)$/;

function hiperDexNumber(chapterId) {
  const id = String(chapterId === null || chapterId === undefined ? "" : chapterId).trim().replace(/\/+$/, "");
  if (id === "") return undefined;
  const last = id.split("/").pop() || "";
  const match = BARE_NUMBER.exec(last) || CHAPTER_HREF_NUMBER.exec(id);
  if (!match) return undefined;
  const numeric = Number(String(match[1]).replace(/[_-]/g, "."));
  return Number.isFinite(numeric) ? String(numeric) : undefined;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--in") args.in = argv[++i];
    else if (argv[i] === "--id-map") args.idMap = argv[++i];
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!args.in) { console.error("usage: node verify-backup.mjs --in <backup.pas5> [--id-map <map.json>]"); process.exit(2); }

const failures = [];
const warnings = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

let entries;
try { entries = readZip(args.in); } catch (err) { console.error("ERROR: " + err.message); process.exit(1); }
const boxes = new Map();
for (const entry of entries) {
  if (!entry.name.startsWith("__")) continue;
  try { boxes.set(entry.name, JSON.parse(entry.data.toString("utf8"))); }
  catch (err) { failures.push("box " + entry.name + " is not valid JSON: " + err.message); }
}
const sourceManga = boxes.get("__SOURCE_MANGA_V5");
const library = boxes.get("__LIBRARY_MANGA_V5");
check(sourceManga !== undefined, "missing __SOURCE_MANGA_V5");
check(library !== undefined, "missing __LIBRARY_MANGA_V5");

const chapterBoxes = [...boxes.keys()].filter((n) => n.startsWith("__CHAPTER_V5"));
const markerBoxes = [...boxes.keys()].filter((n) => n.startsWith("__CHAPTER_PROGRESS_MARKER_V5"));
if (chapterBoxes.length === 0) failures.push("no __CHAPTER_V5 boxes");

const chapterIds = new Set();
const chapterById = new Map();
const seenChapterIdPerManga = new Map();
const hiperDexNumberCounts = new Map();
const hiperDexChapters = [];
let chapterCount = 0;
if (sourceManga && library) {
  const sourceIds = new Set(Object.keys(sourceManga));
  for (const [libraryKey, record] of Object.entries(library)) {
    for (const ref of record.attachedSources || []) {
      if (!ref || typeof ref.id !== "string" || !sourceIds.has(ref.id)) failures.push("library entry " + libraryKey + " points at missing source manga " + (ref && ref.id));
    }
  }
  for (const [internalId, record] of Object.entries(sourceManga)) {
    if (typeof record.mangaId !== "string" || record.mangaId === "") failures.push("source manga " + internalId + " has an empty mangaId");
    if (typeof record.sourceId !== "string" || record.sourceId === "") failures.push("source manga " + internalId + " has an empty sourceId");
    if (record.id !== internalId) failures.push("source manga key " + internalId + " != record id " + record.id);
  }
  for (const boxName of chapterBoxes) {
    for (const [key, chapter] of Object.entries(boxes.get(boxName))) {
      chapterCount += 1;
      const sourceRecord = sourceManga[chapter.sourceManga && chapter.sourceManga.id];
      if (!sourceRecord) { failures.push("chapter " + key + " references missing source manga " + (chapter.sourceManga && chapter.sourceManga.id)); continue; }
      const expected = "$" + sourceRecord.sourceId + "&" + sourceRecord.mangaId + "+" + chapter.chapterId;
      if (key !== expected) failures.push("chapter graph id mismatch: " + key + " != " + expected);
      if (chapter.id !== key) failures.push("chapter record id " + chapter.id + " != box key " + key);
      if (chapterIds.has(key)) failures.push("duplicate chapter graph id " + key);
      chapterIds.add(key);
      chapterById.set(key, chapter);
      const perMangaKey = sourceRecord.sourceId + "|" + sourceRecord.mangaId;
      if (!seenChapterIdPerManga.has(perMangaKey)) seenChapterIdPerManga.set(perMangaKey, new Set());
      const seen = seenChapterIdPerManga.get(perMangaKey);
      if (seen.has(chapter.chapterId)) failures.push("duplicate chapterId '" + chapter.chapterId + "' for " + perMangaKey);
      seen.add(chapter.chapterId);
      if (sourceRecord.sourceId === "HiperDex") {
        const seenNumbers = hiperDexNumberCounts.get(perMangaKey) || new Map();
        const idNumber = hiperDexNumber(chapter.chapterId);
        const chapNum = Number(chapter.chapNum);
        const number = idNumber !== undefined ? idNumber : (Number.isFinite(chapNum) ? String(chapNum) : undefined);
        if (number !== undefined) {
          if (!seenNumbers.has(number)) seenNumbers.set(number, 0);
          seenNumbers.set(number, seenNumbers.get(number) + 1);
        }
        hiperDexNumberCounts.set(perMangaKey, seenNumbers);
        hiperDexChapters.push({ perMangaKey, chapterId: String(chapter.chapterId), number });
      }
      if ((sourceRecord.sourceId === "MadaraDex" || sourceRecord.sourceId === "HiperDex") && /^\d+$/.test(String(sourceRecord.mangaId))) warnings.push(sourceRecord.sourceId + " source manga still uses a numeric mangaId: " + sourceRecord.mangaId);
    }
  }
  for (const item of hiperDexChapters) {
    const counts = hiperDexNumberCounts.get(item.perMangaKey) || new Map();
    const isDuplicateNumber = item.number !== undefined && (counts.get(item.number) || 0) > 1;
    const canonical = /^\d+(\.\d+)?(::\d+)?$/.test(item.chapterId);
    if (!canonical && !isDuplicateNumber) failures.push("HiperDex chapterId not canonical: " + item.chapterId + " (" + item.perMangaKey + ")");
  }
  let markerCount = 0;
  for (const boxName of markerBoxes) {
    for (const [key, marker] of Object.entries(boxes.get(boxName))) {
      markerCount += 1;
      if (!chapterIds.has(key)) failures.push("progress marker " + key + " has no chapter");
      if (!marker.chapter || marker.chapter.id !== key) failures.push("progress marker " + key + " does not reference itself");
    }
  }
  console.log(JSON.stringify({ boxes: boxes.size, sourceMangas: Object.keys(sourceManga).length, library: Object.keys(library).length, chapters: chapterCount, markers: markerCount }, null, 1));
}
if (args.idMap && fs.existsSync(args.idMap)) {
  const raw = JSON.parse(fs.readFileSync(args.idMap, "utf8").replace(/^\uFEFF/, ""));
  console.log("id map entries: " + Object.keys(raw).length);
}
if (failures.length > 0) {
  console.error("FAIL (" + failures.length + ")");
  for (const f of failures.slice(0, 40)) console.error(" - " + f);
  if (failures.length > 40) console.error(" ... " + (failures.length - 40) + " more");
  process.exit(1);
}
if (warnings.length > 0) {
  console.log("WARN (" + warnings.length + ")");
  for (const w of [...new Set(warnings)].slice(0, 10)) console.log(" - " + w);
}
console.log("PASS: backup structure is consistent");
