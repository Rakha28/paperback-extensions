// NOTE: must stay the first import so `atob` exists before cheerio/entities evaluates.
import "./polyfills";
import { CloudflareError, PaperbackInterceptor } from "@paperback/types";
import type { Request, Response } from "@paperback/types";
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { DOMAIN } from "./models";

/**
 * Replaces the 0.8 requestManager interceptor: every request carries the site referer and the
 * app's user agent.
 */
export class McReaderInterceptor extends PaperbackInterceptor {
    override async interceptRequest(request: Request): Promise<Request> {
        request.headers = {
            ...(request.headers ?? {}),
            referer: `${DOMAIN}/`,
            "user-agent": await Application.getDefaultUserAgent(),
        };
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
            `CLOUDFLARE BYPASS ERROR: please go to the homepage of McReader and press the cloud icon (HTTP ${response.status} for ${url}).`,
        );
    }

    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Request failed with HTTP ${response.status}: ${url}`);
    }

    const html = Application.arrayBufferToUTF8String(data);
    return cheerio.load(html);
}
