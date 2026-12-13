// NOTE: must stay the first import so `atob` exists before cheerio/entities evaluates.
import "./polyfills";
import {
  CloudflareError,
  PaperbackInterceptor,
  type Request,
  type Response,
} from "@paperback/types";
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { CDN_HOST, DOMAIN, SEARCH_POST_TYPE } from "./models";

const HTML_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
const IMAGE_ACCEPT = "image/avif,image/webp,image/*,*/*;q=0.8";
const JSON_ACCEPT = "application/json, text/javascript, */*; q=0.01";

/** A 403/503 from this site is Cloudflare's edge, not a normal error page. */
export function isCloudflareStatus(status: number): boolean {
  return status === 403 || status === 503;
}

function cloudflareError(detail: string): CloudflareError {
  return new CloudflareError(
    { url: `${DOMAIN}/`, method: "GET" },
    `CLOUDFLARE BYPASS ERROR: manhwatoon.com's edge refused the request (${detail}). Open the site in a browser to pass the check, then retry.`,
  );
}

/**
 * 0.9 interceptor: the site's own Referer plus the app user agent.
 *
 * The image CDN (cdn.manhwatoon.com) answers 403 to a bare request and 200 only when a
 * manhwatoon.com Referer travels with it, so the Referer is set on every request.
 */
export class ManhwaToonInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    const headers: Record<string, string> = { ...(request.headers ?? {}) };
    const isImage = request.url.includes(CDN_HOST);
    setHeader(headers, "referer", `${DOMAIN}/`);
    if (!hasHeader(headers, "user-agent")) {
      setHeader(headers, "user-agent", await Application.getDefaultUserAgent());
    }
    if (!hasHeader(headers, "accept")) {
      setHeader(headers, "accept", isImage ? IMAGE_ACCEPT : HTML_ACCEPT);
    }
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
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const wanted = name.toLowerCase();
  return Object.keys(headers).some(
    (key) => key.toLowerCase() === wanted && (headers[key] ?? "").trim() !== "",
  );
}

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
    throw cloudflareError(`HTTP ${result.response.status} from ${url}`);
  }
  if (result.response.status < 200 || result.response.status >= 300) {
    throw new Error(`ManhwaToon request failed with HTTP ${result.response.status}: ${url}`);
  }
}

/** GET `url` and parse it as HTML. */
export async function requestHtml(url: string): Promise<CheerioAPI> {
  const result = await schedule({ url, method: "GET" });
  assertSuccess(result, url);
  return cheerio.load(result.text);
}

/**
 * POST a form to `url` and parse the answer as HTML.
 *
 * `chapterListUrl` is a plain POST with an empty body (the theme's own script sends nothing),
 * so the body parameter is optional.
 */
export async function postHtml(
  url: string,
  body: string,
  extraHeaders: Record<string, string> = {},
): Promise<CheerioAPI> {
  const result = await schedule({
    url,
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      accept: HTML_ACCEPT,
      ...extraHeaders,
    },
    body,
  });
  assertSuccess(result, url);
  return cheerio.load(result.text);
}

/**
 * POST a form to the site's AJAX endpoint and parse the JSON answer.
 *
 * `body` is already form-encoded; the WordPress AJAX handler needs the XHR headers or it
 * answers with the admin page instead of JSON.
 */
export async function postJson(url: string, body: string): Promise<unknown> {
  const result = await schedule({
    url,
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      accept: JSON_ACCEPT,
      "x-requested-with": "XMLHttpRequest",
      referer: `${DOMAIN}/?s=&post_type=${SEARCH_POST_TYPE}`,
    },
    body,
  });
  assertSuccess(result, url);
  try {
    return JSON.parse(result.text);
  } catch {
    throw new Error(`ManhwaToon: ${url} answered with something that is not JSON.`);
  }
}
