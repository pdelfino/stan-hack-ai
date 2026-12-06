// CONTRACT STUB. Slice: events.
// The door: how a phone gets into an event.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /c/:code
 * The page a phone lands on after it scans the room's code. Never changes state.
 * A fresh "checkin" code (CODE_MAX_AGE_SECONDS) for an open event: a form that carries a "checkin_ticket"
 * (name and optional link when there is no session; one button "Check in as <name>" when there is one).
 * Anything else: a page that says the code is old or the event is closed, and to scan the screen again.
 */
export const checkinLanding: Handler = notBuilt;

/**
 * POST /c    fields: ticket, name (no session only), link (optional)
 * Verifies the ticket (TICKET_MAX_AGE_SECONDS) and that the event is open. Creates the person when there is no session.
 * Records the check-in once: a second time changes nothing, and a check-in the host removed stays removed.
 * Redirects to /e/:event (with the cookie for a new person).
 */
export const checkinSubmit: Handler = notBuilt;

/**
 * GET /e/:event
 * The attendee's page for one event. With an active check-in: "You are in", the event, a large button to
 * /e/:event/code ("Show my code"), one line that says to scan another person's code with the phone's camera,
 * and the people they met here (name, link to /stamps/:stamp). Without one: how to check in.
 */
export const eventPage: Handler = notBuilt;
