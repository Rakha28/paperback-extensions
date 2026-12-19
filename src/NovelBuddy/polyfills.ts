/**
 * Installs a global `atob` before cheerio is imported.
 *
 * NOTE: cheerio's HTML parser pulls in `entities`, which decodes its entity tables from base64 at
 * module load time and probes `Buffer` as a fallback when no `atob` exists. Neither helper is
 * guaranteed in the Paperback 0.9 JS runtime (or in a bare VM context), and the probe throws a
 * ReferenceError during bundle evaluation. Providing `atob` avoids that without needing Node globals.
 *
 * Imported for its side effect as the first import of network.ts (the module that loads cheerio).
 */
const globalScope = globalThis as unknown as Record<string, unknown>;

if (typeof globalScope["atob"] !== "function") {
    globalScope["atob"] = (input: string): string => {
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let output = "";
        let buffer = 0;
        let bits = 0;
        for (const char of input) {
            if (char === "=") break;
            const value = alphabet.indexOf(char);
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
