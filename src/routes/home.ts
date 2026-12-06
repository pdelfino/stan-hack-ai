// CONTRACT STUB. Slice: foundation.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /
 * What the app is, in three short lines, with the tagline.
 * Two buttons: "Host an event" (/host) and "My page" (/me).
 */
export const home: Handler = notBuilt;

/**
 * GET /about
 * What a stamp claims and what it does not. The honest limits, in plain words.
 */
export const about: Handler = notBuilt;
