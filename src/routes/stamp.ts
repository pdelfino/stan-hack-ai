// CONTRACT STUB. Slice: stamp.
// The stamp: two people at the same open event. One shows a code, the other scans it with the phone's camera,
// both read the same four characters, both confirm. Rules checked here and nowhere else:
//   - both have an active check-in at the event, and the event is open;
//   - one stamp per pair per event (stamps.pair_key);
//   - STAMPS_PER_HOUR and STAMPS_PER_DAY, counted on stamps a person is part of, by created_at;
//   - a pending stamp older than PENDING_STAMP_SECONDS is void: it does not block a new one and cannot be confirmed.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /e/:event/code
 * My code for this event. Needs an active check-in and an open event (otherwise a page that explains why not).
 * The page polls /e/:event/code/live every 3 seconds.
 */
export const showCode: Handler = notBuilt;

/**
 * GET /e/:event/code/live    fragment
 * If a pending stamp exists where I showed the code (a_id is me) and I have not confirmed: the other person's name,
 * the match code, a button that posts to /stamps/:stamp/confirm and a quiet one to /stamps/:stamp/reject.
 * Otherwise: the QR of <origin>/s/<code>, where code is a "stamp" code for me, issued at currentStep(now).
 */
export const showCodeFragment: Handler = notBuilt;

/**
 * GET /s/:code
 * The page the scanner lands on. Never changes state.
 * No session or no active check-in at that event: says to check in first (scan the room's code).
 * A fresh "stamp" code: the other person's name and link, and a button "This is who I am with" that carries a "stamp_ticket".
 * My own code, an old code, a closed event: a page that says so in one sentence.
 */
export const scanLanding: Handler = notBuilt;

/**
 * POST /s    field: ticket
 * Verifies the ticket and every rule above, then creates the pending stamp (a_id: who showed, b_id: me).
 * A pending stamp between the same two people at this event that is still alive is reused, not duplicated.
 * Redirects to /stamps/:stamp. A broken rule gives a page that names the rule in one sentence.
 */
export const startStamp: Handler = notBuilt;

/**
 * GET /stamps/:stamp
 * Only its two people (404 for anyone else). Polls /stamps/:stamp/live every 3 seconds.
 */
export const stampPage: Handler = notBuilt;

/**
 * GET /stamps/:stamp/live    fragment, only its two people
 * Pending: the match code in large type, the line "Read it aloud. Both screens must show the same code.",
 * who has confirmed, and my confirm button if I have not.
 * Complete: both names, the event, the date, the badge, and a link to /me/links?stamp=:stamp ("Tell a friend").
 * Void: says the stamp ran out of time and to scan again.
 */
export const stampFragment: Handler = notBuilt;

/**
 * POST /stamps/:stamp/confirm
 * Only its two people. Marks my side. When both sides are marked: completed_at = now, expires_at = now + STAMP_TTL_SECONDS.
 * Redirects to /stamps/:stamp.
 */
export const confirmStamp: Handler = notBuilt;

/**
 * POST /stamps/:stamp/reject
 * Only its two people, only while pending. Deletes the stamp ("this is not who I met"). Redirects to /e/:event.
 */
export const rejectStamp: Handler = notBuilt;
