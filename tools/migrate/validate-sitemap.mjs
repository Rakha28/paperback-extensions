import fs from "node:fs";
import zlib from "node:zlib";
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(u) { const c = new AbortController(); const t = setTimeout(() => c.abort(), 180000); try { const r = await fetch(u, { headers: UA, redirect: "follow", signal: c.signal }); return await r.text(); } finally { clearTimeout(t); } }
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
const sitemapMd = await get("https://r.jina.ai/https://hiperdex.com/sitemap-series.xml");
const slugs = [...new Set([...sitemapMd.matchAll(/https:\/\/hiperdex\.com\/manga\/([a-z0-9-]+)/g)].map((m) => m[1]))];
fs.writeFileSync("G:/Paperback/tools/migrate/data/hiperdex-sitemap-slugs.json", JSON.stringify(slugs));
console.log("sitemap slugs:", slugs.length);
const zip = readZip("G:/Paperback/Paperback-Archive.28-11-2026.12-54-40.migrated.pas5");
const sm = JSON.parse(zip.get("__SOURCE_MANGA_V5").toString("utf8"));
const mi = JSON.parse(zip.get("__MANGA_INFO_V5").toString("utf8"));
const chapters = {};
for (const [name, data] of zip) if (name.startsWith("__CHAPTER_V5")) Object.assign(chapters, JSON.parse(data.toString("utf8")));
const titleOf = (r) => { const i = mi[r.mangaInfo && r.mangaInfo.id]; if (!i) return ""; return i.primaryTitle || (i.titles && i.titles[0]) || ""; };
const hip = Object.values(sm).filter((r) => r.sourceId === "HiperDex");
const valid = new Set(slugs);
const invalid = hip.filter((r) => !valid.has(String(r.mangaId)));
const chapCount = (r) => Object.values(chapters).filter((c) => c.sourceManga && c.sourceManga.id === r.id).length;
const out = invalid.map((r) => ({ mangaId: String(r.mangaId), title: titleOf(r), internalId: r.id, chapters: chapCount(r) }));
fs.writeFileSync("G:/Paperback/tools/migrate/data/hiperdex-invalid-slugs.json", JSON.stringify(out, null, 1));
console.log("HiperDex entries:", hip.length, "invalid slugs:", invalid.length);
console.log(JSON.stringify(out.slice(0, 40), null, 1));