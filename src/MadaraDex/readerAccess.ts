/**
 * MadaraDex chapter reader (the site's 2026-12 reader).
 *
 * Since 2026-12-08 the site no longer puts usable image URLs in the chapter HTML. Its
 * reader grants per-chapter access with a signed, two-step exchange.
 *
 *   1. POST refreshUrl with chapter_claim + reader_public_key + reader_step=challenge.
 *      The answer carries data.challenge (and whether Turnstile is required).
 *   2. Sign `reader-document-challenge-v1|origin|claim|challenge` with the P-256 key and
 *      POST reader_step=grant (with the Turnstile token when the site asks for one).
 *      The answer carries data.grant (a dot token), data.pages ([`path`, `ticket`] pairs),
 *      data.cipher (revision, revisionProof, tickets) and expiry in server seconds.
 *   3. Scheme 8 uses same-origin cached cipher delivery when the grant carries a valid
 *      32-hex revision and 32-char cache tickets:
 *        GET  <imageUrl path under /mdx-reader-cipher/v1/>?mdx_asset=<revision>.<ticket>
 *        POST <imageUrl> with X-MDX-Reader-Grant/Proof/Asset/Revision
 *      The key answer (X-MDX-Cipher-Key: 1) is base64 of 32-byte AES key. The image answer
 *      (X-MDX-Cipher-Image: 1, application/octet-stream) is iv(12) || ciphertext+tag; its
 *      plaintext is a media-type byte (4 = image/webp) followed by the plain image.
 *
 * Without a valid cache, or when cached delivery fails, the page is a signed GET of imageUrl
 * with a reader-image-v1 proof (no cipher asset/revision) and a scheme/image-type checked
 * response. The app's image loader goes through the interceptor, which signs, decrypts and
 * strips the type byte before returning the image (see network.ts).
 *
 * Turnstile: only the site can decide it is needed; when it is, the widget is rendered in
 * Application.executeInWebView on a page whose origin is the chapter page, and the token is
 * read back from document.title (the only value the app hands us reliably).
 */
import { gcm } from "@noble/ciphers/aes";
import { p256 } from "@noble/curves/p256";
import { sha256 } from "@noble/hashes/sha256";
import { CloudflareError, type Cookie, type Request, type Response } from "@paperback/types";
import type { CheerioAPI } from "cheerio";
import { DOMAIN, isPlainRecord } from "./models";
import { solveTurnstile } from "./turnstileSolver";

/** Application-state key holding the grants of recently opened chapters. */
const GRANTS_STATE_KEY = "MadaraDex:readerGrants";
/** Prefix for a per-chapter-folder copy of a grant, so concurrent writers cannot lose one another's chapter. */
const GRANT_SCOPE_STATE_KEY_PREFIX = "MadaraDex:readerGrant:";
/** Per-chapter pointer to its scope key, so reuse never depends on the shared index or combined store. */
const GRANT_CHAPTER_STATE_KEY_PREFIX = "MadaraDex:readerChapter:";
/** Small index of the per-chapter grant keys, used to merge and clean up across JS contexts. */
const GRANT_SCOPES_STATE_KEY = "MadaraDex:readerScopes";
/** Application-state key caching entropy obtained from the web view. */
const RANDOM_POOL_STATE_KEY = "MadaraDex:readerRandomPool";
/**
 * Largest JSON value written to Application state. The iOS app stores state values as
 * Data and rejects any value at or above 131072 bytes (128 KiB): "not supported data
 * must be less than 131072 bytes in size". Keep a margin below that hard limit.
 */
const GRANT_STATE_MAX_BYTES = 120_000;
/** How many chapter grants are kept. */
const MAX_GRANTS = 12;
/** A stored grant is reused only when it still has this much lifetime left. */
const GRANT_REUSE_MIN_REMAINING_MS = 45_000;
/** The reader's cipher path prefix (from keiyoushi's ReaderInterceptor). */
const CIPHER_PREFIX = "/mdx-reader-cipher/v1/";
/** Signature label for the document challenge. */
const CHALLENGE_LABEL = "reader-document-challenge-v1";
/** Signature label for a page key proof. */
const PROOF_LABEL = "reader-cipher-key-v1";
/** Signature label for a directly fetched (uncached) page. */
const IMAGE_PROOF_LABEL = "reader-image-v1";
/** Scheme 8 prefixes the encrypted plaintext with an index into this table. */
const CIPHER_IMAGE_TYPES: ReadonlyArray<string | undefined> = [
  undefined,
  "image/avif",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
];
const CHALLENGE_PATTERN = /^[a-f0-9]{32}$/;
const GRANT_PATTERN = /^\d{10}\.[a-f0-9]{32}\.[A-Za-z0-9_-]{122}\.[A-Za-z0-9_-]{32}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32}$/;
const REVISION_PATTERN = /^[a-f0-9]{32}$/;
const DIRECT_IMAGE_TYPE = /^image\/(?:avif|gif|jpeg|png|webp)$/;
class ReaderRateLimitError extends Error {}
const TURNSTILE_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=mdxTurnstileReady";
const WEBVIEW_TIMEOUT_MS = 45_000;

const DER_SPKI_PREFIX = bytesFromHex("3059301306072a8648ce3d020106082a8648ce3d030107034200");

/** The site's `window.mdxImageProtection` config (extended with imagePrefix + scheme). */
export type ReaderProtectionConfig = {
  refreshUrl: string;
  imagePrefix: string;
  siteKey: string;
  action: string;
  /** The reader scheme the config expects the grant to use ("8"). */
  scheme: string;
};

/** One page of an authorized chapter, as the interceptor needs it. */
export type ReaderPageRef = {
  /** Cipher-endpoint URL (or, without a cipher cache, the signed image URL) handed to the app's image loader. */
  url: string;
  chapterUrl: string;
  /** Plain image URL the key request is signed for. */
  imageUrl: string;
  /** Granted page path (absolute URL or site-relative path). */
  path: string;
  /** Reader scheme this grant was validated against. */
  scheme: string;
  ticket: string;
  asset: string;
  revisionProof: string;
  grantToken: string;
  grantId: string;
  /** Server clock at grant time, seconds. */
  serverTime: number;
  /** Local Date.now() when the grant arrived. */
  receivedAt: number;
  expiresAt: number;
};

/** A chapter's granted reader access. */
export type ReaderChapterAccess = {
  chapterUrl: string;
  config: ReaderProtectionConfig;
  pages: ReaderPageRef[];
  expiresAt: number;
};

type StoredGrant = {
  chapterUrl: string;
  config: ReaderProtectionConfig;
  pages: ReaderPageRef[];
  expiresAt: number;
  /** Hex of the P-256 private key the grant's page proofs are signed with. */
  privateKeyHex: string;
};

type GrantStore = {
  version: 1;
  grants: Record<string, StoredGrant>;
};

type ChunkedGrantManifest = {
  version: 2;
  scope: string;
  chunkCount: number;
  /** Everything except the pages, which live in numbered chunk values. */
  grant: StoredGrant;
};

type AccessData = {
  turnstileRequired: boolean;
  retryChallenge: boolean;
  challenge: string;
  grant: string;
  scheme: string;
  serverTime: number;
  expiresAt: number;
  pages: Array<[string, string]>;
  /** Every manifest row is exactly [path, ticket]; a bad row must not shift later tickets. */
  manifestValid: boolean;
  cipherRevision: string;
  cipherRevisionProof: string;
  cipherTickets: string[];
  cipherTicketsValid: boolean;
};

// ---------------------------------------------------------------------------
// Small byte/encoding helpers (no Buffer, no URLSearchParams, no atob dependency)
// ---------------------------------------------------------------------------

function bytesFromHex(hex: string): Uint8Array {
  const out = new Uint8Array(Math.floor(hex.length / 2));
  for (let index = 0; index < out.length; index++) {
    out[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index++) out[index] = text.charCodeAt(index) & 0xff;
  return out;
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64Encode(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] ?? 0;
    const b = bytes[index + 1] ?? 0;
    const c = bytes[index + 2] ?? 0;
    const triple = (a << 16) | (b << 8) | c;
    out += BASE64_ALPHABET.charAt((triple >> 18) & 63);
    out += BASE64_ALPHABET.charAt((triple >> 12) & 63);
    out += index + 1 < bytes.length ? BASE64_ALPHABET.charAt((triple >> 6) & 63) : "=";
    out += index + 2 < bytes.length ? BASE64_ALPHABET.charAt(triple & 63) : "=";
  }
  return out;
}

function base64UrlEncode(bytes: Uint8Array): string {
  return base64Encode(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64Decode(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let written = 0;
  for (const character of clean) {
    const value = BASE64_ALPHABET.indexOf(character);
    if (value === -1) continue;
    buffer = ((buffer << 6) | value) & 0xff_ffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[written] = (buffer >> bits) & 0xff;
      written += 1;
    }
  }
  return out.slice(0, written);
}

function hexOf(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** The reader's form bodies are urlencoded and the app runtime has no URLSearchParams. */
function formEncode(fields: ReadonlyArray<readonly [string, string]>): string {
  return fields.map((field) => `${encodeURIComponent(field[0])}=${encodeURIComponent(field[1])}`).join("&");
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function originOf(url: string): string {
  const match = /^(https?:\/\/[^/?#]+)/i.exec(url);
  return match?.[1] ?? DOMAIN;
}

function resolveUrl(path: string, base: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (path.startsWith("//")) return `${originOf(base).split(":")[0]}:${path}`;
  if (path.startsWith("/")) return `${originOf(base)}${path}`;
  return `${originOf(base)}/${path}`;
}

// ---------------------------------------------------------------------------
// Entropy: the app runtime has no guaranteed crypto.getRandomValues
// ---------------------------------------------------------------------------

let randomPool: Uint8Array = new Uint8Array(0);

function takeRandom(count: number): Uint8Array | undefined {
  if (randomPool.length < count) return undefined;
  const slice = randomPool.slice(0, count);
  randomPool = randomPool.slice(count);
  return slice;
}

async function webViewRandomBytes(): Promise<Uint8Array | undefined> {
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><title>MadaraDex entropy</title></head><body><script>' +
    "try { var b = new Uint8Array(64); crypto.getRandomValues(b); var s = ''; for (var i = 0; i < b.length; i++) { s += ('0' + b[i].toString(16)).slice(-2); } document.title = s; } catch (e) { document.title = 'fail:' + e; }" +
    "</script></body></html>";
  try {
    const execution = await Application.executeInWebView({
      source: { html, baseUrl: `${DOMAIN}/`, loadCSS: false, loadImages: false },
      inject: "return document.title",
      storage: { cookies: [] },
    });
    const title = typeof execution.result === "string" ? execution.result : "";
    if (title.length < 32 || title.startsWith("fail:")) return undefined;
    return bytesFromHex(title.slice(0, 64));
  } catch {
    return undefined;
  }
}

/** `count` random bytes: platform crypto, then the web view, then Math.random as last resort. */
async function randomBytes(count: number): Promise<Uint8Array> {
  const pooled = takeRandom(count);
  if (pooled !== undefined) return pooled;

  const platform = (globalThis as unknown as { crypto?: { getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  if (typeof platform?.getRandomValues === "function") {
    const out = new Uint8Array(count);
    platform.getRandomValues(out);
    return out;
  }

  const fromWebView = await webViewRandomBytes();
  if (fromWebView !== undefined) {
    randomPool = fromWebView.slice(count);
    return fromWebView.slice(0, count);
  }

  console.log("MadaraDex reader: no secure entropy source, falling back to Math.random");
  const out = new Uint8Array(count);
  for (let index = 0; index < count; index++) out[index] = Math.floor(Math.random() * 256);
  return out;
}

// ---------------------------------------------------------------------------
// Page parsing (config + claim)
// ---------------------------------------------------------------------------

function scriptTexts(document: CheerioAPI): string[] {
  const texts: string[] = [];
  for (const element of document("script").toArray()) {
    const text = document(element).text();
    if (text.trim() !== "") texts.push(text);
  }
  return texts;
}

/** Extract the brace-balanced JSON object literal that follows `marker`. */
function jsonObjectAfter(text: string, marker: string): unknown {
  const markerIndex = text.indexOf(marker);
  if (markerIndex < 0) return undefined;
  const start = text.indexOf("{", markerIndex + marker.length);
  if (start < 0) return undefined;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const character = text.charAt(index);
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character === "{") {
      depth += 1;
      continue;
    }
    if (character !== "}") continue;
    depth -= 1;
    if (depth !== 0) continue;
    return parseJson(text.slice(start, index + 1));
  }
  return undefined;
}

function stringField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

/** The reader config the chapter page carries; undefined when the reader is absent. */
export function readReaderProtection(document: CheerioAPI): ReaderProtectionConfig | undefined {
  for (const text of scriptTexts(document)) {
    const parsed = jsonObjectAfter(text, "mdxImageProtection");
    if (!isPlainRecord(parsed)) continue;
    const refreshUrl = stringField(parsed, "refreshUrl");
    const siteKey = stringField(parsed, "siteKey");
    if (refreshUrl === "" || siteKey === "") continue;
    return {
      refreshUrl,
      imagePrefix: stringField(parsed, "imagePrefix"),
      siteKey,
      action: stringField(parsed, "action"),
      scheme: stringField(parsed, "scheme"),
    };
  }
  return undefined;
}

/** The chapter claim every page of this chapter is bound to. */
export function readChapterClaim(document: CheerioAPI): string {
  for (const element of document("img[data-mdx-chapter-claim]").toArray()) {
    const claim = (document(element).attr("data-mdx-chapter-claim") ?? "").trim();
    if (claim !== "") return claim;
  }
  return "";
}

// ---------------------------------------------------------------------------
// Signing
// ---------------------------------------------------------------------------

/** DER SubjectPublicKeyInfo for a P-256 public key (what the reader expects). */
function spkiOf(publicKey: Uint8Array): Uint8Array {
  const out = new Uint8Array(DER_SPKI_PREFIX.length + publicKey.length);
  out.set(DER_SPKI_PREFIX, 0);
  out.set(publicKey, DER_SPKI_PREFIX.length);
  return out;
}

function signParts(privateKey: Uint8Array, parts: ReadonlyArray<string>): string {
  const message = asciiBytes(parts.join("|"));
  const signature = p256.sign(sha256(message), privateKey);
  return base64UrlEncode(signature.toDERRawBytes());
}

// ---------------------------------------------------------------------------
// Access exchange
// ---------------------------------------------------------------------------

type AccessAnswer = {
  status: number;
  contentType: string;
  bodyText: string;
  data: AccessData | undefined;
  /** Name -> value of cookies the exchange set (notably the one-shot challenge cookie). */
  setCookies?: Record<string, string>;
  /** Set by the web-view transport when the POST is refused: does a plain GET still work? */
  probe?: string;
};

function readAccessData(payload: unknown): AccessData | undefined {
  if (!isPlainRecord(payload)) return undefined;
  if (payload.success !== true) return undefined;
  const data = isPlainRecord(payload.data) ? payload.data : undefined;
  if (data === undefined) return undefined;

  const pages: Array<[string, string]> = [];
  let manifestValid = Array.isArray(data["pages"]);
  if (Array.isArray(data["pages"])) {
    for (const entry of data["pages"] as unknown[]) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        typeof entry[0] !== "string" ||
        entry[0] === "" ||
        typeof entry[1] !== "string"
      ) {
        manifestValid = false;
        continue;
      }
      pages.push([entry[0], entry[1]]);
    }
  }
  const cipher = isPlainRecord(data["cipher"]) ? data["cipher"] : undefined;
  const tickets: string[] = [];
  let cipherTicketsValid = cipher === undefined || Array.isArray(cipher["tickets"]);
  if (cipher !== undefined && Array.isArray(cipher["tickets"])) {
    for (const entry of cipher["tickets"] as unknown[]) {
      if (typeof entry === "string") tickets.push(entry);
      else cipherTicketsValid = false;
    }
  }
  return {
    turnstileRequired: data["turnstileRequired"] === true,
    retryChallenge: data["retryChallenge"] === true,
    challenge: stringField(data, "challenge"),
    grant: stringField(data, "grant"),
    scheme: typeof data["scheme"] === "number" ? String(data["scheme"]) : stringField(data, "scheme"),
    serverTime: typeof data["serverTime"] === "number" ? data["serverTime"] : 0,
    expiresAt: typeof data["expiresAt"] === "number" ? data["expiresAt"] : 0,
    pages,
    manifestValid,
    cipherRevision: cipher === undefined ? "" : stringField(cipher, "revision"),
    cipherRevisionProof: cipher === undefined ? "" : stringField(cipher, "revisionProof"),
    cipherTickets: tickets,
    cipherTicketsValid,
  };
}

async function postAccess(
  config: ReaderProtectionConfig,
  chapterUrl: string,
  fields: ReadonlyArray<readonly [string, string]>,
  sessionCookies: Readonly<Record<string, string>>,
): Promise<AccessAnswer> {
  const request: Request = {
    url: config.refreshUrl,
    method: "POST",
    headers: {
      // Exactly the header set the site's own reader sends: a form POST from the chapter
      // origin. Anything else (X-Requested-With, extra accepts) is a bot signal.
      // The reader calls fetch() with mode "same-origin", and the origin's openresty answers
      // 403 to any other Sec-Fetch-Mode (a "cors" POST is refused before WordPress sees it).
      "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
      "sec-fetch-mode": "same-origin",
      "sec-fetch-site": "same-origin",
      "sec-fetch-dest": "empty",
      accept: "*/*",
      referer: chapterUrl,
      origin: DOMAIN,
    },
    body: formEncode(fields),
    // The challenge sets a session cookie the grant must echo. CookieStorageInterceptor
    // keeps session cookies in memory only and may not have intercepted this request yet,
    // so carry it explicitly as well.
    cookies: { ...sessionCookies },
  };
  const [response, data] = await Application.scheduleRequest(request);
  const bodyText = Application.arrayBufferToUTF8String(data);
  const headers = (response.headers ?? {}) as Record<string, string>;
  return {
    status: response.status,
    contentType: headers["content-type"] ?? headers["Content-Type"] ?? "",
    bodyText,
    data: readAccessData(parseJson(bodyText)),
    setCookies: cookiesOf(response.cookies),
  };
}

/** Collect Set-Cookie values into name -> value (an empty value means the cookie was cleared). */
function cookiesOf(cookies: ReadonlyArray<{ name?: string; value?: string }> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const cookie of cookies ?? []) {
    if (typeof cookie?.name !== "string" || cookie.name === "" || typeof cookie.value !== "string") continue;
    out[cookie.name] = cookie.value;
  }
  return out;
}

function mergeCookies(target: Record<string, string>, incoming: Readonly<Record<string, string>> | undefined): void {
  if (incoming === undefined) return;
  for (const [name, value] of Object.entries(incoming)) {
    if (value === "") delete target[name];
    else target[name] = value;
  }
}

/** Seed cookies for a web view: the extension's saved session plus the current exchange's cookies. */
function webViewSeeds(base: ReadonlyArray<Cookie>, session: Readonly<Record<string, string>>): Cookie[] {
  const byName = new Map<string, Cookie>();
  for (const cookie of base) byName.set(cookie.name, cookie);
  const domain = DOMAIN.replace(/^https?:\/\//, "");
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  for (const [name, value] of Object.entries(session)) {
    byName.set(name, { name, value, domain, path: "/", expires });
  }
  return [...byName.values()];
}

/** The endpoint answers the challenge with 202 and the grant with 200; both are successes. */
function isAccepted(answer: AccessAnswer): answer is AccessAnswer & { data: AccessData } {
  return answer.status >= 200 && answer.status < 300 && answer.data !== undefined;
}

/** One line for the device log: what the endpoint answered when it refused a step. */
function describeRefusal(stage: string, answer: AccessAnswer): string {
  const flat = answer.bodyText.replace(/\s+/g, " ").trim().slice(0, 240);
  const cf = answer.bodyText.indexOf("cf-challenge") !== -1 || answer.bodyText.indexOf("Just a moment") !== -1;
  const probe = answer.probe === undefined ? "" : `; ${answer.probe}`;
  return `MadaraDex reader: ${stage} answered HTTP ${answer.status} (${answer.contentType || "no content-type"}${cf ? ", Cloudflare challenge" : ""})${probe}: ${flat || "empty body"}`;
}

/** The document the web view loads before the exchange runs from its origin. */
function webViewAccessPage(): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8"><title>MadaraDex reader</title></head>' +
    "<body><p>Unlocking the chapter…</p></body></html>"
  );
}

/** Cookie chunks the injected script leaves behind, in case the app loses the script's value. */
const ANSWER_COOKIE_PREFIX = "mdx_answer_";

/**
 * The app runs `inject` as a function body, so the value has to be returned explicitly — a bare
 * expression is evaluated and thrown away, which is why earlier versions read `null` back. The
 * exchange is a synchronous XHR: the JavaScript thread blocks until the origin answers, so the
 * returned string already holds the finished result. A chunked cookie copy is written as a second
 * channel because cookies do reach the app from these pages.
 */
function accessInjectScript(
  refreshUrl: string,
  chapterUrl: string,
  fields: ReadonlyArray<readonly [string, string]>,
): string {
  return [
    "return (function () {",
    "  var result;",
    "  try {",
    "    var xhr = new XMLHttpRequest();",
    `    xhr.open('POST', ${jsLiteral(refreshUrl)}, false);`,
    "    xhr.setRequestHeader('content-type', 'application/x-www-form-urlencoded;charset=UTF-8');",
    `    xhr.send(${jsLiteral(formEncode(fields))});`,
    "    result = {",
    "      status: xhr.status,",
    "      contentType: xhr.getResponseHeader('content-type') || '',",
    "      body: xhr.responseText,",
    "    };",
    "  } catch (error) {",
    "    result = { status: 0, contentType: '', body: 'web view exchange failed: ' + String(error) };",
    "  }",
    "  if (!(result.status >= 200 && result.status < 300)) {",
    "    try {",
    "      var probe = new XMLHttpRequest();",
    `      probe.open('GET', ${jsLiteral(chapterUrl)}, false);`,
    "      probe.send();",
    "      result.probe = 'chapter GET ' + probe.status + ' ' + (probe.getResponseHeader('content-type') || '');",
    "    } catch (probeError) {",
    "      result.probe = 'chapter GET failed: ' + String(probeError);",
    "    }",
    "  }",
    "  var json = JSON.stringify(result);",
    "  try {",
    "    var encoded = encodeURIComponent(json);",
    "    for (var index = 0; index * 3000 < encoded.length; index++) {",
    "      document.cookie = 'mdx_answer_' + index + '=' + encoded.slice(index * 3000, (index + 1) * 3000) + '; path=/; max-age=120';",
    "    }",
    "  } catch (ignored) {",
    "    void ignored;",
    "  }",
    "  return json;",
    "})()",
  ].join("\n");
}

/** Turn one JSON payload into an `AccessAnswer`. */
function answerFromJson(text: string): AccessAnswer | undefined {
  const parsed = parseJson(text);
  if (!isPlainRecord(parsed)) return undefined;
  const status = typeof parsed["status"] === "number" ? parsed["status"] : 0;
  const contentType = typeof parsed["contentType"] === "string" ? parsed["contentType"] : "";
  const bodyText = typeof parsed["body"] === "string" ? parsed["body"] : "";
  const probe = typeof parsed["probe"] === "string" ? parsed["probe"] : undefined;
  return { status, contentType, bodyText, data: readAccessData(parseJson(bodyText)), probe };
}

function decodeCookieValue(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Reassemble the cookie chunks the injected script wrote, if the app kept them. */
function answerFromCookies(cookies: ReadonlyArray<{ name?: string; value?: string }>): AccessAnswer | undefined {
  const chunks: Array<{ index: number; value: string }> = [];
  for (const cookie of cookies) {
    const name = typeof cookie.name === "string" ? cookie.name : "";
    if (!name.startsWith(ANSWER_COOKIE_PREFIX)) continue;
    const index = Number(name.slice(ANSWER_COOKIE_PREFIX.length));
    if (!Number.isInteger(index)) continue;
    chunks.push({ index, value: typeof cookie.value === "string" ? cookie.value : "" });
  }
  if (chunks.length === 0) return undefined;
  chunks.sort((left, right) => left.index - right.index);
  return answerFromJson(decodeCookieValue(chunks.map((chunk) => chunk.value).join("")));
}

async function postAccessViaWebView(
  config: ReaderProtectionConfig,
  chapterUrl: string,
  fields: ReadonlyArray<readonly [string, string]>,
  userAgent: string | undefined,
  seedCookies: ReadonlyArray<Cookie>,
): Promise<AccessAnswer> {
  let execution: Awaited<ReturnType<typeof Application.executeInWebView>> | undefined;
  try {
    execution = await Application.executeInWebView({
      source: {
        html: webViewAccessPage(),
        baseUrl: chapterUrl,
        loadCSS: false,
        loadImages: false,
        userAgent,
      },
      inject: accessInjectScript(config.refreshUrl, chapterUrl, fields),
      // The site's clearance and session cookies have to travel with the page, otherwise
      // Cloudflare challenges the POST and the exchange reads back a 403 document.
      storage: { cookies: [...seedCookies] },
      captureConsoleLog: true,
    });
  } catch (error) {
    console.log(`MadaraDex reader: web view failed: ${String((error as Error).message ?? error)}`);
    return { status: 0, contentType: "", bodyText: "", data: undefined };
  }
  const raw = typeof execution.result === "string" ? execution.result : "";
  const cookies = (execution.storage?.cookies ?? []) as ReadonlyArray<{ name?: string; value?: string }>;
  const injected = raw === "" ? undefined : answerFromJson(raw);
  const stored = answerFromCookies(cookies);
  const answer = injected ?? stored;
  if (answer === undefined) {
    console.log(
      `MadaraDex reader: the web view returned nothing (inject ${raw === "" ? "empty" : JSON.stringify(raw.slice(0, 80))}, ${cookies.length} cookie(s))`,
    );
    return { status: 0, contentType: "", bodyText: "", data: undefined };
  }
  console.log(`MadaraDex reader: web view answered HTTP ${answer.status} through ${injected === undefined ? "cookie chunks" : "inject"}`);
  answer.setCookies = cookiesOf(execution.storage?.cookies);
  return answer;
}

/** Wait before a retry, so a rate-limited endpoint can recover. */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Render the Turnstile widget and read its token back through document.title. */
async function turnstileToken(
  chapterUrl: string,
  config: ReaderProtectionConfig,
  cData: string,
  userAgent: string | undefined,
  cookies: ReadonlyArray<Cookie>,
): Promise<{ token: string; cookies: Record<string, string> }> {
  const settings = jsLiteral({ siteKey: config.siteKey, action: config.action, cData });
  const script = [
    "(function () {",
    '  "use strict";',
    `  var CFG = ${settings};`,
    "  var finished = false;",
    "  var started = Date.now();",
    // Diagnostics: how far the widget got, reported in the title if the page releases its hold.
    "  var stage = 'boot';",
    "  function at(name) { if (!finished) stage = name; }",
    // The app reads `inject` when the page finishes loading, and a pending iframe keeps it
    // loading. One hold stays in flight (replaced if it errors early) until the widget answers.
    "  var holds = 0;",
    "  function hold() {",
    "    if (finished) return;",
    "    var frame = document.createElement('iframe');",
    "    frame.className = 'mdx-hold';",
    "    frame.style.display = 'none';",
    `    frame.onload = frame.onerror = function () { if (frame.parentNode) frame.parentNode.removeChild(frame); if (holds < ${TURNSTILE_HOLD_LIMIT}) hold(); };`,
    `    frame.src = ${jsLiteral(TURNSTILE_HOLD_URL)} + '?' + (holds++) + '-' + Date.now();`,
    "    document.body.appendChild(frame);",
    "  }",
    "  function release() {",
    "    var frames = document.querySelectorAll('iframe.mdx-hold');",
    "    for (var i = 0; i < frames.length; i++) frames[i].parentNode.removeChild(frames[i]);",
    "  }",
    "  function finish(value) { if (finished) return; finished = true; document.title = value; release(); }",
    "  function giveUp(reason) { finish('mdx-fail:' + reason + ':' + stage + ':' + (Date.now() - started) + 'ms:holds=' + holds); }",
    "  hold();",
    "  var poll = setInterval(function () {",
    "    if (!window.turnstile || !window.mdxTurnstileLoaded) return;",
    "    clearInterval(poll);",
    "    at('script-loaded');",
    "    try {",
    "      var widget = window.turnstile.render('#mdx-widget', {",
    "        sitekey: CFG.siteKey,",
    "        action: CFG.action,",
    "        cData: CFG.cData,",
    "        execution: 'execute',",
    "        theme: 'dark',",
    "        appearance: 'interaction-only',",
    "        retry: 'never',",
    "        'refresh-expired': 'never',",
    "        'refresh-timeout': 'never',",
    "        callback: function (token) { finish('mdx-token:' + token); },",
    "        'error-callback': function (code) { finish('mdx-fail:widget:' + code); },",
    "        'timeout-callback': function () { giveUp('widget-timeout'); },",
    "        'expired-callback': function () { giveUp('expired'); },",
    "        'unsupported-callback': function () { giveUp('unsupported'); }",
    "      });",
    // Scheme 8 loads explicit execution and starts the widget itself.
    "      if (!widget) throw new Error('no widget id');",
    "      at('execute');",
    "      window.turnstile.execute(widget);",
    "      at('rendered');",
    "    } catch (error) { finish('mdx-fail:render:' + error); }",
    "  }, 250);",
    `  setTimeout(function () { giveUp('released'); }, ${TURNSTILE_RELEASE_MS});`,
    "})();",
  ].join("\n");

  const html =
    '<!doctype html><html><head><meta charset="utf-8"><title>MadaraDex check</title>' +
    '<script>window.mdxTurnstileReady = function () { window.mdxTurnstileLoaded = true; };</script>' +
    `<script src="${TURNSTILE_SCRIPT}"></script>` +
    '</head><body><div id="mdx-widget"></div><script>' + script + "</script></body></html>";

  let execution: Awaited<ReturnType<typeof Application.executeInWebView>>;
  const startedAt = Date.now();
  try {
    execution = await Application.executeInWebView({
      // Turnstile runs its check frame on a full page: a page loaded without CSS or images is
      // one more reason for it to ask for a tap, so this web view loads both.
      // No userAgent override: the widget has to see the engine's own user agent, otherwise
      // the claimed browser does not match the web view and Cloudflare asks for a tap.
      source: { html, baseUrl: chapterUrl, loadCSS: true, loadImages: true },
      // A real newline inside this string would terminate the injected literal and the app reports
      // "SyntaxError: Unexpected EOF" (3.4.13 device log), so the answer is JSON, not two lines.
      inject: "return JSON.stringify({ title: document.title, ua: navigator.userAgent })",
      storage: { cookies: [...cookies] },
      captureConsoleLog: true,
    });
  } catch (error) {
    console.log(
      `MadaraDex reader: turnstile web view failed after ${Date.now() - startedAt}ms: ${String((error as Error)?.message ?? error)}`,
    );
    throw error;
  }
  const raw = execution.result;
  const answer = typeof raw === "string" ? raw : "";
  let title = "";
  let webViewAgent = "";
  if (answer.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(answer) as { title?: unknown; ua?: unknown };
      title = typeof parsed.title === "string" ? parsed.title : "";
      webViewAgent = typeof parsed.ua === "string" ? parsed.ua : "";
    } catch {
      title = answer;
    }
  } else {
    title = answer;
  }
  console.log(
    `MadaraDex reader: turnstile finished after ${Date.now() - startedAt}ms as "${title.slice(0, 120)}"` +
      (typeof raw === "string" ? "" : ` (inject gave ${raw === null ? "null" : typeof raw})`) +
      ` (web view UA: ${webViewAgent || "unknown"})`,
  );
  if (!title.startsWith("mdx-token:")) {
    throw new Error(`MadaraDex: the site's Turnstile check did not complete (${title || "no answer"}).`);
  }
  return { token: title.slice("mdx-token:".length), cookies: cookiesOf(execution.storage?.cookies) };
}

/**
 * The app runs `inject` once the page has finished loading and does not await a Promise (3.4.9
 * device log: the call failed outright). Turnstile answers seconds after load (3.4.8 log:
 * `turnstile finished as "MadaraDex check"`, the initial title), so the page holds its load
 * with a hidden iframe to an unroutable address until the widget writes its outcome to the title.
 * If the network fails a hold fast, another replaces it, up to the limit.
 */
const TURNSTILE_HOLD_URL = "https://10.255.255.1/mdx-hold";
const TURNSTILE_HOLD_LIMIT = 400;
/**
 * 3.4.10 log: the app abandons a page that is still loading ("Loading webpage exceeded the
 * timeout") before Turnstile answered. The page gives up its hold after this long and reports the
 * stage the widget reached, so the log shows what happened instead of the app's timeout.
 */
const TURNSTILE_RELEASE_MS = 12000;

/** Embed a value as a script literal without letting it close the script tag. */
function jsLiteral(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

// ---------------------------------------------------------------------------
// Grants
// ---------------------------------------------------------------------------

/** In-memory copy for the current JS context; Application state is the cross-context copy. */
let grantsInMemory: GrantStore | undefined;
let grantStateWarningLogged = false;

/** Accept the JSON text written on current iOS/Android builds and the legacy object state. */
function parseGrantStore(value: unknown): GrantStore | undefined {
  let stored = value;
  if (typeof stored === "string") {
    try {
      stored = JSON.parse(stored);
    } catch {
      return undefined;
    }
  }
  if (!isPlainRecord(stored) || stored["version"] !== 1) return undefined;
  const grants = isPlainRecord(stored["grants"]) ? stored["grants"] : {};
  const out: Record<string, StoredGrant> = {};
  for (const key of Object.keys(grants)) {
    const entry = grants[key];
    if (!isPlainRecord(entry) || !Array.isArray(entry["pages"])) continue;
    // Grants stored by the older scheme 6 reader cannot fetch scheme 8 pages.
    if (!isPlainRecord(entry["config"]) || entry["config"]["scheme"] !== "8") continue;
    out[key] = entry as unknown as StoredGrant;
  }
  return { version: 1, grants: out };
}

function receivedAtOf(grant: StoredGrant | undefined): number {
  return grant?.pages[0]?.receivedAt ?? 0;
}

function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function parseStateJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** Lifetime left on a stored grant, measured locally so server/local clock skew does not matter. */
function grantRemainingMs(grant: StoredGrant | undefined, now = Date.now()): number {
  const page = grant?.pages[0];
  if (grant === undefined || page === undefined) return 0;
  const expiresAt = Math.min(grant.expiresAt, page.expiresAt);
  if (!Number.isFinite(expiresAt) || !Number.isFinite(page.serverTime) || !Number.isFinite(page.receivedAt)) {
    return 0;
  }
  const lifetimeMs = Math.min(300, Math.max(0, expiresAt - page.serverTime)) * 1000;
  return lifetimeMs - Math.max(0, now - page.receivedAt);
}

function readGrants(): Record<string, StoredGrant> {
  const raw = Application.getState(GRANTS_STATE_KEY);
  const fromState = parseGrantStore(raw);
  if (raw !== undefined && fromState === undefined && !grantStateWarningLogged) {
    grantStateWarningLogged = true;
    console.log("MadaraDex reader: stored grants are unreadable (" + typeof raw + "); falling back to memory");
  }
  if (fromState === undefined) return grantsInMemory === undefined ? {} : { ...grantsInMemory.grants };
  if (grantsInMemory === undefined) return { ...fromState.grants };
  // The bridge may hand back a stale state object; within one JS context the newest
  // in-memory grant wins for a chapter, while state covers calls from another context.
  const out: Record<string, StoredGrant> = { ...fromState.grants };
  for (const key of Object.keys(grantsInMemory.grants)) {
    const cached = grantsInMemory.grants[key];
    if (cached === undefined) continue;
    if (receivedAtOf(cached) >= receivedAtOf(out[key])) out[key] = cached;
  }
  return out;
}

/** The manga/chapter folder shared by every reader page path of a chapter (e.g. `manga_abc/chapter-1`). */
function grantScopeOfPath(path: string): string | undefined {
  const clean = (path.split("#")[0] ?? path).split("?")[0] ?? path;
  const segments = clean.split("/").filter((segment) => segment !== "");
  if (segments.length < 3) return undefined;
  const chapter = segments[segments.length - 2] ?? "";
  const manga = segments[segments.length - 3] ?? "";
  if (!manga.startsWith("manga_") || chapter === "") return undefined;
  return manga + "/" + chapter;
}

function grantScopeStateKey(scope: string): string {
  return GRANT_SCOPE_STATE_KEY_PREFIX + hexOf(sha256(asciiBytes(scope)));
}

function grantChapterStateKey(chapterUrl: string): string {
  return GRANT_CHAPTER_STATE_KEY_PREFIX + hexOf(sha256(asciiBytes(chapterUrl)));
}

/** Chapter-folder scopes whose grants are persisted in the per-scope state keys. */
function readGrantScopes(): string[] {
  const value = parseStateJson(Application.getState(GRANT_SCOPES_STATE_KEY));
  if (!isPlainRecord(value) || value["version"] !== 1 || !Array.isArray(value["scopes"])) return [];
  const scopes: string[] = [];
  for (const entry of value["scopes"] as unknown[]) {
    if (typeof entry !== "string" || entry === "" || scopes.indexOf(entry) !== -1) continue;
    scopes.push(entry);
  }
  return scopes;
}

function writeGrantScopes(scopes: string[]): void {
  Application.setState(JSON.stringify({ version: 1, scopes }), GRANT_SCOPES_STATE_KEY);
}

/** Read one per-chapter grant, including manifests whose pages are split into chunks. */
function readScopedGrant(scope: string): StoredGrant | undefined {
  const scopeKey = grantScopeStateKey(scope);
  const stored = parseStateJson(Application.getState(scopeKey));
  if (!isPlainRecord(stored)) return undefined;
  if (stored["version"] === 2) {
    const manifest = stored as unknown as ChunkedGrantManifest;
    const header = manifest.grant;
    if (
      manifest.scope !== scope ||
      !isPlainRecord(header) ||
      !Array.isArray(header.pages) ||
      !isPlainRecord(header.config) ||
      header.config["scheme"] !== "8" ||
      !Number.isInteger(manifest.chunkCount) ||
      manifest.chunkCount <= 0
    ) {
      return undefined;
    }
    const pages: ReaderPageRef[] = [];
    for (let index = 0; index < manifest.chunkCount; index++) {
      const chunk = parseStateJson(Application.getState(scopeKey + ":" + String(index)));
      if (!Array.isArray(chunk)) return undefined;
      for (const page of chunk as unknown[]) pages.push(page as ReaderPageRef);
    }
    if (pages.length === 0) return undefined;
    return { ...header, pages };
  }
  const parsed = parseGrantStore(stored);
  if (parsed === undefined) return undefined;
  return parsed.grants[scope] ?? Object.values(parsed.grants)[0];
}

/** Persist one grant below the app's per-value state limit, chunking its pages if needed. */
function writeScopedGrant(scope: string, grant: StoredGrant): void {
  const scopeKey = grantScopeStateKey(scope);
  const previous = parseStateJson(Application.getState(scopeKey));
  const previousChunks =
    isPlainRecord(previous) && previous["version"] === 2 && Number.isInteger(previous["chunkCount"])
      ? (previous["chunkCount"] as number)
      : 0;
  const direct = JSON.stringify({ version: 1, grants: { [scope]: grant } } satisfies GrantStore);
  let chunkCount = 0;
  if (utf8ByteLength(direct) < GRANT_STATE_MAX_BYTES) {
    Application.setState(direct, scopeKey);
  } else {
    // `JSON.stringify` of an array of objects is exactly "[" + the entries joined by "," + "]",
    // so page JSON byte counts let us pack chunks without re-stringifying the growing array.
    const chunks: string[] = [];
    let current: string[] = [];
    let currentBytes = 2;
    for (const page of grant.pages) {
      const pageText = JSON.stringify(page);
      const pageBytes = utf8ByteLength(pageText);
      const nextBytes = currentBytes + (current.length > 0 ? 1 : 0) + pageBytes;
      if (current.length > 0 && nextBytes >= GRANT_STATE_MAX_BYTES) {
        chunks.push("[" + current.join(",") + "]");
        current = [pageText];
        currentBytes = 2 + pageBytes;
      } else {
        current.push(pageText);
        currentBytes = nextBytes;
      }
    }
    if (current.length > 0) chunks.push("[" + current.join(",") + "]");
    const manifest: ChunkedGrantManifest = {
      version: 2,
      scope,
      chunkCount: chunks.length,
      grant: { ...grant, pages: [] },
    };
    for (let index = 0; index < chunks.length; index++) {
      Application.setState(chunks[index] ?? "[]", scopeKey + ":" + String(index));
    }
    Application.setState(JSON.stringify(manifest), scopeKey);
    chunkCount = chunks.length;
  }
  for (let index = chunkCount; index < previousChunks; index++) {
    Application.setState("", scopeKey + ":" + String(index));
  }
}

function clearScopedGrant(scope: string): void {
  const scopeKey = grantScopeStateKey(scope);
  const previous = parseStateJson(Application.getState(scopeKey));
  if (isPlainRecord(previous) && previous["version"] === 2 && Number.isInteger(previous["chunkCount"])) {
    const chunks = Math.min(Number(previous["chunkCount"]), 100_000);
    for (let index = 0; index < chunks; index++) {
      Application.setState("", scopeKey + ":" + String(index));
    }
  }
  Application.setState("", scopeKey);
}

/** Find a chapter's persisted grant without relying on the size-limited combined store. */
function scopedGrantForChapter(chapterUrl: string): StoredGrant | undefined {
  const pointer = parseStateJson(Application.getState(grantChapterStateKey(chapterUrl)));
  if (typeof pointer === "string" && pointer !== "") {
    const pointed = readScopedGrant(pointer);
    if (pointed !== undefined && pointed.chapterUrl === chapterUrl) return pointed;
  }
  for (const scope of readGrantScopes()) {
    const grant = readScopedGrant(scope);
    if (grant !== undefined && grant.chapterUrl === chapterUrl) return grant;
  }
  return undefined;
}

/**
 * Recover a grant from its chapter-folder key when the combined grant store was
 * overwritten by another JS context. Older in-memory grants take part too, so a
 * stale bridge read in this context cannot hide a grant it just authorized.
 */
function scopeGrantForPath(path: string): StoredGrant | undefined {
  const scope = grantScopeOfPath(path);
  if (scope === undefined) return undefined;
  let best: StoredGrant | undefined;
  const persisted = readScopedGrant(scope);
  if (persisted !== undefined && grantRemainingMs(persisted) > 0) best = persisted;
  if (grantsInMemory !== undefined) {
    for (const candidate of Object.values(grantsInMemory.grants)) {
      if (grantScopeOfPath(candidate.pages[0]?.path ?? "") !== scope) continue;
      if (grantRemainingMs(candidate) <= 0) continue;
      if (best === undefined || receivedAtOf(candidate) > receivedAtOf(best)) best = candidate;
    }
  }
  return best;
}

function sameReaderConfig(left: ReaderProtectionConfig, right: ReaderProtectionConfig): boolean {
  return (
    left.refreshUrl === right.refreshUrl &&
    left.imagePrefix === right.imagePrefix &&
    left.siteKey === right.siteKey &&
    left.action === right.action &&
    left.scheme === right.scheme
  );
}

/** A still-usable stored grant for this chapter and reader config, if one exists. */
function reusableChapterAccess(chapterUrl: string, config: ReaderProtectionConfig): ReaderChapterAccess | undefined {
  let grant = readGrants()[chapterUrl];
  if (grant === undefined) grant = scopedGrantForChapter(chapterUrl);
  if (grant === undefined || grant.pages.length === 0) return undefined;
  if (!sameReaderConfig(grant.config, config)) return undefined;
  if (!/^[a-f0-9]{64}$/.test(grant.privateKeyHex ?? "")) return undefined;
  const remainingMs = grantRemainingMs(grant);
  if (remainingMs <= GRANT_REUSE_MIN_REMAINING_MS) return undefined;
  rememberPrivateKey(chapterUrl, bytesFromHex(grant.privateKeyHex));
  console.log(
    `MadaraDex reader: reusing stored authorization for ${chapterUrl} (${Math.floor(remainingMs / 1000)}s left)`,
  );
  return { chapterUrl, config: grant.config, pages: grant.pages, expiresAt: grant.expiresAt };
}

function writeGrants(grants: Record<string, StoredGrant>): void {
  const now = Date.now();
  // Another JS context may have written a chapter grant since this context last read
  // Application state. Merge with the latest persisted grants so neither context's
  // chapter disappears from the shared store.
  const merged = readGrants();
  // The combined store is trimmed to fit the app's state limit, so fold the per-chapter
  // copies back in before deciding what to keep or evict.
  for (const scope of readGrantScopes()) {
    const grant = readScopedGrant(scope);
    if (grant === undefined || grantRemainingMs(grant, now) <= 5_000) continue;
    const key = grant.chapterUrl;
    if (typeof key !== "string" || key === "") continue;
    const existing = merged[key];
    if (existing === undefined || receivedAtOf(grant) > receivedAtOf(existing)) merged[key] = grant;
  }
  for (const key of Object.keys(grants)) {
    const incoming = grants[key];
    if (incoming === undefined) continue;
    const existing = merged[key];
    if (existing === undefined || receivedAtOf(incoming) >= receivedAtOf(existing)) merged[key] = incoming;
  }
  const keys = Object.keys(merged).filter((key) => grantRemainingMs(merged[key], now) > 5_000);
  keys.sort((left, right) => receivedAtOf(merged[left]) - receivedAtOf(merged[right]));
  const known: Record<string, StoredGrant> = { ...merged };
  const knownScopes = new Set<string>(readGrantScopes());
  for (const grant of Object.values(known)) {
    const scope = grantScopeOfPath(grant.pages[0]?.path ?? "");
    if (scope !== undefined) knownScopes.add(scope);
  }
  while (keys.length > MAX_GRANTS) {
    const oldest = keys.shift();
    if (oldest !== undefined) delete merged[oldest];
  }
  const kept: Record<string, StoredGrant> = {};
  for (const key of keys) {
    const grant = merged[key];
    if (grant !== undefined) kept[key] = grant;
  }
  // Keep one state key per manga/chapter folder as the authoritative copy, chunking a
  // single large chapter so no value reaches the iOS 128 KiB state limit.
  const keptScopeKeys = new Set<string>();
  for (const key of Object.keys(kept)) {
    const grant = kept[key];
    if (grant === undefined) continue;
    const scope = grantScopeOfPath(grant.pages[0]?.path ?? "");
    if (scope === undefined) continue;
    keptScopeKeys.add(scope);
    writeScopedGrant(scope, grant);
    Application.setState(JSON.stringify(scope), grantChapterStateKey(key));
  }
  // Drop copies and pointers of old or evicted grants, but never one that is still kept.
  for (const scope of knownScopes) {
    if (!keptScopeKeys.has(scope)) clearScopedGrant(scope);
  }
  for (const key of Object.keys(known)) {
    if (kept[key] !== undefined) continue;
    Application.setState("", grantChapterStateKey(key));
  }
  writeGrantScopes(Array.from(keptScopeKeys));
  // The combined store stays as a fast path for the image interceptor. It holds the
  // newest grants that fit under the state limit; older chapters are recovered from
  // their own state keys through findReaderPage/reusableChapterAccess.
  const combined: Record<string, StoredGrant> = {};
  for (let index = keys.length - 1; index >= 0; index--) {
    const key = keys[index];
    if (key === undefined) continue;
    const grant = merged[key];
    if (grant === undefined) continue;
    const candidate: GrantStore = { version: 1, grants: { ...combined, [key]: grant } };
    if (utf8ByteLength(JSON.stringify(candidate)) < GRANT_STATE_MAX_BYTES) combined[key] = grant;
  }
  const store: GrantStore = { version: 1, grants: combined };
  grantsInMemory = { version: 1, grants: kept };
  grantStateWarningLogged = false;
  // iOS loses nested JS objects in Application state. JSON text survives the bridge and
  // lets the image interceptor (possibly in a fresh JS context) read the grant back.
  const text = JSON.stringify(store);
  Application.setState(text, GRANTS_STATE_KEY);
}

/** Build the cipher URL the app's image loader fetches for one page. */
function cipherUrlOf(page: { imageUrl: string; path: string; asset: string }, imagePrefix: string): string {
  const remainder = imagePrefix !== "" && page.path.startsWith(imagePrefix) ? page.path.slice(imagePrefix.length) : page.path;
  return `${originOf(page.imageUrl)}${CIPHER_PREFIX}${remainder.replace(/^\//, "")}?mdx_asset=${encodeURIComponent(page.asset)}`;
}

/**
 * Authorizations run one at a time: the site's endpoint refuses a second concurrent
 * challenge for the same reader, and the app asks for several chapters at once.
 */
let authorizeQueue: Promise<unknown> = Promise.resolve();

function serializeAuthorize<T>(task: () => Promise<T>): Promise<T> {
  const run = authorizeQueue.then(task, task);
  authorizeQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Authorize `chapterUrl` from its chapter document and return usable page URLs. */
export function authorizeChapter(
  document: CheerioAPI,
  chapterUrl: string,
  cookies: ReadonlyArray<Cookie> = [],
): Promise<ReaderChapterAccess> {
  const config = readReaderProtection(document);
  if (config !== undefined) {
    const cached = reusableChapterAccess(chapterUrl, config);
    if (cached !== undefined) return Promise.resolve(cached);
  }
  return serializeAuthorize(() => authorizeChapterUnlocked(document, chapterUrl, cookies));
}

async function authorizeChapterUnlocked(
  document: CheerioAPI,
  chapterUrl: string,
  cookies: ReadonlyArray<Cookie>,
): Promise<ReaderChapterAccess> {
  const config = readReaderProtection(document);
  if (config === undefined) {
    throw new Error(
      `MadaraDex: the chapter page at ${chapterUrl} carries no reader config, so its pages cannot be unlocked.`,
    );
  }
  // A queued call for the same chapter can reuse the grant the previous call just wrote.
  const cached = reusableChapterAccess(chapterUrl, config);
  if (cached !== undefined) return cached;
  const claim = readChapterClaim(document);
  if (claim === "") {
    throw new Error(
      `MadaraDex: the chapter page at ${chapterUrl} carries no chapter claim, so its pages cannot be unlocked.`,
    );
  }

  console.log(
    `MadaraDex reader: config scheme=${config.scheme} action=${config.action} refresh=${config.refreshUrl} prefix=${config.imagePrefix}`,
  );

  const privateKey = await randomBytes(32);
  rememberPrivateKey(chapterUrl, privateKey);
  const publicKey = p256.getPublicKey(privateKey, false);
  const publicKeyField = base64UrlEncode(spkiOf(publicKey));

  let userAgent: string | undefined;
  try {
    userAgent = await Application.getDefaultUserAgent();
  } catch {
    userAgent = undefined;
  }

  let useWebView = false;
  const sessionCookies: Record<string, string> = {};
  const stage = async (fields: ReadonlyArray<readonly [string, string]>): Promise<AccessAnswer> => {
    const answer = useWebView
      ? await postAccessViaWebView(config, chapterUrl, fields, userAgent, webViewSeeds(cookies, sessionCookies))
      : await postAccess(config, chapterUrl, fields, sessionCookies);
    // Every accepted step (challenge, then grant) can rotate the session; keep what it set.
    mergeCookies(sessionCookies, answer.setCookies);
    return answer;
  };

  let answer: AccessData | undefined;
  for (let attempt = 0; attempt < 2 && answer === undefined; attempt++) {
    const challengeFields: ReadonlyArray<readonly [string, string]> = [
      ["chapter_claim", claim],
      ["reader_public_key", publicKeyField],
      ["reader_step", "challenge"],
      ["manual_verification", attempt > 0 ? "1" : "0"],
    ];
    let begin = await stage(challengeFields);
    if (!isAccepted(begin)) {
      console.log(describeRefusal("challenge", begin));
      if (!useWebView) {
        useWebView = true;
        console.log("MadaraDex reader: the origin refused the HTTP client, retrying through the app web view");
        begin = await stage(challengeFields);
        if (isAccepted(begin)) {
          console.log("MadaraDex reader: the web view exchange was accepted");
        }
      }
      if (!isAccepted(begin)) {
        console.log(describeRefusal("challenge (web view)", begin));
        if (attempt === 0) {
          await pause(1500);
          continue;
        }
        throw new Error(`MadaraDex: the site's reader refused the chapter challenge (HTTP ${begin.status}).`);
      }
    }
    if (!CHALLENGE_PATTERN.test(begin.data.challenge)) {
      throw new Error("MadaraDex: the site's reader answered without a challenge.");
    }

    const signature = signParts(privateKey, [CHALLENGE_LABEL, originOf(chapterUrl), claim, begin.data.challenge]);
    let token = "";
    if (begin.data.turnstileRequired) {
      const cData = base64UrlEncode(sha256(asciiBytes(signature)));
      // Primary: our self-hosted ProofOfBot solver uses the VPS connection. The free hosted
      // API and the app web view are fallbacks because mobile web views are often asked for
      // an impossible tap and free proxies are unreliable.
      token = await solveTurnstile({
        url: chapterUrl,
        sitekey: config.siteKey,
        action: config.action,
        cdata: cData,
      });
      if (token === "") {
        console.log("MadaraDex reader: Turnstile solvers produced no token, trying the web view");
        const fallback = await turnstileToken(
          chapterUrl,
          config,
          cData,
          userAgent,
          webViewSeeds(cookies, sessionCookies),
        );
        token = fallback.token;
        mergeCookies(sessionCookies, fallback.cookies);
      }
    }

    const granted = await stage([
      ["chapter_claim", claim],
      ["reader_public_key", publicKeyField],
      ["reader_step", "grant"],
      ["chapter_challenge", begin.data.challenge],
      ["reader_signature", signature],
      ["cf-turnstile-response", token],
    ]);
    if (!isAccepted(granted)) {
      console.log(describeRefusal("grant", granted));
      if (attempt === 0) {
        await pause(1500);
        continue;
      }
      throw new Error(`MadaraDex: the site's reader refused the chapter grant (HTTP ${granted.status}).`);
    }
    if (granted.data.retryChallenge && attempt === 0) continue;
    if (granted.data.grant === "" || granted.data.pages.length === 0) {
      throw new Error("MadaraDex: the site's reader granted no pages for this chapter.");
    }
    if (!granted.data.manifestValid) {
      throw new Error("MadaraDex: the site's reader granted a malformed page manifest.");
    }
    if (config.scheme !== "" && granted.data.scheme !== config.scheme) {
      throw new Error(
        `MadaraDex: the site's reader answered scheme "${granted.data.scheme}" but the page asked for "${config.scheme}".`,
      );
    }
    if (!GRANT_PATTERN.test(granted.data.grant)) {
      throw new Error("MadaraDex: the site's reader answered with a malformed grant.");
    }
    if (
      !Number.isInteger(granted.data.serverTime) ||
      !Number.isInteger(granted.data.expiresAt) ||
      granted.data.expiresAt <= granted.data.serverTime + 10 ||
      granted.data.expiresAt > granted.data.serverTime + 300
    ) {
      throw new Error("MadaraDex: the site's reader answered with an invalid grant lifetime.");
    }
    answer = granted.data;
  }

  if (answer === undefined) {
    throw new Error("MadaraDex: the site's reader kept asking for a new challenge.");
  }

  const grantId = answer.grant.split(".")[1] ?? "";
  const receivedAt = Date.now();
  const cacheValid =
    REVISION_PATTERN.test(answer.cipherRevision) &&
    TOKEN_PATTERN.test(answer.cipherRevisionProof) &&
    answer.cipherTicketsValid &&
    answer.cipherTickets.length === answer.pages.length;
  const pages: ReaderPageRef[] = answer.pages.map((entry, index) => {
    const path = entry[0];
    const imageUrl = resolveUrl(path, chapterUrl);
    const ticket = entry[1];
    if (
      !TOKEN_PATTERN.test(ticket) ||
      !path.startsWith("/") ||
      !path.startsWith(`${config.imagePrefix}manga_`) ||
      /[?#]/.test(path) ||
      path.includes("\\") ||
      path.includes("//") ||
      path.split("/").some((segment) => segment === "." || segment === "..") ||
      originOf(imageUrl) !== originOf(chapterUrl)
    ) {
      throw new Error("MadaraDex: the site's reader granted a malformed page.");
    }
    const cipherTicket = cacheValid ? (answer.cipherTickets[index] ?? "") : "";
    const asset = TOKEN_PATTERN.test(cipherTicket) ? `${answer.cipherRevision}.${cipherTicket}` : "";
    const page: ReaderPageRef = {
      url: "",
      chapterUrl,
      imageUrl,
      path,
      scheme: answer.scheme,
      ticket,
      asset,
      revisionProof: asset === "" ? "" : answer.cipherRevisionProof,
      grantToken: answer?.grant ?? "",
      grantId,
      serverTime: answer?.serverTime ?? Math.floor(receivedAt / 1000),
      receivedAt,
      expiresAt: answer?.expiresAt ?? Math.floor(receivedAt / 1000) + 300,
    };
    page.url = asset === "" ? imageUrl : cipherUrlOf(page, config.imagePrefix);
    return page;
  });

  const grants = readGrants();
  grants[chapterUrl] = {
    chapterUrl,
    config,
    pages,
    expiresAt: pages[0]?.expiresAt ?? 0,
    privateKeyHex: hexOf(privateKey),
  };
  writeGrants(grants);

  console.log(
    `MadaraDex reader: authorized ${pages.length} page(s) for ${chapterUrl} (expires in ${Math.max(0, (answer.expiresAt || 0) - Math.floor(receivedAt / 1000))}s)`,
  );
  return { chapterUrl, config, pages, expiresAt: pages[0]?.expiresAt ?? 0 };
}

// ---------------------------------------------------------------------------
// Per-page key request + decryption (called from the interceptor)
// ---------------------------------------------------------------------------

/** The stored page whose cipher URL matches `url`, if any. */
export function findReaderPage(url: string): ReaderPageRef | undefined {
  const grants = readGrants();
  // The app may hand the interceptor a slightly re-serialised URL (a fragment or query
  // encoding can differ). Prefer an exact match, then fall back to the same path when the
  // request carries no query at all and the path belongs to a single stored page.
  const cleanUrl = url.split("#")[0] ?? url;
  const requestPath = cleanUrl.split("?")[0] ?? cleanUrl;
  let pathMatch: ReaderPageRef | undefined;
  let pathMatches = 0;
  for (const key of Object.keys(grants)) {
    const grant = grants[key];
    if (grant === undefined) continue;
    for (const page of grant.pages) {
      if (page.url === url) return page;
      const storedPath = page.url.split("#")[0]?.split("?")[0];
      if (storedPath === requestPath) {
        pathMatches += 1;
        pathMatch = page;
      }
    }
  }
  if (pathMatches === 0) {
    const scoped = scopeGrantForPath(requestPath);
    if (scoped !== undefined) {
      for (const page of scoped.pages) {
        if (page.url === url) {
          console.log("MadaraDex reader: recovered a stored page for " + url);
          return page;
        }
        const storedPath = page.url.split("#")[0]?.split("?")[0];
        if (storedPath === requestPath) {
          pathMatches += 1;
          pathMatch = page;
        }
      }
    }
  }
  if (pathMatches === 1 && !cleanUrl.includes("?") && pathMatch !== undefined) {
    console.log("MadaraDex reader: matched a stored page by path for " + url);
    return pathMatch;
  }
  if (cleanUrl.includes("/mdx-reader-cipher/")) {
    console.log("MadaraDex reader: no stored page for " + url + " (path matches: " + pathMatches + ")");
  }
  return undefined;
}

function proofOf(
  privateKey: Uint8Array,
  page: ReaderPageRef,
  timestamp: number,
  nonce: string,
  useAsset: boolean,
): string {
  const asset = useAsset ? page.asset : "";
  const parts = [
    asset === "" ? IMAGE_PROOF_LABEL : PROOF_LABEL,
    page.grantId,
    String(timestamp),
    nonce,
    page.path,
  ];
  if (asset !== "") parts.push(asset);
  const signature = signParts(privateKey, parts);
  return `${timestamp}.${nonce}.${page.ticket}.${signature}`;
}

/**
 * Per-chapter P-256 private keys, so the interceptor can sign page proofs after
 * getChapterDetails returned (see `authorizeChapter`).
 */
const privateKeys = new Map<string, Uint8Array>();

/** The key a chapter's page proofs are signed with, if the grant is still known. */
function privateKeyFor(chapterUrl: string, pagePath?: string): Uint8Array | undefined {
  const cached = privateKeys.get(chapterUrl);
  if (cached !== undefined) return cached;
  // The JS context can be recreated between getChapterDetails and the image requests,
  // so the key is persisted with the grant as well.
  const grant = readGrants()[chapterUrl] ?? (pagePath === undefined ? undefined : scopeGrantForPath(pagePath));
  if (grant === undefined || typeof grant.privateKeyHex !== "string" || grant.privateKeyHex === "") return undefined;
  const restored = bytesFromHex(grant.privateKeyHex);
  privateKeys.set(chapterUrl, restored);
  return restored;
}

/** Register the private key used for a chapter's proofs (called by authorizeChapter). */
function rememberPrivateKey(chapterUrl: string, privateKey: Uint8Array): void {
  privateKeys.set(chapterUrl, privateKey);
}

/** Signed headers for one page proof. A direct image uses no cipher asset or revision. */
export async function signedReaderHeaders(page: ReaderPageRef, useAsset: boolean): Promise<Record<string, string>> {
  const privateKey = privateKeyFor(page.chapterUrl, page.path);
  if (privateKey === undefined) {
    throw new Error("MadaraDex: this chapter's reader key is gone; reopen the chapter.");
  }

  const timestamp = page.serverTime + Math.floor((Date.now() - page.receivedAt) / 1000);
  const nonce = hexOf(await randomBytes(12));
  const proof = proofOf(privateKey, page, timestamp, nonce, useAsset);
  const headers: Record<string, string> = {
    "X-MDX-Reader-Grant": page.grantToken,
    "X-MDX-Reader-Proof": proof,
  };
  if (useAsset) {
    headers["X-MDX-Cipher-Asset"] = page.asset;
    headers["X-MDX-Cipher-Revision"] = page.revisionProof;
  }
  return headers;
}

function responseHeader(response: Response, name: string): string {
  const headers = (response.headers ?? {}) as Record<string, unknown>;
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return String(headers[key] ?? "").trim();
  }
  return "";
}

/** Prefetched page keys stay around briefly in case the cipher request is still in flight. */
const READER_KEY_CACHE_TTL_MS = 30_000;
type CachedReaderKey = { promise: Promise<Uint8Array | undefined>; expiresAt: number };
const readerKeys = new Map<string, CachedReaderKey>();

function readerKeyId(page: ReaderPageRef): string {
  return page.chapterUrl + "\n" + page.url + "\n" + page.grantId;
}

function pruneReaderKeys(now: number): void {
  for (const [id, entry] of readerKeys) {
    if (entry.expiresAt <= now) readerKeys.delete(id);
  }
}

/** Signed page-key POST. Also started before the cipher GET so both requests overlap. */
async function fetchReaderKey(page: ReaderPageRef): Promise<Uint8Array | undefined> {
  const keyRequest: Request = {
    url: page.imageUrl,
    method: "POST",
    headers: {
      ...(await signedReaderHeaders(page, true)),
      "sec-fetch-mode": "same-origin",
      "sec-fetch-site": "same-origin",
      "sec-fetch-dest": "empty",
      accept: "*/*",
      referer: page.chapterUrl,
      origin: originOf(page.chapterUrl),
    },
    body: "",
  };
  const [keyResponse, keyData] = await Application.scheduleRequest(keyRequest);
  // Rate limiting is a response to handle, not a missing cache to bypass with more traffic.
  if (keyResponse.status === 429) {
    throw new ReaderRateLimitError("MadaraDex reader: the site is rate limiting page keys (HTTP 429); retry shortly.");
  }
  if (keyResponse.status !== 200 || responseHeader(keyResponse, "x-mdx-cipher-key") !== "1") {
    console.log(
      "MadaraDex reader: page key refused (HTTP " +
        keyResponse.status +
        ", x-mdx-cipher-key=" +
        (responseHeader(keyResponse, "x-mdx-cipher-key") || "none") +
        ")",
    );
    return undefined;
  }
  const key = base64Decode(Application.arrayBufferToUTF8String(keyData).trim());
  if (key.length !== 32) {
    console.log("MadaraDex reader: page key has unexpected length " + key.length);
    return undefined;
  }
  return key;
}

function startReaderKey(page: ReaderPageRef): Promise<Uint8Array | undefined> {
  const now = Date.now();
  pruneReaderKeys(now);
  const id = readerKeyId(page);
  const cached = readerKeys.get(id);
  if (cached !== undefined && cached.expiresAt > now) return cached.promise;
  const promise = fetchReaderKey(page);
  // A prefetch may never be consumed (e.g. the cipher cache answered 404).
  promise.catch(() => undefined);
  readerKeys.set(id, { promise, expiresAt: now + READER_KEY_CACHE_TTL_MS });
  return promise;
}

/** Start the signed key POST while the image loader is still downloading the cipher body. */
export function prefetchReaderKey(page: ReaderPageRef): void {
  if (page.asset === "") return;
  void startReaderKey(page);
}

function discardReaderKey(page: ReaderPageRef): void {
  readerKeys.delete(readerKeyId(page));
}

/** One key request per page delivery, shared with an in-flight prefetch. */
function takeReaderKey(page: ReaderPageRef): Promise<Uint8Array | undefined> {
  const promise = startReaderKey(page);
  discardReaderKey(page);
  return promise;
}

/** Scheme 8's cached delivery: signed key POST plus encrypted same-origin GET. */
async function decryptCachedReaderPage(page: ReaderPageRef, response: Response, encrypted: ArrayBuffer): Promise<ArrayBuffer | undefined> {
  if (
    responseHeader(response, "x-mdx-cipher-image") !== "1" ||
    responseHeader(response, "content-type") !== "application/octet-stream"
  ) {
    console.log(
      "MadaraDex reader: cached page is not marked as cipher (x-mdx-cipher-image=" +
        (responseHeader(response, "x-mdx-cipher-image") || "none") +
        ", content-type=" +
        (responseHeader(response, "content-type") || "none") +
        ")",
    );
    return undefined;
  }
  const bytes = new Uint8Array(encrypted);
  // iv(12) + ciphertext + GCM tag(16) must leave at least the media-type byte.
  if (bytes.length <= 29) {
    console.log("MadaraDex reader: cached page is too short (" + bytes.length + " bytes)");
    return undefined;
  }

  try {
    const key = await takeReaderKey(page);
    if (key === undefined) return undefined;
    const plain = gcm(key, bytes.subarray(0, 12)).decrypt(bytes.subarray(12));
    const type = CIPHER_IMAGE_TYPES[plain[0] ?? 0];
    if (type === undefined || plain.length <= 1) {
      console.log("MadaraDex reader: decrypted page has unknown type byte " + (plain[0] ?? -1) + " (" + plain.length + " bytes)");
      return undefined;
    }
    const image = plain.subarray(1);
    // Return matching metadata with the decrypted bytes. Some image loaders validate the
    // response MIME type before decoding, even though the body has already been replaced.
    try {
      const responseHeaders = response.headers as Record<string, string>;
      for (const name of Object.keys(responseHeaders)) {
        if (name.toLowerCase() === "content-type") responseHeaders[name] = type;
        if (name.toLowerCase() === "content-length") responseHeaders[name] = String(image.byteLength);
        if (name.toLowerCase() === "x-mdx-cipher-image") delete responseHeaders[name];
      }
      const mutableResponse = response as Response & { mimeType?: string };
      if (mutableResponse.mimeType !== undefined) mutableResponse.mimeType = type;
    } catch (error) {
      console.log("MadaraDex reader: could not update image response headers: " + String((error as Error)?.message ?? error));
    }
    console.log(
      "MadaraDex reader: delivered decrypted " +
        type +
        " (" +
        image.byteLength +
        " bytes, magic " +
        hexOf(image.subarray(0, 8)) +
        ")",
    );
    return image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength) as ArrayBuffer;
  } catch (error) {
    if (error instanceof ReaderRateLimitError) throw error;
    // A missing cache, a refused key and a bad ciphertext all fall back to the signed image.
    console.log(`MadaraDex reader: cached page delivery failed (${String((error as Error)?.message ?? error)}); using the signed image`);
    return undefined;
  }
}

function validateDirectReaderImage(page: ReaderPageRef, response: Response, data: ArrayBuffer): ArrayBuffer {
  if (
    responseHeader(response, "x-mdx-image-scheme") !== page.scheme ||
    !DIRECT_IMAGE_TYPE.test(responseHeader(response, "content-type"))
  ) {
    throw new Error(
      `MadaraDex reader: the signed image response was not a scheme ${page.scheme} image (${responseHeader(response, "content-type") || "no content-type"}).`,
    );
  }
  return data;
}

/** Signed direct image GET, used without a cache and when cache delivery fails. */
async function fetchDirectReaderImage(page: ReaderPageRef): Promise<ArrayBuffer> {
  const request: Request = {
    url: page.imageUrl,
    method: "GET",
    headers: {
      ...(await signedReaderHeaders(page, false)),
      "sec-fetch-mode": "same-origin",
      "sec-fetch-site": "same-origin",
      "sec-fetch-dest": "empty",
      accept: "image/avif,image/webp,image/*,*/*;q=0.8",
      referer: page.chapterUrl,
    },
    body: "",
  };
  const [response, data] = await Application.scheduleRequest(request);
  if (response.status < 200 || response.status >= 300) {
    if (response.status === 403 || response.status === 503) {
      throw new CloudflareError(
        { url: page.chapterUrl, method: "GET" },
        `MADARADEX READER: the site refused the signed image (HTTP ${response.status}). Reopen the chapter to request a new grant.`,
      );
    }
    throw new Error(`MadaraDex reader: the signed image endpoint answered HTTP ${response.status}.`);
  }
  return validateDirectReaderImage(page, response, data);
}

/** Validate/decrypt a page response, falling back to the signed image when cached delivery fails. */
export async function resolveReaderPage(page: ReaderPageRef, response: Response, data: ArrayBuffer): Promise<ArrayBuffer> {
  if (page.asset === "") return validateDirectReaderImage(page, response, data);
  const cached = await decryptCachedReaderPage(page, response, data);
  if (cached !== undefined) return cached;
  // The cipher body was missing/refused: do not reuse its prefetched key for a later delivery.
  discardReaderKey(page);
  return fetchDirectReaderImage(page);
}
