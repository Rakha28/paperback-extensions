/**
 * HiperDex HTTP layer: the tRPC client plus the 0.9 interceptor.
 *
 * Everything the site renders comes from `GET https://hiperdex.com/api/trpc/<proc>`
 * (the relaunched site is a client-rendered SPA and its HTML carries no content).
 * Requests are framed as superjson (`{"json":<args>}`) and every one must carry the
 * build-time `x-cfg-auth` header, so that header is attached here rather than at
 * each call site.
 *
 * NOTE: the API key is scraped from the site's own JS bundle when it rejects the
 * cached one, so a redeploy that rotates the key does not brick the extension.
 */

import {
  CloudflareError,
  PaperbackInterceptor,
  type Request,
  type Response,
} from "@paperback/types";
import {
  API_CREDENTIALS_STATE_KEY,
  API_PATH,
  DEFAULT_API_HEADER,
  DEFAULT_API_KEY,
  DOMAIN,
  type ApiCredentials,
} from "./models";
import { isRecord } from "./parsers";
import { BypassCookieJar } from "./bypassCookies";

/** Hard cap from the 0.8 module: one retry each for key rotation and protocol. */
const MAX_ATTEMPTS = 4;

type FailureKind = "credentials" | "protocol" | "fatal";

/** Internal marker so query() can decide whether a retry is worth it. */
class ApiFailure extends Error {
  readonly kind: FailureKind;
  readonly reason: Error;

  constructor(kind: FailureKind, reason: Error) {
    super(reason.message);
    this.name = "ApiFailure";
    this.kind = kind;
    this.reason = reason;
  }
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const wanted = name.toLowerCase();
  // An empty value is as good as missing: the app can pass "" and expect us to fill it.
  return Object.keys(headers).some((key) => key.toLowerCase() === wanted && (headers[key] ?? "").trim() !== "");
}

// Replace every case variant of `name` (the app may send `Referer: ""`), then set it.
function setHeader(headers: Record<string, string>, name: string, value: string): void {
  for (const key of Object.keys(headers)) {
    if (key !== name && key.toLowerCase() === name) delete headers[key];
  }
  headers[name] = value;
}

function headerValue(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return "";
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key] ?? "";
  }
  return "";
}

function describeBody(body: string): string {
  const flat = body.replace(/\s+/g, " ").trim();
  return flat.length > 160 ? `${flat.slice(0, 160)}...` : flat;
}

function cloudflareError(): CloudflareError {
  return new CloudflareError(
    { url: `${DOMAIN}/`, method: "GET", headers: { referer: `${DOMAIN}/` } },
    `Cloudflare is challenging ${DOMAIN}. Open Settings > Extensions > HiperDex > "Open HiperDex to pass the check", finish the check in the web view, then retry.`,
  );
}

/** True when a response is a CF interstitial rather than an API answer. */
function isCloudflareChallenge(status: number, headers: Record<string, string>, body: string): boolean {
  if (headerValue(headers, "cf-mitigated").toLowerCase() === "challenge") return true;
  if (status !== 403 && status !== 503) return false;
  return /just a moment|challenge-platform|attention required|cf-chl|enable javascript and cookies/i.test(
    body,
  );
}

// --- Credential storage (survives app restarts, refreshed on 401). ---

const HEADER_NAME_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/i;
const HEADER_VALUE_PATTERN = /^[A-Za-z0-9._~+/=-]{1,200}$/;

function validCredentials(value: unknown): ApiCredentials | undefined {
  if (!isRecord(value)) return undefined;
  const headerName = value["headerName"];
  const headerValue = value["headerValue"];
  if (typeof headerName !== "string" || !HEADER_NAME_PATTERN.test(headerName)) return undefined;
  if (typeof headerValue !== "string" || !HEADER_VALUE_PATTERN.test(headerValue)) return undefined;
  return { headerName, headerValue };
}

function storedCredentials(): ApiCredentials | undefined {
  return validCredentials(Application.getState(API_CREDENTIALS_STATE_KEY));
}

function defaultCredentials(): ApiCredentials {
  return { headerName: DEFAULT_API_HEADER, headerValue: DEFAULT_API_KEY };
}

function decodeBase64(value: string): string {
  try {
    const decoded = Application.base64Decode(value);
    return typeof decoded === "string" ? decoded : Application.arrayBufferToUTF8String(decoded);
  } catch {
    return "";
  }
}

/** Pull the first `<script src="...">` asset out of the SPA shell. */
function findBundlePath(html: string): string | undefined {
  const pattern = /<script[^>]*\bsrc\s*=\s*["']([^"']+\.js)["']/gi;
  const candidates: string[] = [];
  let match = pattern.exec(html);
  while (match !== null) {
    const src = match[1];
    if (src) candidates.push(src);
    match = pattern.exec(html);
  }
  return candidates.find((src) => src.includes("/assets/")) ?? candidates[0];
}

/**
 * The client bundle builds the header name with String.fromCharCode and the
 * value with atob(...) + a literal suffix (contract section 1.1).
 */
function extractCredentials(source: string): ApiCredentials | undefined {
  const nameMatch = /\[((?:\s*\d{1,3}\s*,){4,}\s*\d{1,3}\s*)\]\.map\(/.exec(source);
  const valueMatch = /atob\(\s*["']([A-Za-z0-9+/=]{4,})["']\s*\)\s*\+\s*["']([^"']*)["']/.exec(
    source,
  );
  if (!nameMatch || !valueMatch) return undefined;

  const codes = (nameMatch[1] ?? "").split(",");
  const characters: string[] = [];
  for (const code of codes) {
    const parsed = Number.parseInt(code.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 0xffff) return undefined;
    characters.push(String.fromCharCode(parsed));
  }
  const headerName = characters.join("");
  const headerValue = `${decodeBase64(valueMatch[1] ?? "")}${valueMatch[2] ?? ""}`;

  if (!HEADER_NAME_PATTERN.test(headerName)) return undefined;
  if (!HEADER_VALUE_PATTERN.test(headerValue)) return undefined;
  return { headerName, headerValue };
}

/** Normalise the many shapes a tRPC / API-key error can take into one message. */
function describeTrpcError(raw: unknown): { message: string; code: string; httpStatus?: number } {
  if (typeof raw === "string") return { message: raw, code: "unknown" };
  if (!isRecord(raw)) return { message: "unknown error", code: "unknown" };

  const json = isRecord(raw["json"]) ? raw["json"] : raw;
  const message =
    typeof json["message"] === "string" && json["message"] !== ""
      ? json["message"]
      : "unknown error";
  const data = isRecord(json["data"]) ? json["data"] : {};
  const dataCode = data["code"];
  const codeValue = json["code"];
  const code =
    typeof dataCode === "string" && dataCode
      ? dataCode
      : typeof codeValue === "string"
        ? codeValue
        : typeof codeValue === "number"
          ? String(codeValue)
          : "unknown";
  const httpStatus = typeof data["httpStatus"] === "number" ? data["httpStatus"] : undefined;
  return { message, code, ...(httpStatus !== undefined ? { httpStatus } : {}) };
}

// --- tRPC client. ---

function buildUrl(procedure: string, input: unknown, batch: boolean): string {
  const params: string[] = [];
  if (batch) params.push("batch=1");
  if (input !== undefined) {
    const serialized = batch
      ? JSON.stringify({ 0: { json: input } })
      : JSON.stringify({ json: input });
    params.push(`input=${encodeURIComponent(serialized)}`);
  }
  const query = params.length > 0 ? `?${params.join("&")}` : "";
  return `${DOMAIN}${API_PATH}/${procedure}${query}`;
}

export class HiperDexApi {
  private credentials: ApiCredentials = storedCredentials() ?? defaultCredentials();
  private refreshPromise?: Promise<boolean>;

  /** Attached to every API request; the interceptor adds the browser headers. */
  private credentialHeader(): Record<string, string> {
    return { [this.credentials.headerName]: this.credentials.headerValue };
  }

  /**
   * Run a tRPC query and return the unwrapped payload.
   *
   * Retries (at most MAX_ATTEMPTS in total):
   *  - HTTP 401 -> re-read the key from the site's bundle, then try once more.
   *  - a rejected single-operation request -> retry with the exact batch form the
   *    site's own client uses (the contract marks non-batch support unverified).
   */
  async query<T>(procedure: string, input?: unknown): Promise<T> {
    let useBatch = false;
    let refreshed = false;
    let lastError: Error | undefined;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        return await this.requestOnce<T>(procedure, input, useBatch);
      } catch (error) {
        if (!(error instanceof ApiFailure)) throw error;
        lastError = error.reason;

        if (error.kind === "credentials" && !refreshed) {
          refreshed = true;
          if (await this.refreshCredentials()) continue;
          throw error.reason;
        }
        if (error.kind === "protocol" && !useBatch) {
          useBatch = true;
          continue;
        }
        throw error.reason;
      }
    }

    throw (
      lastError ??
      new Error(`HiperDex: ${procedure} failed after ${MAX_ATTEMPTS} attempts.`)
    );
  }

  private async requestOnce<T>(procedure: string, input: unknown, batch: boolean): Promise<T> {
    const url = buildUrl(procedure, input, batch);
    const request: Request = {
      url,
      method: "GET",
      headers: {
        accept: "application/json, text/plain, */*",
        ...this.credentialHeader(),
      },
    };

    const [response, buffer] = await Application.scheduleRequest(request);
    const body = Application.arrayBufferToUTF8String(buffer);
    const status = response.status;

    if (isCloudflareChallenge(status, response.headers, body)) throw cloudflareError();

    if (status === 401) {
      const hint = /api key/i.test(body)
        ? "the site rejected the API key"
        : "the site rejected the request as unauthenticated";
      throw new ApiFailure(
        "credentials",
        new Error(
          `HiperDex: ${hint} for ${procedure} (HTTP 401 - ${describeBody(body) || "empty body"}). The key may have rotated; the extension could not refresh it.`,
        ),
      );
    }

    if (!batch && (status === 400 || status === 404 || status === 405 || status === 422)) {
      throw new ApiFailure(
        "protocol",
        new Error(
          `HiperDex: the API rejected the single-operation form of ${procedure} (HTTP ${status}); the batch form was tried too.`,
        ),
      );
    }

    if (status === 429) {
      throw new Error(
        `HiperDex: the site is rate limiting requests (HTTP 429) for ${procedure}. Wait a minute and try again.`,
      );
    }
    if (status >= 500) {
      throw new Error(
        `HiperDex: the site is having problems right now (HTTP ${status}) for ${procedure}. Try again later.`,
      );
    }
    if (status !== 200) {
      throw new Error(
        `HiperDex: ${procedure} failed with HTTP ${status} (${describeBody(body) || url}).`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error(
        `HiperDex: ${procedure} returned a reply that was not JSON (HTTP ${status} - ${describeBody(body) || "empty body"}). The site may be down or showing a challenge.`,
      );
    }
    if (parsed === null || parsed === undefined) {
      throw new Error(`HiperDex: ${procedure} returned an empty response (HTTP ${status}).`);
    }

    // Batch answers are an array indexed like the input; single answers are the
    // envelope itself. Both carry the same per-operation shape.
    const candidate: unknown = Array.isArray(parsed) ? parsed[0] : parsed;
    if (!isRecord(candidate)) {
      throw new Error(`HiperDex: ${procedure} returned an unexpected response shape.`);
    }

    const rawError = candidate["error"];
    if (rawError !== undefined) {
      const described = describeTrpcError(rawError);
      if (described.httpStatus === 401) {
        throw new ApiFailure(
          "credentials",
          new Error(
            `HiperDex: ${procedure} requires a valid API key (${described.code}) - ${described.message}.`,
          ),
        );
      }
      throw new Error(`HiperDex API error in ${procedure}: ${described.message} (${described.code})`);
    }

    const result = candidate["result"];
    if (!isRecord(result)) {
      throw new Error(`HiperDex: ${procedure} returned an unexpected tRPC envelope.`);
    }
    const data = result["data"];
    if (data === undefined) return undefined as T;
    if (!isRecord(data)) return data as T;
    return ("json" in data ? data["json"] : data) as T;
  }

  /**
   * Re-read `x-cfg-auth` from the site's own client bundle: GET / -> asset ->
   * char-code list + atob value. Best effort; a failure just means the caller
   * reports the 401 instead of retrying.
   */
  private async refreshCredentials(): Promise<boolean> {
    if (this.refreshPromise !== undefined) return await this.refreshPromise;

    const pending = this.discoverCredentials();
    this.refreshPromise = pending;
    try {
      return await pending;
    } finally {
      if (this.refreshPromise === pending) this.refreshPromise = undefined;
    }
  }

  private async discoverCredentials(): Promise<boolean> {
    try {
      const [pageResponse, pageBuffer] = await Application.scheduleRequest({
        url: `${DOMAIN}/`,
        method: "GET",
        headers: { accept: "text/html,application/xhtml+xml" },
      });
      if (pageResponse.status !== 200) return false;

      const html = Application.arrayBufferToUTF8String(pageBuffer);
      const bundlePath = findBundlePath(html);
      if (bundlePath === undefined) return false;
      const bundleUrl = /^https?:\/\//i.test(bundlePath)
        ? bundlePath
        : `${DOMAIN}${bundlePath.startsWith("/") ? "" : "/"}${bundlePath}`;

      const [bundleResponse, bundleBuffer] = await Application.scheduleRequest({
        url: bundleUrl,
        method: "GET",
        headers: { accept: "text/javascript,application/javascript,*/*" },
      });
      if (bundleResponse.status !== 200) return false;

      const credentials = extractCredentials(Application.arrayBufferToUTF8String(bundleBuffer));
      if (credentials === undefined) return false;

      this.credentials = credentials;
      Application.setState(credentials, API_CREDENTIALS_STATE_KEY);
      return true;
    } catch {
      // A Cloudflare challenge during the refresh is reported by the caller as
      // the original 401; the app's bypass screen is offered separately.
      return false;
    }
  }
}

// --- Interceptor: browser headers + Cloudflare detection. ---

export class HiperDexInterceptor extends PaperbackInterceptor {
  /**
   * Second copy of the bypass session (see bypassCookies.ts): the app's cookie store is not
   * the only place a clearance can disappear from.
   */
  private readonly jar: BypassCookieJar;

  constructor(id: string, jar: BypassCookieJar) {
    super(id);
    this.jar = jar;
  }

  override async interceptRequest(request: Request): Promise<Request> {
    const headers: Record<string, string> = request.headers ?? {};
    const isApi = request.url.startsWith(`${DOMAIN}${API_PATH}/`);
    const isImage = /\.(avif|gif|jpeg|jpg|png|webp)(\?|$)/i.test(request.url);

    if (!hasHeader(headers, "user-agent")) {
      setHeader(headers, "user-agent", await Application.getDefaultUserAgent());
    }
    // The image CDN (r2d2storage) only serves a file when the Referer names the
    // site; the app's image loader may send an empty or foreign value. Setting it
    // must also drop a case-variant duplicate, or the CDN sees two Referer headers.
    if (isImage || !hasHeader(headers, "referer")) {
      setHeader(headers, "referer", `${DOMAIN}/`);
    }
    if (!hasHeader(headers, "accept-language")) {
      setHeader(headers, "accept-language", "en-US,en;q=0.9");
    }
    if (!hasHeader(headers, "accept")) {
      setHeader(
        headers,
        "accept",
        isImage
          ? "image/avif,image/webp,image/*,*/*;q=0.8"
          : isApi
            ? "application/json, text/plain, */*"
            : "text/html,application/xhtml+xml,*/*;q=0.8",
      );
    }

    request.headers = headers;
    // Images come from a separate host that never sees the site session; API + page requests
    // get it merged in so a clearance the cookie store dropped still goes out.
    if (!isImage) this.jar.attach(request);
    return request;
  }

  override async interceptResponse(
    _request: Request,
    response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    // Rotations (a refreshed cf_clearance, a new session) arrive as Set-Cookie; keeping them
    // means the next request does not need a new bypass.
    this.jar.capture(response);

    // Only blocked replies are inspected, so image bodies never get decoded.
    const mitigated = headerValue(response.headers, "cf-mitigated").toLowerCase();
    if (mitigated === "challenge") throw cloudflareError();

    if (response.status === 403 || response.status === 503) {
      const body = Application.arrayBufferToUTF8String(data);
      if (isCloudflareChallenge(response.status, response.headers, body)) {
        // Point every challenge at the domain root so consecutive failures share
        // one bypass prompt instead of one per URL.
        throw cloudflareError();
      }
    }
    return data;
  }
}
