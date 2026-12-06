// CONTRACT STUB. Slice: links.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /me/site    signed-in only (otherwise how to get an account)
 * "Your page on your site". Two parts.
 * 1. The link back. Shows my public link and the address of my page here (<origin>/p/<slug>) in a .copy box, with
 *    "Put this address on your page, then press Check." and a button that posts to /me/check-link.
 *    Says "Link checked on <date>" when link_checked_at is set, and "Not found yet." after a check that failed.
 *    With no public link: one sentence that says to add one on /me.
 * 2. The link for people I met. A form (field: link) that posts to /me/met-link, with my met_link as its value and
 *    the hint "Only people who met you see this link, on your page." An empty field clears it.
 */
export const sitePage: Handler = notBuilt;

/**
 * POST /me/check-link
 * Fetches my public_url and looks for a link to my page (<origin>/p/<slug>). Found: link_checked_at = now. Not found: null.
 * The fetch is strict: https, an allowed host, 5 seconds, 512 KB, and no redirect to a host outside the allowed list.
 * Redirects to /me/site.
 */
export const checkLinkBack: Handler = notBuilt;

/**
 * POST /me/met-link    field: link
 * Sets or clears my link "for people I met" (cleanLink). Redirects to /me/site.
 */
export const setMetLink: Handler = notBuilt;
