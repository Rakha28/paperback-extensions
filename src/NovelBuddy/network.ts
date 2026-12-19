// NOTE: must stay the first import so `atob` exists before cheerio/entities evaluates.
import "./polyfills";
import { PaperbackInterceptor } from "@paperback/types";
import type { Request, Response } from "@paperback/types";
import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { API_DOMAIN, DOMAIN } from "./models";

/** Adds the site referer/user-agent and asks the API for JSON. */
export class NovelBuddyInterceptor extends PaperbackInterceptor {
    override async interceptRequest(request: Request): Promise<Request> {
        request.headers = {
            "user-agent": await Application.getDefaultUserAgent(),
            referer: `${DOMAIN}/`,
            accept: request.url.startsWith(`${API_DOMAIN}/`)
                ? "application/json"
                : "text/html,application/xhtml+xml",
            ...(request.headers ?? {}),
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

/** Perform a GET and return the response body as text, rejecting non-2xx responses. */
export async function requestText(url: string): Promise<string> {
    const [response, data] = await Application.scheduleRequest({ url, method: "GET" });
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`NovelBuddy request failed with HTTP ${response.status}: ${url}`);
    }
    return Application.arrayBufferToUTF8String(data);
}

/** Perform a GET and parse the response as JSON. */
export async function requestJson<T>(url: string): Promise<T> {
    const text = await requestText(url);
    try {
        return JSON.parse(text) as T;
    } catch {
        throw new Error(`NovelBuddy returned invalid JSON from ${url}`);
    }
}

/** Perform a GET and parse the response as HTML. */
export async function requestHtml(url: string): Promise<CheerioAPI> {
    return cheerio.load(await requestText(url));
}

type QueryValue = string | number | undefined;
type QueryParams = Record<string, QueryValue>;

function queryString(params: QueryParams): string {
    return Object.keys(params)
        .filter((key) => params[key] !== undefined && params[key] !== "")
        .map((key) => `${encodeURIComponent(key)}=${encodeURIComponent(String(params[key]))}`)
        .join("&");
}

function withQuery(path: string, params: QueryParams): string {
    const query = queryString(params);
    return `${API_DOMAIN}${path}${query === "" ? "" : `?${query}`}`;
}

export type NovelBuddySearchParams = {
    q?: string;
    genres?: string;
    exclude?: string;
    status?: string;
    type?: string;
    author?: string;
    min_ch?: number;
    max_ch?: number;
    page?: number;
    limit?: number;
    sort?: string;
    window?: string;
};

/** Build `/titles/search` from the subset of site parameters the extension supports. */
export function searchUrl(params: NovelBuddySearchParams): string {
    return withQuery("/titles/search", params);
}

/** Trending titles: no `window` is the site default (today); `week` asks for the weekly list. */
export function trendingTitlesUrl(window: "today" | "week"): string {
    return window === "week"
        ? withQuery("/trending/titles", { window: "week" })
        : withQuery("/trending/titles", {});
}

export function trendingChaptersUrl(): string {
    return withQuery("/trending/chapters", {});
}

export function genresUrl(): string {
    return withQuery("/genres", {});
}

/** One title's full chapter index. The id is the short id at the start of its URL slug. */
export function chaptersUrl(titleId: string): string {
    return `${API_DOMAIN}/titles/${encodeURIComponent(titleId)}/chapters`;
}

/** Strip a host, leading slash, query or trailing slash from a site path. */
export function normalizeMangaPath(value: string): string {
    return value
        .trim()
        .replace(/^https?:\/\/[^/]+/i, "")
        .replace(/[?#].*$/, "")
        .replace(/^\/+|\/+$/g, "");
}

/** Extract the short title id used by the chapter API (e.g. WAY3xDyr from titles/WAY3xDyr-...). */
export function titleIdFromMangaPath(value: string): string | undefined {
    const path = normalizeMangaPath(value);
    const match = /(?:^|\/)titles\/([A-Za-z0-9]+)(?:-|$)/.exec(path);
    return match?.[1];
}

/** Detail page URL for a mangaId such as `titles/WAY3xDyr-lord-of-the-mysteries`. */
export function titlePageUrl(mangaId: string): string {
    const segments = normalizeMangaPath(mangaId).split("/").filter((part) => part !== "");
    return `${DOMAIN}/${segments.map((part) => encodeURIComponent(part)).join("/")}`;
}

/** Resolve an absolute or site-relative URL (chapter links are `/titles/...`). */
export function absoluteSiteUrl(value: string): string {
    const trimmed = value.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `${DOMAIN}/${normalizeMangaPath(trimmed)}`;
}
