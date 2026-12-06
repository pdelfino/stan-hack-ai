// Rules about events and the door: who may host, opening and closing, who is in the room.
import { ALLOWED_LINK_HOSTS, PENDING_STAMP_SECONDS, TICKET_MAX_AGE_SECONDS } from "../config";
import { isUniqueViolation, PERSON_COLUMNS, personColumns } from "../lib/db";
import { newId } from "../lib/ids";
import type { Checkin, Db, EventRow, Person, Stamp, Statement } from "../types";
import { listCountingStampsAtEvent } from "./read";

/** The sentence that names the allowed sites, for a link that was refused. */
export const LINK_RULE = `A link must start with https and point to one of these sites: ${ALLOWED_LINK_HOSTS.join(", ")}.`;

/** A host is a person the operator approved (is_root = 1) and did not remove. */
export function isHost(person: Person | null): person is Person {
  return person !== null && person.is_root === 1 && person.removed_at === null;
}

/**
 * Opens an event from now for the given hours, and checks the host in to it.
 * Both rows are written in one batch: all or nothing.
 */
export async function openEvent(
  db: Db,
  hostId: string,
  input: { title: string; city: string; hours: number },
  now: number,
): Promise<EventRow> {
  const event: EventRow = {
    id: newId(),
    host_id: hostId,
    title: input.title,
    city: input.city,
    opens_at: now,
    closes_at: now + input.hours * 3600,
    created_at: now,
  };
  await db.batch([
    {
      sql: "INSERT INTO events (id, host_id, title, city, opens_at, closes_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      params: [event.id, event.host_id, event.title, event.city, event.opens_at, event.closes_at, event.created_at],
    },
    {
      sql: "INSERT OR IGNORE INTO checkins (event_id, person_id, created_at) VALUES (?, ?, ?)",
      params: [event.id, hostId, now],
    },
  ]);
  return event;
}

/** The events a person hosts, newest first. */
export function listHostedEvents(db: Db, hostId: string): Promise<EventRow[]> {
  return db.all<EventRow>(
    "SELECT id, host_id, title, city, opens_at, closes_at, created_at FROM events WHERE host_id = ? ORDER BY created_at DESC, id DESC",
    hostId,
  );
}

/** A person's check-in at an event, removed or not. */
export function getAnyCheckin(db: Db, eventId: string, personId: string): Promise<Checkin | null> {
  return db.first<Checkin>(
    "SELECT event_id, person_id, created_at, removed_at FROM checkins WHERE event_id = ? AND person_id = ?",
    eventId,
    personId,
  );
}

/** A new account to create with a check-in: the row of people, built by the caller. */
export interface NewPersonRow {
  id: string;
  keyHash: string;
  slug: string;
  name: string;
  publicUrl: string | null;
}

/**
 * Spends a door ticket: in ONE batch, deletes spent nonces too old to matter, writes this ticket's nonce
 * to spent_tickets, creates the new person when there is one, and records the check-in (once).
 * A nonce already spent fails on the primary key, so nothing of the batch is written: "spent".
 * Two posts of the same ticket at the same moment: the primary key lets one through.
 * "slug_taken" when the batch failed on the new person's slug (the caller tries another).
 */
export async function spendTicketAndCheckIn(
  db: Db,
  input: { nonce: string; eventId: string; personId: string; newPerson?: NewPersonRow },
  now: number,
): Promise<"ok" | "spent" | "slug_taken"> {
  const statements: Statement[] = [
    { sql: "DELETE FROM spent_tickets WHERE spent_at < ?", params: [now - TICKET_MAX_AGE_SECONDS] },
    { sql: "INSERT INTO spent_tickets (nonce, spent_at) VALUES (?, ?)", params: [input.nonce, now] },
  ];
  const person = input.newPerson;
  if (person) {
    statements.push({
      sql: "INSERT INTO people (id, key_hash, slug, name, public_url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      params: [person.id, person.keyHash, person.slug, person.name, person.publicUrl, now],
    });
  }
  statements.push({
    sql: "INSERT OR IGNORE INTO checkins (event_id, person_id, created_at) VALUES (?, ?, ?)",
    params: [input.eventId, input.personId, now],
  });
  try {
    await db.batch(statements);
    return "ok";
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Nothing was written. Which rule refused it? Only the nonce or a new slug can collide.
    const spent = await db.first<{ nonce: string }>("SELECT nonce FROM spent_tickets WHERE nonce = ?", input.nonce);
    if (spent !== null) return "spent";
    if (person) return "slug_taken";
    throw err;
  }
}

export interface RoomEntry {
  person: Person;
  checkedInAt: number;
  removedAt: number | null;
}

/** Everyone who checked in to an event, in the order they came in, removed ones included. */
export async function listRoom(db: Db, eventId: string): Promise<RoomEntry[]> {
  const rows = await db.all<Person & { checked_in_at: number; checkin_removed_at: number | null }>(
    `SELECT ${personColumns("p")}, c.created_at AS checked_in_at, c.removed_at AS checkin_removed_at
     FROM checkins c JOIN people p ON p.id = c.person_id
     WHERE c.event_id = ? ORDER BY c.created_at, p.name, p.id`,
    eventId,
  );
  return rows.map(({ checked_in_at, checkin_removed_at, ...person }) => ({
    person,
    checkedInAt: checked_in_at,
    removedAt: checkin_removed_at,
  }));
}

/** Sets removed_at on an active check-in. Returns true when a row changed. */
export async function removeCheckin(db: Db, eventId: string, personId: string, now: number): Promise<boolean> {
  const { changes } = await db.run(
    "UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ? AND removed_at IS NULL",
    now,
    eventId,
    personId,
  );
  return changes > 0;
}

/** Sets closes_at to now when the event is still open. Returns true when it was. */
export async function closeEventNow(db: Db, eventId: string, now: number): Promise<boolean> {
  const { changes } = await db.run("UPDATE events SET closes_at = ? WHERE id = ? AND closes_at > ?", now, eventId, now);
  return changes > 0;
}

export interface MetHere {
  stamp: Stamp;
  other: Person;
}

/** The other person of a stamp. */
function otherOf(stamp: Stamp, personId: string): string {
  return stamp.a_id === personId ? stamp.b_id : stamp.a_id;
}

/** The most values bound to one IN list. The database refuses a statement with more than 100. */
const IN_LIST_MAX = 100;

/**
 * Each stamp with its other person, in the order of the stamps; a stamp whose other person is gone is left out.
 * The event page asks this on every load and the database allows few queries per request: the people are read
 * with one query for every IN_LIST_MAX of them, not one per stamp. No stamps, no query.
 */
async function withOthers(db: Db, stamps: Stamp[], personId: string): Promise<MetHere[]> {
  const ids = [...new Set(stamps.map((stamp) => otherOf(stamp, personId)))];
  const people = new Map<string, Person>();
  for (let start = 0; start < ids.length; start += IN_LIST_MAX) {
    const chunk = ids.slice(start, start + IN_LIST_MAX);
    const rows = await db.all<Person>(
      `SELECT ${PERSON_COLUMNS} FROM people WHERE id IN (${chunk.map(() => "?").join(", ")})`,
      ...chunk,
    );
    for (const row of rows) people.set(row.id, row);
  }
  const out: MetHere[] = [];
  for (const stamp of stamps) {
    const other = people.get(otherOf(stamp, personId));
    if (other) out.push({ stamp, other });
  }
  return out;
}

/** The people this person met at this event: the stamps that count at this moment, newest first. */
export async function listMetHere(db: Db, eventId: string, personId: string, now: number): Promise<MetHere[]> {
  const stamps = (await listCountingStampsAtEvent(db, eventId, now)).filter(
    (stamp) => stamp.a_id === personId || stamp.b_id === personId,
  );
  return withOthers(db, stamps, personId);
}

/** Stamps at this event that this person is part of, not complete and younger than PENDING_STAMP_SECONDS. */
export async function listPendingHere(db: Db, eventId: string, personId: string, now: number): Promise<MetHere[]> {
  const stamps = await db.all<Stamp>(
    `SELECT id, event_id, a_id, b_id, pair_key, created_at, a_ok_at, b_ok_at, completed_at, expires_at FROM stamps
     WHERE event_id = ? AND (a_id = ? OR b_id = ?) AND completed_at IS NULL AND created_at > ?
     ORDER BY created_at DESC, id DESC`,
    eventId,
    personId,
    personId,
    now - PENDING_STAMP_SECONDS,
  );
  return withOthers(db, stamps, personId);
}

/** The lines of the room's map: pairs of people with a stamp completed at this event that counts now. */
export async function roomEdges(db: Db, eventId: string, now: number): Promise<Array<[string, string]>> {
  const stamps = await listCountingStampsAtEvent(db, eventId, now);
  return stamps.map((stamp): [string, string] => [stamp.a_id, stamp.b_id]);
}
