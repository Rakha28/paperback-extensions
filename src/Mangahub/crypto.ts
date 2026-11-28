/**
 * AES-GCM + base64url helpers for the Mangahub "enc:v1" chapter pages.
 *
 * 0.8 used base64UrlToBytes/bytesToUtf8 plus @noble/ciphers gcm()
 * (docs/legacy/Mangahub.legacy.js decryptPages). Payload layout is:
 *   enc:v1:<keyId>:<iv>:<authTag>:<ciphertext>
 * where every part after "enc:v1" is base64url.
 */

import { gcm } from "@noble/ciphers/aes";
import type { MangahubCryptoResponse } from "./models";

export interface EncryptedPagesParts {
  keyId: string;
  iv: string;
  authTag: string;
  ciphertext: string;
}

/** Decode a base64url string (0.8 base64UrlToBytes, kept byte-for-byte). */
export function base64UrlToBytes(value: string): Uint8Array {
  let base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4 !== 0) {
    base64 += "=";
  }
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let buffer = 0;
  let bits = 0;
  const output: number[] = [];
  for (let index = 0; index < base64.length; index += 1) {
    const character = base64[index];
    if (!character || character === "=") break;
    const val = chars.indexOf(character);
    if (val === -1) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output.push((buffer >> bits) & 255);
    }
  }
  return new Uint8Array(output);
}

/** UTF-8 decode (0.8 bytesToUtf8, kept for identical plaintext handling). */
export function bytesToUtf8(bytes: Uint8Array): string {
  let encoded = "";
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    if (byte !== undefined) {
      encoded += "%" + ("00" + byte.toString(16)).slice(-2);
    }
  }
  return decodeURIComponent(encoded);
}

/** Split "enc:v1:<keyId>:<iv>:<authTag>:<ciphertext>" into its parts. */
export function parseEncryptedPages(payload: string): EncryptedPagesParts {
  const parts = payload.split(":");
  const keyId = parts[2];
  const iv = parts[3];
  const authTag = parts[4];
  const ciphertext = parts[5];
  if (!keyId || !iv || !authTag || !ciphertext) {
    throw new Error(`Malformed encrypted pages payload: ${payload}`);
  }
  return { keyId, iv, authTag, ciphertext };
}

/** Resolve the AES key for keyId from the /api/chapter-crypto response (0.8 logic). */
export function resolveCryptoKey(keyId: string, crypto: MangahubCryptoResponse): string {
  const keyData =
    crypto.keys?.[keyId] ??
    (crypto.key && (!crypto.keyId || crypto.keyId === keyId) ? crypto.key : undefined);
  if (!keyData) {
    throw new Error(`Decryption key not found for keyId: ${keyId}`);
  }
  return keyData;
}

/**
 * Decrypt an enc:v1 chapter pages payload into its plaintext JSON string.
 * AES-GCM ciphertext||authTag is what @noble/ciphers expects.
 */
export function decryptEncryptedPages(payload: string, crypto: MangahubCryptoResponse): string {
  const parts = parseEncryptedPages(payload);
  const keyData = resolveCryptoKey(parts.keyId, crypto);
  const keyBytes = base64UrlToBytes(keyData);
  const ivBytes = base64UrlToBytes(parts.iv);
  const authTagBytes = base64UrlToBytes(parts.authTag);
  const cipherBytes = base64UrlToBytes(parts.ciphertext);

  const combined = new Uint8Array(cipherBytes.length + authTagBytes.length);
  combined.set(cipherBytes, 0);
  combined.set(authTagBytes, cipherBytes.length);

  let decryptedBytes: Uint8Array;
  try {
    decryptedBytes = gcm(keyBytes, ivBytes).decrypt(combined);
  } catch (error) {
    throw new Error(
      `Failed to decrypt chapter pages (keyId: ${parts.keyId}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return bytesToUtf8(decryptedBytes);
}
