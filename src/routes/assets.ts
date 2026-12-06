// CONTRACT STUB. Slice: foundation.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /app.css
 * APP_CSS as text/css; charset=utf-8, Cache-Control: public, max-age=300.
 */
export const appCss: Handler = notBuilt;

/**
 * GET /app.js
 * APP_JS as text/javascript; charset=utf-8, Cache-Control: public, max-age=300.
 */
export const appJs: Handler = notBuilt;
