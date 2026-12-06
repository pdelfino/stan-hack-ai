// Slice: near (the distance between two phones).
// The two phones of a stamp swap discovery tokens through the server, measure the distance between them by radio
// and each send what it measured. The rules live here. A stamp never depends on any of it: this is evidence shown
// next to a stamp, reported by an app a person could change.
import { NEAR_MAX_CM, NEAR_WINDOW_SECONDS } from "../config";
import type { Db, Stamp } from "../types";

/** The largest distance a phone may send, in centimetres. */
export const NEAR_CM_LIMIT = 10000;
/** The longest token a phone may send, in characters. */
export const NEAR_TOKEN_MAX = 4096;

const TOKEN_SHAPE = new RegExp(`^[A-Za-z0-9+/=]{1,${NEAR_TOKEN_MAX}}$`);
const CM_SHAPE = /^[0-9]{1,5}$/;

/** A discovery token is base64 text: A-Z a-z 0-9 + / =, 1 to NEAR_TOKEN_MAX characters. */
export function isNearToken(value: string): boolean {
  return TOKEN_SHAPE.test(value);
}

/** A distance is a whole number of centimetres, digits only, 0 to NEAR_CM_LIMIT. Anything else is null. */
export function readCm(value: string): number | null {
  if (!CM_SHAPE.test(value)) return null;
  const cm = Number(value);
  return cm <= NEAR_CM_LIMIT ? cm : null;
}

/** True while the two phones may still send: at most NEAR_WINDOW_SECONDS after the stamp was started. */
export function inNearWindow(stamp: Stamp, now: number): boolean {
  return now <= stamp.created_at + NEAR_WINDOW_SECONDS;
}

export interface NearRow {
  person_id: string;
  token: string | null;
  cm: number | null;
}

export interface NearPair {
  mine: NearRow | null;
  peer: NearRow | null;
}

/** What both people of a stamp sent, split into mine and the other person's. One query. */
export async function readNear(db: Db, stampId: string, meId: string): Promise<NearPair> {
  const rows = await db.all<NearRow>("SELECT person_id, token, cm FROM stamp_near WHERE stamp_id = ?", stampId);
  return {
    mine: rows.find((row) => row.person_id === meId) ?? null,
    peer: rows.find((row) => row.person_id !== meId) ?? null,
  };
}

/**
 * The WHERE of a write to stamp_near: the stamp still exists and the person is one of its two people.
 * The route reads the stamp first, but "This is not who I met" can delete it before the write. The rule is in the
 * write itself, so the write then changes nothing (instead of failing on the foreign key). Three values: the stamp
 * and the person twice.
 */
const STAMP_STILL_THERE = "WHERE EXISTS (SELECT 1 FROM stamps WHERE id = ? AND (a_id = ? OR b_id = ?))";

/** Stores my token for this stamp. A second one replaces the first. False when the stamp is gone: nothing written. */
export async function saveToken(db: Db, stampId: string, personId: string, token: string, now: number): Promise<boolean> {
  const { changes } = await db.run(
    `INSERT INTO stamp_near (stamp_id, person_id, token, cm, updated_at) SELECT ?, ?, ?, NULL, ? ${STAMP_STILL_THERE}
     ON CONFLICT (stamp_id, person_id) DO UPDATE SET token = excluded.token, updated_at = excluded.updated_at`,
    stampId,
    personId,
    token,
    now,
    stampId,
    personId,
    personId,
  );
  return changes > 0;
}

/**
 * Stores my distance for this stamp. The smallest one I ever sent is kept.
 * False when the stamp is gone: nothing written.
 */
export async function saveCm(db: Db, stampId: string, personId: string, cm: number, now: number): Promise<boolean> {
  const { changes } = await db.run(
    `INSERT INTO stamp_near (stamp_id, person_id, token, cm, updated_at) SELECT ?, ?, NULL, ?, ? ${STAMP_STILL_THERE}
     ON CONFLICT (stamp_id, person_id) DO UPDATE SET
       cm = MIN(COALESCE(stamp_near.cm, excluded.cm), excluded.cm), updated_at = excluded.updated_at`,
    stampId,
    personId,
    cm,
    now,
    stampId,
    personId,
    personId,
  );
  return changes > 0;
}

/**
 * The distance to show, in metres with one decimal ("0.4"), or null.
 * Only when both phones sent one and both are at most NEAR_MAX_CM. The larger of the two is shown.
 */
export function shownMetres(pair: NearPair): string | null {
  const a = pair.mine?.cm ?? null;
  const b = pair.peer?.cm ?? null;
  if (a === null || b === null) return null;
  if (a > NEAR_MAX_CM || b > NEAR_MAX_CM) return null;
  // Rounded to tenths of a metre in whole numbers first: 35 cm is "0.4", not the "0.3" that 0.35.toFixed(1) gives.
  return (Math.round(Math.max(a, b) / 10) / 10).toFixed(1);
}

/** The one line for the stamp page. */
export function nearSentence(metres: string): string {
  return `The two phones measured each other about ${metres} m apart.`;
}
