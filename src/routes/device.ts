// CONTRACT STUB. Slice: devices.
// One account on two devices: a host runs the room on a laptop and meets people with a phone.
// A link code is shown only to the signed-in person, changes like every other code, and is refused after CODE_MAX_AGE_SECONDS.
// Whoever scans it within that time can use the account. The page says so.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /me/device
 * Signed-in only (otherwise how to get an account). Explains in two sentences what this does and the risk,
 * then the region that polls /me/device/live every 3 seconds.
 */
export const devicePage: Handler = notBuilt;

/**
 * GET /me/device/live    fragment, signed-in only
 * The QR of <origin>/link/<code>, where code is a "link" code for me, issued at currentStep(now).
 */
export const deviceFragment: Handler = notBuilt;

/**
 * GET /link/:code
 * The page the other device lands on. Never changes state.
 * A fresh "link" code: "Use <name>'s account on this device?" and one button that carries a "link_ticket".
 * If this device already has another account, one sentence says it will be replaced on this device.
 * An old code: says to show the code again.
 */
export const linkLanding: Handler = notBuilt;

/**
 * POST /link    field: ticket
 * Verifies the ticket (TICKET_MAX_AGE_SECONDS), makes a new secret for that person, stores its SHA-256 in person_keys,
 * sets the cookie and redirects to /me. The first device keeps working.
 */
export const linkSubmit: Handler = notBuilt;
