// Slice: referral.
// The supporter's link: how a person who met someone reaches their own friends.
// After a stamp, each side may write one sentence and gets one link per stamp.
import { CLAIM } from "../brand";
import { NOTE_MAX } from "../config";
import { writeNote } from "../domain/note";
import { getCountingStamp, getEvent, getPerson, listCountingStamps } from "../domain/read";
import {
  canWriteReferral,
  getReferralBySlug,
  listReferralsAbout,
  listReferralsBy,
  listReferralsFromPeopleMet,
  productClaimIn,
  recordVisit,
  visitCounts,
  type VisitCounts,
} from "../domain/referrals";
import { isUniqueViolation } from "../lib/db";
import { errorPage, readForm, redirect, respondHtml } from "../lib/http";
import { newId } from "../lib/ids";
import { cleanLink, cleanNote } from "../lib/validate";
import { h, type SafeHtml } from "../ui/html";
import { field, formPost, formatDate, hidden, layout, linkButton } from "../ui/layout";
import type { Ctx, Handler, Person, Referral } from "../types";

const TITLE = "My links";

/** Looks people up once per page. */
function personCache(ctx: Ctx): (id: string) => Promise<Person | null> {
  const seen = new Map<string, Promise<Person | null>>();
  return (id) => {
    let found = seen.get(id);
    if (!found) {
      found = getPerson(ctx.db, id);
      seen.set(id, found);
    }
    return found;
  };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "opened 3 times, 1 click": counts of visits, never of people. */
function brought(counts: VisitCounts): string {
  return `opened ${plural(counts.opens, "time", "times")}, ${plural(counts.clicks, "click", "clicks")}`;
}

function linkAddress(ctx: Ctx, referral: Referral): string {
  return `${ctx.origin}/r/${referral.slug}`;
}

/** The host name of a stored link, without "www.", or null when there is none or it is not an allowed link. */
function siteOf(publicUrl: string | null): string | null {
  const link = cleanLink(publicUrl ?? undefined);
  return link ? new URL(link).hostname.replace(/^www\./, "") : null;
}

interface FormState {
  stampId: string | null;
  value?: string;
  error?: string;
}

/** The form part of /me/links: the form, or one sentence that says why there is none. */
async function formPart(ctx: Ctx, me: Person, state: FormState, people: (id: string) => Promise<Person | null>) {
  if (state.stampId === null) return null;
  const check = await canWriteReferral(ctx.db, me.id, state.stampId, ctx.now());
  if (!check.ok) return h`<p class="notice">${check.reason}</p>`;
  const subject = await people(check.subjectId);
  const name = subject?.name ?? "them";
  return h`<section class="card stack"><h2>Tell a friend about ${name}</h2>${
    state.error ? h`<p class="error">${state.error}</p>` : null
  }${formPost(
    "/referrals",
    h`${hidden("stamp", check.stamp.id)}${field(`One sentence about meeting ${name}`, "note", {
      value: state.value,
      required: true,
      maxLength: NOTE_MAX,
      multiline: true,
      hint: `Up to ${NOTE_MAX} characters. Your own words, shown under your name.`,
    })}`,
    "Make my link",
  )}</section>`;
}

async function renderMyLinks(ctx: Ctx, me: Person, state: FormState, status = 200): Promise<Response> {
  const people = personCache(ctx);
  const now = ctx.now();
  const form = await formPart(ctx, me, state, people);

  const mine = await listReferralsBy(ctx.db, me.id);
  const written = new Set(mine.map((r) => r.stamp_id));

  // Meetings that count and have no link from me yet: a way to start one.
  const open: SafeHtml[] = [];
  for (const stamp of await listCountingStamps(ctx.db, me.id, now)) {
    if (written.has(stamp.id) || stamp.id === state.stampId) continue;
    const other = await people(stamp.a_id === me.id ? stamp.b_id : stamp.a_id);
    if (!other) continue;
    open.push(
      h`<li class="row"><span>${other.name}</span>${linkButton(`/me/links?stamp=${encodeURIComponent(stamp.id)}`, "Tell a friend", "quiet")}</li>`,
    );
  }

  const myItems: SafeHtml[] = [];
  for (const referral of mine) {
    const subject = await people(referral.subject_id);
    myItems.push(h`<li class="stack tight"><h3>${subject?.name ?? ""}</h3><p>“${referral.note_raw}”</p>
<p class="small muted">The note to forward</p><p class="copy">${referral.forward_note}</p>
<p class="small muted">The link</p><p class="copy">${linkAddress(ctx, referral)}</p>
<p class="small muted">${brought(await visitCounts(ctx.db, referral.id))}</p></li>`);
  }

  const aboutItems: SafeHtml[] = [];
  for (const referral of await listReferralsAbout(ctx.db, me.id)) {
    const author = await people(referral.author_id);
    if (!author) continue;
    aboutItems.push(h`<li class="stack tight"><p><a href="/p/${author.slug}">${author.name}</a> wrote: “${referral.note_raw}”</p>
<p class="small muted"><a href="/r/${referral.slug}">Their link</a>, ${brought(await visitCounts(ctx.db, referral.id))}</p></li>`);
  }

  const fromItems: SafeHtml[] = [];
  for (const referral of await listReferralsFromPeopleMet(ctx.db, me.id, now)) {
    const author = await people(referral.author_id);
    const subject = await people(referral.subject_id);
    if (!author || !subject) continue;
    fromItems.push(h`<li class="stack tight"><p>${author.name}, whom you met, wrote about ${subject.name}:</p>
<p>“${referral.note_raw}”</p><p><a href="/r/${referral.slug}">Read ${author.name}'s link about ${subject.name}</a></p></li>`);
  }

  const body = h`<div class="stack loose"><h1>${TITLE}</h1>${form}${
    open.length > 0
      ? h`<section class="stack"><h2>Write about someone you met</h2><ul class="list">${open}</ul></section>`
      : null
  }<section class="stack"><h2>Your links</h2>${
    myItems.length > 0
      ? h`<ul class="list">${myItems}</ul>`
      : h`<p class="muted">No links yet. After a meeting, write one sentence about the person you met.</p>`
  }</section><section class="stack"><h2>What others wrote about you</h2>${
    aboutItems.length > 0 ? h`<ul class="list">${aboutItems}</ul>` : h`<p class="muted">Nothing yet.</p>`
  }</section><section class="stack"><h2>From people you met</h2>${
    fromItems.length > 0
      ? h`<ul class="list">${fromItems}</ul>`
      : h`<p class="muted">When someone you met writes about a person they met, it shows here.</p>`
  }</section></div>`;
  return respondHtml(layout({ title: TITLE, body, me }), { status });
}

/**
 * GET /me/links
 * With ?stamp=<id> for a counting stamp of mine that has no link from me yet: the form (one sentence, NOTE_MAX).
 * Then my links: for each, the other person, the sentence, the note to forward in a box that is easy to copy,
 * the link <origin>/r/<slug>, and what it brought (opens, clicks).
 * Then, for links others made about me: who made it and what it brought. This is the tree of who brought whom.
 * Then "From people you met": links by people I have a counting stamp with, about someone else.
 */
export const myLinks: Handler = async (_req, ctx) => {
  if (!ctx.me) return errorPage(403, "Your links show here after you check in at an event.");
  return renderMyLinks(ctx, ctx.me, { stampId: ctx.url.searchParams.get("stamp") });
};

/**
 * POST /referrals    fields: stamp, note
 * Only a person of that stamp, and only while the stamp counts (listCountingStamps). One link per stamp per author.
 * The sentence may not carry a word that reads as the product's ("verified", "certified", "official", "guaranteed").
 * Writes the note to forward with src/domain/note.ts (the model, then the filter; the template when there is no key
 * or the model fails). Redirects to /me/links.
 */
export const createReferral: Handler = async (req, ctx) => {
  const me = ctx.me;
  if (!me) return errorPage(403, "Only one of the two people of a meeting can write a link about it.");
  const form = await readForm(req);
  const stampId = form.stamp ?? "";
  const now = ctx.now();

  const check = await canWriteReferral(ctx.db, me.id, stampId, now);
  if (!check.ok) return errorPage(check.status, check.reason);

  const typed = form.note ?? "";
  const note = cleanNote(typed);
  if (note === null) {
    return renderMyLinks(
      ctx,
      me,
      { stampId, value: typed, error: `Write one sentence, up to ${NOTE_MAX} characters.` },
      400,
    );
  }
  const claim = productClaimIn(note);
  if (claim !== null) {
    return renderMyLinks(
      ctx,
      me,
      {
        stampId,
        value: typed,
        error: `Your sentence may not say "${claim}": that reads as our word about a person, and we only say ${CLAIM}.`,
      },
      400,
    );
  }

  const [subject, event] = await Promise.all([getPerson(ctx.db, check.subjectId), getEvent(ctx.db, check.stamp.event_id)]);
  if (!subject || !event) return errorPage(409, "This meeting no longer counts.");

  const slug = newId();
  const result = await writeNote(
    { fetch: ctx.fetch, apiKey: ctx.env.OPENROUTER_API_KEY, model: ctx.env.OPENROUTER_MODEL },
    {
      authorName: me.name,
      subjectName: subject.name,
      eventTitle: event.title,
      city: event.city,
      date: formatDate(check.stamp.completed_at ?? check.stamp.created_at),
      noteRaw: note,
      link: `${ctx.origin}/r/${slug}`,
    },
  );

  try {
    await ctx.db.run(
      "INSERT INTO referrals (id, stamp_id, author_id, subject_id, slug, note_raw, forward_note, note_source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      newId(),
      check.stamp.id,
      me.id,
      subject.id,
      slug,
      note,
      result.text,
      result.source,
      ctx.now(),
    );
  } catch (err) {
    // Two posts at once for the same meeting: the second one loses.
    if (isUniqueViolation(err)) return errorPage(409, "You already have a link for this meeting.");
    throw err;
  }
  return redirect("/me/links");
};

/**
 * GET /r/:slug    public
 * Who vouches and how: "<author> and <subject> met in person", the event, the city, the date, the author's sentence,
 * then the offer: the subject's public link as a button that goes to /r/:slug/go. Without a public link: the subject's page.
 * If the stamp no longer counts, the page says so and shows no offer. Records one "open" visit,
 * except when the viewer is the author or the subject.
 */
export const referralPage: Handler = async (req, ctx, params) => {
  const referral = await getReferralBySlug(ctx.db, params.slug ?? "");
  if (!referral) return errorPage(404, "This link does not exist.");
  const now = ctx.now();
  const [author, subject, stampRow] = await Promise.all([
    getPerson(ctx.db, referral.author_id),
    getPerson(ctx.db, referral.subject_id),
    ctx.db.first<{ event_id: string; completed_at: number | null; created_at: number }>(
      "SELECT event_id, completed_at, created_at FROM stamps WHERE id = ?",
      referral.stamp_id,
    ),
  ]);
  if (!author || !subject || !stampRow) return errorPage(404, "This link does not exist.");
  const event = await getEvent(ctx.db, stampRow.event_id);
  if (!event) return errorPage(404, "This link does not exist.");
  const counts = (await getCountingStamp(ctx.db, referral.stamp_id, now)) !== null;

  if (req.method === "GET") await recordVisit(ctx.db, referral, "open", ctx.me?.id ?? null, newId(), now);

  const site = siteOf(subject.public_url);
  const offer = counts
    ? linkButton(
        `/r/${referral.slug}/go`,
        site ? `See ${subject.name} on ${site}` : `See ${subject.name}'s page`,
      )
    : h`<p class="notice">This meeting no longer counts.</p>`;

  const title = `${author.name} and ${subject.name}`;
  const body = h`<div class="stack"><h1>${author.name} and ${subject.name} ${CLAIM}.</h1>
<p>${event.title}, ${event.city}, ${formatDate(stampRow.completed_at ?? stampRow.created_at)}.</p>
<p class="muted">${author.name} wrote:</p><p class="big">“${referral.note_raw}”</p>${offer}</div>`;
  return respondHtml(layout({ title, body, me: ctx.me }));
};

/**
 * GET /r/:slug/go
 * Records one "click_offer" visit (not for the author or the subject) and redirects (302) to the subject's
 * public_url, or to /p/<slug> when there is none. Only ever redirects to the stored link of that person, whatever
 * the query string says. When the stamp no longer counts there is no offer: it goes to /p/<slug> and records nothing.
 */
export const offerClick: Handler = async (req, ctx, params) => {
  const referral = await getReferralBySlug(ctx.db, params.slug ?? "");
  if (!referral) return errorPage(404, "This link does not exist.");
  const subject = await getPerson(ctx.db, referral.subject_id);
  if (!subject) return errorPage(404, "This link does not exist.");
  const now = ctx.now();
  const counts = (await getCountingStamp(ctx.db, referral.stamp_id, now)) !== null;
  const stored = cleanLink(subject.public_url ?? undefined);
  const location = counts && stored ? stored : `/p/${encodeURIComponent(subject.slug)}`;
  if (counts && req.method === "GET") await recordVisit(ctx.db, referral, "click_offer", ctx.me?.id ?? null, newId(), now);
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
};
