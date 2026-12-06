// Slice: trust.
// The detector on live data, for the host of an event. The detector suggests and the host decides:
// an account is "flagged for review" by the detector, and "under review" only after the host pressed the button.
// A host decides about their own room: the button writes and clears only rows of people checked in to this event.
import { MIN_ACCOUNTS_WITH_STAMPS, REASON_NO_PATH, type Suspect } from "../detector/rank";
import { flagsDiffer, hostHasStampIn, listRoomFlags, liveRanking, suspectsIn, writeRoomFlags } from "../domain/flags";
import { getEvent } from "../domain/read";
import { errorPage, isSameOrigin, redirect, respondHtml } from "../lib/http";
import type { Ctx, EventRow, Handler, Person } from "../types";
import { h, type SafeHtml } from "../ui/html";
import { badge, postButton } from "../ui/layout";

export const DETECT_BUTTON = "Put the flagged accounts under review";
export const FLAGGED_LINE = "Flagged for review";
export const UNDER_REVIEW_LINE = "Under review";
export const NO_STAMPS_LINE = "No stamps yet";
export const NO_PATH_LINE = "No chain of stamps to a host yet";
export const SCOPE_LINE =
  "The button applies to the flagged accounts of this room only. It puts them under review, and takes out of review the people of this room it no longer flags.";
export const NO_HOST_STAMP_LINE =
  "The detector follows stamps that start at a host. You have not stamped with anyone in this room yet, so it has nothing to follow here. Stamp with a few people first.";
export const NO_PATH_HELP_LINE =
  "An account with no chain of stamps to a host is not accused of anything. Stamp with it, or with someone it met, and it gets a chain.";
export const NOT_HOST_LINE = "There is no such page.";

/** One sentence for a room too small to judge, with the number of accounts that have stamps. */
export function tooSmallLine(accountsWithStamps: number): string {
  return `Only ${accountsWithStamps} accounts have stamps so far. The detector needs at least ${MIN_ACCOUNTS_WITH_STAMPS} to judge, so it flags no one yet.`;
}

/** "1 step from a host", "3 steps from a host", or the line for no path. 0 is the host itself. */
export function stepsLine(steps: number | null): string {
  if (steps === null) return NO_PATH_LINE;
  if (steps === 0) return "Host";
  return steps === 1 ? "1 step from a host" : `${steps} steps from a host`;
}

/**
 * The event, when the signed-in person is its host and is still a host approved by the operator (is_root = 1, not
 * removed). Anyone else, and an event that does not exist, gets the same 404: the page does not say which.
 */
async function hostedEvent(ctx: Ctx, eventId: string): Promise<EventRow | Response> {
  const event = await getEvent(ctx.db, eventId);
  const me = ctx.me;
  if (event === null || me === null || me.id !== event.host_id || me.is_root !== 1 || me.removed_at !== null) {
    return errorPage(404, NOT_HOST_LINE);
  }
  return event;
}

interface Room {
  /** The list on the panel: active check-ins at this event of people the operator did not remove. */
  people: Person[];
  /** Everyone with a check-in at this event, removed or not: the people whose flag rows the button keeps in step. */
  allIds: string[];
}

/** The room of this event, and everyone who ever checked in to it. One query. */
async function roomPeople(ctx: Ctx, eventId: string): Promise<Room> {
  const rows = await ctx.db.all<Person & { checkin_removed_at: number | null }>(
    `SELECT p.id, p.slug, p.name, p.public_url, p.link_checked_at, p.met_link, p.is_root, p.removed_at, p.created_at,
            c.removed_at AS checkin_removed_at
     FROM checkins c JOIN people p ON p.id = c.person_id
     WHERE c.event_id = ?
     ORDER BY c.created_at, p.name, p.id`,
    eventId,
  );
  const people = rows
    .filter((row) => row.checkin_removed_at === null && row.removed_at === null)
    .map(({ checkin_removed_at: _drop, ...person }) => person);
  return { people, allIds: rows.map((row) => row.id) };
}

/**
 * GET /e/:event/host/trust    fragment, host only
 * Changes nothing. Ranks the whole live graph now (trust flows across events) and lists the people checked in to this
 * event: the name, the steps from a host, and for an account the detector flags, the reason exactly as rank.ts words
 * it. Under MIN_ACCOUNTS_WITH_STAMPS accounts with stamps, one sentence with the number. When the host has no counting
 * stamp with anyone in the room, one notice in place of the flags and the button. The button is shown only when what
 * the detector says about everyone with a check-in here (removed at the door or not) differs from what the flags
 * table holds for them.
 * A fixed number of queries whatever the size of the room: the session, the event, the graph (two), the room, the
 * room's flags.
 */
export const trustFragment: Handler = async (_req, ctx, params) => {
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  const live = await liveRanking(ctx.db, ctx.now());
  const { people, allIds } = await roomPeople(ctx, event.id);
  const flags = await listRoomFlags(ctx.db, event.id);

  const roomIds = people.map((person) => person.id);
  const followable = hostHasStampIn(live.graph, event.host_id, roomIds);
  const roomSuspects = followable ? suspectsIn(live.suspects, roomIds) : [];
  // The button compares over everyone with a check-in here, so a stale row of a guest removed at the door shows it.
  const keptSuspects = followable ? suspectsIn(live.suspects, allIds) : [];
  const steps = new Map(live.ranked.map((r) => [r.id, r.steps]));
  const suspects = new Map<string, Suspect>(roomSuspects.map((s) => [s.id, s]));
  const underReview = new Set(flags.map((flag) => flag.person_id));

  const items = people.map((person) => {
    const inGraph = steps.has(person.id);
    const where = inGraph ? stepsLine(steps.get(person.id) ?? null) : NO_STAMPS_LINE;
    const suspect = suspects.get(person.id);
    const review = underReview.has(person.id) ? badge("review") : null;
    const flagged = suspect ? h`<p class="small"><strong>${FLAGGED_LINE}.</strong> ${suspect.reason}</p>` : null;
    return h`<li class="stack tight"><div class="row"><span>${person.name} <span class="muted small">${where}</span></span>${review}</div>${flagged}</li>`;
  });

  let notice: SafeHtml | null = null;
  if (!followable) notice = h`<p class="notice">${NO_HOST_STAMP_LINE}</p>`;
  else if (live.accountsWithStamps < MIN_ACCOUNTS_WITH_STAMPS) {
    notice = h`<p class="notice">${tooSmallLine(live.accountsWithStamps)}</p>`;
  }
  const noPathHelp = roomSuspects.some((s) => s.reason === REASON_NO_PATH)
    ? h`<p class="small muted">${NO_PATH_HELP_LINE}</p>`
    : null;
  const action =
    followable && flagsDiffer(flags, keptSuspects)
      ? h`<div class="stack tight"><p class="small muted">${SCOPE_LINE}</p>${postButton(`/e/${event.id}/host/detect`, DETECT_BUTTON, {}, "danger")}</div>`
      : null;

  const body = h`<div class="stack"><h2>Trust in the room</h2>
<p class="small muted">Trust starts at hosts and flows along stamps. The detector suggests; you decide.</p>
${notice}<ul class="list">${items}</ul>${noPathHelp}${action}</div>`;
  return respondHtml(body);
};

/**
 * POST /e/:event/host/detect
 * The event's host only (404 otherwise, nothing written). Ranks the whole live graph now and, in one batch, makes the
 * flags rows of everyone with a check-in at this event (removed at the door or not) hold the detector's current
 * suspects among them: person, score, reason, time of the run. A person it no longer flags leaves the table. Rows of
 * people who never checked in here are left exactly as they are. Nothing named by the request is written. When the host has no counting stamp
 * with anyone in the room, 409 with the notice and nothing written. Redirects to /e/:event/host.
 */
export const runDetector: Handler = async (req, ctx, params) => {
  if (!isSameOrigin(req, ctx.origin)) return errorPage(403, "This form was sent from another site.");
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  const now = ctx.now();
  const live = await liveRanking(ctx.db, now);
  const { people, allIds } = await roomPeople(ctx, event.id);
  const roomIds = people.map((person) => person.id);
  if (!hostHasStampIn(live.graph, event.host_id, roomIds)) return errorPage(409, NO_HOST_STAMP_LINE);
  await writeRoomFlags(ctx.db, allIds, live.suspects, now);
  return redirect(`/e/${event.id}/host`);
};
