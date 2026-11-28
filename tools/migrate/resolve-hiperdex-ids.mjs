#!/usr/bin/env node
/**
 * resolve-hiperdex-ids.mjs
 *
 * Resolves HiperDex legacy numeric WordPress post ids (from a Paperback 0.9
 * .pas5 backup, exported to tools/migrate/data/hiperdex-legacy.json) to the
 * current site slugs (/manga/<slug>).
 *
 * Why the site search: the new HiperDex site is a client-rendered SPA.
 * https://hiperdex.com/?p=<id> does NOT redirect to the new permalink and the
 * site exposes no by-id API, so the stored numeric id is a dead end. The site
 * search page, however, is server-rendered and the Jina reader proxy renders it
 * to markdown:
 *
 *   GET https://r.jina.ai/https://hiperdex.com/search?q=<encodeURIComponent(title)>
 *
 * The markdown lists result cards:
 *
 *   [![Image 1: Who Cares If I’m a Loser!](cover-url) End ★ 3.3 ### Who Cares If I’m a Loser! 2021](https://hiperdex.com/manga/who-cares-if-im-a-loser-manhwa)
 *
 * For each /manga/<slug> link the card title is taken from the image alt text
 * ("Image N: <title>"), falling back to the "### <title> <year>" heading with
 * the trailing year stripped.
 *
 * Matching
 *  - Both the stored title and every result title are normalised: lowercase,
 *    diacritics stripped, typographic quotes folded to plain, every run of
 *    non-alphanumerics collapsed to one space, trimmed.
 *  - Exact normalised equality wins ("exact"). If several results match
 *    exactly, the highest-ranked one (smallest position) is kept and the entry
 *    is flagged ambiguous with all candidates recorded.
 *  - Otherwise whole-token containment in either direction is accepted
 *    ("containment"). Among several containment candidates the smallest length
 *    difference wins, then the best position. Weak matches (very different
 *    lengths, very short titles) are still recorded but flagged "suspicious".
 *  - Otherwise the entry stays unresolved and the reader excerpt is kept.
 *
 * Behaviour
 *  - Resumable: legacy ids already present in the output map are skipped, so
 *    the script is safe to run repeatedly in batches.
 *  - Concurrency: 3 sequential workers max; every worker waits >= 9 s between
 *    its own request starts, so the proxy sees at most ~20 requests/minute.
 *  - Per request: 120 s timeout, up to 3 attempts with 10 s / 20 s backoff.
 *  - After EACH resolution/failure the outputs are rewritten atomically
 *    (unique temp file + rename), so a killed run loses at most in-flight work.
 *  - Large search result sets: the site ranks the exact title at the top; page
 *    1 is normally enough. --max-pages lets a cleanup pass follow the "Page X
 *    of Y" links (only when the result set is small enough to be affordable).
 *  - Titles that normalise the same way but need a different query (removing
 *    parenthetical suffixes, folding modifier colons) are retried with up to
 *    two extra query variants before the entry is declared unresolved.
 *  - Deterministic "no title match" outcomes are marked permanent and are not
 *    retried by later batches (use --retry-failed to force it).
 *  - Exits 0 whenever it finishes normally (even with unresolved entries).
 *
 * Outputs
 *  - tools/migrate/data/hiperdex-id-map.json
 *      { "<legacyId>": { slug, title, matchedTitle, confidence, resolvedAt,
 *                        via: "search", sourceMangaInternalId, query,
 *                        position, resultCount, ... } }
 *  - tools/migrate/data/hiperdex-id-map.unresolved.json
 *      [ { legacyId, title, internalId, error, excerpt?, queries?,
 *          resultCount?, attempts, permanent? } ]
 *
 * Usage
 *   node tools/migrate/resolve-hiperdex-ids.mjs [options]
 *
 *   --limit N        resolve at most N new entries this run        (default 400)
 *   --max-ms N       stop starting new lookups after N ms          (default 3600000)
 *   --concurrency N  parallel sequential workers, 1..3             (default 3)
 *   --gap-ms N       min ms between one worker's requests          (default 9000, min 9000)
 *   --max-pages N    follow up to N search-result pages per query  (default 1)
 *   --priority-file F  JSON array of {legacyId,...} to resolve first (e.g. library subset)
 *   --manual-file F  JSON array of {legacyId,slug,siteTitle,evidence} hand-verified
 *                    cross-title matches applied to otherwise-unresolved ids
 *   --retry-failed   retry entries previously marked permanent/exhausted
 *   --probe QUERY    fetch one search page, print the parsed results, write nothing
 *   --dry-run        report what would be done, do not fetch/write
 *   --help           show this help
 *
 * No dependencies, Node >= 18 (global fetch).
 */

import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, "data");
const INPUT_PATH = join(DATA_DIR, "hiperdex-legacy.json");
const MAP_PATH = join(DATA_DIR, "hiperdex-id-map.json");
const UNRESOLVED_PATH = join(DATA_DIR, "hiperdex-id-map.unresolved.json");

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const USER_AGENT = "Mozilla/5.0";
const READER_BASE = "https://r.jina.ai/";
const FETCH_TIMEOUT_MS = 120_000;
const RETRY_DELAYS_MS = [10_000, 20_000]; // wait before attempt 2 and attempt 3
const ATTEMPTS_PER_QUERY = 3;
const EXHAUST_AFTER = 6; // total attempt budget for retryable failures across batches
const EXCERPT_MAX = 500;
const MAX_CONCURRENCY = 3;
const MIN_GAP_MS = 9_000;
// Only follow "Page X of Y" when the whole result set is small enough that a
// couple of extra pages are affordable (large OR-matched result sets are noise).
const MAX_RESULTS_FOR_PAGING = 120;

// ---------------------------------------------------------------- utilities

function nowIso() {
	return new Date().toISOString();
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function excerpt(text) {
	const flat = String(text ?? "").replace(/\s+/g, " ").trim();
	return flat.length > EXCERPT_MAX ? flat.slice(0, EXCERPT_MAX) + "..." : flat;
}

let tmpCounter = 0;
/** Write JSON atomically: unique temp file in the same directory, then rename over. */
function writeJsonAtomic(path, value) {
	const tmp = path + ".tmp-" + process.pid + "-" + Date.now() + "-" + ++tmpCounter;
	writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
	renameSync(tmp, path);
}

function readJsonIfExists(path, fallback) {
	if (!existsSync(path)) return fallback;
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch (err) {
		throw new Error("cannot parse " + path + ": " + err.message);
	}
}

function parseArgs(argv) {
	const opts = {
		limit: 400,
		maxMs: 3_600_000,
		concurrency: 3,
		gapMs: 9_000,
		maxPages: 1,
		priorityFile: null,
		manualFile: null,
		retryFailed: false,
		dryRun: false,
		probe: null,
		help: false,
	};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		const next = () => {
			const v = argv[++i];
			if (v === undefined) throw new Error("missing value for " + arg);
			return v;
		};
		if (arg === "--limit") opts.limit = Number(next());
		else if (arg === "--max-ms") opts.maxMs = Number(next());
		else if (arg === "--concurrency") opts.concurrency = Number(next());
		else if (arg === "--gap-ms") opts.gapMs = Number(next());
		else if (arg === "--max-pages") opts.maxPages = Number(next());
		else if (arg === "--priority-file") opts.priorityFile = next();
		else if (arg === "--manual-file") opts.manualFile = next();
		else if (arg === "--retry-failed") opts.retryFailed = true;
		else if (arg === "--probe") opts.probe = next();
		else if (arg === "--dry-run") opts.dryRun = true;
		else if (arg === "--help" || arg === "-h") opts.help = true;
		else throw new Error("unknown argument: " + arg);
	}
	if (!Number.isFinite(opts.limit) || opts.limit < 1) throw new Error("--limit must be >= 1");
	if (!Number.isFinite(opts.maxMs) || opts.maxMs < 1) throw new Error("--max-ms must be >= 1");
	if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1) throw new Error("--concurrency must be >= 1");
	if (opts.concurrency > MAX_CONCURRENCY) throw new Error("--concurrency must be <= " + MAX_CONCURRENCY);
	if (!Number.isFinite(opts.gapMs) || opts.gapMs < MIN_GAP_MS) throw new Error("--gap-ms must be >= " + MIN_GAP_MS);
	if (!Number.isInteger(opts.maxPages) || opts.maxPages < 1) throw new Error("--max-pages must be >= 1");
	return opts;
}

const HELP = [
	"resolve-hiperdex-ids.mjs - resolve HiperDex numeric legacy manga ids to /manga/<slug> via r.jina.ai + site search",
	"",
	"Options:",
	"  --limit N        resolve at most N new entries this run (default 400)",
	"  --max-ms N       stop starting new lookups after N ms (default 3600000)",
	"  --concurrency N  parallel sequential workers, 1..3 (default 3)",
	"  --gap-ms N       min ms between one worker's requests (default 9000, min 9000)",
	"  --max-pages N    follow up to N search-result pages per query (default 1)",
	"  --priority-file F  resolve ids listed in F (JSON array of {legacyId}) first",
	"  --manual-file F  apply hand-verified {legacyId,slug,siteTitle} matches from F",
	"  --retry-failed   retry entries previously marked permanent/exhausted",
	"  --probe QUERY    fetch one search page, print parsed results, write nothing",
	"  --dry-run        report what would be done, do not fetch/write",
	"  --help           show this help",
].join("\n");

// ---------------------------------------------------------------- normalisation

/**
 * Normalise a title for comparison: lowercase, strip diacritics, fold
 * typographic quotes/apostrophes to plain, collapse every run of
 * non-alphanumerics to one space, trim.
 */
export function normalizeTitle(value) {
	return String(value ?? "")
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[\u2018\u2019\u201a\u201b\u2032\u00b4\u0060]/g, "'")
		.replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim();
}

// ---------------------------------------------------------------- search page parsing

const MANGA_LINK_RE = /\]\((https?:\/\/(?:www\.)?hiperdex\.com\/manga\/([a-z0-9][a-z0-9-]*)\/?)\)/g;
const RESULT_COUNT_RE = /([\d,]+)\s+results?\s+for/i;
const NO_RESULTS_RE = /no results? (?:found|for)/i;
const PAGE_OF_RE = /Page\s+(\d+)\s+of\s+(\d+)/i;

/** Extract the card title candidates ("Image N: <title>" alt text and the "### <title> <year>" heading). */
function resultTitleCandidates(segment) {
	const candidates = [];
	const imgPos = segment.lastIndexOf("![Image ");
	if (imgPos >= 0) {
		const sub = segment.slice(imgPos);
		const m = sub.match(/^!\[Image\s+\d+:\s*([\s\S]*?)\]\(/);
		if (m) {
			const alt = m[1].replace(/\s+/g, " ").trim();
			if (alt) candidates.push(alt);
		}
	}
	const headPos = segment.lastIndexOf("### ");
	if (headPos >= 0) {
		let heading = segment.slice(headPos + 4).trim();
		// The card heading carries the release year after the title.
		const noYear = heading.replace(/\s+\d{4}$/, "").trim();
		if (noYear && !candidates.includes(noYear)) candidates.push(noYear);
		if (heading && !candidates.includes(heading)) candidates.push(heading);
	}
	return candidates;
}

/**
 * Parse a rendered search page. Returns { valid, reason, results, resultCount,
 * page, pageCount } where every result is { position, slug, titles[] }.
 */
export function parseSearchPage(text) {
	const raw = String(text ?? "");
	const results = [];
	const seenSlugs = new Set();
	const re = new RegExp(MANGA_LINK_RE.source, "g");
	let prevEnd = 0;
	let m;
	while ((m = re.exec(raw)) !== null) {
		const linkTarget = m[1];
		const slug = String(m[2]).toLowerCase();
		const closeIdx = m.index; // index of the "]" that closes the markdown link text
		const segment = raw.slice(prevEnd, closeIdx);
		prevEnd = m.index + m[0].length;
		if (!SLUG_RE.test(slug)) continue;
		if (seenSlugs.has(slug)) continue; // same card rendered twice: keep first position
		seenSlugs.add(slug);
		let titles = resultTitleCandidates(segment);
		if (titles.length === 0) {
			// Last resort: the visible link text itself (strip image markdown/badges).
			const visible = segment
				.replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
				.replace(/★[^#]*/g, " ")
				.replace(/\bEnd\b/g, " ")
				.replace(/\s+/g, " ")
				.trim();
			if (visible) titles = [visible];
		}
		if (titles.length === 0) continue;
		results.push({
			position: results.length + 1,
			slug,
			url: linkTarget,
			titles,
		});
	}
	const countMatch = raw.match(RESULT_COUNT_RE);
	const resultCount = countMatch ? Number(countMatch[1].replace(/,/g, "")) : null;
	const pageMatch = raw.match(PAGE_OF_RE);
	const valid =
		resultCount !== null ||
		NO_RESULTS_RE.test(raw) ||
		results.length > 0 ||
		/\bresults\b/i.test(raw.slice(0, 2000));
	return {
		valid,
		results,
		resultCount,
		page: pageMatch ? Number(pageMatch[1]) : 1,
		pageCount: pageMatch ? Number(pageMatch[2]) : 1,
	};
}

// ---------------------------------------------------------------- matching

function candidateTitles(result) {
	return result.titles || [];
}

/** Wrap a containment candidate for the report. */
function containmentCandidate(result, matchedTitle, direction, diff) {
	return {
		slug: result.slug,
		matchedTitle,
		position: result.position,
		direction,
		lengthDelta: diff,
	};
}

/**
 * Match one stored title against parsed results.
 *
 * Returns { ok: true, slug, matchedTitle, confidence, position, ... } or
 *         { ok: false, error, resultCount }.
 */
export function matchTitle(storedTitle, results) {
	const target = normalizeTitle(storedTitle);
	if (!target) return { ok: false, error: "stored title normalises to an empty string" };

	// 1) exact normalised equality
	const exact = [];
	for (const result of results) {
		for (const candidate of candidateTitles(result)) {
			const norm = normalizeTitle(candidate);
			if (norm === target) {
				exact.push({ slug: result.slug, matchedTitle: candidate, position: result.position, url: result.url });
				break;
			}
		}
	}
	if (exact.length > 0) {
		exact.sort((a, b) => a.position - b.position);
		const best = exact[0];
		const entry = {
			ok: true,
			slug: best.slug,
			matchedTitle: best.matchedTitle,
			confidence: "exact",
			position: best.position,
			url: best.url,
		};
		if (exact.length > 1) {
			entry.ambiguous = true;
			entry.candidates = exact.map((c) => ({ slug: c.slug, matchedTitle: c.matchedTitle, position: c.position }));
		}
		return entry;
	}

	// 2) whole-token containment in either direction
	const contains = [];
	for (const result of results) {
		for (const candidate of candidateTitles(result)) {
			const norm = normalizeTitle(candidate);
			if (!norm || norm === target) continue;
			let direction = null;
			let diff = Infinity;
			if (target.length >= 3 && norm.includes(target)) {
				direction = "result-longer";
				diff = norm.length - target.length;
			} else if (norm.length >= 3 && target.includes(norm)) {
				direction = "result-shorter";
				diff = target.length - norm.length;
			}
			if (direction !== null) {
				contains.push(containmentCandidate(result, candidate, direction, diff));
				break;
			}
		}
	}
	if (contains.length === 0) {
		return {
			ok: false,
			error:
				"no title match among " +
				results.length +
				" parsed result(s) for " +
				JSON.stringify(storedTitle) +
				" (normalised: " +
				JSON.stringify(target) +
				")",
			resultCount: results.length,
		};
	}
	contains.sort((a, b) => a.lengthDelta - b.lengthDelta || a.position - b.position);
	const best = contains[0];
	const suspiciousReasons = [];
	if (target.length < 6) suspiciousReasons.push("very short stored title");
	if (best.lengthDelta > 20) suspiciousReasons.push("large length difference (" + best.lengthDelta + " chars)");
	if (contains.length > 1) suspiciousReasons.push(contains.length + " containment candidates");

	const entry = {
		ok: true,
		slug: best.slug,
		matchedTitle: best.matchedTitle,
		confidence: "containment",
		position: best.position,
		candidateCount: contains.length,
		direction: best.direction,
	};
	if (suspiciousReasons.length > 0) {
		entry.suspicious = true;
		entry.suspiciousReason = suspiciousReasons.join("; ");
	}
	if (contains.length > 1) {
		entry.candidates = contains.slice(0, 8).map((c) => ({
			slug: c.slug,
			matchedTitle: c.matchedTitle,
			position: c.position,
			direction: c.direction,
			lengthDelta: c.lengthDelta,
		}));
	}
	return entry;
}

// ---------------------------------------------------------------- reader proxy

/** Enforce one worker's sequential rate limit (>= gapMs between its request starts). */
async function rateLimit(worker) {
	const wait = worker.gapMs - (Date.now() - worker.lastRequestStart);
	if (wait > 0) await sleep(wait);
	worker.lastRequestStart = Date.now();
}

async function requestReader(url, worker) {
	await rateLimit(worker);
	const started = Date.now();
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
	try {
		const res = await fetch(READER_BASE + url, {
			method: "GET",
			headers: {
				"user-agent": USER_AGENT,
				accept: "text/plain",
			},
			redirect: "follow",
			signal: controller.signal,
		});
		const text = await res.text();
		return { status: res.status, text, elapsedMs: Date.now() - started };
	} finally {
		clearTimeout(timer);
	}
}

/** GET one search page through the reader proxy, with retries/backoff. */
async function fetchSearchPage(query, page, worker) {
	const target =
		"https://hiperdex.com/search?q=" + encodeURIComponent(query) + (page > 1 ? "&page=" + page : "");
	let attempts = 0;
	let last = { error: "unknown", excerpt: "" };
	while (attempts < ATTEMPTS_PER_QUERY) {
		if (attempts > 0) {
			const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)];
			await sleep(delay);
		}
		attempts++;
		try {
			const res = await requestReader(target, worker);
			if (res.status !== 200) {
				last = { error: "HTTP " + res.status + " from r.jina.ai", excerpt: excerpt(res.text) };
				continue;
			}
			const parsed = parseSearchPage(res.text);
			if (!parsed.valid) {
				last = { error: "reader response did not look like a search page", excerpt: excerpt(res.text) };
				continue;
			}
			return { ok: true, ...parsed, attempts, raw: res.text };
		} catch (err) {
			last = {
				error:
					err && err.name === "AbortError"
						? "timeout after " + FETCH_TIMEOUT_MS + "ms"
						: String(err && err.message ? err.message : err),
				excerpt: "",
			};
		}
	}
	return { ok: false, ...last, attempts };
}

// ---------------------------------------------------------------- query variants

/** Query strings worth trying for a stored title, best first (max 3). */
export function queryVariants(storedTitle) {
	const base = String(storedTitle ?? "").replace(/\s+/g, " ").trim();
	if (!base) return [];
	const variants = [];
	const seen = new Set();
	const push = (value) => {
		const v = String(value ?? "").replace(/\s+/g, " ").trim();
		if (!v) return;
		const key = v.toLowerCase();
		if (seen.has(key)) return;
		seen.add(key);
		variants.push(v);
	};
	push(base);
	// Drop parenthetical/bracketed qualifiers: "(Uncensored)", "(Official)", "(YUN Hyunseok)", ...
	push(base.replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " "));
	// Fold modifier-letter colons (U+A789 "꞉") and fullwidth colons to a plain colon.
	push(base.replace(/[\uA789\u2236\uFF1A]/g, ":"));
	// Percent signs break the site search ("100% Personal"): search without them.
	push(base.replace(/%/g, " "));
	return variants.slice(0, 3);
}

/**
 * Search one stored title. Tries the query variants in order and, when
 * --max-pages > 1 and the result set is small, follows extra result pages.
 *
 * Returns { ok: true, match, query, attempts, resultCount, excerpt } or
 *         { ok: false, error, level: "permanent"|"retryable", queries, resultCount, excerpt, attempts }.
 */
async function searchTitle(storedTitle, worker, opts) {
	const queries = queryVariants(storedTitle);
	const tried = [];
	let attemptsTotal = 0;
	let lastValid = null; // { query, resultCount, results, raw }
	let lastError = null;
	let allFailed = true;

	for (const query of queries) {
		tried.push(query);
		const fetched = await fetchSearchPage(query, 1, worker);
		attemptsTotal += fetched.attempts;
		if (!fetched.ok) {
			lastError = fetched;
			continue;
		}
		allFailed = false;
		let results = fetched.results.slice();
		const resultCount = fetched.resultCount === null ? results.length : fetched.resultCount;
		let match = matchTitle(storedTitle, results);
		// Page 1 normally ranks the exact title first, so deeper pages are only
		// fetched when page 1 gave no match (or only a weak containment match)
		// and the whole result set is small enough for extra pages to be affordable.
		const worthPaging =
			opts.maxPages > 1 &&
			fetched.pageCount > 1 &&
			resultCount > 0 &&
			resultCount <= MAX_RESULTS_FOR_PAGING &&
			(!match.ok || match.suspicious === true);
		if (worthPaging) {
			const pages = Math.min(opts.maxPages, fetched.pageCount);
			for (let page = 2; page <= pages; page++) {
				const extra = await fetchSearchPage(query, page, worker);
				attemptsTotal += extra.attempts;
				if (!extra.ok) break;
				if (extra.results.length === 0) break;
				const offset = results.length;
				results = results.concat(extra.results.map((r) => ({ ...r, position: offset + r.position })));
				match = matchTitle(storedTitle, results);
				// Stop paging as soon as an exact match shows up.
				if (match.ok && match.confidence === "exact") break;
			}
		}
		lastValid = { query, resultCount, results, raw: fetched.raw };
		if (match.ok) {
			return { ok: true, match, query, attempts: attemptsTotal, resultCount };
		}
	}

	if (lastValid) {
		const match = matchTitle(storedTitle, lastValid.results);
		return {
			ok: false,
			level: allFailed ? "retryable" : "permanent",
			error: match.ok
				? "unreachable"
				: match.error + " | queries tried: " + JSON.stringify(tried) + " | last resultCount=" + lastValid.resultCount,
			queries: tried,
			resultCount: lastValid.resultCount,
			excerpt: excerpt(lastValid.raw),
			attempts: attemptsTotal,
		};
	}
	return {
		ok: false,
		level: allFailed ? "retryable" : "permanent",
		error: (lastError ? lastError.error : "no response") + " | queries tried: " + JSON.stringify(tried),
		queries: tried,
		excerpt: lastError ? lastError.excerpt : "",
		attempts: attemptsTotal,
	};
}

// ---------------------------------------------------------------- main

async function main() {
	const opts = parseArgs(process.argv.slice(2));
	if (opts.help) {
		console.log(HELP);
		return;
	}
	if (!existsSync(INPUT_PATH)) {
		console.error("fatal: input file not found: " + INPUT_PATH);
		process.exitCode = 1;
		return;
	}
	const input = readJsonIfExists(INPUT_PATH, null);
	if (!Array.isArray(input)) {
		console.error("fatal: input file is not a JSON array: " + INPUT_PATH);
		process.exitCode = 1;
		return;
	}
	if (!opts.dryRun) mkdirSync(DATA_DIR, { recursive: true });

	// --probe: one rendered search page, no writes.
	if (opts.probe !== null) {
		const worker = { id: 0, lastRequestStart: 0, gapMs: opts.gapMs };
		const fetched = await fetchSearchPage(opts.probe, 1, worker);
		if (!fetched.ok) {
			console.error("probe failed: " + fetched.error);
			process.exitCode = 1;
			return;
		}
		console.log(
			JSON.stringify(
				{
					query: opts.probe,
					resultCount: fetched.resultCount,
					pageCount: fetched.pageCount,
					results: fetched.results,
				},
				null,
				2,
			),
		);
		return;
	}

	const map = readJsonIfExists(MAP_PATH, {});
	const unresolvedList = readJsonIfExists(UNRESOLVED_PATH, []);
	const unresolvedById = new Map(unresolvedList.map((u) => [String(u.legacyId), u]));

	const records = input.map((rec) => ({
		legacyId: String(rec.legacyId),
		title: String(rec.title ?? ""),
		internalId: String(rec.internalId ?? ""),
	}));
	const total = records.length;

	const saveMap = () => {
		if (!opts.dryRun) writeJsonAtomic(MAP_PATH, map);
	};
	const saveUnresolved = () => {
		if (!opts.dryRun) {
			writeJsonAtomic(
				UNRESOLVED_PATH,
				[...unresolvedById.values()].sort((a, b) =>
					String(a.legacyId).localeCompare(String(b.legacyId), "en", { numeric: true }),
				),
			);
		}
	};

	// Hand-verified cross-title matches: the site renamed some series (alternate
	// translation / different romanisation), so the title search cannot relate
	// the stored title to the live title. Such matches are applied up front (and
	// validated) so those ids are skipped by the queue.
	let manualApplied = 0;
	if (opts.manualFile) {
		const manualPath = resolve(opts.manualFile);
		if (!existsSync(manualPath)) {
			console.error("fatal: manual file not found: " + manualPath);
			process.exitCode = 1;
			return;
		}
		const manualRaw = readJsonIfExists(manualPath, []);
		const manualList = Array.isArray(manualRaw) ? manualRaw : (manualRaw && manualRaw.matches) || [];
		const recordById = new Map(records.map((r) => [r.legacyId, r]));
		for (const item of manualList) {
			if (!item || typeof item !== "object") continue;
			const legacyId = String(item.legacyId ?? "");
			const slug = String(item.slug ?? "").toLowerCase();
			const rec = recordById.get(legacyId);
			if (!rec) {
				console.error("warning: manual match for unknown legacy id " + legacyId + " ignored");
				continue;
			}
			if (!SLUG_RE.test(slug)) {
				console.error("warning: manual match slug rejected for " + legacyId + ": " + slug);
				continue;
			}
			if (map[legacyId]) continue;
			map[legacyId] = {
				slug,
				title: rec.title,
				matchedTitle: String(item.siteTitle ?? rec.title),
				confidence: "manual",
				resolvedAt: nowIso(),
				via: "manual-override",
				sourceMangaInternalId: rec.internalId,
				url: "https://hiperdex.com/manga/" + slug,
				note: String(item.evidence ?? item.note ?? ""),
			};
			unresolvedById.delete(legacyId);
			manualApplied++;
		}
		if (!opts.dryRun) {
			saveMap();
			saveUnresolved();
		}
		process.stderr.write("[*] manual matches applied: " + manualApplied + "\n");
	}

	let skipped = 0;
	let exhausted = 0;
	const queue = [];
	for (const rec of records) {
		if (map[rec.legacyId]) {
			skipped++;
			continue;
		}
		const prev = unresolvedById.get(rec.legacyId);
		const prevAttempts = prev && typeof prev.attempts === "number" ? prev.attempts : 0;
		const permanent = prev && prev.permanent === true;
		if (!opts.retryFailed && (permanent || prevAttempts >= EXHAUST_AFTER)) {
			exhausted++;
			continue;
		}
		queue.push({ ...rec, prevAttempts });
	}
	// Priority ids (e.g. the mangas actually referenced by the user's library)
	// are resolved first, then previously failed entries before fresh ones.
	let priorityCount = 0;
	if (opts.priorityFile) {
		const priorityPath = resolve(opts.priorityFile);
		if (!existsSync(priorityPath)) {
			console.error("fatal: priority file not found: " + priorityPath);
			process.exitCode = 1;
			return;
		}
		const priorityRaw = readJsonIfExists(priorityPath, []);
		const priorityIds = new Set();
		const addId = (value) => {
			if (value !== undefined && value !== null && String(value).trim() !== "") priorityIds.add(String(value).trim());
		};
		if (Array.isArray(priorityRaw)) {
			for (const item of priorityRaw) {
				if (typeof item === "string" || typeof item === "number") addId(item);
				else if (item && typeof item === "object") addId(item.legacyId ?? item.id);
			}
		} else if (priorityRaw && typeof priorityRaw === "object") {
			for (const item of priorityRaw.legacyIds || priorityRaw.ids || []) addId(item);
		}
		for (const rec of queue) if (priorityIds.has(rec.legacyId)) priorityCount++;
		queue.sort((a, b) => {
			const pa = priorityIds.has(a.legacyId) ? 0 : 1;
			const pb = priorityIds.has(b.legacyId) ? 0 : 1;
			if (pa !== pb) return pa - pb;
			return (unresolvedById.has(a.legacyId) ? 0 : 1) - (unresolvedById.has(b.legacyId) ? 0 : 1);
		});
	} else {
		queue.sort((a, b) => {
			const pa = unresolvedById.has(a.legacyId) ? 0 : 1;
			const pb = unresolvedById.has(b.legacyId) ? 0 : 1;
			return pa - pb;
		});
	}

	const startedAt = Date.now();
	let resolved = 0;
	let failed = 0;
	let exactThisRun = 0;
	let containmentThisRun = 0;
	let abortedForTime = false;
	let abortedForLimit = false;

	if (opts.dryRun) {
		console.log(
			JSON.stringify({
				dryRun: true,
				total,
				skipped,
				exhausted,
				queue: queue.length,
				wouldQuery: queue.map((r) => ({ legacyId: r.legacyId, title: r.title, queries: queryVariants(r.title) })),
			}),
		);
		return;
	}

	process.stderr.write(
		"[*] input=" +
			total +
			" already=" +
			skipped +
			" queue=" +
			queue.length +
			" priority=" +
			priorityCount +
			" exhausted=" +
			exhausted +
			" concurrency=" +
			opts.concurrency +
			" gapMs=" +
			opts.gapMs +
			" maxPages=" +
			opts.maxPages +
			"\n",
	);

	let nextIdx = 0;
	let stop = false;
	let done = 0;

	async function processOne(rec, worker) {
		const label = String(++done) + "/" + queue.length + " " + rec.legacyId + " (" + rec.title + ")";
		let result;
		try {
			result = await searchTitle(rec.title, worker, opts);
		} catch (err) {
			result = {
				ok: false,
				level: "retryable",
				error: String(err && err.message ? err.message : err),
				attempts: 1,
				queries: [],
			};
		}

		if (result.ok) {
			const match = result.match;
			const entry = {
				slug: match.slug,
				title: rec.title,
				matchedTitle: match.matchedTitle,
				confidence: match.confidence,
				resolvedAt: nowIso(),
				via: "search",
				sourceMangaInternalId: rec.internalId,
				query: result.query,
				position: match.position,
				resultCount: result.resultCount,
			};
			if (match.direction) entry.direction = match.direction;
			if (match.candidateCount) entry.candidateCount = match.candidateCount;
			if (match.ambiguous) {
				entry.ambiguous = true;
				entry.candidates = match.candidates;
			}
			if (match.suspicious) {
				entry.suspicious = true;
				entry.suspiciousReason = match.suspiciousReason;
				entry.candidates = match.candidates;
			}
			map[rec.legacyId] = entry;
			unresolvedById.delete(rec.legacyId);
			saveMap();
			saveUnresolved();
			resolved++;
			if (match.confidence === "exact") exactThisRun++;
			else containmentThisRun++;
			process.stderr.write(
				"[ok] " + label + " -> " + entry.slug + "  (" + entry.confidence + (entry.suspicious ? ", suspicious" : "") + ")\n",
			);
		} else {
			const prev = unresolvedById.get(rec.legacyId);
			const attempts = (prev && typeof prev.attempts === "number" ? prev.attempts : 0) + (result.attempts || 0);
			const record = {
				legacyId: rec.legacyId,
				title: rec.title,
				internalId: rec.internalId,
				error: result.error,
				attempts,
			};
			if (result.queries) record.queries = result.queries;
			if (result.resultCount !== undefined) record.resultCount = result.resultCount;
			if (result.excerpt) record.excerpt = result.excerpt;
			if (result.level === "permanent") record.permanent = true;
			unresolvedById.set(rec.legacyId, record);
			saveUnresolved();
			failed++;
			process.stderr.write(
				"[fail] " + label + " :: " + (result.level || "retryable") + " :: " + result.error + "\n",
			);
		}
	}

	async function workerLoop(worker) {
		while (!stop) {
			if (Date.now() - startedAt > opts.maxMs) {
				abortedForTime = true;
				stop = true;
				break;
			}
			if (resolved >= opts.limit) {
				abortedForLimit = true;
				stop = true;
				break;
			}
			const idx = nextIdx++;
			if (idx >= queue.length) break;
			await processOne(queue[idx], worker);
		}
	}

	const workers = [];
	for (let i = 0; i < Math.min(opts.concurrency, Math.max(1, queue.length)); i++) {
		workers.push(workerLoop({ id: i, lastRequestStart: 0, gapMs: opts.gapMs }));
	}
	if (workers.length > 0) await Promise.all(workers);
	saveMap();
	saveUnresolved();

	// Recompute the summary after the run.
	const unmapped = records.filter((r) => !map[r.legacyId]);
	const remaining = unmapped.filter((r) => {
		const prev = unresolvedById.get(r.legacyId);
		const attempts = prev && typeof prev.attempts === "number" ? prev.attempts : 0;
		const permanent = prev && prev.permanent === true;
		if (opts.retryFailed) return true;
		return !permanent && attempts < EXHAUST_AFTER;
	}).length;

	const allEntries = Object.values(map);
	const summary = {
		total,
		mapped: allEntries.length,
		exact: allEntries.filter((e) => e.confidence === "exact").length,
		containment: allEntries.filter((e) => e.confidence === "containment").length,
		suspicious: allEntries.filter((e) => e.suspicious).length,
		manual: allEntries.filter((e) => e.confidence === "manual").length,
		unresolved: unmapped.length,
		remaining,
		exhausted: unmapped.length - remaining,
		detail: {
			resolvedThisRun: resolved,
			exactThisRun,
			containmentThisRun,
			failuresThisRun: failed,
			skippedAlreadyMapped: skipped,
			queueAtStart: queue.length,
			concurrency: opts.concurrency,
			gapMs: opts.gapMs,
			maxPages: opts.maxPages,
			abortedForLimit,
			abortedForTime,
			elapsedMs: Date.now() - startedAt,
			mapPath: MAP_PATH,
			unresolvedPath: UNRESOLVED_PATH,
		},
	};
	process.stderr.write("[*] summary: " + JSON.stringify(summary) + "\n");
	console.log(JSON.stringify(summary));
}

// Run only when executed directly, so the parsers can be imported by tests.
const invokedDirectly =
	process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
	main().catch((err) => {
		console.error("fatal: " + (err && err.stack ? err.stack : err));
		process.exitCode = 1;
	});
}
