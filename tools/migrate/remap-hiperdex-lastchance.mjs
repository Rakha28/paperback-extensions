import fs from "node:fs";
const dataDir = "G:/Paperback/tools/migrate/data";
const slugs = new Set(JSON.parse(fs.readFileSync(dataDir + "/hiperdex-sitemap-slugs.json", "utf8")));
const remap = JSON.parse(fs.readFileSync(dataDir + "/hiperdex-slug-remap.json", "utf8"));
const open = JSON.parse(fs.readFileSync(dataDir + "/hiperdex-slug-remap.unresolved.json", "utf8"));
const unresolvedNumeric = JSON.parse(fs.readFileSync(dataDir + "/hiperdex-id-map.unresolved.json", "utf8"));
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019\u201c\u201d]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const jac = (a, b) => { const A = new Set(norm(a).split(" ").filter(Boolean)), B = new Set(norm(b).split(" ").filter(Boolean)); let i = 0; for (const t of A) if (B.has(t)) i++; return A.size + B.size - i === 0 ? 0 : i / (A.size + B.size - i); };
async function get(u) { const c = new AbortController(); const t = setTimeout(() => c.abort(), 150000); try { const r = await fetch(u, { headers: UA, redirect: "follow", signal: c.signal }); return await r.text(); } finally { clearTimeout(t); } }
function parse(md) {
  const out = []; const seen = new Set();
  for (const re of [/###\s+([^\]\n]{2,220}?)\s+(?:19|20)\d{2}\]\((https:\/\/hiperdex\.com\/manga\/[a-z0-9-]+)\)/g, /###\s+([^\]\n]{2,220}?)\]\((https:\/\/hiperdex\.com\/manga\/[a-z0-9-]+)\)/g]) {
    let m; while ((m = re.exec(md)) !== null) { const slug = m[2].split("/manga/")[1]; if (seen.has(slug)) continue; seen.add(slug); out.push({ slug, title: m[1].trim() }); }
  }
  return out;
}
const items = [...open.map((o) => ({ kind: "stale", mangaId: o.mangaId, title: o.title, chapters: o.chapters })), ...unresolvedNumeric.map((o) => ({ kind: "numeric", mangaId: String(o.legacyId), title: o.title, chapters: null }))];
const report = [];
for (const item of items) {
  const query = item.title.replace(/[()\[\]!?:%,.…]/g, " ").replace(/\s+/g, " ").trim();
  let results = [];
  try { results = parse(await get("https://r.jina.ai/https://hiperdex.com/search?q=" + encodeURIComponent(query))); } catch (e) { results = []; }
  const scored = results.filter((r) => slugs.has(r.slug)).map((r) => ({ ...r, score: Number(jac(item.title, r.title).toFixed(2)) })).sort((a, b) => b.score - a.score).slice(0, 5);
  report.push({ ...item, query, scored });
  console.log(item.kind, item.mangaId, "|", item.title, "=>", scored.map((s) => s.slug + "(" + s.score + ":" + s.title.slice(0, 40) + ")").join(" ; ") || "NONE");
  await sleep(4200);
}
fs.writeFileSync(dataDir + "/hiperdex-last-chance.json", JSON.stringify(report, null, 1));