// Random ids, slugs and secrets. Web Crypto only: it exists in Workers and in Node 20.

/** The alphabet of every id: a-z and 2-7 (32 characters, 5 bits each). */
export const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";

function randomChars(count: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(count));
  let out = "";
  // 256 is a multiple of 32, so the low 5 bits of a random byte pick a character without bias.
  for (const byte of bytes) out += ID_ALPHABET[byte & 31];
  return out;
}

/** Bytes as base64url without padding: only A-Z a-z 0-9 - _. */
export function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A random id: 12 characters from a-z and 2-7 (60 bits), from crypto.getRandomValues. */
export function newId(): string {
  return randomChars(12);
}

/**
 * A public slug made from a name: lower case ASCII letters and digits joined by "-",
 * at most 24 characters, then "-" and 4 random characters ("ana-souza-k7qm").
 * A name with no usable character gives "person-k7qm".
 */
export function newSlug(name: string): string {
  const base = String(name ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}/gu, "") // "joão" becomes "joao"
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/, "");
  return `${base || "person"}-${randomChars(4)}`;
}

/** The secret a cookie holds: 32 random bytes as base64url. */
export function newSecret(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** SHA-256 of a text, as lower case hex. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  let hex = "";
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, "0");
  return hex;
}
