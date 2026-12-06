// Slice: links. The check that a person's own page on another site links back to their page here.
//
// The app fetches an address a person typed, so the fetch is strict:
// - https only, a host of ALLOWED_LINK_HOSTS (or a subdomain of one), no port, no user name, no password;
// - no cookie and no header of the person's request: the other site sees a plain visitor;
// - one deadline of LINK_CHECK_TIMEOUT_MS for the whole check, redirects and body included;
// - at most LINK_CHECK_MAX_BYTES of body read, and only an answer that says it is HTML;
// - redirects followed by hand, at most LINK_CHECK_MAX_REDIRECTS, each checked like the first address
//   before any request is made to it.
// The answer is one boolean. Nothing the other site sent leaves this file.
import { APP_NAME } from "../brand";
import { ALLOWED_LINK_HOSTS } from "../config";
import type { Db } from "../types";

/** The whole check, redirects and body included, ends after this. */
export const LINK_CHECK_TIMEOUT_MS = 5000;
/** At most this much of a page is read. A link after it is not found. */
export const LINK_CHECK_MAX_BYTES = 512 * 1024;
/** At most this many redirects are followed (so at most this many plus one requests). */
export const LINK_CHECK_MAX_REDIRECTS = 3;
/** A redirect address longer than this is not followed. */
const LOCATION_MAX = 2048;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** True for a host of the list, or a subdomain of one. The parser already gave it in lower case. */
function isAllowedHost(hostname: string): boolean {
  return ALLOWED_LINK_HOSTS.some((site) => hostname === site || hostname.endsWith(`.${site}`));
}

/**
 * The address the check may request, or null.
 * location is an absolute address, or a redirect's Location resolved against base.
 * Null for: a space, a control character or a backslash anywhere; another scheme than https; a user name or password;
 * a port; a host outside ALLOWED_LINK_HOSTS (a trailing dot, an IP address and "localhost" are all outside it).
 */
export function fetchableUrl(location: string, base?: string): URL | null {
  if (typeof location !== "string" || location === "" || location.length > LOCATION_MAX) return null;
  if (/[\s\\\p{Cc}]/u.test(location)) return null;
  let url: URL;
  try {
    url = base === undefined ? new URL(location) : new URL(location, base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (url.port !== "") return null;
  if (!isAllowedHost(url.hostname)) return null;
  return url;
}

/** %2F and %3a become / and :. Only printable ASCII is decoded; anything else stays as it was. */
function percentDecoded(text: string): string {
  return text.replace(/%([0-9a-f]{2})/gi, (whole, hex: string) => {
    const code = Number.parseInt(hex, 16);
    return code >= 0x20 && code < 0x7f ? String.fromCharCode(code) : whole;
  });
}

function escapedForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * True when html holds the address of the page <origin>/p/<slug>, as a link or as text.
 * Also when written with "\/" or "/" (inside a script's JSON) or percent-encoded (inside another address).
 * The scheme may be left out. The address must end right after the slug: "/p/ana-k7qmx" is not "/p/ana-k7qm".
 */
export function containsLinkTo(html: string, origin: string, slug: string): boolean {
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  if (host === "" || slug === "") return false;
  const text = percentDecoded(html.replace(/\\u002f/gi, "/").replace(/\\\//g, "/")).toLowerCase();
  const target = new RegExp(`(?<![a-z0-9.-])${escapedForRegExp(`${host}/p/${slug.toLowerCase()}`)}(?![a-z0-9_-])`);
  return target.test(text);
}

class Deadline extends Error {}

/** Waits for work, or rejects with Deadline when the signal fires first. */
function beforeDeadline<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Deadline());
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(new Deadline());
    signal.addEventListener("abort", stop, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", stop);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", stop);
        reject(err);
      },
    );
  });
}

/** The answer says it is HTML (text/html or application/xhtml+xml). */
function isHtml(res: Response): boolean {
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  return type === "text/html" || type === "application/xhtml+xml";
}

/** At most LINK_CHECK_MAX_BYTES of the body, as text. The rest is never read. */
async function readCapped(res: Response, signal: AbortSignal): Promise<string> {
  const body = res.body;
  if (body === null) return "";
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < LINK_CHECK_MAX_BYTES) {
      const { done, value } = await beforeDeadline(reader.read(), signal);
      if (done) break;
      if (!(value instanceof Uint8Array)) continue;
      const room = LINK_CHECK_MAX_BYTES - size;
      const part = value.byteLength > room ? value.subarray(0, room) : value;
      chunks.push(part);
      size += part.byteLength;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(all);
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * True when the page at pageUrl, read as a visitor who is not signed in, holds a link to <origin>/p/<slug>.
 * False for everything else: an address the check may not request, a redirect to one, too many redirects,
 * an answer that is not 200 HTML, a refusal, an error, the deadline. It never throws.
 * The first request goes to pageUrl without its query and fragment, as cleanLink stores it: a site that writes the
 * query back into its page would otherwise show our address on a page the person does not control. A link stored
 * before cleanLink dropped the query is checked the same way. A redirect's own address is followed as the site gave it.
 */
export async function findLinkBack(fetchFn: FetchLike, pageUrl: string, origin: string, slug: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LINK_CHECK_TIMEOUT_MS);
  const signal = controller.signal;
  try {
    let url = fetchableUrl(pageUrl);
    if (url !== null) {
      url.search = "";
      url.hash = "";
    }
    for (let redirects = 0; url !== null; redirects++) {
      // A fresh header list: no cookie, no Origin, no Referer, nothing of the person's own request.
      const headers = new Headers({ accept: "text/html", "user-agent": `${APP_NAME} link check` });
      const res = await beforeDeadline(fetchFn(url.href, { method: "GET", headers, redirect: "manual", signal }), signal);
      if (REDIRECT_STATUSES.has(res.status)) {
        res.body?.cancel().catch(() => undefined);
        if (redirects >= LINK_CHECK_MAX_REDIRECTS) return false;
        url = fetchableUrl(res.headers.get("location") ?? "", url.href);
        continue;
      }
      if (res.status !== 200 || !isHtml(res)) {
        res.body?.cancel().catch(() => undefined);
        return false;
      }
      return containsLinkTo(await readCapped(res, signal), origin, slug);
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * Sets link_checked_at to at (found) or clears it (null), only while public_url is still the address that was checked:
 * a link changed during the check keeps the state the change gave it. One statement, every value bound.
 */
export async function setLinkChecked(db: Db, personId: string, checkedUrl: string, at: number | null): Promise<void> {
  await db.run("UPDATE people SET link_checked_at = ? WHERE id = ? AND public_url = ?", at, personId, checkedUrl);
}

/** Sets or clears met_link. link must already be clean (cleanLink) or null. */
export async function setMetLinkOf(db: Db, personId: string, link: string | null): Promise<void> {
  await db.run("UPDATE people SET met_link = ? WHERE id = ?", link, personId);
}
