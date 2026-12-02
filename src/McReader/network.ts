// NOTE: must stay the first import so `atob` exists before cheerio/entities evaluates.
import "./polyfills";
import { CloudflareError, PaperbackInterceptor } from "@paperback/types";
import type { Request, Response } from "@paperback/types";
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { BROWSE_DATA_URL, DOMAIN, type McReaderBrowseData } from "./models";
import { BypassCookieJar } from "./bypassCookies";

/**
 * Replaces the 0.8 requestManager interceptor: every request carries the site referer and the
 * app's user agent.
 */
export class McReaderInterceptor extends PaperbackInterceptor {
    private readonly jar: BypassCookieJar;

    constructor(id: string, jar: BypassCookieJar) {
        super(id);
        this.jar = jar;
    }

    override async interceptRequest(request: Request): Promise<Request> {
        request.headers = {
            ...(request.headers ?? {}),
            referer: `${DOMAIN}/`,
            "user-agent": await Application.getDefaultUserAgent(),
        };
        // Merge the bypass jar so a clearance the app's cookie store dropped still applies.
        this.jar.attach(request);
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

/**
 * Perform a GET and parse the response body as HTML.
 *
 * Throws {@link CloudflareError} for the 403/503 challenge responses 0.8 treated as a bypass error,
 * and a descriptive Error for any other non-2xx status so parsing never fails on an error page.
 */
export async function requestHtml(url: string): Promise<CheerioAPI> {
    const [response, data] = await Application.scheduleRequest({ url, method: "GET" });

    if (response.status === 403 || response.status === 503) {
        throw new CloudflareError(
            { url: DOMAIN, method: "GET" },
            `CLOUDFLARE BYPASS ERROR: open Settings > Extensions > McReader > "Open McReader to pass the check" and try again (HTTP ${response.status} for ${url}).`,
        );
    }

    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Request failed with HTTP ${response.status}: ${url}`);
    }

    const html = Application.arrayBufferToUTF8String(data);
    return cheerio.load(html);
}

/** Load an HTML fragment (the JSON browse endpoint returns its grid as a string). */
export function loadHtml(html: string): CheerioAPI {
    return cheerio.load(html);
}

/** Perform a GET and parse the response body as JSON. */
export async function requestJson<T>(url: string): Promise<T> {
    const [response, data] = await Application.scheduleRequest({
        url,
        method: "GET",
        headers: { Accept: "application/json" },
    });

    if (response.status === 403 || response.status === 503) {
        throw new CloudflareError(
            { url: DOMAIN, method: "GET" },
            `CLOUDFLARE BYPASS ERROR: open Settings > Extensions > McReader > "Open McReader to pass the check" and try again (HTTP ${response.status} for ${url}).`,
        );
    }

    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Request failed with HTTP ${response.status}: ${url}`);
    }

    const text = Application.arrayBufferToUTF8String(data);
    try {
        return JSON.parse(text) as T;
    } catch {
        throw new Error(`Failed to parse JSON from ${url}`);
    }
}

/** Fetch one `/browse-comics/data/` page with the given query parameters. */
export async function requestBrowseData(
    params: Record<string, string | number | undefined>,
): Promise<McReaderBrowseData> {
    const query = Object.keys(params)
        .filter((key) => params[key] !== undefined && params[key] !== "")
        .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(params[key]))}`)
        .join("&");
    return requestJson<McReaderBrowseData>(`${BROWSE_DATA_URL}?${query}`);
}
