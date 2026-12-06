// Slice: stamp.
// The stamp: two people at the same open event. One shows a code, the other scans it with the phone's camera,
// both read the same four characters, both confirm. The rules are in src/domain/stamps.ts and are checked there
// and nowhere else. This file reads a request, asks the domain and writes the page.
//
// A fragment answers 200 whenever it has something to say to the person whose page asked for it, a refusal
// included: the script keeps the old content on any other status, and a code left on a screen after its event
// closed would look alive. A whole page answers a refusal with its own status.
import { CLAIM } from "../brand";
import {
  CODE_MAX_AGE_SECONDS,
  PENDING_STAMP_SECONDS,
  STAMPS_PER_DAY,
  STAMPS_PER_HOUR,
  TICKET_MAX_AGE_SECONDS,
} from "../config";
import { nearSentence, readNear, shownMetres } from "../domain/near";
import { getCountingStamp, getEvent } from "../domain/read";
import * as stamps from "../domain/stamps";
import { type BadgeState, badgeState } from "../domain/trust";
import { matchCode } from "../lib/codes";
import { readForm, redirect, respondHtml } from "../lib/http";
import { cleanLink } from "../lib/validate";
import type { Ctx, EventRow, Handler, Person, Stamp } from "../types";
import { h, type SafeHtml } from "../ui/html";
import { badge, countdownLine, formatDate, formPost, hidden, layout, linkButton, poll, postButton, qrBlock } from "../ui/layout";
import { qrSvg } from "../ui/qr";

const POLL_SECONDS = 3;

function minutes(seconds: number): number {
  return Math.round(seconds / 60);
}

// ---------- the sentences ----------

const ONLY_WHILE_OPEN = "A stamp can only be made while its event is open.";
const CHECK_IN_FIRST = "You are not checked in at this event. Scan the code on the host's screen first.";
const OTHER_NOT_IN = "The other person is not checked in at this event.";
const NO_STAMP = "This stamp does not exist.";
const READ_ALOUD = "Read it aloud. Both screens must show the same code.";
const BAD_CODE = "This code is not valid. Ask them to show their code again.";
const OLD_CODE = `This code is too old. A code works for ${CODE_MAX_AGE_SECONDS} seconds. Ask them to show it again.`;
const BAD_TICKET = "This form is not valid. Scan their code again.";
const OLD_TICKET = `This took too long. After a scan you have ${minutes(TICKET_MAX_AGE_SECONDS)} minutes. Scan their code again.`;
const OTHER_ACCOUNT = "This form was made for another account. Scan their code again.";
// A spent ticket comes from the same code scanned again: it stays on the other screen until the next one shows.
const SPENT_TICKET = "This code was already used. Wait for the next one, then scan again.";
const RAN_OUT = `This stamp ran out of time. Both people have ${minutes(PENDING_STAMP_SECONDS)} minutes to confirm. Scan again.`;
const NO_LONGER_COUNTS = "This meeting no longer counts.";
const PAGE_SHOWS_IT = "Your page now shows it.";
const ONE_MORE = "One more person has to confirm you.";
const SOME_MORE = "More people have to confirm you.";
const SAME_HOST_IS_ONE = "The host at the door and a stamp with the same host count as one.";
const IN_REVIEW = "Your account is under review. Your page shows no badge until the review ends.";

function limitSentence(mine: boolean, limit: number, window: string): string {
  const who = mine ? "You have" : "The other person has";
  return `${who} reached the limit: ${limit} stamps in ${window}. Try again later.`;
}

/** The status and the one sentence for a broken rule. meId tells "you" from "the other person". */
function say(refusal: stamps.Refusal, meId: string | null): { status: number; sentence: string } {
  const mine = refusal.personId === undefined || refusal.personId === meId;
  switch (refusal.rule) {
    case "same_person":
      return { status: 400, sentence: "This is your own code. A stamp takes two people." };
    case "no_event":
      return { status: 404, sentence: "This event does not exist." };
    case "event_not_open_yet":
      return { status: 409, sentence: `This event has not opened yet. ${ONLY_WHILE_OPEN}` };
    case "event_closed":
      return { status: 409, sentence: `This event is closed. ${ONLY_WHILE_OPEN}` };
    case "no_person":
      return { status: 404, sentence: "This person does not exist." };
    case "under_review":
      return {
        status: 403,
        sentence: mine
          ? "This account is under review. It cannot make a stamp."
          : "The other person's account is under review. It cannot make a stamp.",
      };
    case "not_checked_in":
      return { status: 403, sentence: mine ? CHECK_IN_FIRST : OTHER_NOT_IN };
    case "removed_from_event":
      return { status: 403, sentence: mine ? "The host removed this account from this event." : OTHER_NOT_IN };
    case "already_stamped":
      return { status: 409, sentence: "You two already have a stamp from this event." };
    case "ticket_spent":
      return { status: 400, sentence: SPENT_TICKET };
    case "hour_limit":
      return { status: 429, sentence: limitSentence(mine, STAMPS_PER_HOUR, "an hour") };
    case "day_limit":
      return { status: 429, sentence: limitSentence(mine, STAMPS_PER_DAY, "a day") };
    case "not_found":
      return { status: 404, sentence: NO_STAMP };
    case "ran_out":
      return { status: 409, sentence: RAN_OUT };
    case "cannot_undo":
      return { status: 409, sentence: "Both people confirmed this stamp. It cannot be undone." };
    case "try_again":
      return { status: 409, sentence: "Something changed at the same moment. Try again." };
  }
}

const TITLES: Record<number, string> = {
  400: "That did not work",
  403: "Not allowed",
  404: "Not found",
  409: "That did not work",
  429: "Slow down",
};

/** A refusal: a normal page with one plain sentence, its status, and the way back. */
function refusalPage(ctx: Ctx, status: number, sentence: string, eventId?: string | null): Response {
  const title = TITLES[status] ?? "That did not work";
  const back = eventId
    ? linkButton(`/e/${eventId}`, "Back to the event", "quiet")
    : linkButton("/", "Back to the start", "quiet");
  const body = h`<div class="stack"><h1>${title}</h1><p class="error">${sentence}</p>${back}</div>`;
  return respondHtml(layout({ title, body, me: ctx.me }), { status });
}

function refusalFor(ctx: Ctx, refusal: stamps.Refusal, eventId?: string | null): Response {
  const { status, sentence } = say(refusal, ctx.me?.id ?? null);
  return refusalPage(ctx, status, sentence, refusal.rule === "no_event" ? null : eventId);
}

// ---------- views ----------

/**
 * A pending stamp, for one of its two people: the other person's name, the four characters, the line to read
 * them aloud, who has confirmed, my confirm button if I have not, and a quiet way to say no.
 * blocked is the sentence of the rule that keeps this stamp from being confirmed now, if there is one.
 */
async function pendingView(
  ctx: Ctx,
  stamp: Stamp,
  me: { id: string },
  other: { name: string },
  blocked: string | null,
): Promise<SafeHtml> {
  const match = await matchCode(ctx.env.CODE_SECRET, stamp.id);
  const showed = stamp.a_id === me.id;
  const mineOk = (showed ? stamp.a_ok_at : stamp.b_ok_at) !== null;
  const theirsOk = (showed ? stamp.b_ok_at : stamp.a_ok_at) !== null;
  const confirm = blocked !== null
    ? h`<p class="notice">${blocked}</p>`
    : mineOk
      ? null
      : postButton(`/stamps/${stamp.id}/confirm`, "The code matches");
  return h`<div class="stack"><p class="big">${other.name}</p><p class="code">${match}</p><p>${READ_ALOUD}</p><p class="muted">${
    mineOk ? "You confirmed." : "You have not confirmed yet."
  } ${theirsOk ? h`${other.name} confirmed.` : h`Waiting for ${other.name}.`}</p>${confirm}${postButton(
    `/stamps/${stamp.id}/reject`,
    "This is not who I met",
    {},
    "quiet",
  )}</div>`;
}

/**
 * The viewer's own badge at this moment, with one line about it. A stamp is one confirmation: the badge takes
 * CONFIRMATIONS_FOR_MET different people, so a person who just finished a stamp may not have it yet.
 * Only a person whose state is "met" reads the name of the badge. The other person's state is never shown here.
 */
function ownBadge(me: Person, state: BadgeState): SafeHtml {
  if (state.state === "met") {
    return h`${badge("met")}<p>${PAGE_SHOWS_IT} <a href="${`/p/${me.slug}`}">See your page</a></p>`;
  }
  if (state.state === "pending") {
    const missing = state.need - state.have === 1 ? ONE_MORE : SOME_MORE;
    return h`${badge("pending", `${state.have} of ${state.need}`)}<p>${missing} ${SAME_HOST_IS_ONE}</p>`;
  }
  return h`${badge("review")}<p>${IN_REVIEW}</p>`;
}

/**
 * A complete stamp that counts: both names and the claim, the event, the city, the date, the viewer's own badge
 * and the link to tell a friend.
 */
function completeView(stamp: Stamp, me: Person, other: Person, event: EventRow, mine: BadgeState): SafeHtml {
  const [first, second] = stamp.a_id === me.id ? [me, other] : [other, me];
  return h`<div class="stack"><p class="big">${first.name} and ${second.name} ${CLAIM}.</p><p class="muted">${event.title}, ${event.city}, ${formatDate(
    stamp.completed_at ?? stamp.created_at,
  )}</p>${ownBadge(me, mine)}${linkButton(`/me/links?stamp=${stamp.id}`, `Tell a friend about ${other.name}`)}${linkButton(
    `/p/${other.slug}`,
    `See ${other.name}'s page`,
    "quiet",
  )}</div>`;
}

interface StampView {
  stamp: Stamp;
  other: Person;
  event: EventRow;
  fragment: SafeHtml;
}

/**
 * The stamp as one of its two people sees it now. Null for anyone else, and for a stamp that does not exist.
 * The same number of queries whatever the two people have: four while it is pending, eight once it is complete.
 */
async function stampView(ctx: Ctx, stampId: string): Promise<StampView | null> {
  const me = ctx.me;
  if (me === null) return null;
  const stamp = await stamps.getStampOf(ctx.db, stampId, me.id);
  if (stamp === null) return null;
  const now = ctx.now();
  const facts = await stamps.readPair(ctx.db, stamp.event_id, me.id, stamps.otherOf(stamp, me.id), now);
  const event = facts.event;
  const other = facts.second?.person ?? null;
  if (other === null || event === null) return null;

  const state = stamps.stampState(stamp, now);
  let fragment: SafeHtml;
  if (state === "void") {
    fragment = h`<div class="stack"><p class="notice">${RAN_OUT}</p>${linkButton(`/e/${event.id}/code`, "Show my code", "quiet")}</div>`;
  } else if (state === "pending") {
    const pair = stamps.judgePair(facts, now);
    fragment = await pendingView(ctx, stamp, me, other, pair.ok ? null : say(pair.refusal, me.id).sentence);
  } else if ((await getCountingStamp(ctx.db, stamp.id, now)) !== null) {
    fragment = completeView(stamp, me, other, event, await badgeState(ctx.db, me, now));
  } else {
    // Complete, but it expired, or a check-in or a person of it was removed since.
    fragment = h`<p class="notice">${NO_LONGER_COUNTS}</p>`;
  }
  // The distance the two phones measured, when both did and both are close (src/domain/near.ts). Never a condition.
  const metres = shownMetres(await readNear(ctx.db, stamp.id, me.id));
  if (metres !== null) fragment = h`${fragment}<p class="muted">${nearSentence(metres)}</p>`;
  return { stamp, other, event, fragment };
}

type CodeView =
  | { ok: true; event: EventRow; fragment: SafeHtml }
  | { ok: false; status: number; sentence: string; event: EventRow | null; /** Has a check-in row at this event. */ member: boolean };

/**
 * What my code page shows for this event: a confirmation to give, a wait, or my code. Or why there is no code.
 * This is asked every few seconds by every open code page: three queries, whatever the number of stamps
 * (the event, me with my check-in, and the pending stamps I showed the code for with their people).
 */
async function codeView(ctx: Ctx, eventId: string): Promise<CodeView> {
  const now = ctx.now();
  const event = await getEvent(ctx.db, eventId);
  if (event === null) return { ok: false, ...say({ rule: "no_event" }, null), event: null, member: false };
  if (ctx.me === null) return { ok: false, status: 403, sentence: CHECK_IN_FIRST, event, member: false };
  const member = await stamps.readMember(ctx.db, event.id, ctx.me.id, now);
  if (member === null) return { ok: false, status: 403, sentence: CHECK_IN_FIRST, event, member: false };
  const me = member.person;
  const out = stamps.memberRefusal(member) ?? stamps.eventRefusal(event, now);
  if (out !== null) return { ok: false, ...say(out, me.id), event, member: member.checkin !== "none" };

  // A stamp I showed the code for comes before the code: first one I have not confirmed, then one I wait on.
  // A stamp the other person can no longer confirm is not in the list: it does not hold my screen.
  const shown = await stamps.listPendingShownBy(ctx.db, event.id, me.id, now);
  const toConfirm = shown.find(({ stamp }) => stamp.a_ok_at === null);
  if (toConfirm !== undefined) {
    return { ok: true, event, fragment: await pendingView(ctx, toConfirm.stamp, me, toConfirm.other, null) };
  }
  const waiting = shown[0];
  if (waiting !== undefined) {
    const fragment = h`<div class="stack"><p class="notice">Waiting for ${waiting.other.name}.</p>${linkButton(
      `/stamps/${waiting.stamp.id}`,
      "See this stamp",
      "quiet",
    )}</div>`;
    return { ok: true, event, fragment };
  }

  const url = `${ctx.origin}/s/${await stamps.stampCode(ctx.env.CODE_SECRET, event.id, me.id, now)}`;
  const fragment = h`<div class="stack tight">${qrBlock(
    qrSvg(url),
    "Ask them to scan this with their camera.",
  )}${countdownLine(now)}<p class="small muted"><a href="${url}">Or open this link</a></p></div>`;
  return { ok: true, event, fragment };
}

// ---------- handlers ----------

/**
 * GET /e/:event/code
 * My code for this event. Needs an active check-in and an open event (otherwise a page that explains why not).
 * The page polls /e/:event/code/live every 3 seconds.
 */
export const showCode: Handler = async (_req, ctx, params) => {
  const view = await codeView(ctx, params.event ?? "");
  if (!view.ok) return refusalPage(ctx, view.status, view.sentence, view.event?.id);
  const body = h`<div class="stack"><div class="stack tight"><h1>My code</h1><p class="muted">${view.event.title}, ${view.event.city}</p></div>${poll(
    `/e/${view.event.id}/code/live`,
    POLL_SECONDS,
    view.fragment,
  )}${linkButton(`/e/${view.event.id}`, "Back to the event", "quiet")}</div>`;
  return respondHtml(layout({ title: "My code", body, me: ctx.me }));
};

/**
 * GET /e/:event/code/live    fragment
 * If a pending stamp exists where I showed the code (a_id is me) and I have not confirmed: the other person's name,
 * the match code, a button that posts to /stamps/:stamp/confirm and a quiet one to /stamps/:stamp/reject.
 * If I confirmed and the other has not: a line that says who I am waiting for.
 * Otherwise: the QR of <origin>/s/<code>, where code is a "stamp" code for me, issued at currentStep(now),
 * with the same address as a plain link under it.
 * No code for me (the event closed, the host removed me): 200 with the sentence, so the screen stops showing a code.
 * Someone who never checked in gets 403, and 404 for an event that does not exist.
 */
export const showCodeFragment: Handler = async (_req, ctx, params) => {
  const view = await codeView(ctx, params.event ?? "");
  if (view.ok) return respondHtml(view.fragment);
  return respondHtml(h`<p class="notice">${view.sentence}</p>`, { status: view.member ? 200 : view.status });
};

/**
 * GET /s/:code
 * The page the scanner lands on. Never changes state.
 * No session or no active check-in at that event: says to check in first (scan the room's code).
 * A fresh "stamp" code: the other person's name and link, and a button "This is who I am with" that carries a
 * "stamp_ticket" made for the two of them: no other account can use it. The ticket is issued at the code's own
 * time, so loading this page again gives the same ticket: one scan, one ticket.
 * My own code, an old code, a closed event, a broken rule: a page that says so in one sentence.
 */
export const scanLanding: Handler = async (_req, ctx, params) => {
  const now = ctx.now();
  const code = await stamps.readStampCode(ctx.env.CODE_SECRET, params.code ?? "", now);
  if (!code.ok) return refusalPage(ctx, 400, code.reason === "expired" ? OLD_CODE : BAD_CODE);

  const me = ctx.me;
  if (me === null) {
    const event = await getEvent(ctx.db, code.eventId);
    const out = event === null ? { rule: "no_event" as const } : stamps.eventRefusal(event, now);
    if (out !== null) return refusalFor(ctx, out);
    return refusalPage(ctx, 403, CHECK_IN_FIRST);
  }

  const check = await stamps.checkStart(ctx.db, { eventId: code.eventId, showerId: code.showerId, scannerId: me.id, now });
  if (!check.ok) return refusalFor(ctx, check.refusal, code.eventId);

  const { event, shower } = check;
  // Issued at the code's own time: every load of this page by this scanner gives the same ticket, spent once.
  const ticket = await stamps.scanTicket(ctx.env.CODE_SECRET, code, me.id, now);
  // Stored only after cleanLink, and checked again here: a link that would not pass today is not shown.
  const link = cleanLink(shower.public_url ?? undefined);
  const body = h`<div class="stack"><div class="stack tight"><h1>Who are you with?</h1><p class="muted">${event.title}, ${event.city}</p></div><p class="big">${shower.name}</p>${
    link !== null ? h`<p><a href="${link}" rel="noopener noreferrer">${new URL(link).hostname}</a></p>` : null
  }${formPost("/s", hidden("ticket", ticket), "This is who I am with")}${linkButton(
    `/e/${event.id}`,
    "This is not who I am with",
    "quiet",
  )}</div>`;
  return respondHtml(layout({ title: "Who are you with?", body, me }));
};

/**
 * POST /s    field: ticket
 * Verifies the ticket and every rule above, then creates the pending stamp (a_id: who showed, b_id: me).
 * A pending stamp between the same two people at this event that is still alive is reused, not duplicated.
 * Redirects to /stamps/:stamp. A broken rule gives a page that names the rule in one sentence.
 * A ticket works once: its signature is written to spent_tickets in the same batch that starts the stamp, so
 * the same ticket sent again starts nothing and writes nothing. What it answers depends on the stamp of the two:
 *   - still pending (a second tap on the button): 303 to /stamps/:stamp, the same place the first tap went;
 *   - no pending stamp ("This is not who I met" deleted it): 400, "This code was already used. Wait for the next
 *     one, then scan again." The same code stays on the other screen until the next one shows.
 * Only the account the ticket was made for gets either answer, and every other rule is named first, as before
 * (a closed event, a removed person, a pair whose stamp is complete).
 * To carry on after that, a person scans a new code (the screen shows one every CODE_STEP_SECONDS): every new
 * code gives a new ticket. The same code scanned again gives the same ticket, already spent.
 */
export const startStamp: Handler = async (req, ctx) => {
  const now = ctx.now();
  const form = await readForm(req);
  const ticket = await stamps.readStampTicket(ctx.env.CODE_SECRET, form.ticket ?? "", now);
  if (!ticket.ok) return refusalPage(ctx, 400, ticket.reason === "expired" ? OLD_TICKET : BAD_TICKET);
  const me = ctx.me;
  if (me === null) return refusalPage(ctx, 403, CHECK_IN_FIRST);
  if (ticket.scannerId !== me.id) return refusalPage(ctx, 403, OTHER_ACCOUNT);

  const result = await stamps.startStamp(
    ctx.db,
    { eventId: ticket.eventId, showerId: ticket.showerId, scannerId: me.id, now },
    ticket.nonce,
  );
  if (result.ok) return redirect(`/stamps/${result.stamp.id}`);
  if (result.refusal.rule === "ticket_spent") {
    // A second tap on the button sends the same ticket again. It started nothing and nothing was written.
    // While the stamp of these two is still pending, the person belongs on its page: where the first tap went.
    // The row is read now, after the refusal: the first tap may have written it a moment ago.
    const pending = await stamps.getPendingStampOfPair(ctx.db, ticket.eventId, ticket.showerId, me.id, now);
    if (pending !== null) return redirect(`/stamps/${pending.id}`);
  }
  return refusalFor(ctx, result.refusal, ticket.eventId);
};

/**
 * GET /stamps/:stamp
 * Only its two people (404 for anyone else). Polls /stamps/:stamp/live every 3 seconds.
 */
export const stampPage: Handler = async (_req, ctx, params) => {
  const view = await stampView(ctx, params.stamp ?? "");
  if (view === null) return refusalPage(ctx, 404, NO_STAMP);
  const title = `Stamp with ${view.other.name}`;
  const body = h`<div class="stack"><div class="stack tight"><h1>${title}</h1><p class="muted">${view.event.title}, ${view.event.city}</p></div>${poll(
    `/stamps/${view.stamp.id}/live`,
    POLL_SECONDS,
    view.fragment,
  )}${linkButton(`/e/${view.event.id}`, "Back to the event", "quiet")}</div>`;
  return respondHtml(layout({ title, body, me: ctx.me }));
};

/**
 * GET /stamps/:stamp/live    fragment, only its two people
 * Pending: the match code in large type, the line "Read it aloud. Both screens must show the same code.",
 * who has confirmed, and my confirm button if I have not.
 * Complete: both names and the claim, the event, the date, MY OWN badge at this moment (the badge when my state
 * is "met", "Not yet" with what is missing below that, or the review mark), and a link to /me/links?stamp=:stamp
 * ("Tell a friend"). Never the other person's badge.
 * Complete but no longer counting (expired, a check-in or a person removed): one line that says so, and no badge.
 * Void: says the stamp ran out of time and to scan again.
 */
export const stampFragment: Handler = async (_req, ctx, params) => {
  const view = await stampView(ctx, params.stamp ?? "");
  if (view === null) return respondHtml(h`<p class="error">${NO_STAMP}</p>`, { status: 404 });
  return respondHtml(view.fragment);
};

/**
 * POST /stamps/:stamp/confirm
 * Only its two people. Marks my side. When both sides are marked: completed_at = now, expires_at = now + STAMP_TTL_SECONDS.
 * Only while the stamp is pending, the event is open and both people are still checked in.
 * Redirects to /stamps/:stamp.
 */
export const confirmStamp: Handler = async (_req, ctx, params) => {
  if (ctx.me === null) return refusalPage(ctx, 404, NO_STAMP);
  const result = await stamps.confirmStamp(ctx.db, params.stamp ?? "", ctx.me.id, ctx.now());
  if (!result.ok) return refusalFor(ctx, result.refusal);
  return redirect(`/stamps/${result.stamp.id}`);
};

/**
 * POST /stamps/:stamp/reject
 * Only its two people, only while pending. Deletes the stamp ("this is not who I met"). Redirects to /e/:event.
 */
export const rejectStamp: Handler = async (_req, ctx, params) => {
  if (ctx.me === null) return refusalPage(ctx, 404, NO_STAMP);
  const result = await stamps.rejectStamp(ctx.db, params.stamp ?? "", ctx.me.id);
  if (!result.ok) return refusalFor(ctx, result.refusal);
  return redirect(`/e/${result.eventId}`);
};
