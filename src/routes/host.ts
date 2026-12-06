// CONTRACT STUB. Slice: events.
// The host and the room. A host is a person with is_root = 1.
// There is no password: the operator approves a host by setting is_root in the database (make root SLUG=...).
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /host
 * No session: a form that asks for a name and an optional link.
 * A session that is not a root: "waiting for approval", with the person's slug to give to the operator.
 * A root: the form to open an event (title, city, hours) and the events they host, newest first.
 */
export const hostStart: Handler = notBuilt;

/**
 * POST /host    fields: name, link (optional)
 * Creates the person, sets the cookie, redirects to /host. With a session already: only redirects.
 */
export const hostCreate: Handler = notBuilt;

/**
 * POST /events    fields: title, city, hours (1 to EVENT_MAX_HOURS, default EVENT_DEFAULT_HOURS)
 * Root only (403 otherwise). Opens an event from now. The host is checked in to their own event.
 * Redirects to /e/:event/host.
 */
export const openEvent: Handler = notBuilt;

/**
 * GET /e/:event/host
 * The host of this event only (403 otherwise). The screen for the room, wide layout:
 * the check-in code (poll /e/:event/host/code every 5 seconds), the room (poll /e/:event/host/room every 3 seconds),
 * the trust panel (poll /e/:event/host/trust every 10 seconds), and a button to close the event.
 */
export const hostScreen: Handler = notBuilt;

/**
 * GET /e/:event/host/code    fragment, host only
 * While the event is open: the QR of <origin>/c/<code>, where code is a "checkin" code issued at currentStep(now).
 * After it closed: a line that says the event is closed.
 */
export const hostCodeFragment: Handler = notBuilt;

/**
 * GET /e/:event/host/room    fragment, host only
 * Who is checked in (name, time), each with a remove button, the count of people in the room,
 * and the stamps completed at this event drawn as a small map: one dot per person, one line per stamp.
 */
export const hostRoomFragment: Handler = notBuilt;

/**
 * POST /e/:event/host/remove    field: person
 * Host only. Sets removed_at on that check-in (the host cannot remove themselves). Redirects to /e/:event/host.
 */
export const removePerson: Handler = notBuilt;

/**
 * POST /e/:event/host/close
 * Host only. Sets closes_at to now if the event is still open. Redirects to /e/:event/host.
 */
export const closeEvent: Handler = notBuilt;
