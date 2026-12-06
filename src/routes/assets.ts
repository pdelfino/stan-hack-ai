import type { Handler } from "../types";
import { APP_CSS, APP_JS } from "../ui/assets";
import { appleTouchIconPng, ogPicturePng } from "../ui/logo";

function asset(body: string, type: string): Response {
  return new Response(body, {
    headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "public, max-age=300" },
  });
}

/** A picture of the logo. It changes only when the logo does, so it may be kept for a day. */
function picture(bytes: Uint8Array<ArrayBuffer>): Response {
  return new Response(bytes, {
    headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" },
  });
}

/**
 * GET /app.css
 * APP_CSS as text/css; charset=utf-8, Cache-Control: public, max-age=300.
 */
export const appCss: Handler = () => asset(APP_CSS, "text/css");

/**
 * GET /app.js
 * APP_JS as text/javascript; charset=utf-8, Cache-Control: public, max-age=300.
 */
export const appJs: Handler = () => asset(APP_JS, "text/javascript");

/**
 * GET /apple-touch-icon.png
 * The mark on paper, 180 by 180 pixels: what a phone shows for a bookmark of a page and in its share sheet.
 * The bytes of docs/brand/apple-touch-icon.png as image/png, Cache-Control: public, max-age=86400.
 */
export const appleTouchIcon: Handler = () => picture(appleTouchIconPng());

/**
 * GET /og.png
 * The mark, the name and one line, 1200 by 630 pixels: the picture a messaging app shows next to a link.
 * The bytes of docs/brand/og.png as image/png, Cache-Control: public, max-age=86400.
 */
export const ogPicture: Handler = () => picture(ogPicturePng());
