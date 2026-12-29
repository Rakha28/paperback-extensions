/**
 * Turnstile token solver for MadaraDex's signed reader.
 *
 * A Turnstile widget rendered in the app's Android/iOS web view is often detected as a bot
 * and asks for a tap nobody can give. The primary path is a self-hosted ProofOfBot
 * browserless solver on the project VPS, which runs in a V8 isolate and uses its own
 * connection. If that endpoint is unreachable, the free hosted ProofOfBot API is tried
 * with fresh public HTTP proxies; the caller can then fall back to the app web view.
 */
import type { Request } from "@paperback/types";

/** Self-hosted ProofOfBot cf-solve wrapper (see .recon/vps/server.py in the project). */
const OWN_SOLVER_URL = "https://31-59-109-113.sslip.io/solve";
const OWN_SOLVER_TOKEN = "3e16c3b48a56fbce66942149dc18cd9ad2018ad030661491";
const API_URL = "https://api.proofofbot.de/v1/turnstile";
const PROXY_STATE_KEY = "MadaraDex:turnstileProxy";
const PROXY_SOURCES = [
  "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/protocols/http/data.txt",
  "https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt",
  "https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&protocol=http&proxy_format=ipport&format=text&anonymity=all&timeout=5000",
];

type Proxy = { type: "http"; host: string; port: number };
type Candidate = Proxy & { key: string };

type SolverOptions = {
  url: string;
  sitekey: string;
  action: string;
  cdata: string;
  /** Overall budget for fresh proxy probes, milliseconds. */
  budgetMs?: number;
};

const WAVE_SIZE = 15;
const WAVE_TIMEOUT_MS = 14_000;
const API_TIMEOUT_MS = 12_000;
const MAX_CANDIDATES = 90;

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseCandidate(text: string): Candidate | undefined {
  const match = /^\s*(?:https?:\/\/)?(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})\s*$/.exec(text);
  if (match === null) return undefined;
  const host = match[1] ?? "";
  const port = Number(match[2]);
  if (port < 1 || port > 65_535) return undefined;
  return { type: "http", host, port, key: host + ":" + port };
}

function cachedProxy(): Candidate | undefined {
  try {
    return parseCandidate(String(Application.getState(PROXY_STATE_KEY) ?? ""));
  } catch {
    return undefined;
  }
}

function rememberProxy(candidate: Candidate): void {
  try {
    Application.setState(candidate.key, PROXY_STATE_KEY);
  } catch (error) {
    console.log("MadaraDex solver: could not save working proxy: " + String((error as Error)?.message ?? error));
  }
}

async function fetchProxyText(url: string): Promise<string> {
  const request: Request = {
    url,
    method: "GET",
    headers: { accept: "text/plain,*/*" },
  };
  try {
    const [response, data] = await Application.scheduleRequest(request);
    if (response.status < 200 || response.status >= 300) return "";
    return Application.arrayBufferToUTF8String(data);
  } catch (error) {
    console.log("MadaraDex solver: proxy list failed (" + url.split("/")[2] + "): " + String((error as Error)?.message ?? error));
    return "";
  }
}

async function freshProxies(): Promise<Candidate[]> {
  const responses = await Promise.all(PROXY_SOURCES.map((url) => fetchProxyText(url)));
  const seen = new Set<string>();
  const candidates: Candidate[] = [];
  for (const text of responses) {
    for (const line of text.split(/\r?\n/)) {
      const candidate = parseCandidate(line);
      if (candidate === undefined || seen.has(candidate.key)) continue;
      seen.add(candidate.key);
      candidates.push(candidate);
    }
  }
  // Feeds list unreliable proxies first; mixing them spreads working ones through the budget.
  let seed = (Date.now() & 0x7fffffff) || 1;
  for (let index = candidates.length - 1; index > 0; index--) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const swap = seed % (index + 1);
    const current = candidates[index];
    const other = candidates[swap];
    if (current !== undefined && other !== undefined) {
      candidates[index] = other;
      candidates[swap] = current;
    }
  }
  return candidates.slice(0, MAX_CANDIDATES);
}

async function requestToken(candidate: Candidate, options: SolverOptions): Promise<string> {
  const request: Request = {
    url: API_URL,
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      url: options.url,
      sitekey: options.sitekey,
      action: options.action,
      cdata: options.cdata,
      proxy: candidate.type && { type: "http", host: candidate.host, port: candidate.port },
      timeout_ms: API_TIMEOUT_MS,
    }),
  };
  try {
    const [response, data] = await Application.scheduleRequest(request);
    const text = Application.arrayBufferToUTF8String(data);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = undefined;
    }
    const token = isRecord(parsed) ? parsed["token"] : undefined;
    if (typeof token === "string" && token.length >= 20) {
      rememberProxy(candidate);
      return token;
    }
    const reason = isRecord(parsed) ? parsed["message"] ?? parsed["error"] : text.replace(/\s+/g, " ").slice(0, 120);
    console.log("MadaraDex solver: " + candidate.key + " (HTTP " + response.status + ") " + String(reason ?? "no token").slice(0, 140));
  } catch (error) {
    console.log("MadaraDex solver: " + candidate.key + " failed: " + String((error as Error)?.message ?? error).slice(0, 120));
  }
  return "";
}

/** Resolve with the first token any candidate returns, or "" once all fail or the deadline passes. */
function raceTokens(candidates: readonly Candidate[], options: SolverOptions, timeoutMs: number): Promise<string> {
  return new Promise((resolve) => {
    let settled = false;
    let failed = 0;
    const finish = (token: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(token);
    };
    const timer = setTimeout(() => finish(""), timeoutMs);
    for (const candidate of candidates) {
      void requestToken(candidate, options).then(
        (token) => {
          if (token !== "") finish(token);
          else if (++failed === candidates.length) finish("");
        },
        () => {
          if (++failed === candidates.length) finish("");
        },
      );
    }
    if (candidates.length === 0) finish("");
  });
}

/**
 * Obtain a Turnstile token from the self-hosted browserless solver. Resolves "" on any
 * transport or response failure so the caller can try the hosted API.
 */
async function solveTurnstileOwn(options: SolverOptions): Promise<string> {
  const request: Request = {
    url: OWN_SOLVER_URL,
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      authorization: "Bearer " + OWN_SOLVER_TOKEN,
    },
    body: JSON.stringify({
      url: options.url,
      sitekey: options.sitekey,
      action: options.action,
      cdata: options.cdata,
    }),
  };
  // A phone may drop the connection while the solver is still working (iOS reports -1005
  // and nginx logs 499). One retry recovers a transient abort without falling back to the
  // slow public proxy pool.
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const [response, data] = await Application.scheduleRequest(request);
      const text = Application.arrayBufferToUTF8String(data);
      let parsed: unknown;
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        parsed = undefined;
      }
      const token = isRecord(parsed) ? parsed["token"] : undefined;
      if (response.status >= 200 && response.status < 300 && typeof token === "string" && token.length >= 20) {
        return token;
      }
      const reason = isRecord(parsed) ? parsed["error"] ?? parsed["detail"] : text.replace(/\s+/g, " ").slice(0, 120);
      console.log("MadaraDex solver: self-hosted endpoint failed (HTTP " + response.status + "): " + String(reason ?? "no token").slice(0, 140));
      return "";
    } catch (error) {
      console.log(
        "MadaraDex solver: self-hosted attempt " + attempt + " failed: " + String((error as Error)?.message ?? error).slice(0, 140),
      );
      if (attempt < 2) await pause(400);
    }
  }
  return "";
}

/**
 * Obtain a Turnstile token: self-hosted solver first, then the free hosted API. Resolves ""
 * when both fail so the caller can fall back to the web view.
 */
export async function solveTurnstile(options: SolverOptions): Promise<string> {
  const own = await solveTurnstileOwn(options);
  if (own !== "") return own;
  return solveTurnstileHosted(options);
}

/**
 * Fallback: obtain a Turnstile token through the free hosted API. Resolves "" when every
 * proxy fails or the budget runs out, so the caller can fall back to the web view.
 */
export async function solveTurnstileHosted(options: SolverOptions): Promise<string> {
  const budgetMs = options.budgetMs ?? 38_000;
  const deadline = Date.now() + budgetMs;
  let proxies = await freshProxies();
  console.log("MadaraDex solver: " + proxies.length + " fresh HTTP proxies collected");

  const cached = cachedProxy();
  if (cached !== undefined) {
    proxies = [cached, ...proxies.filter((proxy) => proxy.key !== cached.key)];
  }
  let index = 0;
  while (index < proxies.length && Date.now() < deadline) {
    const wave = proxies.slice(index, index + WAVE_SIZE);
    index += wave.length;
    const remaining = Math.max(1000, deadline - Date.now());
    const token = await raceTokens(wave, options, Math.min(WAVE_TIMEOUT_MS, remaining));
    if (token !== "") return token;
    // Let the limiter drain between waves instead of piling queues on top of each other.
    if (index < proxies.length) await pause(400);
  }
  return "";
}
