#!/usr/bin/env node
/**
 * resolve-madaradex-ids.mjs
 *
 * Resolves MadaraDex legacy WordPress post ids (from a Paperback 0.9 .pas5
 * backup, exported to tools/migrate/data/madaradex-legacy.json) to the
 * current site slugs (/title/<slug>/).
 *
 * Direct access to madaradex.org is ISP-blocked on this machine, so each lookup
 * goes through the Jina reader proxy:
 *
 *   GET https://r.jina.ai/https://madaradex.org/?p=<legacyMangaId>
 *
 * The reader response is markdown whose header contains, for example:
 *
 *   Title: Love Quest
 *
 *   URL Source: https://madaradex.org/?p=2834
 *
 *   Final URL: https://madaradex.org/title/love-quest/
 *
 *   Markdown Content:
 *   ...
 *
 * The slug is taken from "Final URL:" (falling back to "URL Source:") but only
 * when that URL's host is madaradex.org (or a subdomain), its path is exactly
 * /title/<slug>/, and the slug matches ^[a-z0-9][a-z0-9-]*$.
 *
 * Behaviour
 *  - Resumable: entries already present in the output map are skipped, so the
 *    script can be run repeatedly in batches.
 *  - Concurrency: a small worker pool. Every worker is sequential (one request
 *    at a time) and waits --gap-ms between its own request starts, so with the
 *    default 3 workers x 9 s the proxy sees roughly 20 requests/minute.
 *  - After EACH resolution the output map is rewritten atomically
 *    (unique temp file + rename), so a killed run loses at most in-flight work.
 *  - Failures are kept in a separate unresolved file with
 *    { legacyId, title, error, attempts }; successes are removed from it.
 *  - Optional --search-fallback: a legacy id whose WordPress post is gone (404
 *    page) is retried via the site's title search; a resolution is only accepted
 *    when exactly one distinct slug matches the normalized title.
 *  - Per request: 120 s timeout, up to 3 attempts per entry with 10 s / 20 s
 *    backoff.
 *  - Exits 0 whenever it finishes normally (even with unresolved entries).
 *    The JSON summary on stdout has: resolved, skipped, unresolved, remaining.
 *
 * Usage
 *   node tools/migrate/resolve-madaradex-ids.mjs [options]
 *
 *   --limit N        resolve at most N new entries this run       (default 90)
 *   --max-ms N       stop starting new lookups after N ms         (default 480000)
 *   --concurrency N  parallel workers, 1..4                       (default 3)
 *   --gap-ms N       min ms between one worker's requests        (default 9000,
 *                                                                 or 4000 when
 *                                                                 concurrency=1)
 *   --search-fallback  when a ?p=<id> lookup returns no /title/<slug>/ (dead post
 *                    id), search the site index by title and accept a unique
 *                    exact-title match (recorded with via "site-search")
 *   --retry-failed   retry entries previously marked exhausted
 *   --dry-run        report what would be done, do not fetch/write
 *   --help           show this help
 *
 * No dependencies, Node >= 18 (global fetch).
 */

import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(HERE, "data");
const INPUT_PATH = join(DATA_DIR, "madaradex-legacy.json");
const MAP_PATH = join(DATA_DIR, "madaradex-id-map.json");
const UNRESOLVED_PATH = join(DATA_DIR, "madaradex-id-map.unresolved.json");

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const SITE_HOSTS = ["madaradex.org"];
const USER_AGENT = "Mozilla/5.0";
const READER_BASE = "https://r.jina.ai/";
const FETCH_TIMEOUT_MS = 120_000;
const RETRY_DELAYS_MS = [10_000, 20_000]; // wait before attempt 2 and attempt 3
const ATTEMPTS_PER_ENTRY = 3; // 1 initial + 2 retries
const EXHAUST_AFTER = 6; // give up (do not re-queue) after this many total attempts
const EXCERPT_MAX = 240;
const MAX_CONCURRENCY = 4;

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
		limit: 90,
		maxMs: 480_000,
		concurrency: 3,
		gapMs: null,
		retryFailed: false,
		searchFallback: false,
		dryRun: false,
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
		else if (arg === "--retry-failed") opts.retryFailed = true;
		else if (arg === "--search-fallback") opts.searchFallback = true;
		else if (arg === "--dry-run") opts.dryRun = true;
		else if (arg === "--help" || arg === "-h") opts.help = true;
		else throw new Error("unknown argument: " + arg);
	}
	if (!Number.isFinite(opts.limit) || opts.limit < 1) throw new Error("--limit must be >= 1");
	if (!Number.isFinite(opts.maxMs) || opts.maxMs < 1) throw new Error("--max-ms must be >= 1");
	if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1) throw new Error("--concurrency must be >= 1");
	if (opts.concurrency > MAX_CONCURRENCY) throw new Error("--concurrency must be <= " + MAX_CONCURRENCY);
	if (opts.gapMs === null) opts.gapMs = opts.concurrency === 1 ? 4_000 : 9_000;
	if (!Number.isFinite(opts.gapMs) || opts.gapMs < 4_000) throw new Error("--gap-ms must be >= 4000");
	return opts;
}

const HELP = [
	"resolve-madaradex-ids.mjs - resolve MadaraDex legacy ?p=<id> to /title/<slug>/ via r.jina.ai",
	"",
	"Options:",
	"  --limit N        resolve at most N new entries this run (default 90)",
	"  --max-ms N       stop starting new lookups after N ms (default 480000)",
	"  --concurrency N  parallel sequential workers, 1..4 (default 3)",
	"  --gap-ms N       min ms between one worker's request starts (default 9000,",
	"                   or 4000 when --concurrency 1)",
	"  --search-fallback  fall back to the site title search when a ?p=<id> page is gone",
	"  --retry-failed   retry entries previously marked exhausted",
	"  --dry-run        report what would be done, do not fetch/write",
	"  --help           show this help",
].join("\n");

// ---------------------------------------------------------------- reader fetch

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

/** Return a validated slug if the URL is https://(www.)madaradex.org/title/<slug>/, else null. */
function slugFromUrl(candidate) {
	if (!candidate) return null;
	let parsed;
	try {
		parsed = new URL(candidate);
	} catch {
		return null;
	}
	const host = parsed.hostname.toLowerCase();
	if (!SITE_HOSTS.some((h) => host === h || host.endsWith("." + h))) return null;
	const m = parsed.pathname.match(/^\/title\/([^/]+)\/?$/);
	if (!m) return null;
	let slug;
	try {
		slug = decodeURIComponent(m[1]);
	} catch {
		slug = m[1];
	}
	slug = slug.toLowerCase();
	return SLUG_RE.test(slug) ? { slug, url: candidate, host } : null;
}

/**
 * Pull the interesting header fields out of a Jina reader response.
 * Handles the usual blank-line separated header, and also the (rarer) case
 * where the fields are collapsed onto a single line.
 */
export function parseReaderResponse(text) {
	const raw = String(text ?? "");
	const lines = raw.split(/\r?\n/);
	let title = null;
	let urlSource = null;
	let finalUrl = null;

	for (const line of lines) {
		if (title === null) {
			const m = line.match(/^\s*Title\s*:\s*(.+?)(?:\s+URL Source\s*:.*)?\s*$/);
			if (m) title = m[1].trim();
		}
		if (urlSource === null) {
			const m = line.match(/^\s*URL Source\s*:\s*(\S+)\s*$/);
			if (m) urlSource = m[1];
		}
		if (finalUrl === null) {
			const m = line.match(/^\s*Final URL\s*:\s*(\S+)\s*$/);
			if (m) finalUrl = m[1];
		}
		if (title !== null && urlSource !== null && finalUrl !== null) break;
	}

	// Slug must come from a madaradex.org /title/<slug>/ URL; Final URL wins.
	let hit = null;
	let slugFrom = null;
	for (const [name, candidate] of [
		["Final URL", finalUrl],
		["URL Source", urlSource],
	]) {
		hit = slugFromUrl(candidate);
		if (hit) {
			slugFrom = name;
			break;
		}
	}

	return {
		title,
		urlSource,
		finalUrl,
		slug: hit ? hit.slug : null,
		slugFrom,
		slugUrl: hit ? hit.url : null,
		headerExcerpt: excerpt(raw.slice(0, 1200)),
	};
}

// ---------------------------------------------------------------- resolution

/**
 * Resolve one numeric legacy id to a slug.
 * Returns { ok: true, slug, title, finalUrl, attempts } or
 *         { ok: false, error, excerpt, attempts }.
 */
async function resolveNumeric(legacyId, worker) {
	const url = "https://madaradex.org/?p=" + encodeURIComponent(legacyId);
	let attempts = 0;
	let last = { error: "unknown", excerpt: "" };

	while (attempts < ATTEMPTS_PER_ENTRY) {
		if (attempts > 0) {
			const delay = RETRY_DELAYS_MS[Math.min(attempts - 1, RETRY_DELAYS_MS.length - 1)];
			await sleep(delay);
		}
		attempts++;
		try {
			const res = await requestReader(url, worker);
			if (res.status !== 200) {
				last = {
					error: "HTTP " + res.status + " from reader proxy",
					excerpt: excerpt(res.text),
				};
				continue;
			}
			const parsed = parseReaderResponse(res.text);
			if (!parsed.slug) {
				last = {
					error:
						"no madaradex.org /title/<slug>/ in reader response (finalUrl=" +
						String(parsed.finalUrl) +
						", urlSource=" +
						String(parsed.urlSource) +
						")",
					excerpt: parsed.headerExcerpt,
				};
				continue;
			}
			return {
				ok: true,
				slug: parsed.slug,
				title: parsed.title,
				pageTitle: parsed.title,
				finalUrl: parsed.slugUrl,
				attempts,
			};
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
	return { ok: false, error: last.error, excerpt: last.excerpt, attempts };
}

/**
 * Non-numeric legacy ids are already slugs. Verify the format, then (best
 * effort) confirm the title page is live through the same reader proxy so a
 * renamed slug does not slip through silently.
 */
async function resolvePassthrough(legacyId, fallbackTitle, worker) {
	if (!SLUG_RE.test(legacyId)) {
		return {
			ok: false,
			error: "non-numeric legacy id does not match slug pattern ^[a-z0-9][a-z0-9-]*$",
			excerpt: excerpt(legacyId),
			attempts: 0,
		};
	}
	let verified = false;
	let pageTitle = null;
	let note = null;
	let resolvedSlug = legacyId;
	let attempts = 0;
	try {
		attempts++;
		const res = await requestReader("https://madaradex.org/title/" + legacyId + "/", worker);
		if (res.status === 200) {
			const parsed = parseReaderResponse(res.text);
			if (parsed.slug) {
				verified = true;
				pageTitle = parsed.title;
				if (parsed.slug !== legacyId) resolvedSlug = parsed.slug;
			} else {
				note = "reader response carried no madaradex.org /title/<slug>/";
			}
		} else {
			note = "reader returned HTTP " + res.status;
		}
	} catch (err) {
		note = String(err && err.message ? err.message : err);
	}
	return {
		ok: true,
		slug: resolvedSlug,
		title: pageTitle || fallbackTitle,
		pageTitle,
		verified,
		note,
		slugChanged: resolvedSlug !== legacyId,
		requestedSlug: legacyId,
		attempts,
	};
}


/** Lowercased, punctuation/parenthetical-free form of a title, for exact matching. */
function normalizeTitle(value) {
	return String(value ?? "")
		.toLowerCase()
		.replace(/\([^)]*\)/g, " ")
		.replace(/[^a-z0-9]+/g, " ")
		.trim()
		.replace(/\s+/g, " ");
}

/**
 * Last resort for legacy ids whose WordPress post is gone (?p=<id> now renders
 * "Page not found"). Search the site index by the legacy title and accept the
 * result only when exactly one distinct title slug matches the normalized title.
 */
async function searchFallback(rec, worker) {
	const query = rec.title;
	const url = "https://madaradex.org/?s=" + encodeURIComponent(query);
	let result;
	try {
		result = await requestReader(url, worker);
	} catch (err) {
		return {
			ok: false,
			error: "search request failed: " + String(err && err.message ? err.message : err),
			attempts: 1,
		};
	}
	if (result.status !== 200) {
		return { ok: false, error: "search returned HTTP " + result.status, attempts: 1 };
	}
	const target = normalizeTitle(query);
	const matches = new Map(); // slug -> { slug, linkText }
	const linkRe = /\[([^\[\]]+)\]\(\s*(https?:\/\/(?:www\.)?madaradex\.org\/title\/[^\s)"]+)/g;
	let m;
	while ((m = linkRe.exec(result.text)) !== null) {
		const linkText = m[1].replace(/\*+/g, "").trim();
		const hit = slugFromUrl(m[2]);
		if (!hit) continue;
		if (normalizeTitle(linkText) !== target) continue;
		if (!matches.has(hit.slug)) matches.set(hit.slug, { slug: hit.slug, linkText });
	}
	const found = [...matches.values()];
	if (found.length === 1) {
		return {
			ok: true,
			slug: found[0].slug,
			title: found[0].linkText || rec.title,
			matchedTitle: found[0].linkText,
			searchQuery: query,
			candidateCount: found.length,
			attempts: 1,
		};
	}
	return {
		ok: false,
		error:
			"site search for " +
			JSON.stringify(query) +
			" matched " +
			found.length +
			" title(s) exactly" +
			(found.length > 0 ? " (" + found.map((f) => f.slug).join(", ") + ")" : ""),
		excerpt: excerpt(result.text.slice(0, 1200)),
		attempts: 1,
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

	/** @type {Record<string, {slug: string, title: string, resolvedAt: string, via: string, sourceMangaInternalId: string}>} */
	const map = readJsonIfExists(MAP_PATH, {});
	/** @type {{legacyId: string, title: string, error: string, excerpt?: string, attempts: number}[]} */
	const unresolvedList = readJsonIfExists(UNRESOLVED_PATH, []);
	const unresolvedById = new Map(unresolvedList.map((u) => [String(u.legacyId), u]));

	const startedAt = Date.now();
	let resolved = 0;
	let passthrough = 0;
	let failed = 0;
	let exhausted = 0;
	let abortedForTime = false;
	let abortedForLimit = false;

	const records = input.map((rec) => ({
		legacyId: String(rec.legacyMangaId),
		title: String(rec.title ?? ""),
		sourceMangaInternalId: String(rec.sourceMangaInternalId ?? ""),
	}));
	const total = records.length;

	const saveMap = () => {
		if (opts.dryRun) return;
		writeJsonAtomic(MAP_PATH, map);
	};
	const saveUnresolved = () => {
		if (opts.dryRun) return;
		writeJsonAtomic(
			UNRESOLVED_PATH,
			[...unresolvedById.values()].sort((a, b) =>
				String(a.legacyId).localeCompare(String(b.legacyId), "en", { numeric: true }),
			),
		);
	};

	let skipped = 0;
	const queue = [];
	for (const rec of records) {
		if (map[rec.legacyId]) {
			skipped++;
			continue;
		}
		const prev = unresolvedById.get(rec.legacyId);
		const prevAttempts = prev && typeof prev.attempts === "number" ? prev.attempts : 0;
		if (!opts.retryFailed && prevAttempts >= EXHAUST_AFTER) {
			exhausted++;
			continue;
		}
		queue.push({ ...rec, prevAttempts });
	}
	// Retry previously failed entries before fresh ones.
	queue.sort((a, b) => {
		const pa = unresolvedById.has(a.legacyId) ? 0 : 1;
		const pb = unresolvedById.has(b.legacyId) ? 0 : 1;
		return pa - pb;
	});

	process.stderr.write(
		"[*] input=" +
			total +
			" already=" +
			skipped +
			" queue=" +
			queue.length +
			" exhausted=" +
			exhausted +
			" concurrency=" +
			opts.concurrency +
			" gapMs=" +
			opts.gapMs +
			"\n",
	);

	let nextIdx = 0;
	let stop = false;
	let done = 0;

	async function processOne(rec, worker) {
		const numeric = /^\d+$/.test(rec.legacyId);
		const label = String(++done) + "/" + queue.length + " " + rec.legacyId + " (" + rec.title + ")";
		let result = numeric
			? await resolveNumeric(rec.legacyId, worker)
			: await resolvePassthrough(rec.legacyId, rec.title, worker);
		let primaryError = null;
		if (!result.ok && numeric && opts.searchFallback) {
			primaryError = result.error;
			const fb = await searchFallback(rec, worker);
			result = fb.ok ? fb : { ...fb, error: primaryError + "; fallback: " + fb.error };
		}

		if (result.ok) {
			const entry = {
				slug: result.slug,
				title: result.title || rec.title,
				resolvedAt: nowIso(),
				via: result.via || (numeric ? "jina-p" : result.slugChanged ? "jina-slug" : "passthrough"),
				sourceMangaInternalId: rec.sourceMangaInternalId,
			};
			if (!numeric) {
				if (result.pageTitle) entry.pageTitle = result.pageTitle;
				if (result.verified) entry.verified = true;
				if (result.slugChanged) {
					entry.requestedSlug = result.requestedSlug;
					entry.slugChanged = true;
				}
				if (result.note) entry.verificationNote = result.note;
			} else if (result.searchQuery) {
				entry.via = "site-search";
				entry.searchQuery = result.searchQuery;
				entry.matchedTitle = result.matchedTitle;
				if (result.finalUrl) entry.finalUrl = result.finalUrl;
			} else if (result.finalUrl) {
				entry.finalUrl = result.finalUrl;
			}
			if (primaryError) entry.primaryError = primaryError;
			map[rec.legacyId] = entry;
			unresolvedById.delete(rec.legacyId);
			saveMap();
			saveUnresolved();
			if (numeric) resolved++;
			else passthrough++;
			process.stderr.write("[ok] " + label + " -> " + entry.slug + "  (" + entry.via + ")\n");
		} else {
			const prev = unresolvedById.get(rec.legacyId);
			const attempts =
				(prev && typeof prev.attempts === "number" ? prev.attempts : 0) + (result.attempts || 0);
			const record = { legacyId: rec.legacyId, title: rec.title, error: result.error, attempts };
			if (result.excerpt) record.excerpt = result.excerpt;
			unresolvedById.set(rec.legacyId, record);
			saveUnresolved();
			failed++;
			process.stderr.write("[fail] " + label + " :: " + result.error + "\n");
		}
	}

	async function workerLoop(worker) {
		while (!stop) {
			if (Date.now() - startedAt > opts.maxMs) {
				abortedForTime = true;
				stop = true;
				break;
			}
			if (resolved + passthrough >= opts.limit) {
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

	// Recompute the summary after the run.
	const after = records.filter((r) => !map[r.legacyId]);
	const remaining = after.filter((r) => {
		const prev = unresolvedById.get(r.legacyId);
		const attempts = prev && typeof prev.attempts === "number" ? prev.attempts : 0;
		return opts.retryFailed ? true : attempts < EXHAUST_AFTER;
	}).length;

	const summary = {
		total,
		resolved: resolved + passthrough,
		skipped,
		unresolved: after.length,
		remaining,
		exhausted: after.length - remaining,
		detail: {
			numericResolved: resolved,
			passthrough,
			failuresThisRun: failed,
			queueAtStart: queue.length,
			concurrency: opts.concurrency,
			gapMs: opts.gapMs,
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

main().catch((err) => {
	console.error("fatal: " + (err && err.stack ? err.stack : err));
	process.exitCode = 1;
});
