// CONTRACT STUB. Slice: foundation.
// Everything a person types passes through one of these before it is stored.

/** A person's name: trimmed, inner spaces collapsed, control characters removed. Null when empty or longer than NAME_MAX. */
export function cleanName(_input: string | undefined): string | null {
  throw new Error("not built yet: foundation slice");
}

/** An event title or a city: same cleaning as a name, at most TITLE_MAX. */
export function cleanTitle(_input: string | undefined): string | null {
  throw new Error("not built yet: foundation slice");
}

/** The supporter's sentence: trimmed, single spaces, no control characters. Null when empty or longer than NOTE_MAX. */
export function cleanNote(_input: string | undefined): string | null {
  throw new Error("not built yet: foundation slice");
}

/**
 * A link a person may show. Returns the normalized URL, or null.
 * Accepted: https only, and a host that is one of ALLOWED_LINK_HOSTS or a subdomain of one ("www.instagram.com").
 * "instagram.com/ana" is accepted and becomes "https://instagram.com/ana".
 * Null for everything else: another scheme (http, javascript, data), another host ("instagram.com.evil.io",
 * "evilinstagram.com"), credentials in the URL, a port, anything longer than LINK_MAX, an empty input.
 */
export function cleanLink(_input: string | undefined): string | null {
  throw new Error("not built yet: foundation slice");
}
