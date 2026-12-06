// Everything a person types passes through one of these before it is stored.
import { ALLOWED_LINK_HOSTS, LINK_MAX, NAME_MAX, NOTE_MAX, TITLE_MAX } from "../config";

/**
 * Characters that hide or reorder text, or draw nothing: direction marks and overrides, the zero width space and
 * joiner, the word joiner, the byte order mark, the soft hyphen, the Mongolian vowel separator, the Hangul fillers,
 * the blank Braille pattern and the tag characters. A name made only of these would look blank.
 */
const INVISIBLE =
  /[­؜ᅟᅠ᠎​‎‏‪-‮⁠⁦-⁩⠀ㅤ﻿ﾠ\u{E0000}-\u{E007F}]|‍/gu;

/** One line of text: every run of spaces, tabs and line breaks becomes one space. Null when empty or longer than max. */
function cleanText(input: string | undefined, max: number): string | null {
  if (typeof input !== "string") return null;
  const text = input
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .replace(/[\p{Cc}\p{Cs}]/gu, "") // control characters, and half of a broken emoji
    .replace(INVISIBLE, "")
    .replace(/ {2,}/g, " ")
    .trim();
  if (text === "" || text.length > max) return null;
  return text;
}

/** A person's name: trimmed, inner spaces collapsed, control characters removed. Null when empty or longer than NAME_MAX. */
export function cleanName(input: string | undefined): string | null {
  return cleanText(input, NAME_MAX);
}

/** An event title or a city: same cleaning as a name, at most TITLE_MAX. */
export function cleanTitle(input: string | undefined): string | null {
  return cleanText(input, TITLE_MAX);
}

/** The supporter's sentence: trimmed, single spaces, no control characters. Null when empty or longer than NOTE_MAX. */
export function cleanNote(input: string | undefined): string | null {
  return cleanText(input, NOTE_MAX);
}

/**
 * A link a person may show. Returns the normalized URL, or null.
 * Accepted: https only, and a host that is one of ALLOWED_LINK_HOSTS or a subdomain of one ("www.instagram.com").
 * "instagram.com/ana" is accepted and becomes "https://instagram.com/ana".
 * Null for everything else: another scheme (http, javascript, data), another host ("instagram.com.evil.io",
 * "evilinstagram.com"), credentials in the URL, a port, anything longer than LINK_MAX, an empty input.
 * Also null: a space, a control character or a backslash anywhere in the link.
 * The stored link is the origin and the path only: a query ("?q=...") and a fragment ("#top") are dropped.
 * The link check fetches the stored link, and some sites write the query back into the page (a search box,
 * a canonical link, a sign-in link), so a query could make another person's page seem to link to us.
 * Every allowed site puts a profile in the path, so an honest link loses nothing.
 * options.keepQuery keeps the query and the fragment, and changes nothing else. Only for the link "for people I met"
 * (met_link): it is often a store link with a discount code in its query, and it is never checked for a link back.
 */
export function cleanLink(input: string | undefined, options: { keepQuery?: boolean } = {}): string | null {
  if (typeof input !== "string") return null;
  const text = input.trim();
  if (text === "" || text.length > LINK_MAX) return null;
  // A browser drops or rewrites these without saying so. No honest link has them.
  if (/[\s\\\p{Cc}]/u.test(text)) return null;

  // "instagram.com/ana" has no scheme. Anything that names one must name https (checked below, after parsing).
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text);
  let url: URL;
  try {
    url = new URL(hasScheme ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.port !== "") return null;

  // The parser gives the host in lower case. The dot keeps "evilinstagram.com" and "netflix.com" out.
  const host = url.hostname;
  if (!ALLOWED_LINK_HOSTS.some((site) => host === site || host.endsWith(`.${site}`))) return null;

  // No query and no fragment: see above. Setting them empty also drops a bare "?" or "#".
  if (options.keepQuery !== true) {
    url.search = "";
    url.hash = "";
  }

  // What is stored is the parser's own spelling of the link, so a browser reads it the same way.
  const link = url.href;
  return link.length > LINK_MAX ? null : link;
}
