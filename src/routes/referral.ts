// Slice: referral.
// The supporter's link: how a person who met someone reaches their own friends.
// After a stamp, each side may write one sentence and gets one link per stamp.
import { CLAIM } from "../brand";
import { NOTE_MAX } from "../config";
import { writeNote } from "../domain/note";
import { getEvent, getPerson } from "../domain/read";
import {
  canWriteReferral,
  getReferralView,
  listMeetingsWithoutLink,
  listReferralsAbout,
  listReferralsBy,
  listReferralsFromPeopleMet,
  productClaimIn,
  recordVisit,
  sendAddresses,
  sendSubject,
  type ReferralView,
} from "../domain/referrals";
import { badgeState } from "../domain/trust";
import { isUniqueViolation } from "../lib/db";
import { errorPage, readForm, redirect, respondHtml } from "../lib/http";
import { newId } from "../lib/ids";
import { cleanLink, cleanNote } from "../lib/validate";
import { isPersonVisit } from "../lib/visit";
import { h, type SafeHtml } from "../ui/html";
import { badge, field, formPost, formatDate, hidden, layout, linkButton } from "../ui/layout";
import type { Ctx, Handler, Person, Referral } from "../types";

const TITLE = "My links";

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "opened 3 times, 1 click": counts of visits, never of people. */
function brought(counts: { opens: number; clicks: number }): string {
  return `opened ${plural(counts.opens, "time", "times")}, ${plural(counts.clicks, "click", "clicks")}`;
}

function linkAddress(ctx: Ctx, referral: Referral): string {
  return `${ctx.origin}/r/${referral.slug}`;
}

/**
 * Three plain links that open a phone's messages, WhatsApp or mail with the note already written.
 * Written with h, not linkButton: its safeUrl turns sms: and mailto: into "#". Each address is a fixed prefix
 * and encodeURIComponent output only (sendAddresses), and h escapes it inside the quoted attribute.
 */
function sendRow(referral: ReferralView): SafeHtml {
  const to = sendAddresses(referral.forward_note, sendSubject(CLAIM, referral.author_name, referral.subject_name));
  const send = (href: string, label: string) =>
    h`<a class="btn btn-quiet" href="${href}" rel="noopener noreferrer">${label}</a>`;
  return h`<p class="small muted">Send it by</p><div class="row">${send(to.sms, "Text")}${send(to.whatsapp, "WhatsApp")}${send(to.email, "Email")}</div>`;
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
async function formPart(ctx: Ctx, me: Person, state: FormState): Promise<SafeHtml | null> {
  if (state.stampId === null) return null;
  const check = await canWriteReferral(ctx.db, me.id, state.stampId, ctx.now());
  if (!check.ok) return h`<p class="notice">${check.reason}</p>`;
  const subject = await getPerson(ctx.db, check.subjectId);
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

/**
 * Every part of the page is one query, so the page runs the same number of queries for 3 links or 300:
 * the session, the form (four at most), and the four lists.
 */
async function renderMyLinks(ctx: Ctx, me: Person, state: FormState, status = 200): Promise<Response> {
  const now = ctx.now();
  const form = await formPart(ctx, me, state);
  const [meetings, mine, about, fromMet] = await Promise.all([
    listMeetingsWithoutLink(ctx.db, me.id, now),
    listReferralsBy(ctx.db, me.id, now),
    listReferralsAbout(ctx.db, me.id, now),
    listReferralsFromPeopleMet(ctx.db, me.id, now),
  ]);

  // Meetings that count and have no link from me yet: a way to start one.
  const open = meetings
    .filter((meeting) => meeting.stamp_id !== state.stampId)
    .map(
      (meeting) =>
        h`<li class="row"><span>${meeting.other_name}</span>${linkButton(`/me/links?stamp=${encodeURIComponent(meeting.stamp_id)}`, "Tell a friend", "quiet")}</li>`,
    );

  const myItems = mine.map(
    (referral) => h`<li class="stack tight"><h3>${referral.subject_name}</h3><p>“${referral.note_raw}”</p>
<p class="small muted">The note to forward</p><p class="copy">${referral.forward_note}</p>${
      referral.counts === 1 ? sendRow(referral) : h`<p class="notice">This meeting no longer counts.</p>`
    }
<p class="small muted">The link</p><p class="copy"><a href="/r/${referral.slug}">${linkAddress(ctx, referral)}</a></p>
<p class="small muted">${brought(referral)}</p></li>`,
  );

  const aboutItems = about.map(
    (referral) => h`<li class="stack tight"><p><a href="/p/${referral.author_slug}">${referral.author_name}</a> wrote: “${referral.note_raw}”</p>
<p class="small muted"><a href="/r/${referral.slug}">Their link</a>, ${brought(referral)}</p></li>`,
  );

  const fromItems = fromMet.map(
    (referral) => h`<li class="stack tight"><p>${referral.author_name}, whom you met, wrote about ${referral.subject_name}:</p>
<p>“${referral.note_raw}”</p><p><a href="/r/${referral.slug}">Read ${referral.author_name}'s link about ${referral.subject_name}</a></p></li>`,
  );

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
 * while the stamp counts three ways to send that note (text message, WhatsApp, email; none once it no longer counts),
 * the link <origin>/r/<slug> as a link that opens it, and what it brought (opens, clicks).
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
    {
      fetch: ctx.fetch,
      apiKey: ctx.env.OPENROUTER_API_KEY,
      model: ctx.env.OPENROUTER_MODEL,
      effort: ctx.env.OPENROUTER_EFFORT,
      log: ctx.log,
    },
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
 * Whether the subject of a link is under review, decided as /p/ decides it: badgeState says "review" when the person
 * is removed or has a row in flags. False when the person is gone.
 */
async function subjectUnderReview(ctx: Ctx, referral: ReferralView, now: number): Promise<boolean> {
  const subject = await getPerson(ctx.db, referral.subject_id);
  if (subject === null) return false;
  return (await badgeState(ctx.db, subject, now)).state === "review";
}

/**
 * GET /r/:slug    public
 * Who vouches and how: "<author> and <subject> met in person", the event, the city, the date, the author's sentence,
 * then the offer: the subject's public link as a button that goes to /r/:slug/go. Without a public link: the subject's page.
 * If the stamp no longer counts, the page does not state the claim: the headline and the title say "<author> wrote
 * about <subject>", the page says the meeting no longer counts, and shows no offer. When the subject is under review
 * (the same rule as /p/: removed or flagged), the page shows the review mark /p/ shows, says so, and shows no offer.
 * Records one "open" visit, except when the viewer is the author or the subject, or the fetch is not a person's visit
 * (a preview fetcher, a crawler, a prefetch: see isPersonVisit). The page is served the same either way.
 */
export const referralPage: Handler = async (req, ctx, params) => {
  const now = ctx.now();
  const referral = await getReferralView(ctx.db, params.slug ?? "", now);
  if (!referral) return errorPage(404, "This link does not exist.");

  if (req.method === "GET" && isPersonVisit(req)) await recordVisit(ctx.db, referral, "open", ctx.me?.id ?? null, newId(), now);

  const author = referral.author_name;
  const subject = referral.subject_name;
  const counts = referral.counts === 1;
  const review = await subjectUnderReview(ctx, referral, now);
  const site = siteOf(referral.subject_public_url);
  const reviewPart = review ? h`${badge("review")}<p>${subject}'s account is under review.</p>` : null;
  const offer = !counts
    ? h`<p class="notice">This meeting no longer counts.</p>`
    : review
      ? null
      : linkButton(`/r/${referral.slug}/go`, site ? `See ${subject} on ${site}` : `See ${subject}'s page`);

  const title = counts ? `${author} and ${subject}` : `${author} wrote about ${subject}`;
  const headline = counts ? h`${author} and ${subject} ${CLAIM}.` : h`${author} wrote about ${subject}.`;
  const body = h`<div class="stack"><h1>${headline}</h1>
<p>${referral.event_title}, ${referral.event_city}, ${formatDate(referral.met_at)}.</p>
<p class="muted">${author} wrote:</p><p class="big">“${referral.note_raw}”</p>${offer}${reviewPart}</div>`;
  return respondHtml(layout({ title, body, me: ctx.me, origin: ctx.origin }));
};

/**
 * GET /r/:slug/go
 * Records one "click_offer" visit (not for the author or the subject, and not when the fetch is not a person's
 * visit: see isPersonVisit) and redirects (302) to the subject's
 * public_url, or to /p/<slug> when there is none. Only ever redirects to the stored link of that person, whatever
 * the query string says. When the stamp no longer counts, or the subject is under review, there is no offer: it goes
 * to /p/<slug> and records nothing.
 */
export const offerClick: Handler = async (req, ctx, params) => {
  const now = ctx.now();
  const referral = await getReferralView(ctx.db, params.slug ?? "", now);
  if (!referral) return errorPage(404, "This link does not exist.");
  const offered = referral.counts === 1 && !(await subjectUnderReview(ctx, referral, now));
  const stored = cleanLink(referral.subject_public_url ?? undefined);
  const location = offered && stored ? stored : `/p/${encodeURIComponent(referral.subject_slug)}`;
  if (offered && req.method === "GET" && isPersonVisit(req)) await recordVisit(ctx.db, referral, "click_offer", ctx.me?.id ?? null, newId(), now);
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
};
