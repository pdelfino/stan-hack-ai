// Everything a person types passes through one of these before it is stored.
import { ALLOWED_LINK_HOSTS, LINK_MAX, NAME_MAX, NOTE_MAX, TITLE_MAX } from "../config";

/**
 * Characters that hide or reorder text, removed from every line of text: direction marks and overrides, the zero
 * width space, the word joiner, the byte order mark.
 */
const INVISIBLE = /[\u{61C}\u{200B}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2060}\u{2066}-\u{2069}\u{FEFF}]/gu;

// In a name only, every character that draws nothing goes, so a name cannot look blank. Titles and sentences keep
// them: there they join emoji (a woman and a laptop) and spell flags. Two steps, both linear in the length.

/**
 * Step one: every default ignorable code point (the Hangul fillers, the variation selectors, the combining grapheme
 * joiner, the invisible operators, the soft hyphen...), every format character, the blank Braille pattern, the musical
 * null notehead (U+1D159) and the Khitan small script filler (U+16FE4).
 * Left for step two, which looks at their neighbours: the zero width non-joiner and joiner, U+FE0F, the tag characters.
 */
const NAME_BLANK =
  /(?!\u{200C}|\u{200D}|\u{FE0F}|[\u{E0020}-\u{E007F}])[\p{Default_Ignorable_Code_Point}\p{Cf}\u{2800}\u{1D159}\u{16FE4}]/gu;

/**
 * Step two keeps these whole, as groups 1 to 4, and drops every other character of step two's set:
 *   1. a flag: U+1F3F4, 2 to 7 tag digits or small tag letters, the cancel tag (the flag of Scotland);
 *   2. a keycap: a digit, # or *, U+FE0F, U+20E3;
 *   3. emoji joined by U+200D, each one with an optional U+FE0F or skin tone (a woman and a laptop, a red heart);
 *   4. U+200C between two letters, where Persian and other scripts need it to show a word right.
 */
const NAME_JOINERS =
  /(\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{2,7}\u{E007F})|([0-9#*]\u{FE0F}\u{20E3})|(\p{Extended_Pictographic}(?:\u{FE0F}|[\u{1F3FB}-\u{1F3FF}])?(?:\u{200D}\p{Extended_Pictographic}(?:\u{FE0F}|[\u{1F3FB}-\u{1F3FF}])?)*)|((?<=[\p{L}\p{M}])\u{200C}(?=\p{L}))|\u{200C}|\u{200D}|\u{FE0F}|[\u{E0020}-\u{E007F}]/gu;

/** The name's own step: drops what draws nothing and keeps the emoji sequences and the joins between letters. */
function dropBlank(text: string): string {
  return text
    .replace(NAME_BLANK, "")
    .replace(
      NAME_JOINERS,
      (_all, flag?: string, keycap?: string, emoji?: string, between?: string) => flag ?? keycap ?? emoji ?? between ?? "",
    );
}

/**
 * One line of text: every run of spaces, tabs and line breaks becomes one space. Null when empty or longer than max.
 * extra is one more removal, run with the others, before the spaces are collapsed and the ends trimmed.
 */
function cleanText(input: string | undefined, max: number, extra: (text: string) => string = (text) => text): string | null {
  if (typeof input !== "string") return null;
  const text = extra(
    input
      .normalize("NFC")
      .replace(/\s+/g, " ")
      .replace(/[\p{Cc}\p{Cs}]/gu, "") // control characters, and half of a broken emoji
      .replace(INVISIBLE, ""),
  )
    .replace(/ {2,}/g, " ")
    .trim();
  if (text === "" || text.length > max) return null;
  return text;
}

/**
 * A person's name: trimmed, inner spaces collapsed, control characters removed, and the characters that draw
 * nothing removed (NAME_BLANK), so a name cannot look blank. Null when empty or longer than NAME_MAX.
 */
export function cleanName(input: string | undefined): string | null {
  return cleanText(input, NAME_MAX, dropBlank);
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
