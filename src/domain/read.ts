// Shared questions about the data. Slices ask them here instead of writing the same query twice.
import { PERSON_COLUMNS } from "../lib/db";
import type { Checkin, Db, EventRow, Person, SqlValue, Stamp } from "../types";

/** People are returned without key_hash. */
export function getPerson(db: Db, id: string): Promise<Person | null> {
  return db.first<Person>(`SELECT ${PERSON_COLUMNS} FROM people WHERE id = ?`, id);
}

export function getPersonBySlug(db: Db, slug: string): Promise<Person | null> {
  return db.first<Person>(`SELECT ${PERSON_COLUMNS} FROM people WHERE slug = ?`, slug);
}

export function getEvent(db: Db, id: string): Promise<EventRow | null> {
  return db.first<EventRow>(
    "SELECT id, host_id, title, city, opens_at, closes_at, created_at FROM events WHERE id = ?",
    id,
  );
}

/** Open from opens_at (included) to closes_at (excluded). */
export function isEventOpen(event: EventRow, now: number): boolean {
  return now >= event.opens_at && now < event.closes_at;
}

/** This person's check-in at this event, if there is one and the host did not remove it. */
export function getActiveCheckin(db: Db, eventId: string, personId: string): Promise<Checkin | null> {
  return db.first<Checkin>(
    "SELECT event_id, person_id, created_at, removed_at FROM checkins WHERE event_id = ? AND person_id = ? AND removed_at IS NULL",
    eventId,
    personId,
  );
}

/** The pair_key of a stamp: "<event_id>:<smaller person id>:<larger person id>". The same for (a, b) and (b, a). */
export function pairKey(eventId: string, personId: string, otherId: string): string {
  return personId < otherId ? `${eventId}:${personId}:${otherId}` : `${eventId}:${otherId}:${personId}`;
}

/**
 * What "a stamp counts" means, in one place. Every list below is this query with one more condition.
 * The joins drop a stamp when a person of it is removed, or when the check-in of either person at the stamp's
 * event is missing or was removed by the host.
 */
const COUNTING_STAMPS = `
  SELECT s.id, s.event_id, s.a_id, s.b_id, s.pair_key, s.created_at, s.a_ok_at, s.b_ok_at, s.completed_at, s.expires_at
  FROM stamps s
  JOIN people pa ON pa.id = s.a_id AND pa.removed_at IS NULL
  JOIN people pb ON pb.id = s.b_id AND pb.removed_at IS NULL
  JOIN checkins ca ON ca.event_id = s.event_id AND ca.person_id = s.a_id AND ca.removed_at IS NULL
  JOIN checkins cb ON cb.event_id = s.event_id AND cb.person_id = s.b_id AND cb.removed_at IS NULL
  WHERE s.completed_at IS NOT NULL AND s.expires_at IS NOT NULL AND s.expires_at > ?`;

const NEWEST_FIRST = " ORDER BY s.completed_at DESC, s.created_at DESC, s.id DESC";

function countingStamps(db: Db, now: number, condition: string, ...params: SqlValue[]): Promise<Stamp[]> {
  return db.all<Stamp>(`${COUNTING_STAMPS}${condition}${NEWEST_FIRST}`, now, ...params);
}

/**
 * The stamps of a person that count at this moment, newest first. A stamp counts when all of these hold:
 *   - both people confirmed (completed_at is set) and it has not expired (expires_at > now);
 *   - both people still have an active check-in at the stamp's event (a check-in removed by the host voids its stamps);
 *   - neither person is removed (people.removed_at is null).
 */
export function listCountingStamps(db: Db, personId: string, now: number): Promise<Stamp[]> {
  return countingStamps(db, now, " AND (s.a_id = ? OR s.b_id = ?)", personId, personId);
}

/** Every stamp that counts at this moment, newest first: the edges of the detector's graph. */
export function listAllCountingStamps(db: Db, now: number): Promise<Stamp[]> {
  return countingStamps(db, now, "");
}

/** The stamps of one event that count at this moment, newest first: the lines of the room's map. */
export function listCountingStampsAtEvent(db: Db, eventId: string, now: number): Promise<Stamp[]> {
  return countingStamps(db, now, " AND s.event_id = ?", eventId);
}

/** This stamp if it counts at this moment, or null. The same rule as listCountingStamps, for one stamp. */
export async function getCountingStamp(db: Db, stampId: string, now: number): Promise<Stamp | null> {
  const found = await countingStamps(db, now, " AND s.id = ?", stampId);
  return found[0] ?? null;
}
