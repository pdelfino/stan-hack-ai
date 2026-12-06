// Slice: events.
// The door: how a phone gets into an event.
import { ALLOWED_LINK_HOSTS, CODE_MAX_AGE_SECONDS, NAME_MAX, TICKET_MAX_AGE_SECONDS } from "../config";
import { getAnyCheckin, LINK_RULE, listMetHere, listPendingHere, spendTicketAndCheckIn } from "../domain/events";
import { getEvent, isEventOpen } from "../domain/read";
import { signCode, verifyCode } from "../lib/codes";
import { errorPage, readForm, redirect, respondHtml } from "../lib/http";
import { newId, newSecret, newSlug, sha256Hex } from "../lib/ids";
import { sessionCookie } from "../lib/session";
import { cleanLink, cleanName } from "../lib/validate";
import type { Ctx, EventRow, Handler } from "../types";
import { h, type SafeHtml } from "../ui/html";
import { field, formatDate, formPost, hidden, layout, linkButton } from "../ui/layout";

export const OLD_CODE_LINE = "This code is old or not a check-in code. Scan the host's screen again.";
export const CLOSED_EVENT_LINE = "This event is closed. No one can check in now.";
export const REMOVED_LINE = "The host removed this account from this event.";
export const OLD_TICKET_LINE = "This check-in took too long. Scan the host's screen again.";
export const NOT_OPEN_LINE = "This event has not opened yet.";
export const STALE_PAGE_LINE = "This page is too old. Scan the code at the door again.";
/** The words of the code page (src/routes/stamp.ts) for an account under review, on the event page too. */
export const UNDER_REVIEW_LINE = "This account is under review. It cannot make a stamp.";

/**
 * The door cookie ties a check-in ticket to the browser that scanned the code.
 * A good scan sets a random nonce in it and signs the same nonce into the ticket (as its person part).
 * POST /c accepts the ticket only with that cookie. The server keeps the rule: the nonce is written to
 * spent_tickets in the same batch as the check-in, so a ticket is good for one use, whatever the browser keeps.
 * The cookie is cleared after a check-in so an honest browser does not hold a spent nonce.
 */
export const DOOR_COOKIE = "thomas_door";
const NONCE_SHAPE = /^[a-z2-7]{12}$/;

function doorCookie(value: string, maxAge: number, origin: string): string {
  const secure = origin.toLowerCase().startsWith("https://") ? "; Secure" : "";
  return `${DOOR_COOKIE}=${value}; Path=/c; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

/** The nonce in the door cookie of a request, or null. */
function doorNonce(req: Request): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at === -1 || part.slice(0, at).trim() !== DOOR_COOKIE) continue;
    const value = part.slice(at + 1).trim();
    if (NONCE_SHAPE.test(value)) return value;
  }
  return null;
}

export const HOW_TO_CHECK_IN = "To check in, scan the code on the host's screen with your phone's camera.";

/** The refusal for an event that is missing, not open yet or closed, or null when check-ins are open. */
function closedRefusal(event: EventRow | null, now: number): Response | null {
  if (event === null) return errorPage(404, "There is no such event.");
  if (now < event.opens_at) return errorPage(409, NOT_OPEN_LINE);
  if (!isEventOpen(event, now)) return errorPage(409, CLOSED_EVENT_LINE);
  return null;
}

/** The refusal for a person who may not check in to this event, or null. */
async function personRefusal(ctx: Ctx, eventId: string): Promise<Response | null> {
  const me = ctx.me;
  if (me === null) return null;
  if (me.removed_at !== null) return errorPage(403, "This account is under review and cannot check in.");
  const checkin = await getAnyCheckin(ctx.db, eventId, me.id);
  if (checkin !== null && checkin.removed_at !== null) return errorPage(403, REMOVED_LINE);
  return null;
}

function checkinForm(
  ctx: Ctx,
  event: EventRow,
  ticket: string,
  values: { name?: string; link?: string },
  error?: string,
): SafeHtml {
  const fields =
    ctx.me === null
      ? h`${hidden("ticket", ticket)}${field("Your name", "name", {
          required: true,
          maxLength: NAME_MAX,
          value: values.name,
          autocomplete: "name",
        })}${field("Your link (optional)", "link", {
          type: "url",
          value: values.link,
          hint: `One of: ${ALLOWED_LINK_HOSTS.join(", ")}`,
        })}`
      : hidden("ticket", ticket);
  const label = ctx.me === null ? "Check in" : `Check in as ${ctx.me.name}`;
  return h`<div class="stack"><h1>${event.title}</h1><p class="muted">${event.city}, ${formatDate(event.opens_at)}</p>
${error ? h`<p class="error">${error}</p>` : null}
${formPost("/c", fields, label)}</div>`;
}

/**
 * GET /c/:code
 * The page a phone lands on after it scans the room's code. Never changes state.
 * A fresh "checkin" code (CODE_MAX_AGE_SECONDS) for an open event: a form that carries a "checkin_ticket"
 * (name and optional link when there is no session; one button "Check in as <name>" when there is one).
 * Anything else: a page that says the code is old or the event is closed, and to scan the screen again.
 * A good scan sets the door cookie (a random nonce, signed into the ticket). Nothing is written to the database.
 */
export const checkinLanding: Handler = async (_req, ctx, params) => {
  const now = ctx.now();
  const claims = await verifyCode(ctx.env.CODE_SECRET, params.code ?? "", {
    kind: "checkin",
    now,
    maxAgeSeconds: CODE_MAX_AGE_SECONDS,
  });
  if (!claims.ok) return errorPage(400, OLD_CODE_LINE);
  const event = await getEvent(ctx.db, claims.eventId);
  const closed = closedRefusal(event, now);
  if (closed !== null || event === null) return closed ?? errorPage(404, "There is no such event.");
  const refused = await personRefusal(ctx, event.id);
  if (refused !== null) return refused;
  const nonce = newId();
  const ticket = await signCode(ctx.env.CODE_SECRET, { kind: "checkin_ticket", eventId: event.id, personId: nonce, iat: now });
  const res = respondHtml(layout({ title: event.title, body: checkinForm(ctx, event, ticket, {}), me: ctx.me }));
  res.headers.append("set-cookie", doorCookie(nonce, TICKET_MAX_AGE_SECONDS, ctx.origin));
  return res;
};

/**
 * POST /c    fields: ticket, name (no session only), link (optional)
 * Verifies the ticket (TICKET_MAX_AGE_SECONDS) and that the event is open. Creates the person when there is no session.
 * Records the check-in once: a second time changes nothing, and a check-in the host removed stays removed.
 * Redirects to /e/:event (with the cookie for a new person).
 * The ticket counts only from the browser that scanned: the door cookie must hold the nonce signed into it.
 * A ticket is good for one use: its nonce goes to spent_tickets in the same batch as the new person and the
 * check-in, so the same ticket posted again fails on the primary key, writes nothing and answers 400.
 * The same batch deletes spent nonces older than TICKET_MAX_AGE_SECONDS. After a check-in the door cookie is cleared.
 */
export const checkinSubmit: Handler = async (req, ctx) => {
  const now = ctx.now();
  const form = await readForm(req);
  const ticket = form.ticket ?? "";
  const claims = await verifyCode(ctx.env.CODE_SECRET, ticket, {
    kind: "checkin_ticket",
    now,
    maxAgeSeconds: TICKET_MAX_AGE_SECONDS,
  });
  if (!claims.ok) return errorPage(400, OLD_TICKET_LINE);
  if (claims.personId === "" || doorNonce(req) !== claims.personId) return errorPage(400, STALE_PAGE_LINE);
  const event = await getEvent(ctx.db, claims.eventId);
  const closed = closedRefusal(event, now);
  if (closed !== null || event === null) return closed ?? errorPage(404, "There is no such event.");
  const refused = await personRefusal(ctx, event.id);
  if (refused !== null) return refused;

  const nonce = claims.personId;
  if (ctx.me !== null) {
    const spent = await spendTicketAndCheckIn(ctx.db, { nonce, eventId: event.id, personId: ctx.me.id }, now);
    if (spent !== "ok") return clearDoor(errorPage(400, STALE_PAGE_LINE), ctx);
    return clearDoor(redirect(`/e/${event.id}`), ctx);
  }

  const name = cleanName(form.name);
  if (name === null) {
    const body = checkinForm(ctx, event, ticket, form, `A name has 1 to ${NAME_MAX} characters.`);
    return respondHtml(layout({ title: event.title, body }), { status: 400 });
  }
  let link: string | null = null;
  if (form.link) {
    link = cleanLink(form.link);
    if (link === null) {
      return respondHtml(layout({ title: event.title, body: checkinForm(ctx, event, ticket, form, LINK_RULE) }), {
        status: 400,
      });
    }
  }
  // The new person is written in the same batch as the spent nonce and the check-in, so a spent ticket
  // makes no account. The row is the one createPerson (src/lib/session.ts) writes.
  const secret = newSecret();
  const keyHash = await sha256Hex(secret);
  for (let attempt = 1; attempt <= SLUG_ATTEMPTS; attempt++) {
    const id = newId();
    const newPerson = { id, keyHash, slug: newSlug(name), name, publicUrl: link };
    const spent = await spendTicketAndCheckIn(ctx.db, { nonce, eventId: event.id, personId: id, newPerson }, now);
    if (spent === "ok") return clearDoor(redirect(`/e/${event.id}`, sessionCookie(secret, ctx.origin)), ctx);
    if (spent === "spent") return clearDoor(errorPage(400, STALE_PAGE_LINE), ctx);
  }
  throw new Error("checkinSubmit: no free slug");
};

/** A slug is random; a taken one is tried again this many times in all, as createPerson does. */
const SLUG_ATTEMPTS = 5;

/** Clears the door cookie on a response: the ticket it backed is spent. */
function clearDoor(res: Response, ctx: Ctx): Response {
  res.headers.append("set-cookie", doorCookie("", 0, ctx.origin));
  return res;
}

/**
 * GET /e/:event
 * The attendee's page for one event. With an active check-in: "You are in", the event, a large button to
 * /e/:event/code ("Show my code"), one line that says to scan another person's code with the phone's camera,
 * and the people they met here (name, link to their page) and any pending stamp. Without one: how to check in.
 * An account under review: the code page's line for it (UNDER_REVIEW_LINE), and nothing else.
 */
export const eventPage: Handler = async (_req, ctx, params) => {
  const event = await getEvent(ctx.db, params.event ?? "");
  if (event === null) return errorPage(404, "There is no such event.");
  const now = ctx.now();
  const me = ctx.me;
  const heading = h`<h1>${event.title}</h1><p class="muted">${event.city}, ${formatDate(event.opens_at)}</p>`;
  // An account under review (removed_at set, as the stamp routes decide) cannot make a stamp or check in.
  // It reads the words of the code page, and never "You are in" or a button to a code it cannot show.
  if (me !== null && me.removed_at !== null) {
    const body = h`<div class="stack">${heading}<p class="error">${UNDER_REVIEW_LINE}</p></div>`;
    return respondHtml(layout({ title: event.title, body, me }));
  }
  const checkin = me === null ? null : await getAnyCheckin(ctx.db, event.id, me.id);

  if (me === null || checkin === null || checkin.removed_at !== null) {
    const line =
      checkin !== null && checkin.removed_at !== null
        ? h`<p class="error">${REMOVED_LINE}</p>`
        : isEventOpen(event, now)
          ? h`<p>${HOW_TO_CHECK_IN}</p>`
          : h`<p class="notice">${CLOSED_EVENT_LINE}</p>`;
    return respondHtml(layout({ title: event.title, body: h`<div class="stack">${heading}${line}</div>`, me }));
  }

  const met = await listMetHere(ctx.db, event.id, me.id, now);
  const pending = await listPendingHere(ctx.db, event.id, me.id, now);
  const metList = met.length
    ? h`<ul class="list">${met.map(
        ({ other }) => h`<li class="row"><a href="${`/p/${other.slug}`}">${other.name}</a></li>`,
      )}</ul>`
    : h`<p class="muted">No one yet.</p>`;
  const pendingList = pending.length
    ? h`<section class="stack"><h2>Waiting to be confirmed</h2><ul class="list">${pending.map(
        ({ stamp, other }) =>
          h`<li class="row"><span>${other.name}</span><a href="${`/stamps/${stamp.id}`}">Open</a></li>`,
      )}</ul></section>`
    : null;
  const hostLink = me.id === event.host_id ? linkButton(`/e/${event.id}/host`, "The host's screen", "quiet") : null;
  const open = isEventOpen(event, now);
  const body = h`<div class="stack loose"><div class="stack tight"><p class="big">You are in.</p>${heading}</div>
${
  open
    ? h`<div class="stack tight">${linkButton(`/e/${event.id}/code`, "Show my code")}<p>To meet someone, scan their code with your phone's camera.</p></div>`
    : h`<p class="notice">This event is closed.</p>`
}
<section class="stack"><h2>People you met here</h2>${metList}</section>
${pendingList}${hostLink}</div>`;
  return respondHtml(layout({ title: event.title, body, me }));
};
