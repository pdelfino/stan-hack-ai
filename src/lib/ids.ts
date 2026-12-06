// CONTRACT STUB. Slice: foundation.

/** A random id: 12 characters from a-z and 2-7 (60 bits), from crypto.getRandomValues. */
export function newId(): string {
  throw new Error("not built yet: foundation slice");
}

/**
 * A public slug made from a name: lower case ASCII letters and digits joined by "-",
 * at most 24 characters, then "-" and 4 random characters ("ana-souza-k7qm").
 * A name with no usable character gives "person-k7qm".
 */
export function newSlug(_name: string): string {
  throw new Error("not built yet: foundation slice");
}

/** The secret a cookie holds: 32 random bytes as base64url. */
export function newSecret(): string {
  throw new Error("not built yet: foundation slice");
}

/** SHA-256 of a text, as lower case hex. */
export function sha256Hex(_text: string): Promise<string> {
  throw new Error("not built yet: foundation slice");
}
