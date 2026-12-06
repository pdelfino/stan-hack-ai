// CONTRACT STUB. Slice: links.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * POST /me/check-link
 * Fetches my public_url and looks for a link to my page (<origin>/p/<slug>). Found: link_checked_at = now. Not found: null.
 * The fetch is strict: https, an allowed host, 5 seconds, 512 KB, and no redirect to a host outside the allowed list.
 * Redirects to /me.
 */
export const checkLinkBack: Handler = notBuilt;

/**
 * POST /me/met-link    field: link
 * Sets or clears my link "for people I met" (cleanLink). Redirects to /me.
 */
export const setMetLink: Handler = notBuilt;
