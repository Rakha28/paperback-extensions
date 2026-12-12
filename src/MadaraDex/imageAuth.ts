/**
 * MadaraDex chapter-image authorization.
 *
 * cdn.madaradex.org only serves a chapter's images once the site's image-protection
 * plugin has verified the reader and set the `mdx_ready` cookie. The plugin's own JS
 * (captured in .recon/live/image-protection.js) does two things:
 *
 *   1. POST /wp-admin/admin-ajax.php with the chapter's claim and an empty Turnstile
 *      token; the server answers 403 with `data.verificationRequired` and a
 *      `data.challenge` string.
 *   2. Render a Turnstile widget with the site key, action and cData=challenge, then POST
 *      the same form again with the token; the server sets `mdx_ready=6.<expiry>`.
 *
 * The plugin also requires `navigator.userActivation.hasBeenActive`, which is why it
 * shows a "Load chapter" button on the site. A plain HTTP client can do step 1, but only
 * a browser can mint the Turnstile token - so the token POST runs inside
 * Application.executeInWebView, on a page we build ourselves whose origin is the chapter
 * page. That page performs both POSTs with `credentials: "include"`, so the resulting
 * `mdx_ready` lands in the web view's cookie store, which the app hands back in
 * `storage.cookies`.
 *
 * This is the same approach as keiyoushi's MdxAuthInterceptor for MadaraDex.
 */
import type { Cookie, Request } from "@paperback/types";
import type { CheerioAPI } from "cheerio";
import { DOMAIN, IMAGE_AUTH_COOKIE, isPlainRecord } from "./models";

/** Admin-ajax action of the site's image-protection plugin (constant, not in the config). */
const AUTH_ACTION = "mdx_image_auth_refresh";
/** Turnstile's explicit-render script; `onload` calls our page's `mdxTurnstileReady`. */
const TURNSTILE_SCRIPT =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=mdxTurnstileReady";
/** Give up on the web view after this long; the page then releases its load-blocker. */
const WEBVIEW_TIMEOUT_MS = 40_000;

/** The site's `window.mdxImageProtection` config, read from the chapter page. */
export type ImageProtectionConfig = {
  /** Same-origin admin-ajax endpoint that grants image access. */
  refreshUrl: string;
  /** Turnstile site key. */
  siteKey: string;
  /** Turnstile action the site expects (`mdx_image_access`). */
  turnstileAction: string;
};

/** Everything the plugin needs for one chapter: its claim plus the site config. */
export type ChapterImageChallenge = {
  claim: string;
  config: ImageProtectionConfig;
};

/** What the first (tokenless) POST answered. */
export type ImageChallengeResponse = {
  /** HTTP status of the tokenless POST. */
  status: number;
  /** True when the server granted access without a Turnstile token. */
  authorized: boolean;
  /** Opaque per-chapter challenge the Turnstile token must be bound to. */
  challenge: string;
};

/** Outcome of the web view run. */
export type ImageAuthorizationResult = {
  /** Whether the page reported `success` / stored `mdx_ready`. */
  ok: boolean;
  /** `mdx:` status token the page wrote to `document.title` (`mdx:ok:authorized`, `mdx:fail:...`). */
  title: string;
  /** Cookies the web view holds after the run. */
  cookies: Cookie[];
};

function scriptTexts(document: CheerioAPI): string[] {
  const texts: string[] = [];
  for (const element of document("script").toArray()) {
    const text = document(element).text();
    if (text.trim() !== "") texts.push(text);
  }
  return texts;
}

/**
 * Parse the JSON object literal that follows `marker` in `text`.
 *
 * The site inlines `var mdxImageProtection = {...};` in a script tag, so the object is
 * extracted with a brace-balanced scan instead of a regex (JSON.parse also accepts the
 * double-quoted literal as written).
 */
function jsonObjectAfter(text: string, marker: string): unknown {
  const markerIndex = text.indexOf(marker);
  if (markerIndex < 0) return undefined;
  const start = text.indexOf("{", markerIndex + marker.length);
  if (start < 0) return undefined;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const char = text.charAt(index);
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") {
      depth += 1;
      continue;
    }
    if (char !== "}") continue;
    depth -= 1;
    if (depth !== 0) continue;
    try {
      return JSON.parse(text.slice(start, index + 1)) as unknown;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

/** The Turnstile config the chapter page carries; undefined when the plugin is absent. */
export function readImageProtection(document: CheerioAPI): ImageProtectionConfig | undefined {
  for (const text of scriptTexts(document)) {
    const parsed = jsonObjectAfter(text, "mdxImageProtection");
    if (!isPlainRecord(parsed)) continue;
    const refreshUrl = stringField(parsed, "refreshUrl");
    const siteKey = stringField(parsed, "siteKey");
    const turnstileAction = stringField(parsed, "action");
    if (!refreshUrl.startsWith("https://") || siteKey === "") continue;
    return { refreshUrl, siteKey, turnstileAction: turnstileAction === "" ? "mdx_image_access" : turnstileAction };
  }
  return undefined;
}

/** The chapter claim every protected image of this chapter is bound to. */
export function readChapterImageClaim(document: CheerioAPI): string {
  for (const element of document("img[data-mdx-chapter-claim]").toArray()) {
    const claim = (document(element).attr("data-mdx-chapter-claim") ?? "").trim();
    if (claim !== "") return claim;
  }
  return "";
}

/** Config + claim for a chapter page, or undefined when the page has no protected images. */
export function readChapterImageChallenge(document: CheerioAPI): ChapterImageChallenge | undefined {
  const config = readImageProtection(document);
  if (config === undefined) return undefined;
  const claim = readChapterImageClaim(document);
  if (claim === "") return undefined;
  return { claim, config };
}

/**
 * application/x-www-form-urlencoded body.
 *
 * The app evaluates extensions in a JSContext without `URLSearchParams`, so the encoding is
 * done by hand (the harness' runtime-compatibility check fails the build if we use it).
 */
function formEncode(fields: ReadonlyArray<readonly [string, string]>): string {
  return fields
    .map((field) => `${encodeURIComponent(field[0])}=${encodeURIComponent(field[1])}`)
    .join("&");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function readVerification(payload: unknown): { authorized: boolean; challenge: string } {
  if (!isPlainRecord(payload)) return { authorized: false, challenge: "" };
  const success = payload.success === true;
  const data = isPlainRecord(payload.data) ? payload.data : undefined;
  const challenge = data === undefined ? "" : stringField(data, "challenge");
  return { authorized: success, challenge };
}

/**
 * Step 1 of the plugin flow: POST the claim with an empty Turnstile token.
 *
 * A 403 carrying `data.verificationRequired` + `data.challenge` is the expected answer and
 * is not an error; only a thrown transport failure is passed on to the caller.
 */
export async function requestImageChallenge(
  challenge: ChapterImageChallenge,
  chapterUrl: string,
): Promise<ImageChallengeResponse> {
  const body = formEncode([
    ["action", AUTH_ACTION],
    ["chapter_claim", challenge.claim],
    ["chapter_challenge", ""],
    ["cf-turnstile-response", ""],
    ["manual_verification", "0"],
  ]);

  const request: Request = {
    url: challenge.config.refreshUrl,
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      "x-requested-with": "XMLHttpRequest",
      accept: "application/json, text/plain, */*",
      referer: chapterUrl,
      origin: DOMAIN,
    },
    body,
  };

  const [response, data] = await Application.scheduleRequest(request);
  const verification = readVerification(parseJson(Application.arrayBufferToUTF8String(data)));
  return { status: response.status, authorized: verification.authorized, challenge: verification.challenge };
}

/** Embed a value as a script literal without letting it close the script tag. */
function jsLiteral(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * The page the web view runs.
 *
 * It renders the Turnstile widget for this chapter's challenge, then POSTs the form with
 * the token from inside the page. Two details matter:
 *
 *   - `document.title` is the only value the app reliably hands back to the extension
 *     (`inject` is evaluated as an expression, so a top-level `return` would be a syntax
 *     error - the app's own bypass web view does exactly that and throws on every page).
 *   - The load event is held back until the solve finishes (or times out) by a hidden
 *     iframe pointing at a non-routable address, because the app reads the web view's
 *     cookies after the page loads. Removing the iframe releases the load event.
 */
function imageAuthPage(challenge: ChapterImageChallenge, serverChallenge: string): string {
  const config = jsLiteral({
    refreshUrl: challenge.config.refreshUrl,
    siteKey: challenge.config.siteKey,
    turnstileAction: challenge.config.turnstileAction,
    claim: challenge.claim,
    challenge: serverChallenge,
  });

  const script = [
    "(function () {",
    '  "use strict";',
    "  var CFG = " + config + ";",
    '  var AUTH_ACTION = "' + AUTH_ACTION + '";',
    "  var TIMEOUT_MS = " + String(WEBVIEW_TIMEOUT_MS) + ";",
    "  var finished = false;",
    "  var widget = null;",
    "  function finish(ok, detail) {",
    "    if (finished) return;",
    "    finished = true;",
    '    document.title = "mdx:" + (ok ? "ok" : "fail") + ":" + detail;',
    '    var hold = document.getElementById("mdx-hold");',
    "    if (hold && hold.parentNode) hold.parentNode.removeChild(hold);",
    "  }",
    "  window.setTimeout(function () { finish(false, 'timeout'); }, TIMEOUT_MS);",
    "  function post(token, challenge) {",
    "    var fields = [];",
    "    fields.push('action=' + encodeURIComponent(AUTH_ACTION));",
    "    fields.push('chapter_claim=' + encodeURIComponent(CFG.claim));",
    "    fields.push('chapter_challenge=' + encodeURIComponent(challenge || CFG.challenge));",
    "    fields.push('cf-turnstile-response=' + encodeURIComponent(token || ''));",
    "    fields.push('manual_verification=0');",
    "    return fetch(CFG.refreshUrl, {",
    '      method: "POST",',
    '      credentials: "include",',
    '      cache: "no-store",',
    "      headers: {",
    '        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",',
    '        "X-Requested-With": "XMLHttpRequest",',
    '        "Accept": "application/json, text/plain, */*"',
    "      },",
    "      body: fields.join('&')",
    "    });",
    "  }",
    "  function authorize(token, challenge, retries) {",
    "    return post(token, challenge).then(function (response) {",
    "      return response.text().then(function (text) {",
    "        var payload = null;",
    "        try { payload = JSON.parse(text); } catch (error) { payload = null; }",
    "        if (response.ok && payload && payload.success) { finish(true, 'authorized'); return; }",
    "        var data = payload && payload.data ? payload.data : null;",
    "        if (data && data.verificationRequired && data.challenge) {",
    "          if (retries > 0) { startTurnstile(data.challenge, retries - 1); return; }",
    "          finish(false, 'challenge-loop');",
    "          return;",
    "        }",
    "        finish(false, 'auth-' + response.status);",
    "      });",
    "    }).catch(function () { finish(false, 'post-error'); });",
    "  }",
    "  function startTurnstile(challenge, retries) {",
    "    if (!window.turnstile) { finish(false, 'turnstile-missing'); return; }",
    "    try {",
    "      if (widget !== null) { window.turnstile.remove(widget); widget = null; }",
    '      widget = window.turnstile.render("#mdx-widget", {',
    "        sitekey: CFG.siteKey,",
    "        action: CFG.turnstileAction,",
    "        cData: challenge,",
    '        appearance: "interaction-only",',
    '        execution: "execute",',
    '        theme: "dark",',
    "        callback: function (token) { authorize(token, challenge, retries); },",
    "        'error-callback': function () { finish(false, 'turnstile-error'); return true; },",
    "        'timeout-callback': function () { finish(false, 'turnstile-timeout'); },",
    "      });",
    "      if (widget !== null) window.turnstile.execute(widget);",
    "    } catch (error) { finish(false, 'turnstile-exception'); }",
    "  }",
    "  window.mdxTurnstileReady = function () { return true; };",
    "  function boot() {",
    "    if (!window.turnstile) { window.setTimeout(boot, 250); return; }",
    "    startTurnstile(CFG.challenge, 1);",
    "  }",
    "  boot();",
    "})();",
  ].join("\n");

  return [
    "<!DOCTYPE html>",
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>mdx:start</title>",
    '<script src="' + TURNSTILE_SCRIPT + '" async defer></script>',
    "</head><body>",
    '<iframe id="mdx-hold" src="https://10.255.255.1/mdx-hold" style="display:none"></iframe>',
    '<div id="mdx-widget"></div>',
    "<script>" + script + "</script>",
    "</body></html>",
  ].join("");
}

/**
 * Step 2: mint the Turnstile token inside a web view whose origin is the chapter page, so
 * the granted `mdx_ready` cookie is stored by the web view and returned to us.
 *
 * `seedCookies` are the cookies the extension already holds (site session + previous
 * `mdx_ready`); the app puts them into the web view before the page runs.
 */
export async function solveImageChallenge(
  challenge: ChapterImageChallenge,
  serverChallenge: string,
  chapterUrl: string,
  userAgent: string,
  seedCookies: Cookie[],
): Promise<ImageAuthorizationResult> {
  const execution = await Application.executeInWebView({
    source: {
      html: imageAuthPage(challenge, serverChallenge),
      baseUrl: chapterUrl,
      loadCSS: false,
      loadImages: false,
      userAgent,
    },
    inject: "return document.title",
    storage: { cookies: seedCookies },
    captureConsoleLog: true,
  });

  const title = typeof execution.result === "string" ? execution.result : "";
  const cookies = execution.storage?.cookies ?? [];
  const granted = cookies.some((cookie: Cookie) => cookie.name === IMAGE_AUTH_COOKIE && cookie.value !== "");
  return { ok: title.startsWith("mdx:ok") || granted, title, cookies };
}
