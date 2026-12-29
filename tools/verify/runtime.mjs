import vm from "node:vm";
import fs from "node:fs";
import { createHash } from "node:crypto";

// Minimal HTML entity decoder (mirrors what 0.9 Application.decodeHTMLEntities must do
// for the entities these two sites use).
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c" };
export function decodeEntities(value) {
  return String(value ?? "").replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, group) => {
    if (group[0] === "#") {
      const hex = group[1] === "x" || group[1] === "X";
      const code = parseInt(hex ? group.slice(2) : group.slice(1), hex ? 16 : 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return Object.prototype.hasOwnProperty.call(NAMED, group) ? NAMED[group] : match;
  });
}

function toArrayBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  const view = new Uint8Array(data);
  return view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
}

function b64(buffer) {
  return Buffer.from(new Uint8Array(buffer)).toString("base64");
}

export function createRuntime({ handlers = [], userAgent = "PaperBack/0.9 (harness)" } = {}) {
  const state = new Map();
  const encrypted = new Map();
  const interceptors = [];
  const selectorFns = new Map();
  const requests = [];
  let selectorCounter = 0;

  const resolveSelector = (selector) => {
    if (typeof selector === "function") return selector;
    const fn = selectorFns.get(selector);
    if (!fn) throw new Error("Harness: unresolved selector id " + String(selector));
    return fn;
  };

  const Application = {
    isResourceLimited: false,
    filterAdultTitles: false,
    filterMatureTitles: false,
    decodeHTMLEntities: decodeEntities,
    sleep: async () => {},
    registerDiscoverSection() {},
    unregisterDiscoverSection() {},
    registeredDiscoverSections() { return []; },
    invalidateDiscoverSections() {},
    invalidateSearchFilters() {},
    registerSearchFilter() {},
    unregisterSearchFilter() {},
    registeredSearchFilters() { return []; },
    registerInterceptor(id, requestSelector, responseSelector) {
      interceptors.push({ id, requestFn: resolveSelector(requestSelector), responseFn: resolveSelector(responseSelector) });
    },
    unregisterInterceptor(id) {
      const index = interceptors.findIndex((entry) => entry.id === id);
      if (index >= 0) interceptors.splice(index, 1);
    },
    setRedirectHandler() {},
    async getDefaultUserAgent() { return userAgent; },
    async scheduleRequest(request) {
      let req = { ...request, headers: { ...(request.headers ?? {}) }, cookies: { ...(request.cookies ?? {}) } };
      for (const entry of [...interceptors]) {
        req = await entry.requestFn(req);
        req.headers = { ...(req.headers ?? {}) };
        req.cookies = { ...(req.cookies ?? {}) };
      }
      const cookieEntries = Object.entries(req.cookies ?? {});
      if (cookieEntries.length > 0) {
        const serialized = cookieEntries.map(([name, value]) => name + "=" + value).join("; ");
        const existing = req.headers.Cookie ?? req.headers.cookie;
        req.headers.Cookie = existing ? existing + "; " + serialized : serialized;
      }
      // Record the final (intercepted + cookie-serialized) request for assertions.
      requests.push(req);
      const handler = handlers.find((candidate) => candidate.match(req));
      if (!handler) {
        throw new Error("Harness: no fixture route for " + req.method + " " + req.url);
      }
      const body = typeof handler.body === "function" ? await handler.body(req) : (handler.body ?? "");
      const response = {
        // A handler may model a redirect that the app followed by returning the final URL.
        url: typeof handler.url === "function" ? await handler.url(req) : (handler.url ?? req.url),
        status: handler.status ?? 200,
        // Every request gets its own response headers object, as in the app; an interceptor
        // that normalises headers must not mutate the fixture for later requests.
        headers: { ...(handler.headers ?? {}) },
        mimeType: handler.mimeType ?? "text/html",
        cookies: handler.cookies ?? [],
      };
      let data = typeof body === "string" ? Buffer.from(body, "utf8") : body;
      for (const entry of [...interceptors].reverse()) {
        data = await entry.responseFn(req, response, toArrayBuffer(data));
        data = Buffer.from(new Uint8Array(toArrayBuffer(data)));
      }
      handler.hits = (handler.hits ?? 0) + 1;
      return [response, toArrayBuffer(data)];
    },
    arrayBufferToUTF8String(data) { return new TextDecoder("utf-8").decode(new Uint8Array(data)); },
    arrayBufferToASCIIString(data) { return new TextDecoder("latin1").decode(new Uint8Array(data)); },
    arrayBufferToUTF16String(data) { return new TextDecoder("utf-16le").decode(new Uint8Array(data)); },
    base64Encode(value) {
      if (typeof value === "string") {
        const encoded = Buffer.from(value, "utf8").toString("base64");
        return encoded;
      }
      return b64(value);
    },
    base64Decode(value) {
      if (typeof value === "string") {
        try { return Buffer.from(value, "base64").toString("utf8"); } catch { return value; }
      }
      return new TextDecoder("utf-8").decode(new Uint8Array(value));
    },
    crypto_md5Hash(value) {
      return createHash("md5").update(typeof value === "string" ? value : Buffer.from(new Uint8Array(value))).digest("hex");
    },
    getSecureState(key) { return state.get("secure:" + key); },
    setSecureState(value, key) { state.set("secure:" + key, value); },
    getState(key) { return state.get(key); },
    setState(value, key) { state.set(key, value); },
    resetAllState() { state.clear(); },
    async executeInWebView() { return { result: null, storage: { cookies: [] } }; },
    SelectorRegistry: {
      registerSelector(id, obj, key) { selectorFns.set(id, typeof obj[key] === "function" ? obj[key].bind(obj) : obj[key]); },
      unregisterSelector(id) { selectorFns.delete(id); },
      selector(selector) {
        if (typeof selector === "function") return selector;
        const fn = selectorFns.get(selector);
        if (!fn) throw new Error("Harness: unresolved selector id " + String(selector));
        return fn;
      },
    },
    Selector(obj, key) {
      const id = "selector:" + key + ":" + ++selectorCounter;
      selectorFns.set(id, obj[key].bind(obj));
      return id;
    },
  };

  return { Application, state, interceptors, requests, selectorFns, encrypted };
}

export function loadExtension(bundlePath, runtime) {
  const code = fs.readFileSync(bundlePath, "utf8");
  const context = vm.createContext({
    Application: runtime.Application,
    console,
    TextDecoder,
    TextEncoder,
    URL,
    // NOTE: URLSearchParams is intentionally NOT provided - the Paperback app's JS runtime
    // does not define it, and extensions must not depend on browser-only globals.
    setTimeout,
    clearTimeout,
    queueMicrotask,
  });
  new vm.Script(code, { filename: bundlePath }).runInContext(context);
  const namespace = context.source;
  if (!namespace || typeof namespace !== "object") {
    throw new Error("Bundle did not define the 'source' global: " + bundlePath);
  }
  const instances = Object.entries(namespace).filter(([, value]) => value && typeof value === "object" && typeof value.initialise === "function");
  if (instances.length === 0) {
    throw new Error("No extension instance exported from bundle: " + bundlePath);
  }
  return { namespace, name: instances[0][0], extension: instances[0][1] };
}

// --- tiny assertion toolkit -------------------------------------------------
export const results = [];
export function check(name, fn) {
  try {
    const value = fn();
    results.push({ name, ok: true, value });
    console.log("PASS  " + name);
    return value;
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log("FAIL  " + name + "  -> " + (error?.message ?? error));
    return undefined;
  }
}
export async function checkAsync(name, fn) {
  try {
    const value = await fn();
    results.push({ name, ok: true, value });
    console.log("PASS  " + name);
    return value;
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log("FAIL  " + name + "  -> " + (error?.message ?? error));
    return undefined;
  }
}
export function assert(condition, message) {
  if (!condition) throw new Error("Assertion failed: " + message);
}
export function assertEqual(actual, expected, message) {
  if (actual !== expected) throw new Error("Assertion failed: " + message + " (expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual) + ")");
}
export function assertIncludes(haystack, needle, message) {
  if (!String(haystack).includes(needle)) throw new Error("Assertion failed: " + message + " (missing " + JSON.stringify(needle) + " in " + JSON.stringify(String(haystack).slice(0, 300)) + ")");
}
export function summary(label) {
  const failed = results.filter((entry) => !entry.ok);
  console.log("\n" + label + ": " + (results.length - failed.length) + "/" + results.length + " passed" + (failed.length ? ", " + failed.length + " FAILED" : ""));
  if (failed.length) {
    for (const entry of failed) console.log("  FAILED: " + entry.name + " -> " + (entry.error?.stack ?? entry.error));
  }
  return failed.length === 0;
}
