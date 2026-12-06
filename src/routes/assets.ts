import type { Handler } from "../types";
import { APP_CSS, APP_JS } from "../ui/assets";

function asset(body: string, type: string): Response {
  return new Response(body, {
    headers: { "content-type": `${type}; charset=utf-8`, "cache-control": "public, max-age=300" },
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
