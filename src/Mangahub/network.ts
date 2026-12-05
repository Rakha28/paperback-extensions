/**
 * Mangahub HTTP layer: the 0.9 interceptor plus GraphQL / auth-key requests.
 *
 * Replaces the 0.8 requestManager + interceptor (docs/legacy/Mangahub.legacy.js).
 * All requests go through Application.scheduleRequest so the registered
 * interceptors (rate limiter, cookie storage, headers) apply.
 */

import {
  CloudflareError,
  PaperbackInterceptor,
  type CookieStorageInterceptor,
  type Request,
  type Response,
} from "@paperback/types";
import {
  API_LIMIT_EXCEEDED_MESSAGE,
  GENRES_CACHE_STATE_KEY,
  GENRES_CACHE_TTL_MS,
  MH_API_DOMAIN,
  MH_DOMAIN,
  MHUB_ACCESS_COOKIE,
  MHUB_ACCESS_COOKIE_DOMAIN,
  MHUB_KEY_STATE_KEY,
  MHUB_OWN_TOKEN_STATE_KEY,
  type MangahubCryptoResponse,
  type MangahubGenre,
  type MangahubGenreCache,
  type MangahubGenresData,
  type MangahubGraphQLResponse,
  type MangahubGraphQLError,
} from "./models";
import { isRecord } from "./parsers";
import { BypassCookieJar } from "./bypassCookies";

/** Read the cached/context mhub_access key (0.8 getMhubAccess). */
export function getMhubAccess(cookieStorage: CookieStorageInterceptor): string {
  const cookie = cookieStorage.cookies.find((entry) => entry.name === MHUB_ACCESS_COOKIE);
  if (cookie && cookie.value) {
    return cookie.value;
  }
  const stored = Application.getState(MHUB_KEY_STATE_KEY);
  if (typeof stored === "string" && stored.trim() !== "") {
    const match = /mhub_access=([^;]+)/.exec(stored);
    return match && match[1] ? match[1] : stored;
  }
  return "";
}

let mintedTokenCount = 0;

function mintAccessToken(): string {
  mintedTokenCount += 1;
  const seed = `mangahub-${Date.now()}-${mintedTokenCount}-${Math.random()}`;
  try {
    // Same helper the reference implementation uses (kitty-extensions-0.9). Older
    // app builds without it still get a unique token from the seed itself.
    return Application.crypto_md5Hash(seed);
  } catch {
    return seed;
  }
}

/**
 * A token this extension minted while the site had not issued one.
 *
 * The API compares the `x-mhub-access` header against the `mhub_access` cookie and
 * answers a mismatch with 409 session_changed, so a minted token must be sent as
 * both; the interceptor does that.
 */
function ownAccessToken(): string {
  const stored = Application.getState(MHUB_OWN_TOKEN_STATE_KEY);
  if (typeof stored === "string" && stored !== "") return stored;
  const minted = mintAccessToken();
  Application.setState(minted, MHUB_OWN_TOKEN_STATE_KEY);
  return minted;
}

/** Drop the self-minted token: the next request mints another one. */
export function rotateMintedToken(): void {
  Application.setState("", MHUB_OWN_TOKEN_STATE_KEY);
}

/**
 * Token to send: whatever the site issued wins; a self-minted one is used only
 * until the app has seen the site's cookie.
 */
export function currentAccessToken(cookieStorage: CookieStorageInterceptor): string {
  const issued = getMhubAccess(cookieStorage);
  return issued !== "" ? issued : ownAccessToken();
}

/** Any HTML/JSON request that comes back 403/503 is a Cloudflare block. */
export function assertNotCloudflare(response: Response): void {
  if (response.status === 403 || response.status === 503) {
    throw new CloudflareError(
      { url: MH_DOMAIN, method: "GET", headers: { referer: `${MH_DOMAIN}/` } },
      `Cloudflare bypass is required to access ${MH_DOMAIN}. Open Settings > Extensions > Mangahub > "Open Mangahub to pass the check", then try again.`,
    );
  }
}

export function parseJSON<T>(text: string, context: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new Error(
      `Failed to parse ${context}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function describeGraphQLErrors(errors: MangahubGraphQLError[] | null | undefined): string {
  if (!errors || errors.length === 0) return "";
  return errors
    .map((error) =>
      error && typeof error.message === "string" && error.message.length > 0
        ? error.message
        : "unknown GraphQL error",
    )
    .join("; ");
}

/** Throw an informative error when a GraphQL response carries errors or no data. */
export function assertGraphQLData<TData>(
  response: MangahubGraphQLResponse<TData>,
  context: string,
): TData {
  const errors = describeGraphQLErrors(response.errors);
  if (errors) {
    throw new Error(`GraphQL request failed (${context}): ${errors}`);
  }
  if (response.data === undefined || response.data === null) {
    throw new Error(`GraphQL response had no data (${context})`);
  }
  return response.data;
}

async function postGraphQL<TData>(
  query: string,
  extraHeaders?: Record<string, string>,
): Promise<MangahubGraphQLResponse<TData>> {
  const request: Request = {
    url: MH_API_DOMAIN,
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(extraHeaders ?? {}),
    },
    body: JSON.stringify({ query }),
  };
  const [response, data] = await Application.scheduleRequest(request);
  assertNotCloudflare(response);
  const text = Application.arrayBufferToUTF8String(data);
  return parseJSON<MangahubGraphQLResponse<TData>>(text, `GraphQL response from ${MH_API_DOMAIN}`);
}

function isRateLimited(response: MangahubGraphQLResponse<unknown>): boolean {
  for (const error of response.errors ?? []) {
    if (typeof error?.message !== "string") continue;
    if (/rate limit|too many requests/i.test(error.message)) return true;
  }
  return false;
}

/**
 * POST a GraphQL query to https://mangahub.io/graphql.
 *
 * The API counts what each access token has done and retires a token that hits the
 * rate limit. A self-minted token is simply replaced and the query retried once; a
 * token the site issued is left alone (the user can refresh it with a bypass).
 * 0.9 Request.body takes the JSON string (0.8 passed { query } as data).
 */
export async function requestGraphQL<TData>(
  query: string,
  extraHeaders?: Record<string, string>,
): Promise<MangahubGraphQLResponse<TData>> {
  const first = await postGraphQL<TData>(query, extraHeaders);
  if (!isRateLimited(first)) return first;

  rotateMintedToken();
  const second = await postGraphQL<TData>(query, extraHeaders);
  if (isRateLimited(second)) throw new Error(API_LIMIT_EXCEEDED_MESSAGE);
  return second;
}

/** 0.8 escape-free string interpolation is replaced with proper GraphQL escaping. */
export function escapeGraphQLString(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const wanted = name.toLowerCase();
  return Object.keys(headers).some(
    (key) => key.toLowerCase() === wanted && (headers[key] ?? "").trim() !== "",
  );
}

function headerValue(headers: Record<string, string>, name: string): string {
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) {
      return headers[key] ?? "";
    }
  }
  return "";
}

function extractMhubAccessFromHeaders(headers: Record<string, string>): string {
  const setCookie = headerValue(headers, "set-cookie");
  const match = /mhub_access=([^;]+)/.exec(setCookie);
  return match && match[1] ? match[1] : "";
}

/**
 * 0.8 refreshAPIKey: clear the stored key/cookies, hit a chapter page with
 * reloadKey=1 and capture the mhub_access cookie that the site sets.
 */
export async function refreshApiKey(
  cookieStorage: CookieStorageInterceptor,
  mangaId = "the-last-human",
  chapterId = "1",
): Promise<string> {
  const currentKey = getMhubAccess(cookieStorage);
  Application.setState("", MHUB_KEY_STATE_KEY);
  for (const cookie of cookieStorage.cookies) {
    if (cookie.name === MHUB_ACCESS_COOKIE) {
      cookieStorage.deleteCookie(cookie);
    }
  }

  const request: Request = {
    url: `${MH_DOMAIN}/chapter/${mangaId}/chapter-${chapterId}?reloadKey=1`,
    method: "GET",
    headers: {
      Referer: `${MH_DOMAIN}/manga/${mangaId}`,
      "User-Agent": await Application.getDefaultUserAgent(),
      ...(currentKey ? { Cookie: `${MHUB_ACCESS_COOKIE}=${currentKey};` } : {}),
    },
  };
  const [response] = await Application.scheduleRequest(request);
  assertNotCloudflare(response);

  let mhubKey = extractMhubAccessFromHeaders(response.headers);
  if (!mhubKey) {
    const responseCookie = response.cookies.find(
      (entry) => entry.name === MHUB_ACCESS_COOKIE && entry.value,
    );
    if (responseCookie?.value) mhubKey = responseCookie.value;
  }
  if (!mhubKey) {
    const storedCookie = cookieStorage.cookies.find(
      (entry) => entry.name === MHUB_ACCESS_COOKIE && entry.value,
    );
    if (storedCookie?.value) mhubKey = storedCookie.value;
  }
  if (mhubKey) {
    Application.setState(mhubKey, MHUB_KEY_STATE_KEY);
    cookieStorage.setCookie({
      name: MHUB_ACCESS_COOKIE,
      value: mhubKey,
      domain: MHUB_ACCESS_COOKIE_DOMAIN,
    });
  }
  return mhubKey;
}

/** Fetch the AES keys from https://mangahub.io/api/chapter-crypto (0.8 decryptPages). */
export async function fetchChapterCrypto(
  cookieStorage: CookieStorageInterceptor,
): Promise<MangahubCryptoResponse> {
  const mhubAccess = getMhubAccess(cookieStorage);
  const request: Request = {
    url: `${MH_DOMAIN}/api/chapter-crypto`,
    method: "GET",
    headers: {
      Accept: "application/json",
      Referer: `${MH_DOMAIN}/`,
      "User-Agent": await Application.getDefaultUserAgent(),
      ...(mhubAccess
        ? { "x-mhub-access": mhubAccess, Cookie: `${MHUB_ACCESS_COOKIE}=${mhubAccess};` }
        : {}),
    },
  };
  const [response, data] = await Application.scheduleRequest(request);
  assertNotCloudflare(response);
  return parseJSON<MangahubCryptoResponse>(
    Application.arrayBufferToUTF8String(data),
    `chapter-crypto response from ${MH_DOMAIN}/api/chapter-crypto`,
  );
}

function parseGenres(data: MangahubGenresData): MangahubGenre[] {
  const genres: MangahubGenre[] = [];
  for (const entry of data.genres ?? []) {
    const id = typeof entry.slug === "string" ? entry.slug.trim() : "";
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    if (!id || !title) continue;
    genres.push({ id, title });
  }
  genres.sort((a, b) => a.title.localeCompare(b.title));
  return genres;
}

function readGenreCache(): MangahubGenre[] | undefined {
  const stored = Application.getState(GENRES_CACHE_STATE_KEY);
  if (!isRecord(stored)) return undefined;
  const fetchedAt = stored["fetchedAt"];
  const rawGenres = stored["genres"];
  if (typeof fetchedAt !== "number" || !Array.isArray(rawGenres)) return undefined;
  if (Date.now() - fetchedAt > GENRES_CACHE_TTL_MS) return undefined;
  const genres: MangahubGenre[] = [];
  for (const entry of rawGenres) {
    if (!isRecord(entry)) continue;
    const id = entry["id"];
    const title = entry["title"];
    if (typeof id === "string" && id !== "" && typeof title === "string" && title !== "") {
      genres.push({ id, title });
    }
  }
  genres.sort((a, b) => a.title.localeCompare(b.title));
  return genres;
}

/**
 * Load the genre list for the advanced search form.
 * Cached in Application state for GENRES_CACHE_TTL_MS (24h). A failure falls
 * back to an empty list so the form still opens (title search keeps working).
 */
export async function loadGenres(): Promise<MangahubGenre[]> {
  const cached = readGenreCache();
  if (cached) return cached;
  try {
    const response = await requestGraphQL<MangahubGenresData>(
      `query { genres { id slug title } }`,
    );
    const data = assertGraphQLData(response, `genres query (${MH_API_DOMAIN})`);
    const genres = parseGenres(data);
    const cache: MangahubGenreCache = { fetchedAt: Date.now(), genres };
    Application.setState(cache, GENRES_CACHE_STATE_KEY);
    return genres;
  } catch (error) {
    // NOTE: Cloudflare blocks must still reach the app so it can offer the
    // bypass screen; every other failure degrades to an empty genre list.
    if (error instanceof CloudflareError) throw error;
    console.log(
      `[Mangahub] failed to load genres: ${error instanceof Error ? error.message : String(error)}`,
    );
    return [];
  }
}

/** Main interceptor: Referer/Origin/User-Agent plus x-mhub-access when known (0.8). */
export class MangahubInterceptor extends PaperbackInterceptor {
  private readonly cookieStorage: CookieStorageInterceptor;
  private readonly jar: BypassCookieJar;

  constructor(id: string, cookieStorage: CookieStorageInterceptor, jar: BypassCookieJar) {
    super(id);
    this.cookieStorage = cookieStorage;
    this.jar = jar;
  }

  override async interceptRequest(request: Request): Promise<Request> {
    const headers: Record<string, string> = request.headers ?? {};
    if (!headers["Referer"]) {
      headers["Referer"] = `${MH_DOMAIN}/`;
    }
    headers["User-Agent"] = await Application.getDefaultUserAgent();
    headers["Origin"] = MH_DOMAIN;
    // The bypass jar survives the cookie store dropping its copy; merge it back in.
    this.jar.attach(request);

    // The API needs the token in the header AND as the mhub_access cookie; a
    // self-minted one keeps working until the site issues its own.
    let mhubAccess = getMhubAccess(this.cookieStorage);
    if (mhubAccess === "") mhubAccess = this.jar.values()[MHUB_ACCESS_COOKIE] ?? "";
    if (mhubAccess === "") mhubAccess = ownAccessToken();
    if (mhubAccess !== "" && !hasHeader(headers, "x-mhub-access")) {
      headers["x-mhub-access"] = mhubAccess;
    }
    if (mhubAccess !== "" && request.url.startsWith(`${MH_DOMAIN}/`)) {
      const existingCookie = headers["Cookie"] ?? headers["cookie"] ?? "";
      if (!/(?:^|;\s*)mhub_access=/.test(existingCookie)) {
        request.cookies = { ...(request.cookies ?? {}), [MHUB_ACCESS_COOKIE]: mhubAccess };
      }
    }
    request.headers = headers;
    // NOTE: 0.8 mutated the request in place and returned it; keeping that
    // behaviour means the app's later cookie serialisation lands on the queued
    // request object (and our tests can observe the final headers).
    return request;
  }

  override async interceptResponse(
    _request: Request,
    _response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    this.jar.capture(_response);
    return data;
  }
}
