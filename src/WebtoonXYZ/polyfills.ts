/**
 * Installs a global `atob` before cheerio's HTML parser is evaluated.
 *
 * NOTE: cheerio pulls in entities, whose decode-trie is decoded from base64 at module load time
 * via `typeof atob === "function" ? atob(...) : typeof Buffer.from === "function" ? ... : new Buffer(...)`.
 * The Paperback 0.9 JS runtime (and the repo verification VM) does not guarantee atob or Buffer, so
 * the Buffer probe throws a ReferenceError during bundle evaluation. Providing atob avoids that.
 *
 * Imported for its side effect as the first import of every module that loads cheerio.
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
