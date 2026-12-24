/**
 * Installs a global `atob` before cheerio is imported.
 *
 * cheerio's parser pulls in `entities`, which decodes its HTML entity tables from base64 at
 * module-evaluation time and falls back to probing `Buffer` when no `atob` exists. Neither
 * helper is guaranteed in the Paperback JS runtime, and the probe throws a ReferenceError
 * while the bundle is evaluated. Providing `atob` avoids that without relying on Node globals.
 *
 * Imported for its side effect as the first import of network.ts (the module that loads
 * cheerio), mirroring the workaround MadaraDex and McReader use.
 */
const globalScope = globalThis as unknown as Record<string, unknown>;

if (typeof globalScope["atob"] !== "function") {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

  globalScope["atob"] = (input: string): string => {
    let output = "";
    let buffer = 0;
    let bits = 0;
    for (const character of input) {
      if (character === "=") break;
      const value = alphabet.indexOf(character);
      if (value === -1) continue;
      buffer = ((buffer << 6) | value) & 0xff_ffff;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        output += String.fromCharCode((buffer >> bits) & 0xff);
      }
    }
    return output;
  };
}

export {};
