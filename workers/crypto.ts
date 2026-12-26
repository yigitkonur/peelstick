import { createHash, createHmac } from "node:crypto";

export function base64url(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of view) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const randomToken = (bytes = 16) => base64url(crypto.getRandomValues(new Uint8Array(bytes)));

// Crockford's alphabet: no I, L, O, U, so a key read out over the phone survives.
const READABLE = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function readable(length: number): string {
  let out = "";
  for (const b of crypto.getRandomValues(new Uint8Array(length))) out += READABLE[b & 31];
  return out;
}

/** 24 characters, 120 bits, in groups of four. */
export const newOwnerKey = () => readable(24).replace(/(.{4})(?=.)/g, "$1-");

/** What people type back: lower case, spaces, O for 0, I or L for 1. */
export function normalizeKey(text: string): string {
  return text.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
}

// Synchronous on purpose. A shop checks a price or a session and then writes; with an
// await in between, another request could change the shop after the check.
export const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");
export const sign = (secret: string, message: string) => createHmac("sha256", secret).update(message).digest("base64url");

/** Compares in constant time. */
export function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
