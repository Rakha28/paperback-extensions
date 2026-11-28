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
 * Build the CloudflareError the app turns into a "press the cloud icon" banner.
 *
 * The resolution request points at the site itself; for the CDN case callers pass the
 * chapter page so the bypass web view lands on a page whose own JS can solve Turnstile.
 */
export function cloudflareBypassError(detail: string, resolutionUrl: string = `${DOMAIN}/`): CloudflareError {
  return new CloudflareError(
    { url: resolutionUrl, method: "GET" },
    `CLOUDFLARE BYPASS ERROR: please open the homepage of MadaraDex and press the cloud icon (${detail}).`,
  );
}

/**
 * 0.9 interceptor replacing 0.8's requestManager interceptor: site Referer, the app
 * user agent, an HTML Accept header and - for CDN image requests - the chapter page as
 * Referer (the CDN checks it; keiyoushi's MdxAuthInterceptor does the same).
 */
export class MadaraDexInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    const headers: Record<string, string> = { ...(request.headers ?? {}) };
    if (!hasHeader(headers, "referer")) headers["referer"] = this.refererFor(request.url);
    if (!hasHeader(headers, "user-agent")) headers["user-agent"] = await Application.getDefaultUserAgent();
    if (!hasHeader(headers, "accept")) headers["accept"] = HTML_ACCEPT;
    request.headers = headers;
    return request;
  }

  override async interceptResponse(
    _request: Request,
    _response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    return data;
  }

  private refererFor(url: string): string {
    if (isCdnUrl(url)) {
      const lastChapterUrl = Application.getState(LAST_CHAPTER_URL_STATE_KEY);
      if (typeof lastChapterUrl === "string" && lastChapterUrl.startsWith("http")) return lastChapterUrl;
    }
    return `${DOMAIN}/`;
  }
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const wanted = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === wanted);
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
 * lives in the page's inline `mdxImageProtection` config). The extension cannot solve
 * Turnstile; this probe exists so `getChapterDetails` can throw a CloudflareError that
 * makes the app open its bypass web view on the chapter page. Once the site's own JS ran
 * the check and set the `mdx_ready` cookie, later images are (best effort) allowed.
 */
export async function probeImageAccess(pageUrl: string, chapterPageUrl: string): Promise<ImageProbeResult> {
  try {
    const result = await schedule({
      url: pageUrl,
      method: "GET",
      headers: { referer: chapterPageUrl, accept: IMAGE_ACCEPT },
    });
    return isCloudflareStatus(result.response.status) ? "blocked" : "ok";
  } catch {
    // Unreachable CDN, TLS error, ... must not stop the user from opening metadata.
    return "error";
  }
}

/** Whether the site's image-verification cookie is stored (set by the bypass web view). */
export function hasImageAuthCookie(cookies: ReadonlyArray<Readonly<Cookie>>): boolean {
  return cookies.some((cookie) => cookie.name === IMAGE_AUTH_COOKIE && cookie.value !== "");
}
