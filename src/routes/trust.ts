// CONTRACT STUB. Slice: trust.
// The detector on live data. Until this slice is built the fragment is empty, so the host's screen stays clean.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

/**
 * GET /e/:event/host/trust    fragment, host only
 * Each person in the room: steps from a host, trust score, flagged or not, with the reason.
 */
export const trustFragment: Handler = notBuilt;

/**
 * POST /e/:event/host/detect
 * Host only. Runs the detector over every counting stamp and rewrites the flags table. Redirects to /e/:event/host.
 */
export const runDetector: Handler = notBuilt;
