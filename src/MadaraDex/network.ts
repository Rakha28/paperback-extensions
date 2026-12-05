// NOTE: must stay the first import so `atob` exists before cheerio/entities evaluates
// (same runtime limitation McReader documents in its polyfills.ts).
import "./polyfills";
import {
  CloudflareError,
  PaperbackInterceptor,
  type Cookie,
  type Request,
  type Response,
} from "@paperback/types";
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { DOMAIN, IMAGE_AUTH_COOKIE, LAST_CHAPTER_URL_STATE_KEY } from "./models";
import { slugFromTitleUrl } from "./parsers";
import { BypassCookieJar } from "./bypassCookies";

/** Host that serves the (Turnstile-gated) chapter images. */
export const CDN_HOST = "cdn.madaradex.org";

const HTML_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
const IMAGE_ACCEPT = "image/avif,image/webp,image/*,*/*;q=0.8";

/** A 403/503 from this site is a Cloudflare challenge, not a normal error page. */
export function isCloudflareStatus(status: number): boolean {
  return status === 403 || status === 503;
}

/** Whether `url` points at the image CDN (the only host that needs the chapter Referer). */
export function isCdnUrl(url: string): boolean {
  return url.includes(CDN_HOST);
}

/**
 * Build the CloudflareError the app turns into a bypass prompt. 0.9 has no cloud icon;
 * the matching entry point is the "Open MadaraDex to pass the check" settings row.
 *
 * The resolution request points at the site itself; for the CDN case callers pass the
 * chapter page so the bypass web view lands on a page whose own JS can solve Turnstile.
 */
export function cloudflareBypassError(detail: string, resolutionUrl: string = `${DOMAIN}/`): CloudflareError {
  return new CloudflareError(
    { url: resolutionUrl, method: "GET" },
    `CLOUDFLARE BYPASS ERROR: open Settings > Extensions > MadaraDex > "Open MadaraDex to pass the check", tap "Load chapter" on the chapter page, then retry (${detail}).`,
  );
}

/**
 * 0.9 interceptor replacing 0.8's requestManager interceptor: site Referer, the app
 * user agent, an HTML Accept header and - for CDN image requests - the chapter page as
 * Referer (the CDN checks it; keiyoushi's MdxAuthInterceptor does the same).
 */
export class MadaraDexInterceptor extends PaperbackInterceptor {
  /**
   * Bypass session kept by the extension itself (see bypassCookies.ts). The app's image
   * loader may not attach the cookies the bypass produced, and the cookie store can drop
   * them by expiry, so CDN requests get `mdx_ready` set explicitly from here.
   */
  private readonly jar: BypassCookieJar;

  constructor(id: string, jar: BypassCookieJar) {
    super(id);
    this.jar = jar;
  }

  override async interceptRequest(request: Request): Promise<Request> {
    const headers: Record<string, string> = { ...(request.headers ?? {}) };
    // CDN requests must always carry the chapter Referer: the app may send an
    // empty or cross-site value that the image CDN rejects with 403.
    if (isCdnUrl(request.url) || !hasHeader(headers, "referer")) {
      setHeader(headers, "referer", this.refererFor(request.url));
    }
    if (isCdnUrl(request.url)) {
      // Only the image grant applies to the CDN; the site session must not travel there.
      const grant = this.jar.values()[IMAGE_AUTH_COOKIE];
      if (grant !== undefined) {
        const existing = headerValue(headers, "cookie");
        const pair = `${IMAGE_AUTH_COOKIE}=${grant}`;
        setHeader(headers, "cookie", existing ? `${existing}; ${pair}` : pair);
      }
    } else {
      this.jar.attach(request);
    }
    if (!hasHeader(headers, "user-agent")) setHeader(headers, "user-agent", await Application.getDefaultUserAgent());
    if (!hasHeader(headers, "accept")) setHeader(headers, "accept", HTML_ACCEPT);
    request.headers = headers;
    return request;
  }

  override async interceptResponse(
    request: Request,
    response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    // Rotations (a refreshed mdx_ready, a new cf_clearance) arrive as Set-Cookie; keeping
    // them means the next chapter does not need a new bypass.
    this.jar.capture(response);

    // The CDN answers 403 when the Turnstile grant is missing or expired. Surface it
    // as a bypass prompt instead of an image that silently fails to render.
    if (isCdnUrl(request.url) && isCloudflareStatus(response.status)) {
      throw cloudflareBypassError(`HTTP ${response.status} from ${CDN_HOST}`, this.refererFor(request.url));
    }
    return data;
  }

  private refererFor(url: string): string {
    // Both hosts that check the Referer are chapter-scoped: the image CDN, and the
    // site's image-authorization POST (/wp-admin/admin-ajax.php), which is sent from the
    // chapter page by the site's own JS.
    if (isCdnUrl(url) || url.includes("/wp-admin/admin-ajax.php")) {
      const lastChapterUrl = Application.getState(LAST_CHAPTER_URL_STATE_KEY);
      if (typeof lastChapterUrl === "string" && lastChapterUrl.startsWith("http")) return lastChapterUrl;
    }
    return `${DOMAIN}/`;
  }
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const wanted = name.toLowerCase();
  // An empty value is as good as missing: the app can pass "" and expect us to fill it.
  return Object.keys(headers).some((key) => key.toLowerCase() === wanted && (headers[key] ?? "").trim() !== "");
}

function headerValue(headers: Record<string, string>, name: string): string {
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === wanted) return headers[key] ?? "";
  }
  return "";
}

// Replace every case variant of `name` (the app may send `Referer: ""`), then set it.
function setHeader(headers: Record<string, string>, name: string, value: string): void {
  for (const key of Object.keys(headers)) {
    if (key !== name && key.toLowerCase() === name) delete headers[key];
  }
  headers[name] = value;
}

type ScheduledResult = {
  response: Response;
  text: string;
};

async function schedule(request: Request): Promise<ScheduledResult> {
  const [response, data] = await Application.scheduleRequest(request);
  return { response, text: Application.arrayBufferToUTF8String(data) };
}

function assertSuccess(result: ScheduledResult, url: string): void {
  if (isCloudflareStatus(result.response.status)) {
    throw cloudflareBypassError(`HTTP ${result.response.status} from ${url}`);
  }
  if (result.response.status < 200 || result.response.status >= 300) {
    throw new Error(`MadaraDex request failed with HTTP ${result.response.status}: ${url}`);
  }
}

/** GET `url` and parse it as HTML; 403/503 become a CloudflareError, other non-2xx a plain Error. */
export async function requestHtml(url: string): Promise<CheerioAPI> {
  const result = await schedule({ url, method: "GET" });
  assertSuccess(result, url);
  return cheerio.load(result.text);
}

/**
 * GET `url` as HTML, returning undefined for a 404.
 *
 * Used by the chapter-list AJAX pagination: past the last page the site returns HTTP 404
 * (keiyoushi relies on the same signal), which is "no more chapters", not an error.
 */
export async function requestHtmlOrUndefined(url: string): Promise<CheerioAPI | undefined> {
  const result = await schedule({ url, method: "GET" });
  if (result.response.status === 404) return undefined;
  assertSuccess(result, url);
  return cheerio.load(result.text);
}

/** A parsed page plus the raw response (whose `url` is the final URL after redirects). */
export type HtmlDocument = {
  $: CheerioAPI;
  response: Response;
};

/** GET `url` and return both the parsed document and the response that carried it. */
export async function requestHtmlDocument(url: string): Promise<HtmlDocument> {
  const result = await schedule({ url, method: "GET" });
  assertSuccess(result, url);
  return { $: cheerio.load(result.text), response: result.response };
}

/**
 * Slug of the title page a legacy `/?p=<id>` request landed on.
 *
 * The 0.9 `Response` carries the final URL after the site's 301, so that is used
 * first. Older app builds may report the requested URL instead, so the document head
 * is inspected next (canonical link, og:url) and finally the page's own title links.
 */
export function slugFromResolvedPage(document: HtmlDocument): string {
  const fromResponseUrl = slugFromTitleUrl(document.response.url);
  if (fromResponseUrl) return fromResponseUrl;

  for (const selector of ['link[rel="canonical"]', 'meta[property="og:url"]']) {
    const element = document.$(selector).first();
    const value = selector.startsWith("link") ? element.attr("href") : element.attr("content");
    const slug = slugFromTitleUrl(value ?? "");
    if (slug) return slug;
  }

  // Last resort: the first real /title/<slug>/ permalink in the markup (breadcrumbs,
  // "back to series" links, ...). The ?p= shortlink itself never matches this pattern.
  for (const element of document.$('a[href*="/title/"]').toArray()) {
    const slug = slugFromTitleUrl(document.$(element).attr("href") ?? "");
    if (slug) return slug;
  }
  return "";
}

/** How the image CDN answered an unauthenticated/authenticated image request. */
export type ImageProbeResult = "ok" | "blocked" | "error";

/**
 * Try to fetch one chapter image and report whether the CDN blocked it.
 *
 * NOTE: the CDN is guarded by the site's Turnstile image-protection plugin (Turnstile key
 * lives in the page's inline `mdxImageProtection` config). `getChapterDetails` uses this
 * probe twice: first to detect that the chapter needs the check, and again after
 * imageAuth.ts ran the site's own authorization flow in a web view. A still-blocked probe
 * after that becomes a CloudflareError, so the user can always fall back to the settings
 * bypass row.
 */
export async function probeImageAccess(pageUrl: string, chapterPageUrl: string): Promise<ImageProbeResult> {
  try {
    const result = await schedule({
      url: pageUrl,
      method: "GET",
      headers: { referer: chapterPageUrl, accept: IMAGE_ACCEPT },
    });
    return isCloudflareStatus(result.response.status) ? "blocked" : "ok";
  } catch (error) {
    // The interceptor turns a CDN 403 into a CloudflareError before the response
    // reaches this probe, so treat that as "blocked" too.
    if (error instanceof CloudflareError) return "blocked";
    // Unreachable CDN, TLS error, ... must not stop the user from opening metadata.
    return "error";
  }
}

/** Whether the site's image-verification cookie is stored (set by imageAuth.ts or the bypass row). */
export function hasImageAuthCookie(cookies: ReadonlyArray<Readonly<Cookie>>): boolean {
  return cookies.some((cookie) => cookie.name === IMAGE_AUTH_COOKIE && cookie.value !== "");
}
