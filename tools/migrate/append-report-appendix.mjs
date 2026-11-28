import fs from "node:fs";
import zlib from "node:zlib";
function readZip(file) {
  const buf = fs.readFileSync(file); let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  const count = buf.readUInt16LE(eocd + 10); const cd = buf.readUInt32LE(eocd + 16); const out = new Map(); let p = cd;
  for (let n = 0; n < count; n++) {
    const method = buf.readUInt16LE(p + 10); const comp = buf.readUInt32LE(p + 20); const nameLen = buf.readUInt16LE(p + 28); const extraLen = buf.readUInt16LE(p + 30); const commentLen = buf.readUInt16LE(p + 32); const off = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const ln = buf.readUInt16LE(off + 26); const le = buf.readUInt16LE(off + 28); const start = off + 30 + ln + le;
    const raw = buf.subarray(start, start + comp); out.set(name, method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
const F = "G:/Paperback/Paperback-Archive.28-11-2026.12-54-40.migrated.pas5";
const slugs = new Set(JSON.parse(fs.readFileSync("G:/Paperback/tools/migrate/data/hiperdex-sitemap-slugs.json", "utf8")));
const zip = readZip(F);
const sm = JSON.parse(zip.get("__SOURCE_MANGA_V5").toString("utf8"));
const lib = JSON.parse(zip.get("__LIBRARY_MANGA_V5").toString("utf8"));
const mi = JSON.parse(zip.get("__MANGA_INFO_V5").toString("utf8"));
const chapters = {}; for (const [n, d] of zip) if (n.startsWith("__CHAPTER_V5")) Object.assign(chapters, JSON.parse(d.toString("utf8")));
const libIds = new Set(); for (const l of Object.values(lib)) for (const a of l.attachedSources || []) if (a && a.id) libIds.add(a.id);
const bySm = new Map();
for (const c of Object.values(chapters)) { const id = c.sourceManga && c.sourceManga.id; if (!id) continue; if (!bySm.has(id)) bySm.set(id, new Set()); bySm.get(id).add(String(c.chapterId)); }
const titleOf = (r) => { const i = mi[r.mangaInfo && r.mangaInfo.id]; if (!i) return ""; return i.primaryTitle || (i.titles && i.titles[0]) || ""; };
const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019]/g, "'").replace(/[^a-z0-9]+/g, " ").trim();
const overlap = (a, b) => { if (!a || !b || a.size === 0 || b.size === 0) return 0; let i = 0; for (const x of a) if (b.has(x)) i++; return i / Math.min(a.size, b.size); };
const hip = Object.values(sm).filter((r) => r.sourceId === "HiperDex");
const validHip = hip.filter((r) => slugs.has(String(r.mangaId)));
const bad = hip.filter((r) => !slugs.has(String(r.mangaId)));
const badLib = bad.filter((r) => libIds.has(r.id));
function twinOf(r) {
  const nt = norm(titleOf(r)); const cs = bySm.get(r.id);
  let best = null; let bestScore = 0;
  for (const v of validHip) {
    if (v.id === r.id) continue;
    const titleMatch = nt !== "" && norm(titleOf(v)) === nt ? 2 : 0;
    const chMatch = overlap(cs, bySm.get(v.id));
    const score = Math.max(titleMatch, chMatch);
    if (score > bestScore) { bestScore = score; best = v; }
  }
  return bestScore >= 0.8 ? { slug: String(best.mangaId), title: titleOf(best), score: bestScore } : null;
}
const remap = JSON.parse(fs.readFileSync("G:/Paperback/tools/migrate/data/hiperdex-slug-remap.json", "utf8"));
const dup = []; const uniq = [];
for (const r of badLib) { const t = twinOf(r); const entry = { id: String(r.mangaId), title: titleOf(r), chapters: (bySm.get(r.id) || new Set()).size, twin: t }; if (t) dup.push(entry); else uniq.push(entry); }
const lines = [];
lines.push("", "---", "", "## Appendix: stale HiperDex slugs (site renames, 2026-11-28)", "");
lines.push("The live site renamed/moved many titles and appends unique suffixes to slugs. All 783 HiperDex slots were validated against the site sitemap (5,131 current slugs):");
lines.push("");
lines.push("| item | count |", "| --- | ---: |");
lines.push("| saved slugs no longer on the site | 289 |");
lines.push("| remapped to the current slug (sitemap base/hash match, title match, or site search) | " + Object.keys(remap).length + " |");
lines.push("| still invalid, not bookmarked (unused records) | " + (bad.length - badLib.length) + " |");
lines.push("| still invalid and bookmarked | " + badLib.length + " |");
lines.push("");
if (dup.length > 0) {
  lines.push("### Bookmarked duplicates of a working entry - delete these in the app", "");
  lines.push("Each one is the same live title as the listed working entry (matched by title or by chapter ids). Deleting the duplicate keeps the working entry and its progress:", "");
  for (const e of dup.sort((a, b) => b.chapters - a.chapters)) lines.push("- " + (e.title || "(no title)") + " - id " + e.id + " - " + e.chapters + " chapter(s) - working entry: " + e.twin.slug);
  lines.push("");
}
if (uniq.length > 0) {
  lines.push("### Bookmarked titles with no matching entry - re-add from search", "");
  for (const e of uniq.sort((a, b) => b.chapters - a.chapters)) lines.push("- " + (e.title || "(no title)") + " - id " + e.id + " - " + e.chapters + " chapter(s)");
  lines.push("");
}
lines.push("MadaraDex note: the numeric ids kept for one duplicate pair are resolved at runtime by the extension, so both entries open there.", "");
fs.appendFileSync("G:/Paperback/migration-report.md", lines.join("\n"));
console.log(JSON.stringify({ bad: bad.length, badLib: badLib.length, duplicates: dup.length, unique: uniq.length }, null, 1));
console.log(JSON.stringify(uniq, null, 1));