/**
 * Cloudflare bypass cookie jar (one per source).
 *
 * 0.9's CookieStorageInterceptor persists what the bypass web view collected, but it only
 * hands back the cookies whose expiry it can read, and the app's own image loader attaches
 * cookies inconsistently. A clearance that disappears that way looks exactly like a fresh
 * challenge: the user is asked to pass a check that has already passed.
 *
 * This keeps a second copy in application state, keyed by name, and merges it into the
 * requests this extension makes. Adapted from the per-source session jar in
 * kitty-extensions-0.9 (the approach the rest of the 0.9 ecosystem uses for exactly this
 * "the stored clearance vanished" failure).
 */

import type { Cookie, Request, Response } from "@paperback/types";

type JarEntry = {
  value: string;
  /** Recorded for diagnostics; reads never filter on it (the server decides validity). */
  expires?: number;
};

type JarState = {
  version: 1;
  cookies: Record<string, JarEntry>;
};

const JAR_VERSION = 1;

function readState(raw: unknown): Record<string, JarEntry> {
  if (typeof raw !== "object" || raw === null) return {};
  const state = raw as Partial<JarState>;
  if (state.version !== JAR_VERSION) return {};
  const stored = state.cookies;
  if (typeof stored !== "object" || stored === null) return {};

  const cookies: Record<string, JarEntry> = {};
  for (const [name, entry] of Object.entries(stored as Record<string, unknown>)) {
    if (name === "" || typeof entry !== "object" || entry === null) continue;
    const value = (entry as JarEntry).value;
    if (typeof value !== "string" || value === "") continue;
    const expires = (entry as JarEntry).expires;
    cookies[name] =
      typeof expires === "number" ? { value, expires } : { value };
  }
  return cookies;
}

export class BypassCookieJar {
  private readonly stateKey: string;
  private cookies: Record<string, JarEntry>;

  constructor(stateKey: string) {
    this.stateKey = stateKey;
    this.cookies = readState(Application.getState(stateKey));
  }

  /** Number of cookies held (used by the settings form to report the stored session). */
  get size(): number {
    return Object.keys(this.cookies).length;
  }

  has(name: string): boolean {
    return this.cookies[name] !== undefined;
  }

  /** Every held cookie as name -> value (used to seed the bypass web view). */
  values(): Readonly<Record<string, string>> {
    const values: Record<string, string> = {};
    for (const [name, entry] of Object.entries(this.cookies)) values[name] = entry.value;
    return values;
  }

  /** The expiry recorded for `name`, in epoch milliseconds, if the cookie carried one. */
  expiresAt(name: string): number | undefined {
    return this.cookies[name]?.expires;
  }

  /**
   * Merge cookies the bypass web view produced, or ones a response set. An empty value is
   * how the server clears a cookie.
   */
  record(cookies: ReadonlyArray<Readonly<Cookie>> | undefined): void {
    if (cookies === undefined) return;
    let changed = false;

    for (const cookie of cookies) {
      if (typeof cookie?.name !== "string" || cookie.name === "") continue;
      if (typeof cookie.value !== "string") continue;

      const expires = cookie.expires instanceof Date ? cookie.expires.getTime() : undefined;
      // An empty value or a date already in the past is how a server clears a cookie.
      const clears = cookie.value === "" || (expires !== undefined && expires <= Date.now());
      if (clears) {
        if (this.cookies[cookie.name] !== undefined) {
          delete this.cookies[cookie.name];
          changed = true;
        }
        continue;
      }

      const previous = this.cookies[cookie.name];
      if (previous !== undefined && previous.value === cookie.value && previous.expires === expires) {
        continue;
      }
      this.cookies[cookie.name] =
        expires === undefined ? { value: cookie.value } : { value: cookie.value, expires };
      changed = true;
    }

    if (changed) this.save();
  }

  /** Capture Set-Cookie headers, so a clearance the site rotates mid-session keeps working. */
  capture(response: Pick<Response, "cookies"> | undefined): void {
    this.record(response?.cookies);
  }

  /**
   * Merge the jar into a request. `names` limits the merge to specific cookies (the MadaraDex
   * image CDN only accepts its own grant, not the site session).
   */
  attach(request: Request, names?: ReadonlyArray<string>): void {
    const merged: Record<string, string> = { ...(request.cookies ?? {}) };
    const held = this.values();
    for (const name of names ?? Object.keys(held)) {
      const value = held[name];
      if (value !== undefined) merged[name] = value;
    }
    request.cookies = merged;
  }

  clear(): void {
    this.cookies = {};
    this.save();
  }

  private save(): void {
    const state: JarState = { version: JAR_VERSION, cookies: this.cookies };
    Application.setState(state, this.stateKey);
  }
}
