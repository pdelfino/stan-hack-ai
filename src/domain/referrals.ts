// Slice: referral.
// The supporter's link: rules about who may write one, what a sentence may say, and what a link brought.
// Every list here is one query, whatever the number of rows: the real database allows about 50 queries a request.
import { findForbiddenClaim } from "./note";
import { getCountingStamp } from "./read";
import type { Db, Referral, Stamp } from "../types";

/**
 * Words that would read as the product's own word about a person. The supporter may praise ("I trust her taste",
 * "authentic", "human"): those are their own words, shown in quotation marks under their name. These are not.
 */
const PRODUCT_WORD = /verif|certif|official|guarant/;

/**
 * The first word of a supporter's sentence that reads as "verified", "certified", "official" or "guaranteed"
 * (or a form of one), as it reads in a to z; null when there is none. Checked word by word with findForbiddenClaim,
 * so look-alike letters, marks and invisible characters do not hide the word, and praise words stay.
 */
export function productClaimIn(sentence: string): string | null {
  for (const word of sentence.split(/\s+/)) {
    if (!word) continue;
    const found = findForbiddenClaim(word);
    if (found && PRODUCT_WORD.test(found)) return found;
  }
  return null;
}

export type WriteCheck =
  | { ok: true; stamp: Stamp; subjectId: string }
  | { ok: false; status: 403 | 409; reason: string };

/**
 * May this person write a link about this stamp now?
 *   403 when there is no such stamp or the person is not one of its two people.
 *   409 when the stamp does not count (pending, expired, a check-in removed, a person removed),
 *   and when the person already wrote a link for it.
 */
export async function canWriteReferral(db: Db, personId: string, stampId: string, now: number): Promise<WriteCheck> {
  const row = await db.first<Stamp>("SELECT id, a_id, b_id FROM stamps WHERE id = ?", stampId);
  if (!row || (row.a_id !== personId && row.b_id !== personId)) {
    return { ok: false, status: 403, reason: "Only one of the two people of a meeting can write a link about it." };
  }
  const stamp = await getCountingStamp(db, stampId, now);
  if (!stamp) {
    return {
      ok: false,
      status: 409,
      reason: "A link needs a meeting that counts: both people confirmed it, and it has not expired or been removed.",
    };
  }
  const existing = await db.first<{ id: string }>(
    "SELECT id FROM referrals WHERE stamp_id = ? AND author_id = ?",
    stampId,
    personId,
  );
  if (existing) return { ok: false, status: 409, reason: "You already have a link for this meeting." };
  return { ok: true, stamp, subjectId: stamp.a_id === personId ? stamp.b_id : stamp.a_id };
}

/**
 * "This stamp counts at now", as one SQL condition on the stamp row under the alias given, with one ? for now.
 * A copy of the rule in src/domain/read.ts (COUNTING_STAMPS, behind listCountingStamps and getCountingStamp):
 * both confirmed and not expired, neither person removed, and both people still checked in at the stamp's event.
 * The joins there are written here as EXISTS, so the rule can sit inside one query of a list.
 * If that rule changes, change this copy with it: test/referral/counts.test.ts compares the two.
 */
export function countsSql(alias: string): string {
  const s = alias;
  return `(${s}.completed_at IS NOT NULL AND ${s}.expires_at IS NOT NULL AND ${s}.expires_at > ?
    AND EXISTS (SELECT 1 FROM people pa WHERE pa.id = ${s}.a_id AND pa.removed_at IS NULL)
    AND EXISTS (SELECT 1 FROM people pb WHERE pb.id = ${s}.b_id AND pb.removed_at IS NULL)
    AND EXISTS (SELECT 1 FROM checkins ca WHERE ca.event_id = ${s}.event_id AND ca.person_id = ${s}.a_id AND ca.removed_at IS NULL)
    AND EXISTS (SELECT 1 FROM checkins cb WHERE cb.event_id = ${s}.event_id AND cb.person_id = ${s}.b_id AND cb.removed_at IS NULL))`;
}

/** A link with everything a page shows about it, read in one query. */
export interface ReferralView extends Referral {
  author_name: string;
  author_slug: string;
  subject_name: string;
  subject_slug: string;
  subject_public_url: string | null;
  event_title: string;
  event_city: string;
  /** completed_at of the stamp, or created_at when it never completed. */
  met_at: number;
  /** 1 when the stamp counts at the time asked, else 0. */
  counts: number;
  opens: number;
  clicks: number;
}

/**
 * The link, its two people, its stamp and event, whether the stamp counts (the first ? is now) and its visits.
 * The caller adds the condition after WHERE, then VIEW_END.
 */
const VIEW_SQL = `SELECT r.id, r.stamp_id, r.author_id, r.subject_id, r.slug, r.note_raw, r.forward_note, r.note_source,
    r.created_at, au.name AS author_name, au.slug AS author_slug, su.name AS subject_name, su.slug AS subject_slug,
    su.public_url AS subject_public_url, e.title AS event_title, e.city AS event_city,
    COALESCE(s.completed_at, s.created_at) AS met_at,
    CASE WHEN ${countsSql("s")} THEN 1 ELSE 0 END AS counts,
    COALESCE(SUM(v.kind = 'open'), 0) AS opens, COALESCE(SUM(v.kind = 'click_offer'), 0) AS clicks
  FROM referrals r
  JOIN people au ON au.id = r.author_id
  JOIN people su ON su.id = r.subject_id
  JOIN stamps s ON s.id = r.stamp_id
  JOIN events e ON e.id = s.event_id
  LEFT JOIN visits v ON v.referral_id = r.id
  WHERE `;

const VIEW_END = " GROUP BY r.id ORDER BY r.created_at DESC, r.id DESC";

/** The link behind /r/<slug>, or null. One query. */
export function getReferralView(db: Db, slug: string, now: number): Promise<ReferralView | null> {
  return db.first<ReferralView>(`${VIEW_SQL}r.slug = ?${VIEW_END}`, now, slug);
}

/** Links this person wrote, newest first. One query. */
export function listReferralsBy(db: Db, authorId: string, now: number): Promise<ReferralView[]> {
  return db.all<ReferralView>(`${VIEW_SQL}r.author_id = ?${VIEW_END}`, now, authorId);
}

/** Links others wrote about this person, newest first. One query. */
export function listReferralsAbout(db: Db, subjectId: string, now: number): Promise<ReferralView[]> {
  return db.all<ReferralView>(`${VIEW_SQL}r.subject_id = ?${VIEW_END}`, now, subjectId);
}

/**
 * "From people you met": links written by people this person has a counting stamp with, about someone else
 * (never about this person), whose own stamp still counts. Newest first. Links by strangers are never listed.
 * One query: the people met are a subquery, not a list of values.
 */
export function listReferralsFromPeopleMet(db: Db, personId: string, now: number): Promise<ReferralView[]> {
  return db.all<ReferralView>(
    `${VIEW_SQL}r.subject_id <> ? AND r.author_id <> ? AND ${countsSql("s")}
      AND r.author_id IN (
        SELECT CASE WHEN m.a_id = ? THEN m.b_id ELSE m.a_id END FROM stamps m
        WHERE (m.a_id = ? OR m.b_id = ?) AND ${countsSql("m")})${VIEW_END}`,
    now,
    personId,
    personId,
    now,
    personId,
    personId,
    personId,
    now,
  );
}

/** A counting stamp of a person that has no link from them yet, with the other person's name. */
export interface OpenMeeting {
  stamp_id: string;
  other_name: string;
}

/** The counting stamps of this person with no link from them yet, newest first. One query. */
export function listMeetingsWithoutLink(db: Db, personId: string, now: number): Promise<OpenMeeting[]> {
  return db.all<OpenMeeting>(
    `SELECT m.id AS stamp_id, o.name AS other_name FROM stamps m
     JOIN people o ON o.id = CASE WHEN m.a_id = ? THEN m.b_id ELSE m.a_id END
     WHERE (m.a_id = ? OR m.b_id = ?) AND ${countsSql("m")}
       AND NOT EXISTS (SELECT 1 FROM referrals r WHERE r.stamp_id = m.id AND r.author_id = ?)
     ORDER BY m.completed_at DESC, m.created_at DESC, m.id DESC`,
    personId,
    personId,
    personId,
    now,
    personId,
  );
}

/** The three ways to send a note from a phone: a text message, WhatsApp and an email. */
export interface SendAddresses {
  sms: string;
  whatsapp: string;
  email: string;
}

/** A lone half of a surrogate pair makes encodeURIComponent throw: it becomes U+FFFD, the character a phone shows anyway. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

function encode(text: string): string {
  return encodeURIComponent(text.replace(LONE_SURROGATE, "�"));
}

/**
 * "<author> met <subject> in person", built from the claim (its first word, the subject, then the rest), never typed out.
 */
export function sendSubject(claim: string, authorName: string, subjectName: string): string {
  const [verb = "", ...rest] = claim.split(" ");
  return [authorName, verb, subjectName, ...rest].filter((part) => part !== "").join(" ");
}

/**
 * The addresses that open a phone's messages, WhatsApp or mail with the note already written.
 * Each is one of three fixed prefixes followed by encodeURIComponent output only: the note is the stored
 * forward_note as it is (it already ends with the link), and nothing is added to it.
 */
export function sendAddresses(note: string, subject: string): SendAddresses {
  const body = encode(note);
  return {
    sms: `sms:?&body=${body}`,
    whatsapp: `https://wa.me/?text=${body}`,
    email: `mailto:?subject=${encode(subject)}&body=${body}`,
  };
}

/** One visit, unless the viewer is the author or the subject of the link (they do not count their own visits). */
export async function recordVisit(
  db: Db,
  referral: Pick<Referral, "id" | "author_id" | "subject_id">,
  kind: "open" | "click_offer",
  viewerId: string | null,
  id: string,
  now: number,
): Promise<boolean> {
  if (viewerId !== null && (viewerId === referral.author_id || viewerId === referral.subject_id)) return false;
  await db.run("INSERT INTO visits (id, referral_id, kind, created_at) VALUES (?, ?, ?, ?)", id, referral.id, kind, now);
  return true;
}
