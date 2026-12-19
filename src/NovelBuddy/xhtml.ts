// NOTE: must stay the first import so `atob` exists before cheerio/entities evaluates.
import "./polyfills";
import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { DOMAIN } from "./models";

const VOID_TAGS = new Set(["br", "hr", "img"]);
const KEEP_TAGS = new Set([
    "p", "br", "hr", "em", "i", "strong", "b", "u", "s", "del", "sup", "sub",
    "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "img", "a",
    "span", "div", "pre", "code", "table", "thead", "tbody", "tr", "td", "th", "center",
]);
const STYLE_PROPERTIES = new Set(["text-align", "font-style", "font-weight", "text-decoration"]);
const XML_ILLEGAL_CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function cleanText(value: string): string {
    return value.replace(XML_ILLEGAL_CONTROLS, "");
}

function escapeText(value: string): string {
    return cleanText(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttribute(value: string): string {
    return escapeText(value).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Browsers tolerate whitespace/controls inside a scheme name; reject those obfuscated links. */
function hasDangerousScheme(value: string): boolean {
    const compact = value.replace(/[\s\u0000-\u001F]+/g, "").toLowerCase();
    return compact.startsWith("javascript:") || compact.startsWith("vbscript:") || compact.startsWith("data:text/html");
}

function safeHref(value: string | undefined): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = cleanText(value).trim();
    if (trimmed === "" || hasDangerousScheme(trimmed)) return undefined;
    return trimmed;
}

function safeImageSource(value: string | undefined): string | undefined {
    if (typeof value !== "string") return undefined;
    const trimmed = cleanText(value).trim();
    if (trimmed === "") return undefined;
    const compact = trimmed.replace(/[\s\u0000-\u001F]+/g, "").toLowerCase();
    if (compact.startsWith("data:")) {
        return compact.startsWith("data:image/") ? trimmed : undefined;
    }
    if (compact.startsWith("javascript:") || compact.startsWith("vbscript:")) return undefined;
    if (/^https?:\/\//i.test(trimmed) || /^\/\//.test(trimmed)) return trimmed;
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return undefined;
    // Relative image paths are rare but legal; make them absolute for the reader.
    return `${DOMAIN}/${trimmed.replace(/^\/+/, "")}`;
}

/** Keep only harmless typography declarations from a style attribute. */
function safeStyle(value: string | undefined): string | undefined {
    if (typeof value !== "string") return undefined;
    const kept: string[] = [];
    for (const raw of cleanText(value).split(";")) {
        const colon = raw.indexOf(":");
        if (colon <= 0) continue;
        const property = raw.slice(0, colon).trim().toLowerCase();
        const propertyValue = raw.slice(colon + 1).trim();
        if (!STYLE_PROPERTIES.has(property) || propertyValue === "") continue;
        if (/url\s*\(|expression\s*\(|javascript:|@import/i.test(propertyValue)) continue;
        kept.push(`${property}: ${propertyValue}`);
    }
    return kept.length > 0 ? kept.join("; ") : undefined;
}

function render(node: AnyNode): string {
    if (node.type === "text") return escapeText(node.data);
    if (node.type !== "tag") return "";

    const name = node.name.toLowerCase();
    if (name === "script" || name === "style") return "";

    const inner = node.children.map((child) => render(child)).join("");
    if (!KEEP_TAGS.has(name)) return inner;

    const attributes: string[] = [];
    if (name === "img") {
        const src = safeImageSource(node.attribs["src"]);
        if (src !== undefined) attributes.push(`src="${escapeAttribute(src)}"`);
        const alt = node.attribs["alt"];
        if (typeof alt === "string" && alt !== "") attributes.push(`alt="${escapeAttribute(alt)}"`);
    }
    if (name === "a") {
        const href = safeHref(node.attribs["href"]);
        if (href !== undefined) attributes.push(`href="${escapeAttribute(href)}"`);
    }
    const style = safeStyle(node.attribs["style"]);
    if (style !== undefined) attributes.push(`style="${escapeAttribute(style)}"`);

    const renderedAttributes = attributes.length > 0 ? ` ${attributes.join(" ")}` : "";
    if (VOID_TAGS.has(name)) return `<${name}${renderedAttributes}/>`;
    return `<${name}${renderedAttributes}>${inner}</${name}>`;
}

/**
 * Paperback renders a novel chapter with an XML parser, so the fragment must become a complete,
 * well-formed XHTML document: void tags closed, literal entities, no scripts or unknown styling.
 * Cheerio first decodes the site's HTML entities (including &nbsp;) into their text characters.
 */
export function toXhtmlDocument(fragmentHtml: string): string {
    const $ = cheerio.load(fragmentHtml, null, false);
    const body = $.root()
        .contents()
        .toArray()
        .map((node) => render(node))
        .join("");
    return `<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body>${body}</body></html>`;
}
