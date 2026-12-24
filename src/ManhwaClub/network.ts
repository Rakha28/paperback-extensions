// Must stay before cheerio: the bundled HTML parser needs the atob shim in QuickJS.
import "./polyfills";
import {
  CloudflareError,
  PaperbackInterceptor,
  type Request,
  type Response,
} from "@paperback/types";
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { DOMAIN } from "./models";

const HTML_ACCEPT =
  "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";
const IMAGE_ACCEPT = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";
const IMAGE_URL = /\.(?:avif|gif|jpe?g|png|webp)(?:[?#]|$)/i;
// Cloudflare adds its browser-check markup only to refusals, not to normal Madara pages.
const CHALLENGE_BODY =
  /just a moment|challenge-platform|cf-chl|attention required|enable javascript and cookies|recaptcha|window\._cf_chl_opt|checking your browser/i;

function headerValue(headers: Record<string, string>, name: string): string {
  const wanted = name.toLowerCase();
  const key = Object.keys(headers).find((entry) => entry.toLowerCase() === wanted);
  return key === undefined ? "" : (headers[key] ?? "");
}

/** Replace a header without leaving a differently-cased duplicate beside it. */
function setHeader(headers: Record<string, string>, name: string, value: string): void {
  for (const key of Object.keys(headers)) {
    if (key !== name && key.toLowerCase() === name) delete headers[key];
  }
  headers[name] = value;
}

/** Pin the site Referer and a real User-Agent; several Madara CDNs refuse bare requests. */
export class ManhwaClubInterceptor extends PaperbackInterceptor {
  override async interceptRequest(request: Request): Promise<Request> {
    const headers: Record<string, string> = { ...(request.headers ?? {}) };
    setHeader(headers, "referer", `${DOMAIN}/`);
    if (headerValue(headers, "user-agent").trim() === "") {
      setHeader(headers, "user-agent", await Application.getDefaultUserAgent());
    }
    if (headerValue(headers, "accept").trim() === "") {
      setHeader(headers, "accept", IMAGE_URL.test(request.url) ? IMAGE_ACCEPT : HTML_ACCEPT);
    }
    request.headers = headers;
    return request;
  }

  override async interceptResponse(
    request: Request,
    response: Response,
    data: ArrayBuffer,
  ): Promise<ArrayBuffer> {
    // A WAF can send a challenge with a 200 status, so the response header is
    // authoritative. Body markers are consulted only on refusal statuses to avoid
    // mistaking the site's ordinary Cloudflare scripts for an interstitial.
    const mitigated = headerValue(response.headers, "cf-mitigated").trim().toLowerCase();
    const refusal = response.status === 403 || response.status === 429 || response.status === 503;
    const body = refusal ? Application.arrayBufferToUTF8String(data).slice(0, 65536) : "";
    const challenged = mitigated === "challenge" || (refusal && CHALLENGE_BODY.test(body));
    if (challenged) {
      throw new CloudflareError(
        {
          url: `${DOMAIN}/`,
          method: "GET",
          headers: {
            referer: `${DOMAIN}/`,
            "user-agent": await Application.getDefaultUserAgent(),
          },
        },
        `CLOUDFLARE BYPASS ERROR: manhwaclub.net answered ${request.method} ${request.url} with a Cloudflare challenge (HTTP ${response.status}). Open the site to pass the check, then retry.`,
      );
    }
    if (response.status < 200 || response.status >= 300) {
      throw new Error(
        `ManhwaClub request failed with HTTP ${response.status}: ${request.method} ${request.url}`,
      );
    }
    return data;
  }
}

async function requestText(url: string, method: "GET" | "POST", body?: string): Promise<string> {
  const headers:
    | Record<string, string>
    | undefined = method === "POST"
    ? { "content-type": "application/x-www-form-urlencoded; charset=UTF-8" }
    : undefined;
  const [response, data] = await Application.scheduleRequest({
    url,
    method,
    ...(headers === undefined ? {} : { headers }),
    ...(body === undefined ? {} : { body }),
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`ManhwaClub request failed with HTTP ${response.status}: ${method} ${url}`);
  }
  return Application.arrayBufferToUTF8String(data);
}

export async function requestHtml(url: string): Promise<CheerioAPI> {
  return cheerio.load(await requestText(url, "GET"));
}

/** POST an empty form. The site's chapter handler takes no fields and returns an HTML fragment. */
export async function postHtml(url: string, body = ""): Promise<CheerioAPI> {
  return cheerio.load(await requestText(url, "POST", body));
}
