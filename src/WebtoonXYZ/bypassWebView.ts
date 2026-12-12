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
    storage: { cookies: options.cookies },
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
