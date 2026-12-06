// Slice: profile.
// What the world sees about one person, and what a person sees about themselves.
// Never a bare count: a number of people appears only next to where the trust comes from.
// A stranger never sees the list of who met whom.
import { BADGE_MEANING, BADGE_NAME, CLAIM } from "../brand";
import { ALLOWED_LINK_HOSTS, LINK_MAX, NAME_MAX } from "../config";
import { getCountingStamp, getEvent, getPerson, getPersonBySlug, listCountingStamps } from "../domain/read";
import { badgeState, type BadgeState, mutualConfirmers, stepsFromHost } from "../domain/trust";
import { errorPage, readForm, redirect, respondHtml } from "../lib/http";
import { cleanLink, cleanName } from "../lib/validate";
import type { Ctx, Db, EventRow, Handler, Person, Stamp } from "../types";
import { h, type SafeHtml } from "../ui/html";
import { badge, field, formatDate, formPost, layout, linkButton } from "../ui/layout";

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** A small number of the protocol as a word: 2 is "two". */
function word(count: number): string {
  return WORDS[count] ?? String(count);
}

function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The host name of a stored link, as the text of the link: "stan.store". www. is left out. */
function hostOf(link: string): string {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return link;
  }
}

/** The badge with its one line: the meaning when met, "1 of 2" while pending. */
function badgeBlock(state: BadgeState): SafeHtml {
  if (state.state === "met") return badge("met", BADGE_MEANING);
  if (state.state === "pending") return badge("pending", `${state.have} of ${state.need}`);
  return badge("review");
}

/** One sentence on what the badge still needs, for the person themselves. */
function whatIsMissing(state: BadgeState): string {
  if (state.state === "review") return "Your account is under review. It shows no badge until the review ends.";
  if (state.state === "met") return `You are ${BADGE_NAME}: ${BADGE_MEANING}.`;
  const missing = state.need - state.have;
  if (missing === 1) return "One more person has to confirm you.";
  return `${capitalized(word(missing))} different people have to confirm you. Check in at an event: the host at the door is the first.`;
}

/** The other person of a stamp. */
function otherOf(stamp: Stamp, personId: string): string {
  return stamp.a_id === personId ? stamp.b_id : stamp.a_id;
}

async function eventsById(db: Db, stamps: Stamp[]): Promise<Map<string, EventRow>> {
  const events = new Map<string, EventRow>();
  for (const stamp of stamps) {
    if (events.has(stamp.event_id)) continue;
    const event = await getEvent(db, stamp.event_id);
    if (event) events.set(event.id, event);
  }
  return events;
}

function stepsLine(steps: number | null): string {
  if (steps === null) return "No path to a host yet.";
  if (steps === 0) return "A host: trust starts here.";
  return steps === 1 ? "1 step from a host." : `${steps} steps from a host.`;
}

/** What people the viewer met wrote about this person, from referrals whose stamp still counts. */
async function whatTheyWrote(ctx: Ctx, viewerId: string, person: Person, metIds: Set<string>): Promise<SafeHtml | null> {
  const rows = await ctx.db.all<{ slug: string; note_raw: string; stamp_id: string; author_id: string; author: string }>(
    `SELECT r.slug, r.note_raw, r.stamp_id, r.author_id, p.name AS author
     FROM referrals r JOIN people p ON p.id = r.author_id
     WHERE r.subject_id = ? AND r.author_id <> ? ORDER BY r.created_at DESC, r.id`,
    person.id,
    viewerId,
  );
  const items: SafeHtml[] = [];
  for (const row of rows) {
    if (!metIds.has(row.author_id)) continue;
    if ((await getCountingStamp(ctx.db, row.stamp_id, ctx.now())) === null) continue;
    items.push(h`<li><a href="/r/${row.slug}">${row.author}, whom you met, wrote: ${row.note_raw}</a></li>`);
  }
  if (items.length === 0) return null;
  return h`<section class="stack tight"><h2>What people you met wrote</h2><ul class="list">${items}</ul></section>`;
}

/**
 * GET /p/:slug    public
 * Name, link (with "link checked" when link_checked_at is set), and the badge:
 * "met" at CONFIRMATIONS_FOR_MET different confirmers, "pending" below it ("1 of 2"), "review" when the person is in flags or removed.
 * Where the trust comes from, in this order of preference: for a signed-in viewer, "You met <name> on <date> at <event>"
 * or "<n> people you have met also met <name>" (with their names); for anyone, "<n> steps from a host" and the last
 * meeting (date, event, city).
 * A signed-in viewer also sees what people they met wrote about this person (links to /r/:slug), and, only when the
 * viewer has a counting stamp with this person, the person's link "for people who met" them.
 * A stranger sees no name of who met this person.
 */
export const profilePage: Handler = async (_req, ctx, params) => {
  const person = await getPersonBySlug(ctx.db, params.slug ?? "");
  if (person === null) return errorPage(404, "There is no page at this address.");
  const now = ctx.now();
  const state = await badgeState(ctx.db, person, now);
  const steps = await stepsFromHost(ctx.db, person.id, now);
  const stamps = await listCountingStamps(ctx.db, person.id, now);
  const events = await eventsById(ctx.db, stamps);

  const viewer = ctx.me;
  const parts: SafeHtml[] = [];
  let metLink: SafeHtml | null = null;
  let wrote: SafeHtml | null = null;

  if (viewer && viewer.id === person.id) {
    parts.push(h`<p class="notice">This is your public page. ${linkButton("/me", "Back to my page", "quiet")}</p>`);
  } else if (viewer) {
    const together = stamps.find((stamp) => otherOf(stamp, person.id) === viewer.id);
    if (together) {
      const event = events.get(together.event_id);
      parts.push(
        h`<p class="big">You met ${person.name} on ${formatDate(together.completed_at ?? together.created_at)} at ${event?.title ?? "an event"}.</p>`,
      );
      if (person.met_link) {
        metLink = h`<p>For people who met ${person.name}: <a href="${person.met_link}">${hostOf(person.met_link)}</a></p>`;
      }
    } else {
      const mutual = await mutualConfirmers(ctx.db, viewer.id, person.id, now);
      if (mutual.length > 0) {
        const names = mutual.map((other, index) => h`${index > 0 ? ", " : ""}<a href="/p/${other.slug}">${other.name}</a>`);
        const lead = mutual.length === 1 ? "1 person you have met also met" : `${mutual.length} people you have met also met`;
        parts.push(h`<p>${lead} ${person.name}: ${names}. Ask one of them to introduce you.</p>`);
      }
    }
    const metIds = new Set(
      (await listCountingStamps(ctx.db, viewer.id, now)).map((stamp) => otherOf(stamp, viewer.id)),
    );
    wrote = await whatTheyWrote(ctx, viewer.id, person, metIds);
  }

  parts.push(h`<p>${stepsLine(steps)}</p>`);
  const last = stamps[0];
  if (last) {
    const event = events.get(last.event_id);
    parts.push(
      h`<p>Last ${CLAIM}: ${formatDate(last.completed_at ?? last.created_at)}, ${event?.title ?? ""}, ${event?.city ?? ""}.</p>`,
    );
  } else {
    parts.push(h`<p class="muted">No stamp that counts yet.</p>`);
  }

  const link = person.public_url
    ? h`<p><a href="${person.public_url}">${hostOf(person.public_url)}</a>${
        person.link_checked_at !== null ? h` <span class="muted small">link checked</span>` : null
      }</p>`
    : null;

  const body = h`<div class="stack loose">
<div class="stack tight"><h1>${person.name}</h1>${link}</div>
${badgeBlock(state)}
<section class="stack tight"><h2>Where this comes from</h2>${parts}</section>
${metLink}${wrote}
</div>`;
  return respondHtml(layout({ title: person.name, body, me: ctx.me }));
};

/** The /me page of a signed-in person. error and typed: the form again after a refusal. */
async function renderMe(ctx: Ctx, me: Person, error?: string, typed?: { name: string; link: string }): Promise<Response> {
  const now = ctx.now();
  const state = await badgeState(ctx.db, me, now);
  const stamps = await listCountingStamps(ctx.db, me.id, now);
  const events = await eventsById(ctx.db, stamps);

  const met: SafeHtml[] = [];
  for (const stamp of stamps) {
    const other = await getPerson(ctx.db, otherOf(stamp, me.id));
    if (!other) continue;
    const event = events.get(stamp.event_id);
    met.push(h`<li class="row"><span><a href="/p/${other.slug}">${other.name}</a> <span class="muted small">${
      event?.title ?? ""
    }, ${formatDate(stamp.completed_at ?? stamp.created_at)}</span></span><a href="/me/links?stamp=${stamp.id}">Tell a friend</a></li>`);
  }

  const open = await ctx.db.all<{ id: string; title: string }>(
    `SELECT e.id, e.title FROM checkins c JOIN events e ON e.id = c.event_id
     WHERE c.person_id = ? AND c.removed_at IS NULL AND e.opens_at <= ? AND e.closes_at > ? ORDER BY e.opens_at DESC`,
    me.id,
    now,
    now,
  );

  const address = `${ctx.origin}/p/${me.slug}`;
  const form = formPost(
    "/me",
    h`${field("Your name", "name", { value: typed?.name ?? me.name, required: true, maxLength: NAME_MAX, autocomplete: "name" })}${field(
      "Your link",
      "link",
      {
        value: typed?.link ?? me.public_url ?? "",
        maxLength: LINK_MAX,
        type: "url",
        hint: `Optional. One of: ${ALLOWED_LINK_HOSTS.join(", ")}.`,
      },
    )}`,
    "Save",
  );

  const body = h`<div class="stack loose">
<h1>${me.name}</h1>
${error ? h`<p class="error">${error}</p>` : null}
<section class="stack tight">${badgeBlock(state)}<p>${whatIsMissing(state)}</p></section>
<section class="stack tight"><h2>Your public page</h2><p class="copy">${address}</p>${linkButton(`/p/${me.slug}`, "Open it", "quiet")}</section>
<section class="stack tight"><h2>Name and link</h2>${form}</section>
<section class="stack tight"><h2>People you met</h2>${
    met.length > 0 ? h`<ul class="list">${met}</ul>` : h`<p class="muted">No stamp that counts yet.</p>`
  }</section>
${
  open.length > 0
    ? h`<section class="stack tight"><h2>Events you are at</h2><ul class="list">${open.map(
        (event) => h`<li><a href="/e/${event.id}">${event.title}</a></li>`,
      )}</ul></section>`
    : null
}
<section class="stack tight"><h2>More</h2><ul class="list">
<li><a href="/me/links">Your links</a></li>
<li><a href="/me/site">Your page on your site</a></li>
<li><a href="/me/device">Use this account on another device</a></li>
</ul></section>
</div>`;
  return respondHtml(layout({ title: "My page", body, me }), { status: error ? 400 : 200 });
}

/**
 * GET /me
 * No session: how to get one (check in at an event, or /host). With one: my badge and what is missing for it,
 * my public page link, the form for name and link (posts to /me), the people I met (name, event, date, link to their page,
 * "Tell a friend" to /me/links?stamp=:stamp), links to /me/links, /me/site, /me/device and to events I am checked in to
 * that are still open.
 */
export const mePage: Handler = async (_req, ctx) => {
  if (ctx.me === null) {
    const body = h`<div class="stack loose">
<h1>My page</h1>
<p>There is no account in this browser yet.</p>
<p>Go to an event and scan the code on the host's screen with your camera. That makes your account.</p>
${linkButton("/host", "Host an event", "quiet")}
</div>`;
    return respondHtml(layout({ title: "My page", body }));
  }
  return renderMe(ctx, ctx.me);
};

/**
 * POST /me    fields: name, link
 * Updates my name and public link (cleanName, cleanLink). An empty link clears it. Changing the link clears
 * link_checked_at. Redirects to /me. A bad name or a link outside the allowed sites shows the page again (400).
 */
export const updateMe: Handler = async (req, ctx) => {
  const me = ctx.me;
  if (me === null) return errorPage(403, "There is no account in this browser. Check in at an event first.");
  const form = await readForm(req);
  const typed = { name: form.name ?? "", link: form.link ?? "" };
  const name = cleanName(form.name);
  if (name === null) {
    return renderMe(ctx, me, `A name has 1 to ${NAME_MAX} characters.`, typed);
  }
  let link: string | null = null;
  if (typed.link !== "") {
    link = cleanLink(typed.link);
    if (link === null) {
      return renderMe(ctx, me, `A link must start with https and be on one of these sites: ${ALLOWED_LINK_HOSTS.join(", ")}.`, typed);
    }
  }
  if (link === me.public_url) {
    await ctx.db.run("UPDATE people SET name = ? WHERE id = ?", name, me.id);
  } else {
    await ctx.db.run("UPDATE people SET name = ?, public_url = ?, link_checked_at = NULL WHERE id = ?", name, link, me.id);
  }
  return redirect("/me");
};
