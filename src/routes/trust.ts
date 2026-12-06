// Slice: trust.
// The detector on live data, for the host of an event. The detector suggests and the host decides:
// an account is "flagged for review" by the detector, and "under review" only after the host pressed the button.
import { MIN_ACCOUNTS_WITH_STAMPS, type Suspect } from "../detector/rank";
import { flagsDiffer, listFlags, liveRanking, replaceFlags } from "../domain/flags";
import { getEvent } from "../domain/read";
import { errorPage, isSameOrigin, redirect, respondHtml } from "../lib/http";
import type { Ctx, EventRow, Handler, Person } from "../types";
import { h } from "../ui/html";
import { badge, postButton } from "../ui/layout";

export const DETECT_BUTTON = "Put the flagged accounts under review";
export const FLAGGED_LINE = "Flagged for review";
export const UNDER_REVIEW_LINE = "Under review";
export const NO_STAMPS_LINE = "No stamps yet";
export const NO_PATH_LINE = "No path to a host yet";
export const SCOPE_LINE = "The button applies to every account the detector flags, in every event, and takes out of review every account it no longer flags.";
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

/** Active check-ins at this event of people the operator did not remove. One query. */
function roomPeople(ctx: Ctx, eventId: string): Promise<Person[]> {
  return ctx.db.all<Person>(
    `SELECT p.id, p.slug, p.name, p.public_url, p.link_checked_at, p.met_link, p.is_root, p.removed_at, p.created_at
     FROM checkins c JOIN people p ON p.id = c.person_id
     WHERE c.event_id = ? AND c.removed_at IS NULL AND p.removed_at IS NULL
     ORDER BY c.created_at, p.name, p.id`,
    eventId,
  );
}

/**
 * GET /e/:event/host/trust    fragment, host only
 * Changes nothing. Ranks the live graph now and lists the people checked in to this event: the name, the steps from
 * a host, and for an account the detector flags, the reason exactly as rank.ts words it. Under
 * MIN_ACCOUNTS_WITH_STAMPS accounts with stamps, one sentence with the number. The button that writes the flags is
 * shown only when the detector's suspects differ from what the flags table holds.
 * A fixed number of queries whatever the size of the room: the session, the event, the graph (two), the room, the flags.
 */
export const trustFragment: Handler = async (_req, ctx, params) => {
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  const live = await liveRanking(ctx.db, ctx.now());
  const people = await roomPeople(ctx, event.id);
  const flags = await listFlags(ctx.db);

  const steps = new Map(live.ranked.map((r) => [r.id, r.steps]));
  const suspects = new Map<string, Suspect>(live.suspects.map((s) => [s.id, s]));
  const underReview = new Set(flags.map((flag) => flag.person_id));

  const items = people.map((person) => {
    const inGraph = steps.has(person.id);
    const where = inGraph ? stepsLine(steps.get(person.id) ?? null) : NO_STAMPS_LINE;
    const suspect = suspects.get(person.id);
    const review = underReview.has(person.id) ? badge("review") : null;
    const flagged = suspect ? h`<p class="small"><strong>${FLAGGED_LINE}.</strong> ${suspect.reason}</p>` : null;
    return h`<li class="stack tight"><div class="row"><span>${person.name} <span class="muted small">${where}</span></span>${review}</div>${flagged}</li>`;
  });

  const tooSmall =
    live.accountsWithStamps < MIN_ACCOUNTS_WITH_STAMPS ? h`<p class="notice">${tooSmallLine(live.accountsWithStamps)}</p>` : null;
  const action = flagsDiffer(flags, live.suspects)
    ? h`<div class="stack tight"><p class="small muted">${SCOPE_LINE}</p>${postButton(`/e/${event.id}/host/detect`, DETECT_BUTTON, {}, "danger")}</div>`
    : null;

  const body = h`<div class="stack"><h2>Trust in the room</h2>
<p class="small muted">Trust starts at hosts and flows along stamps. The detector suggests; you decide.</p>
${tooSmall}<ul class="list">${items}</ul>${action}</div>`;
  return respondHtml(body);
};

/**
 * POST /e/:event/host/detect
 * The event's host only (404 otherwise, nothing written). Ranks the live graph now and rewrites the flags table in
 * one batch to the detector's current suspects: person, score, reason, time of the run. Nothing named by the request
 * is written. An account that is no longer a suspect leaves the table. Redirects to /e/:event/host.
 */
export const runDetector: Handler = async (req, ctx, params) => {
  if (!isSameOrigin(req, ctx.origin)) return errorPage(403, "This form was sent from another site.");
  const event = await hostedEvent(ctx, params.event ?? "");
  if (event instanceof Response) return event;
  const now = ctx.now();
  const live = await liveRanking(ctx.db, now);
  await replaceFlags(ctx.db, live.suspects, now);
  return redirect(`/e/${event.id}/host`);
};
