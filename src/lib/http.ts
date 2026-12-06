// CONTRACT STUB. Slice: foundation.
import type { SafeHtml } from "../ui/html";

/** A page or a fragment: text/html; charset=utf-8 and Cache-Control: no-store. */
export function respondHtml(_body: SafeHtml, _init?: { status?: number; headers?: Record<string, string> }): Response {
  throw new Error("not built yet: foundation slice");
}

/** 303 See Other to a path of this app or an absolute URL. setCookie, when given, is sent as Set-Cookie. */
export function redirect(_location: string, _setCookie?: string): Response {
  throw new Error("not built yet: foundation slice");
}

/** The fields of a form post (application/x-www-form-urlencoded), each value trimmed. No body or another type gives {}. */
export function readForm(_req: Request): Promise<Record<string, string>> {
  throw new Error("not built yet: foundation slice");
}

/** A whole page for an error (the layout, no session), with this status and one plain sentence. */
export function errorPage(_status: number, _message: string): Response {
  throw new Error("not built yet: foundation slice");
}

/**
 * True when a state-changing request comes from our own pages:
 * the Origin header equals origin; or, when there is no Origin header, Sec-Fetch-Site is "same-origin".
 * Anything else is false.
 */
export function isSameOrigin(_req: Request, _origin: string): boolean {
  throw new Error("not built yet: foundation slice");
}

/**
 * Returns the response with these headers set (a redirect keeps its Location and Set-Cookie):
 *   Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self';
 *                            form-action 'self'; frame-ancestors 'none'; base-uri 'none'
 *   Referrer-Policy: no-referrer            (codes travel in URLs and must not leak to other sites)
 *   X-Content-Type-Options: nosniff
 *   X-Frame-Options: DENY
 *   Permissions-Policy: camera=(), microphone=(), geolocation=()
 */
export function withSecurityHeaders(_res: Response): Response {
  throw new Error("not built yet: foundation slice");
}
