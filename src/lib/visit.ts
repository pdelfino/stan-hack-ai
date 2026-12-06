// Which fetches of a forwarded link count as a visit. A messaging app fetches the page to draw its link preview
// before anyone taps the link, and crawlers fetch it too: those must not show up as "opened".
// Only the recording depends on this. The page and the redirect are served the same to everyone.

/** Names of known preview fetchers and crawlers, matched anywhere in the user agent, case ignored. */
export const PREVIEW_FETCHERS: readonly string[] = [
  "facebookexternalhit",
  "facebot",
  "twitterbot",
  "whatsapp",
  "slackbot",
  "slack-imgproxy",
  "discordbot",
  "telegrambot",
  "linkedinbot",
  "skypeuripreview",
  "googlebot",
  "bingbot",
  "applebot",
  "pinterestbot",
  "redditbot",
  "embedly",
  "iframely",
  "mastodon",
  "bluesky",
  "cardyb",
  "vkshare",
];

/** The general words of the trade: "bot", "crawler" or "spider" as a whole word, or letters followed by "bot/". */
const TRADE_WORDS = /\b(?:bot|crawler|spider)\b|[a-z]bot\//i;

/** The headers that may announce a prefetch, and the words that mark one. */
const PURPOSE_HEADERS = ["sec-purpose", "purpose", "x-purpose", "x-moz"] as const;
const PREFETCH_WORDS = /prefetch|prerender|preview/i;

/** True when the user agent names a preview fetcher or a crawler. A missing or empty one names nothing. */
export function namesPreviewFetcher(userAgent: string | null): boolean {
  const ua = (userAgent ?? "").toLowerCase();
  if (ua.trim() === "") return false;
  return PREVIEW_FETCHERS.some((name) => ua.includes(name)) || TRADE_WORDS.test(ua);
}

/**
 * The values of a header, split on commas (a header given twice arrives joined by ", "), trimmed and lower case.
 * Null when the header is absent.
 */
function values(req: Request, name: string): string[] | null {
  const raw = req.headers.get(name);
  if (raw === null) return null;
  return raw.split(",").map((part) => part.trim().toLowerCase());
}

/** True when the header is present and holds anything other than the one expected value. */
function presentAndNot(req: Request, name: string, expected: string): boolean {
  const found = values(req, name);
  return found?.some((value) => value !== expected) ?? false;
}

/**
 * True when a fetch of a forwarded link counts as a person's visit. It does not count when
 * 1. the user agent names a known preview fetcher or crawler, or a general word of the trade;
 * 2. Fetch Metadata says it is not a top-level page visit (sec-fetch-dest other than document,
 *    or sec-fetch-mode other than navigate);
 * 3. it is a prefetch (sec-purpose, purpose, x-purpose or x-moz holds prefetch, prerender or preview).
 * Everything else counts, including a client that sends none of these headers.
 */
export function isPersonVisit(req: Request): boolean {
  if (namesPreviewFetcher(req.headers.get("user-agent"))) return false;
  if (presentAndNot(req, "sec-fetch-dest", "document")) return false;
  if (presentAndNot(req, "sec-fetch-mode", "navigate")) return false;
  for (const name of PURPOSE_HEADERS) {
    if (PREFETCH_WORDS.test(req.headers.get(name) ?? "")) return false;
  }
  return true;
}
