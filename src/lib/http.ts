// Responses and requests. Every response leaves through withSecurityHeaders (src/index.ts).
import { h, type SafeHtml } from "../ui/html";
import { layout, linkButton } from "../ui/layout";

/** A page or a fragment: text/html; charset=utf-8 and Cache-Control: no-store. */
export function respondHtml(body: SafeHtml, init?: { status?: number; headers?: Record<string, string> }): Response {
  const headers = new Headers(init?.headers);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(body.value, { status: init?.status ?? 200, headers });
}

/** 303 See Other to a path of this app or an absolute URL. setCookie, when given, is sent as Set-Cookie. */
export function redirect(location: string, setCookie?: string): Response {
  // new Response, not Response.redirect: its headers stay writable.
  const headers = new Headers({ location, "cache-control": "no-store" });
  if (setCookie) headers.append("set-cookie", setCookie);
  return new Response(null, { status: 303, headers });
}

/** A form of this app is a few short fields. A body larger than this is not one of ours. */
const FORM_MAX_BYTES = 64 * 1024;

/**
 * The fields of a form post (application/x-www-form-urlencoded), each value trimmed. No body or another type gives {}.
 * A field sent twice keeps its last value. A body over 64 KB gives {}.
 */
export async function readForm(req: Request): Promise<Record<string, string>> {
  const fields: Record<string, string> = {};
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") return fields;
  if (Number(req.headers.get("content-length") ?? "0") > FORM_MAX_BYTES) return fields;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return fields;
  }
  if (text.length > FORM_MAX_BYTES) return fields;
  for (const [name, value] of new URLSearchParams(text)) {
    if (name === "__proto__") continue;
    fields[name] = value.trim();
  }
  return fields;
}

const ERROR_TITLES: Record<number, string> = {
  400: "That did not work",
  403: "Not allowed",
  404: "Not found",
  429: "Slow down",
  500: "Something broke",
};

/** A whole page for an error (the layout, no session), with this status and one plain sentence. */
export function errorPage(status: number, message: string): Response {
  const title = ERROR_TITLES[status] ?? (status >= 500 ? "Something broke" : "That did not work");
  const body = h`<div class="stack"><h1>${title}</h1><p class="error">${message}</p>${linkButton("/", "Back to the start", "quiet")}</div>`;
  return respondHtml(layout({ title, body }), { status });
}

/**
 * True when a state-changing request comes from our own pages:
 * the Origin header equals origin; or, when there is no Origin header, Sec-Fetch-Site is "same-origin".
 * Anything else is false. That includes "Origin: null", which is why the Referrer-Policy below is not no-referrer.
 */
export function isSameOrigin(req: Request, origin: string): boolean {
  const sent = req.headers.get("origin");
  if (sent !== null) return sent === canonicalOrigin(origin);
  return req.headers.get("sec-fetch-site") === "same-origin";
}

/** Our own origin the way a browser writes it: lower case, no trailing slash, no default port. */
function canonicalOrigin(origin: string): string {
  try {
    const parsed = new URL(origin).origin;
    return parsed === "null" ? origin : parsed;
  } catch {
    return origin;
  }
}

export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

/**
 * same-origin, not no-referrer. Both keep a code in a URL from reaching another site: neither sends a Referer
 * to another origin. But under no-referrer a browser sends "Origin: null" with every form post (the Fetch
 * standard, "append a request Origin header"), and isSameOrigin would then refuse every form of this app.
 */
export const REFERRER_POLICY = "same-origin";

const SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["content-security-policy", CONTENT_SECURITY_POLICY],
  ["referrer-policy", REFERRER_POLICY],
  ["x-content-type-options", "nosniff"],
  ["x-frame-options", "DENY"],
  ["permissions-policy", "camera=(), microphone=(), geolocation=()"],
];

/**
 * Returns the response with these headers set (a redirect keeps its Location and Set-Cookie):
 *   Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self';
 *                            form-action 'self'; frame-ancestors 'none'; base-uri 'none'
 *   Referrer-Policy: same-origin            (codes travel in URLs and must not leak to other sites; see REFERRER_POLICY)
 *   X-Content-Type-Options: nosniff
 *   X-Frame-Options: DENY
 *   Permissions-Policy: camera=(), microphone=(), geolocation=()
 * Status, body and every other header stay as they are.
 */
export function withSecurityHeaders(res: Response): Response {
  let out = res;
  try {
    for (const [name, value] of SECURITY_HEADERS) out.headers.set(name, value);
  } catch {
    // Headers that cannot be written (a response from fetch or Response.redirect): copy the response.
    out = new Response(res.body, { status: res.status, statusText: res.statusText, headers: new Headers(res.headers) });
    for (const [name, value] of SECURITY_HEADERS) out.headers.set(name, value);
  }
  return out;
}
