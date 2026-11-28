import fs from "node:fs";
const dataDir = "G:/Paperback/tools/migrate/data";
const slugs = JSON.parse(fs.readFileSync(dataDir + "/hiperdex-sitemap-slugs.json", "utf8"));
const invalid = JSON.parse(fs.readFileSync(dataDir + "/hiperdex-invalid-slugs.json", "utf8"));
const remapPath = dataDir + "/hiperdex-slug-remap.json";
const remap = fs.existsSync(remapPath) ? JSON.parse(fs.readFileSync(remapPath, "utf8")) : {};
const unresolvedPath = dataDir + "/hiperdex-slug-remap.unresolved.json";
const unresolved = fs.existsSync(unresolvedPath) ? JSON.parse(fs.readFileSync(unresolvedPath, "utf8")) : [];
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[\u2018\u2019\u201c\u201d]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const tokens = (s) => norm(s).split(" ").filter(Boolean);
const jaccard = (a, b) => { const A = new Set(tokens(a)), B = new Set(tokens(b)); let i = 0; for (const t of A) if (B.has(t)) i++; return A.size + B.size - i === 0 ? 0 : i / (A.size + B.size - i); };
const HASH = /^[a-z0-9]{6,}$/;
const VARIANT = new Set(["xyz", "new", "manhwa", "manga", "english", "englis", "official", "uncensored", "season", "part", "novel"]);
function baseTokens(slug) { const t = tokens(slug); while (t.length > 1 && HASH.test(t[t.length - 1])) t.pop(); while (t.length > 1 && VARIANT.has(t[t.length - 1])) t.pop(); return t; }
const base = (slug) => baseTokens(slug).join(" ");
const slugByBase = new Map();
for (const s of slugs) { const b = base(s); if (!slugByBase.has(b)) slugByBase.set(b, []); slugByBase.get(b).push(s); }
const bigrams = (s) => { const t = norm(s).replace(/ /g, ""); const m = new Map(); for (let i = 0; i < t.length - 1; i++) { const k = t.slice(i, i + 2); m.set(k, (m.get(k) || 0) + 1); } return m; };
const dice = (a, b) => { const A = bigrams(a), B = bigrams(b); let inter = 0, total = 0; for (const [k, v] of A) { total += v; inter += Math.min(v, B.get(k) || 0); } for (const v of B.values()) total += v; return total === 0 ? 0 : (2 * inter) / total; };
function pickCandidate(item) {
  const oldBase = base(item.mangaId);
  const exactBase = slugByBase.get(oldBase) || [];
  if (exactBase.length === 1) return { slug: exactBase[0], reason: "same-base", confidence: "high" };
  if (exactBase.length > 1) {
    const ranked = exactBase.map((s) => ({ slug: s, titleScore: jaccard(item.title, base(s)) })).sort((a, b) => b.titleScore - a.titleScore);
    if (ranked[0].titleScore >= 0.8 && ranked[0].titleScore - (ranked[1]?.titleScore || 0) >= 0.15) return { slug: ranked[0].slug, reason: "same-base-title", confidence: "high" };
    return { candidates: ranked.slice(0, 4), reason: "ambiguous-same-base" };
  }
  const scored = slugs.map((s) => ({ slug: s, slugScore: dice(item.mangaId, s), titleScore: jaccard(item.title, base(s)) }))
    .map((c) => ({ ...c, score: c.slugScore * 0.55 + c.titleScore * 0.45 }))
    .filter((c) => c.score >= 0.72)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return { reason: "no-sitemap-match" };
  const best = scored[0];
  const second = scored[1];
  if (second && best.score - second.score < 0.06) return { candidates: scored.slice(0, 4), reason: "ambiguous" };
  return { slug: best.slug, reason: "fuzzy", confidence: best.score >= 0.85 ? "high" : "medium", score: Number(best.score.toFixed(3)) };
}
async function searchTitle(title) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 150000);
  try {
    const r = await fetch("https://r.jina.ai/https://hiperdex.com/search?q=" + encodeURIComponent(title), { headers: UA, redirect: "follow", signal: c.signal });
    return await r.text();
  } finally { clearTimeout(t); }
}
function parseResults(md) {
  const out = []; const seen = new Set();
  for (const re of [/###\s+([^\]\n]{2,220}?)\s+(?:19|20)\d{2}\]\((https:\/\/hiperdex\.com\/manga\/[a-z0-9-]+)\)/g, /###\s+([^\]\n]{2,220}?)\]\((https:\/\/hiperdex\.com\/manga\/[a-z0-9-]+)\)/g]) {
    let m; while ((m = re.exec(md)) !== null) { const slug = m[2].split("/manga/")[1]; if (seen.has(slug)) continue; seen.add(slug); out.push({ slug, title: m[1].trim() }); }
  }
  return out;
}
const validSet = new Set(slugs);
const stats = { total: invalid.length, numericLeft: 0, alreadyMapped: 0, resolved: 0, searchResolved: 0, unresolved: 0 };
const newlyUnresolved = [];
const stillOpen = [];
for (const item of invalid) {
  if (remap[item.mangaId]) { stats.alreadyMapped++; continue; }
  if (/^[0-9]+$/.test(String(item.mangaId))) { stats.numericLeft++; continue; }
  const pick = pickCandidate(item);
  if (pick.slug && validSet.has(pick.slug)) {
    remap[item.mangaId] = { slug: pick.slug, title: item.title, reason: pick.reason, confidence: pick.confidence, resolvedAt: new Date().toISOString() };
    stats.resolved++;
  } else {
    stillOpen.push({ item, pick });
  }
}
const searchLimit = Number(process.env.SEARCH_LIMIT || 70);
let searched = 0;
for (const { item, pick } of stillOpen) {
  if (searched >= searchLimit) break;
  searched++;
  try {
    const md = await searchTitle(item.title);
    const results = parseResults(md).filter((r) => validSet.has(r.slug));
    const scored = results.map((r) => ({ ...r, score: jaccard(item.title, r.title) })).sort((a, b) => b.score - a.score);
    if (scored.length > 0 && scored[0].score >= 0.85) {
      remap[item.mangaId] = { slug: scored[0].slug, title: item.title, matchedTitle: scored[0].title, reason: "search", confidence: "high", resolvedAt: new Date().toISOString() };
      stats.searchResolved++;
      console.log("SEARCH", item.mangaId, "->", scored[0].slug, "|", item.title, "~", scored[0].title);
    } else {
      newlyUnresolved.push({ ...item, pick, searchTop: scored.slice(0, 5) });
    }
  } catch (e) {
    newlyUnresolved.push({ ...item, pick, error: String(e).slice(0, 160) });
  }
  fs.writeFileSync(remapPath, JSON.stringify(remap, null, 1));
  await sleep(4200);
}
const remaining = stillOpen.filter(({ item }) => !remap[item.mangaId]).map(({ item, pick }) => ({ mangaId: item.mangaId, title: item.title, chapters: item.chapters, pick }));
fs.writeFileSync(remapPath, JSON.stringify(remap, null, 1));
fs.writeFileSync(unresolvedPath, JSON.stringify(remaining, null, 1));
console.log(JSON.stringify({ ...stats, remapEntries: Object.keys(remap).length, stillOpen: remaining.length }, null, 1));
console.log(JSON.stringify(remaining.slice(0, 30), null, 1).slice(0, 4000));