/**
 * Best-effort Cloudflare challenge solve for WebtoonXYZ, done inside the extension.
 *
 * The 0.9 app's own bypass sheet opens the site in a web view, but on the user's device the
 * script the app injects throws (`SyntaxError: Return statements are only valid inside
 * functions`), so the clearance never comes back and the source stays blocked even after the
 * sheet was "passed". `Application.executeInWebView` does accept our own inject (the Inkdex
 * bundles depend on that), so this runs the failing page in a web view ourselves: a bootstrap
 * document whose origin is the site navigates straight to the failing URL, the site's own
 * challenge runs there, and the app hands back the cookies the web view collected.
 *
 * It is best-effort by design: a challenge that needs a human tap cannot be solved this way, so
 * the caller falls back to the app's bypass prompt (and the Settings row) instead of hanging.
 */
import type { Cookie } from "@paperback/types";

export interface ChallengeSolveOptions {
  /** The URL that was challenged; the web view navigates to it. */
  pageUrl: string;
  /** Cookies the extension already holds, so the web view starts from the same session. */
  cookies: Cookie[];
  userAgent: string;
}

export interface ChallengeSolveResult {
  /** True when the web view came back with a clearance or a non-challenge document. */
  solved: boolean;
  /** `document.title` plus a body preview, for the device log. */
  title: string;
  cookies: Cookie[];
  /** Log-friendly one-liner. */
  detail: string;
}

/** Kept tiny: the app appends nothing, so this must be a valid expression context. */
const INJECT =
  "return document.title + '\\n' + (document.body ? document.body.innerText.slice(0, 300) : '')";

const CHALLENGE_MARKERS = [
  "just a moment",
  "attention required",
  "checking your browser",
  "challenge-platform",
  "cf-challenge",
  "enable javascript and cookies",
];

/** JSON literal that is safe to embed in a `<script>` block. */
function jsLiteral(value: string): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026");
}

/**
 * The document the web view loads first. Its origin is the site (baseUrl), so navigating to the
 * failing URL is same-origin and the challenge runs with the session cookies already in place.
 */
export function bootstrapPage(pageUrl: string): string {
  return (
    "<!doctype html><html><head><meta charset=\"utf-8\"><title>WebtoonXYZ check</title></head>" +
    "<body><p>Passing the browser check...</p>" +
    "<script>location.replace(" +
    jsLiteral(pageUrl) +
    ");</script>" +
    "</body></html>"
  );
}

function looksLikeChallenge(text: string): boolean {
  const lower = text.toLowerCase();
  return CHALLENGE_MARKERS.some((marker) => lower.includes(marker));
}

/** Session cookies carry no dates; the app's web-view bridge insists on both. */
const COOKIE_LIFETIME_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * The 0.9 bridge validates `storage.cookies[n].expires` (and `created`) as a Date and rejects
 * the whole request when a session cookie has neither: "Expected value of type `Date`, found
 * `undefined` instead". Our bypass cookies are normally session cookies, so give those the
 * far-future dates the other 0.9 sources use for exactly this call. Real dates pass through.
 */
export function toWebViewCookies(cookies: ReadonlyArray<Cookie>, now: number = Date.now()): Cookie[] {
  const created = new Date(now);
  const expires = new Date(now + COOKIE_LIFETIME_MS);
  const result: Cookie[] = [];
  const seen = new Set<string>();
  for (const cookie of cookies) {
    if (!cookie || typeof cookie.name !== "string" || cookie.name === "") continue;
    const domain = typeof cookie.domain === "string" ? cookie.domain : "";
    const key = cookie.name + "\n" + domain;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      name: cookie.name,
      value: typeof cookie.value === "string" ? cookie.value : "",
      domain,
      path: typeof cookie.path === "string" && cookie.path !== "" ? cookie.path : "/",
      created: cookie.created instanceof Date ? cookie.created : created,
      expires: cookie.expires instanceof Date ? cookie.expires : expires,
    });
  }
  return result;
}

const USER_AGENT_INJECT = "return navigator.userAgent";

/**
 * Cloudflare binds cf_clearance to the User-Agent that earned it. The app's WKWebView runs
 * under its own (macOS Safari) user agent, not the iPad one Application.getDefaultUserAgent()
 * reports, so seed and sign requests with the WebView's UA instead. Probed once per session on
 * a bare document with no subresources, so it needs no network and no clearance.
 */
let cachedWebViewUserAgent: string | undefined;
let pendingWebViewUserAgent: Promise<string> | undefined;

async function queryWebViewUserAgent(siteUrl: string): Promise<string> {
  const execution = await Application.executeInWebView({
    source: {
      html: "<!doctype html><html><head></head><body></body></html>",
      baseUrl: siteUrl.endsWith("/") ? siteUrl : siteUrl + "/",
      loadCSS: false,
      loadImages: false,
    },
    inject: USER_AGENT_INJECT,
    storage: { cookies: [] },
    captureConsoleLog: true,
  });
  const value = typeof execution.result === "string" ? execution.result.trim() : "";
  if (value === "") throw new Error("the web view returned no user agent");
  return value;
}

export async function getWebViewUserAgent(siteUrl: string): Promise<string> {
  if (cachedWebViewUserAgent !== undefined) return cachedWebViewUserAgent;
  if (pendingWebViewUserAgent === undefined) {
    const probe = queryWebViewUserAgent(siteUrl).then((value) => {
      cachedWebViewUserAgent = value;
      return value;
    });
    pendingWebViewUserAgent = probe;
    probe.then(
      () => { if (pendingWebViewUserAgent === probe) pendingWebViewUserAgent = undefined; },
      () => { if (pendingWebViewUserAgent === probe) pendingWebViewUserAgent = undefined; },
    );
  }
  try {
    return await pendingWebViewUserAgent;
  } catch (error) {
    console.log(
      "WebtoonXYZ bypass: web view user agent unavailable: " +
        (error instanceof Error ? error.message : String(error)),
    );
    // Cache the fallback too, so a broken probe does not launch a web view for every request.
    cachedWebViewUserAgent = await Application.getDefaultUserAgent();
    return cachedWebViewUserAgent;
  }
}

/**
 * Run the challenged page in the app's web view and report what came back.
 * Never throws for a failed solve - the caller decides whether to surface the bypass prompt.
 */
export async function solveCloudflareChallenge(
  options: ChallengeSolveOptions,
): Promise<ChallengeSolveResult> {
  const execution = await Application.executeInWebView({
    source: {
      html: bootstrapPage(options.pageUrl),
      baseUrl: options.pageUrl,
      loadCSS: false,
      loadImages: false,
      userAgent: options.userAgent,
    },
    inject: INJECT,
    storage: { cookies: toWebViewCookies(options.cookies) },
    captureConsoleLog: true,
  });

  const title = typeof execution.result === "string" ? execution.result : "";
  const cookies = execution.storage?.cookies ?? [];
  const clearance = cookies.some(
    (cookie: Cookie) => cookie.name.startsWith("cf_clearance") && cookie.value !== "",
  );
  const challenged = looksLikeChallenge(title);
  const solved = clearance || (!challenged && title.trim() !== "");
  const firstLine = title.split("\n")[0] ?? "";
  return {
    solved,
    title,
    cookies,
    detail:
      (clearance ? "cf_clearance captured" : challenged ? "still challenged" : "no clearance") +
      "; title=\"" +
      firstLine.slice(0, 80) +
      "\"; " +
      cookies.length +
      " cookie(s)",
  };
}
