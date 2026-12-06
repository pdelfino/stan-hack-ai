// Slice: events.
// The host and the room. A host is a person with is_root = 1.
// There is no password: the operator approves a host by setting is_root in the database (make root SLUG=...).
import { ALLOWED_LINK_HOSTS, EVENT_DEFAULT_HOURS, EVENT_MAX_HOURS, NAME_MAX, TITLE_MAX } from "../config";
import {
  closeEventNow,
  isHost,
  LINK_RULE,
  listHostedEvents,
  listRoom,
  openEvent as openEventRow,
  removeCheckin,
  roomEdges,
} from "../domain/events";
import { getEvent, isEventOpen } from "../domain/read";
import { currentStep, signCode } from "../lib/codes";
import { errorPage, readForm, redirect, respondHtml } from "../lib/http";
import { createPerson } from "../lib/session";
import { cleanLink, cleanName, cleanTitle } from "../lib/validate";
import type { Ctx, EventRow, Handler } from "../types";
import { h, type SafeHtml } from "../ui/html";
import {
  countdownLine,
  field,
  formatDate,
  formatTime,
  formPost,
  layout,
  linkButton,
  type MapNode,
  poll,
  postButton,
  qrBlock,
  roomMap,
} from "../ui/layout";
import { qrSvg } from "../ui/qr";

export const WAITING_LINE = "You are not a host yet. Hosts are approved by the operator.";
export const SCAN_LINE = "Scan with your camera to check in";
export const CLOSED_LINE = "This event is closed. No one can check in now.";
export const HOST_SELF_LINE = "The host cannot remove themselves.";

const CODE_POLL_SECONDS = 5;
const ROOM_POLL_SECONDS = 3;
const TRUST_POLL_SECONDS = 10;
const LABEL_MAX = 12;

// ---------- pages ----------

function signUpForm(values: { name?: string; link?: string }, error?: string): SafeHtml {
  return h`<div class="stack"><h1>Host an event</h1>
<p>Start with your name. The operator approves each host.</p>
${error ? h`<p class="error">${error}</p>` : null}
${formPost(
  "/host",
  h`${field("Your name", "name", { required: true, maxLength: NAME_MAX, value: values.name, autocomplete: "name" })}${field(
    "Your link (optional)",
    "link",
    { type: "url", value: values.link, hint: `One of: ${ALLOWED_LINK_HOSTS.join(", ")}` },
  )}`,
  "Continue",
)}</div>`;
}

function openForm(values: { title?: string; city?: string; hours?: string }, error?: string): SafeHtml {
  return h`<section class="stack"><h2>Open an event</h2>
${error ? h`<p class="error">${error}</p>` : null}
${formPost(
  "/events",
  h`${field("Title", "title", { required: true, maxLength: TITLE_MAX, value: values.title })}${field("City", "city", {
    required: true,
    maxLength: TITLE_MAX,
    value: values.city,
  })}${field("Hours", "hours", {
    type: "number",
    min: 1,
    max: EVENT_MAX_HOURS,
    value: values.hours ?? String(EVENT_DEFAULT_HOURS),
    hint: `From 1 to ${EVENT_MAX_HOURS}. The event opens now.`,
  })}`,
  "Open the event",
)}</section>`;
}

async function hostHome(ctx: Ctx, values: { title?: string; city?: string; hours?: string }, error?: string) {
  const me = ctx.me;
  if (!isHost(me)) return null;
  const now = ctx.now();
  const events = await listHostedEvents(ctx.db, me.id);
  const list = events.length
    ? h`<section class="stack"><h2>Your events</h2><ul class="list">${events.map(
        (event) =>
          h`<li class="row"><span><a href="${`/e/${event.id}/host`}">${event.title}</a> <span class="muted small">${event.city}, ${formatDate(
            event.opens_at,
          )}, ${isEventOpen(event, now) ? "open" : "closed"}</span></span></li>`,
      )}</ul></section>`
    : null;
  return h`<div class="stack loose"><h1>Host an event</h1>${openForm(values, error)}${list}</div>`;
}

/**
 * GET /host
 * No session: a form that asks for a name and an optional link.
 * A session that is not a root: "waiting for approval", with the person's slug to give to the operator.
 * A root: the form to open an event (title, city, hours) and the events they host, newest first.
 */
export const hostStart: Handler = async (_req, ctx) => {
  const me = ctx.me;
  if (me === null) return respondHtml(layout({ title: "Host an event", body: signUpForm({}), me }));
  const home = await hostHome(ctx, {});
  if (home) return respondHtml(layout({ title: "Host an event", body: home, me }));
  const body = h`<div class="stack"><h1>Host an event</h1>
<p class="notice">${WAITING_LINE}</p>
<p>Give the operator this name:</p>
<p class="big">${me.slug}</p></div>`;
  return respondHtml(layout({ title: "Waiting for approval", body, me }));
};

/**
 * POST /host    fields: name, link (optional)
 * Creates the person, sets the cookie, redirects to /host. With a session already: only redirects.
 */
export const hostCreate: Handler = async (req, ctx) => {
  if (ctx.me !== null) return redirect("/host");
  const form = await readForm(req);
  const name = cleanName(form.name);
  if (name === null) {
    const body = signUpForm(form, `A name has 1 to ${NAME_MAX} characters.`);
    return respondHtml(layout({ title: "Host an event", body }), { status: 400 });
  }
  let link: string | null = null;
  if (form.link) {
    link = cleanLink(form.link);
    if (link === null) {
      return respondHtml(layout({ title: "Host an event", body: signUpForm(form, LINK_RULE) }), { status: 400 });
    }
  }
  const { setCookie } = await createPerson(ctx, { name, publicUrl: link });
  return redirect("/host", setCookie);
};

/**
 * POST /events    fields: title, city, hours (1 to EVENT_MAX_HOURS, default EVENT_DEFAULT_HOURS)
 * Root only (403 otherwise). Opens an event from now. The host is checked in to their own event.
 * Redirects to /e/:event/host.
 */
export const openEvent: Handler = async (req, ctx) => {
  if (!isHost(ctx.me)) return errorPage(403, "Only a host approved by the operator can open an event.");
  const form = await readForm(req);
  const title = cleanTitle(form.title);
  const city = cleanTitle(form.city);
  const hoursText = form.hours ?? "";
  const hours = hoursText === "" ? EVENT_DEFAULT_HOURS : /^\d{1,3}$/.test(hoursText) ? Number(hoursText) : Number.NaN;
  let error: string | null = null;
  if (title === null) error = `A title has 1 to ${TITLE_MAX} characters.`;
  else if (city === null) error = `A city has 1 to ${TITLE_MAX} characters.`;
  else if (!(hours >= 1 && hours <= EVENT_MAX_HOURS)) error = `Hours is a whole number from 1 to ${EVENT_MAX_HOURS}.`;
  if (error !== null || title === null || city === null) {
    const body = await hostHome(ctx, form, error ?? undefined);
    return respondHtml(layout({ title: "Host an event", body: body ?? h``, me: ctx.me }), { status: 400 });
  }
  const event = await openEventRow(ctx.db, ctx.me.id, { title, city, hours }, ctx.now());
  return redirect(`/e/${event.id}/host`);
};

// ---------- the host's screen ----------

/** The event, when the signed-in person is its host. Otherwise the refusal to send. */
async function hostedEvent(ctx: Ctx, eventId: string): Promise<EventRow | Response> {
  const event = await getEvent(ctx.db, eventId);
  if (event === null) return errorPage(404, "There is no such event.");
  // The host of this event, and still a host: approved by the operator and not removed.
  if (!isHost(ctx.me) || ctx.me.id !== event.host_id) return errorPage(403, "Only the host of this event sees this.");
  return event;
}

async function codeFragment(ctx: Ctx, event: EventRow): Promise<SafeHtml> {
  const now = ctx.now();
  if (!isEventOpen(event, now)) return h`<p class="notice">${CLOSED_LINE}</p>`;
  const code = await signCode(ctx.env.CODE_SECRET, { kind: "checkin", eventId: event.id, personId: "", iat: currentStep(now) });
  const url = `${ctx.origin}/c/${code}`;
  return h`<div class="stack tight">${qrBlock(qrSvg(url), SCAN_LINE)}${countdownLine(now)}<p class="small muted"><a href="${url}">Or open this link</a></p></div>`;
}

function firstName(name: string): string {
  const first = name.split(" ")[0] ?? name;
  return first.slice(0, LABEL_MAX);
}

async function roomFragment(ctx: Ctx, event: EventRow): Promise<SafeHtml> {
  const room = await listRoom(ctx.db, event.id);
  const active = room.filter((entry) => entry.removedAt === null && entry.person.removed_at === null);
  // The list: the host first, then everyone else newest first, so the latest arrival is at the top.
  // listRoom gives the order of arrival; its reverse keeps two arrivals in the same second in a steady order.
  const hostRows = room.filter((entry) => entry.person.id === event.host_id);
  const guestRows = room.filter((entry) => entry.person.id !== event.host_id).reverse();
  const items = [...hostRows, ...guestRows].map((entry) => {
    const isTheHost = entry.person.id === event.host_id;
    const action =
      entry.removedAt !== null
        ? h`<span class="muted small">Removed</span>`
        : isTheHost
          ? h`<span class="muted small">Host</span>`
          : // A link to a page that asks first: the list moves as people arrive, so a button here could hit the wrong row.
            linkButton(removeConfirmPath(event.id, entry.person.id), "Remove", "quiet");
    return h`<li class="row"><span>${entry.person.name} <span class="muted small">${formatTime(entry.checkedInAt)}</span></span>${action}</li>`;
  });
  // The map keeps the order of arrival, so a new arrival does not move the earlier dots.
  const nodes: MapNode[] = active.map((entry) => ({
    id: entry.person.id,
    label: firstName(entry.person.name),
    root: entry.person.id === event.host_id,
  }));
  const edges = await roomEdges(ctx.db, event.id, ctx.now());
  return h`<div class="stack"><h2>${active.length} checked in</h2>${roomMap(nodes, edges)}<ul class="list">${items}</ul></div>`;
}

/**
 * GET /e/:event/host
 * The host of this event only (403 otherwise). The screen for the room, wide layout:
 * the check-in code (poll /e/:event/host/code every 5 seconds), the room (poll /e/:event/host/room every 3 seconds),
 * the trust panel (poll /e/:event/host/trust every 10 seconds), and a button to close the event.
 */
export const hostScreen: Handler = async (_req, ctx, params) => {
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  const open = isEventOpen(event, ctx.now());
  const base = `/e/${event.id}`;
  const body = h`<div class="stack loose"><div class="two-col">
<section class="stack"><h1>${event.title}</h1><p class="muted">${event.city}, ${formatDate(event.opens_at)}</p>
${poll(`${base}/host/code`, CODE_POLL_SECONDS, await codeFragment(ctx, event))}</section>
<section class="stack">${poll(`${base}/host/room`, ROOM_POLL_SECONDS, await roomFragment(ctx, event))}
${poll(`${base}/host/trust`, TRUST_POLL_SECONDS, h``)}</section>
</div>
<div class="stack tight">${linkButton(`${base}/code`, "My own code", "quiet")}${
    open ? postButton(`${base}/host/close`, "Close the event", {}, "danger") : h`<p class="muted">${CLOSED_LINE}</p>`
  }</div></div>`;
  return respondHtml(layout({ title: event.title, body, wide: true, me: ctx.me }));
};

/**
 * GET /e/:event/host/code    fragment, host only
 * While the event is open: the QR of <origin>/c/<code>, where code is a "checkin" code issued at currentStep(now).
 * After it closed: a line that says the event is closed.
 */
export const hostCodeFragment: Handler = async (_req, ctx, params) => {
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  return respondHtml(await codeFragment(ctx, event));
};

/**
 * GET /e/:event/host/room    fragment, host only
 * Who is checked in (name, time), each with a Remove link to a page that asks first, the count of people in the room,
 * and the stamps completed at this event drawn as a small map: one dot per person, one line per stamp.
 */
export const hostRoomFragment: Handler = async (_req, ctx, params) => {
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  return respondHtml(await roomFragment(ctx, event));
};

/** The page that asks the host before removing one person. */
function removeConfirmPath(eventId: string, personId: string): string {
  return `/e/${eventId}/host/remove/${encodeURIComponent(personId)}`;
}

/** The question on the page that asks before a removal. */
export function removeQuestion(name: string, title: string): string {
  return `Remove ${name} from ${title}? Their stamps here stop counting, and the door will refuse them for this event.`;
}

/**
 * GET /e/:event/host/remove/:person
 * The host of this event only (403 otherwise, as the host's screen). Changes nothing: it asks first.
 * The question names the person and the event, with one button that posts to /e/:event/host/remove for that
 * person's id, and a link back to the host's screen. Someone who did not check in here: 404. The host: 400.
 * Someone already removed: says so, with no button.
 */
export const removeConfirm: Handler = async (_req, ctx, params) => {
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  const personId = params.person ?? "";
  if (personId === event.host_id) return errorPage(400, HOST_SELF_LINE);
  const found = await ctx.db.first<{ name: string; removed_at: number | null }>(
    "SELECT p.name AS name, c.removed_at AS removed_at FROM checkins c JOIN people p ON p.id = c.person_id WHERE c.event_id = ? AND c.person_id = ?",
    event.id,
    personId,
  );
  if (found === null) return errorPage(404, "That person did not check in to this event.");
  const back = linkButton(`/e/${event.id}/host`, "Back to the host's screen", "quiet");
  const body =
    found.removed_at !== null
      ? h`<div class="stack"><h1>Remove ${found.name}</h1><p class="notice">${found.name} was already removed from ${event.title}.</p>${back}</div>`
      : h`<div class="stack"><h1>Remove ${found.name}</h1><p>${removeQuestion(found.name, event.title)}</p>${postButton(
          `/e/${event.id}/host/remove`,
          `Remove ${found.name}`,
          { person: personId },
          "danger",
        )}${back}</div>`;
  return respondHtml(layout({ title: `Remove ${found.name}`, body, me: ctx.me }));
};

/**
 * POST /e/:event/host/remove    field: person
 * Host only. Sets removed_at on that check-in (the host cannot remove themselves). Redirects to /e/:event/host.
 * The room list does not post here: it links to the page above, which asks first.
 */
export const removePerson: Handler = async (req, ctx, params) => {
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  const form = await readForm(req);
  const personId = form.person ?? "";
  if (personId === event.host_id) return errorPage(400, HOST_SELF_LINE);
  const found = await ctx.db.first<{ person_id: string }>(
    "SELECT person_id FROM checkins WHERE event_id = ? AND person_id = ?",
    event.id,
    personId,
  );
  if (found === null) return errorPage(404, "That person did not check in to this event.");
  await removeCheckin(ctx.db, event.id, personId, ctx.now());
  return redirect(`/e/${event.id}/host`);
};

/**
 * POST /e/:event/host/close
 * Host only. Sets closes_at to now if the event is still open. Redirects to /e/:event/host.
 */
export const closeEvent: Handler = async (_req, ctx, params) => {
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  await closeEventNow(ctx.db, event.id, ctx.now());
  return redirect(`/e/${event.id}/host`);
};
