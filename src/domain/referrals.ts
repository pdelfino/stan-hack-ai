// Slice: referral.
// The supporter's link: rules about who may write one, what a sentence may say, and what a link brought.
import { getCountingStamp, listCountingStamps } from "./read";
import { findForbiddenClaim } from "./note";
import type { Db, Referral, Stamp } from "../types";

const REFERRAL_COLUMNS =
  "id, stamp_id, author_id, subject_id, slug, note_raw, forward_note, note_source, created_at";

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

export function getReferralBySlug(db: Db, slug: string): Promise<Referral | null> {
  return db.first<Referral>(`SELECT ${REFERRAL_COLUMNS} FROM referrals WHERE slug = ?`, slug);
}

/** Links this person wrote, newest first. */
export function listReferralsBy(db: Db, authorId: string): Promise<Referral[]> {
  return db.all<Referral>(
    `SELECT ${REFERRAL_COLUMNS} FROM referrals WHERE author_id = ? ORDER BY created_at DESC, id DESC`,
    authorId,
  );
}

/** Links others wrote about this person, newest first. */
export function listReferralsAbout(db: Db, subjectId: string): Promise<Referral[]> {
  return db.all<Referral>(
    `SELECT ${REFERRAL_COLUMNS} FROM referrals WHERE subject_id = ? ORDER BY created_at DESC, id DESC`,
    subjectId,
  );
}

/** D1 binds at most 100 values in one statement. */
const CHUNK = 90;

/**
 * "From people you met": links written by people this person has a counting stamp with, about someone else
 * (never about this person), whose own stamp still counts. Newest first. Links by strangers are never listed.
 */
export async function listReferralsFromPeopleMet(db: Db, personId: string, now: number): Promise<Referral[]> {
  const met = new Set<string>();
  for (const stamp of await listCountingStamps(db, personId, now)) {
    met.add(stamp.a_id === personId ? stamp.b_id : stamp.a_id);
  }
  const authors = [...met];
  const found: Referral[] = [];
  for (let i = 0; i < authors.length; i += CHUNK) {
    const part = authors.slice(i, i + CHUNK);
    const marks = part.map(() => "?").join(", ");
    found.push(
      ...(await db.all<Referral>(
        `SELECT ${REFERRAL_COLUMNS} FROM referrals WHERE author_id IN (${marks}) AND subject_id <> ?`,
        ...part,
        personId,
      )),
    );
  }
  const counting: Referral[] = [];
  for (const referral of found) {
    if (await getCountingStamp(db, referral.stamp_id, now)) counting.push(referral);
  }
  return counting.sort((x, y) => y.created_at - x.created_at || (x.id < y.id ? 1 : -1));
}

export interface VisitCounts {
  opens: number;
  clicks: number;
}

/** How many times a link was opened, and how many times its offer was followed. */
export async function visitCounts(db: Db, referralId: string): Promise<VisitCounts> {
  const row = await db.first<{ opens: number | null; clicks: number | null }>(
    "SELECT SUM(kind = 'open') AS opens, SUM(kind = 'click_offer') AS clicks FROM visits WHERE referral_id = ?",
    referralId,
  );
  return { opens: row?.opens ?? 0, clicks: row?.clicks ?? 0 };
}

/** One visit, unless the viewer is the author or the subject of the link (they do not count their own visits). */
export async function recordVisit(
  db: Db,
  referral: Referral,
  kind: "open" | "click_offer",
  viewerId: string | null,
  id: string,
  now: number,
): Promise<boolean> {
  if (viewerId !== null && (viewerId === referral.author_id || viewerId === referral.subject_id)) return false;
  await db.run("INSERT INTO visits (id, referral_id, kind, created_at) VALUES (?, ?, ?, ?)", id, referral.id, kind, now);
  return true;
}
