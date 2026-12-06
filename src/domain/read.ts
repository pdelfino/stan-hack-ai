// CONTRACT STUB. Slice: foundation.
// Shared questions about the data. Slices ask them here instead of writing the same query twice.
import type { Checkin, Db, EventRow, Person, Stamp } from "../types";

/** People are returned without key_hash. */
export function getPerson(_db: Db, _id: string): Promise<Person | null> {
  throw new Error("not built yet: foundation slice");
}

export function getPersonBySlug(_db: Db, _slug: string): Promise<Person | null> {
  throw new Error("not built yet: foundation slice");
}

export function getEvent(_db: Db, _id: string): Promise<EventRow | null> {
  throw new Error("not built yet: foundation slice");
}

/** Open from opens_at (included) to closes_at (excluded). */
export function isEventOpen(_event: EventRow, _now: number): boolean {
  throw new Error("not built yet: foundation slice");
}

/** This person's check-in at this event, if there is one and the host did not remove it. */
export function getActiveCheckin(_db: Db, _eventId: string, _personId: string): Promise<Checkin | null> {
  throw new Error("not built yet: foundation slice");
}

/**
 * The stamps of a person that count at this moment, newest first. A stamp counts when all of these hold:
 *   - both people confirmed (completed_at is set) and it has not expired (expires_at > now);
 *   - both people still have an active check-in at the stamp's event (a check-in removed by the host voids its stamps);
 *   - neither person is removed (people.removed_at is null).
 */
export function listCountingStamps(_db: Db, _personId: string, _now: number): Promise<Stamp[]> {
  throw new Error("not built yet: foundation slice");
}
