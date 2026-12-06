// Slice: stamp.
// The stamp: two people at the same open event. One shows a code, the other scans it, both read the same four
// characters, both confirm. Every rule about a stamp is checked in this file and nowhere else:
//   - both people have an active check-in at the event, the event is open and neither person is removed;
//   - one stamp per pair per event (stamps.pair_key);
//   - STAMPS_PER_HOUR and STAMPS_PER_DAY, counted on the stamp rows a person is part of, by created_at;
//   - a pending stamp older than PENDING_STAMP_SECONDS is void: it does not block a new one and cannot be confirmed;
//   - a ticket works once: it is spent (spent_tickets) in the same batch that starts the stamp;
//   - a row is never changed after both people confirmed.
//
// Two requests can arrive together, and a host can remove a person or close the event at any moment.
// So every write carries its rules inside its own statement. The checks made before a write only choose
// the sentence a person reads. A request that breaks a rule writes nothing.

import {
  CODE_MAX_AGE_SECONDS,
  PENDING_STAMP_SECONDS,
  STAMP_TTL_SECONDS,
  STAMPS_PER_DAY,
  STAMPS_PER_HOUR,
  TICKET_MAX_AGE_SECONDS,
} from "../config";
import { type CodeRefusal, currentStep, signCode, verifyCode } from "../lib/codes";
import { isUniqueViolation, personColumns } from "../lib/db";
import { newId } from "../lib/ids";
import type { Db, EventRow, Person, SqlValue, Stamp } from "../types";
import { getEvent, isEventOpen, pairKey } from "./read";

const HOUR_SECONDS = 3600;
const DAY_SECONDS = 24 * 3600;

const STAMP_COLUMNS = "id, event_id, a_id, b_id, pair_key, created_at, a_ok_at, b_ok_at, completed_at, expires_at";
/** STAMP_COLUMNS for the alias s, for a join. */
const S_COLUMNS = STAMP_COLUMNS.split(", ")
  .map((column) => `s.${column}`)
  .join(", ");

// ---------- the state of one stamp ----------

export type StampState = "pending" | "complete" | "void";

/**
 * complete: both people confirmed.
 * pending: one confirmation or none, and no older than PENDING_STAMP_SECONDS.
 * void: still not complete after PENDING_STAMP_SECONDS. It can never be confirmed.
 */
export function stampState(stamp: Stamp, now: number): StampState {
  if (stamp.completed_at !== null) return "complete";
  return now - stamp.created_at > PENDING_STAMP_SECONDS ? "void" : "pending";
}

/** The other person of a stamp. */
export function otherOf(stamp: Stamp, personId: string): string {
  return stamp.a_id === personId ? stamp.b_id : stamp.a_id;
}

// ---------- refusals ----------

export type Rule =
  | "same_person"
  | "no_event"
  | "event_not_open_yet"
  | "event_closed"
  | "no_person"
  | "under_review"
  | "not_checked_in"
  | "removed_from_event"
  | "already_stamped"
  | "ticket_spent"
  | "hour_limit"
  | "day_limit"
  | "not_found"
  | "ran_out"
  | "cannot_undo"
  | "try_again";

export interface Refusal {
  rule: Rule;
  /** For a rule about one person: who broke it. */
  personId?: string;
}

export type Refused = { ok: false; refusal: Refusal };

function refuse(rule: Rule, personId?: string): Refused {
  return { ok: false, refusal: personId === undefined ? { rule } : { rule, personId } };
}

// ---------- the code on a phone and the ticket a scan gives ----------

/** The code behind the QR on a person's phone: kind "stamp", for this person at this event, issued at the current step. */
export function stampCode(secret: string, eventId: string, personId: string, now: number): Promise<string> {
  return signCode(secret, { kind: "stamp", eventId, personId, iat: currentStep(now) });
}

export type ScannedCode =
  | { ok: true; eventId: string; showerId: string; /** When the code was issued: the step its screen showed it at. */ iat: number }
  | { ok: false; reason: CodeRefusal };

/** Reads a scanned code. Refused when it is older than CODE_MAX_AGE_SECONDS, of another kind, changed, or not ours. */
export async function readStampCode(secret: string, code: string, now: number): Promise<ScannedCode> {
  const result = await verifyCode(secret, code, { kind: "stamp", now, maxAgeSeconds: CODE_MAX_AGE_SECONDS });
  if (!result.ok) return result;
  if (result.personId === "") return { ok: false, reason: "malformed" };
  return { ok: true, eventId: result.eventId, showerId: result.personId, iat: result.iat };
}

export interface TicketPeople {
  eventId: string;
  /** Who showed the code. */
  showerId: string;
  /** Who scanned it. The ticket works for this account and for no other. */
  scannerId: string;
}

/**
 * The ticket a good scan gives: kind "stamp_ticket", for one event and for two people, issued at iat.
 * Its person part holds both ids, one after the other: who showed the code, then who scanned it.
 * A ticket lives longer than a code (TICKET_MAX_AGE_SECONDS against CODE_MAX_AGE_SECONDS). Because it names the
 * scanner, handing it to someone else does not stretch the life of a code: only the account that scanned can use it.
 *
 * The same people and the same iat always give the same ticket, so the same signature, the nonce startStamp spends.
 * The scan page passes the iat of the scanned code (scanTicket): loading that page again gives the ticket it
 * gave before, so one scan is one ticket and it works once.
 */
export async function stampTicket(secret: string, people: TicketPeople, iat: number): Promise<string> {
  // Two ids of the same length can be told apart again when the ticket is read.
  if (people.showerId.length !== people.scannerId.length) {
    throw new Error("stampTicket: the two ids must have the same length");
  }
  return signCode(secret, {
    kind: "stamp_ticket",
    eventId: people.eventId,
    personId: people.showerId + people.scannerId,
    iat,
  });
}

/**
 * The ticket of one scan: the code that was read, for the account that read it. It is issued at the code's own iat,
 * never at the time of the page load, so every load of the same code by the same scanner gives the same ticket.
 * A new ticket takes a new code: the next one the other person's screen shows, CODE_STEP_SECONDS later.
 * A code from the future (a clock a little ahead, within CODE_FUTURE_SKEW_SECONDS) gives a ticket issued now at
 * the latest: a ticket is never issued after the moment it is spent, so its nonce stays in spent_tickets for as
 * long as the ticket could pass (both are TICKET_MAX_AGE_SECONDS).
 */
export function scanTicket(
  secret: string,
  code: { eventId: string; showerId: string; iat: number },
  scannerId: string,
  now: number,
): Promise<string> {
  return stampTicket(secret, { eventId: code.eventId, showerId: code.showerId, scannerId }, Math.min(code.iat, now));
}

export type ReadTicket =
  | ({
      ok: true;
      /** The signature of the ticket, its last part: what startStamp writes to spent_tickets when the ticket is used. */
      nonce: string;
    } & TicketPeople)
  | { ok: false; reason: CodeRefusal };

/** Reads a ticket. Refused when it is older than TICKET_MAX_AGE_SECONDS, of another kind, changed, or not ours. */
export async function readStampTicket(secret: string, ticket: string, now: number): Promise<ReadTicket> {
  const result = await verifyCode(secret, ticket, { kind: "stamp_ticket", now, maxAgeSeconds: TICKET_MAX_AGE_SECONDS });
  if (!result.ok) return result;
  const half = result.personId.length / 2;
  if (half < 1 || !Number.isInteger(half)) return { ok: false, reason: "malformed" };
  return {
    ok: true,
    eventId: result.eventId,
    showerId: result.personId.slice(0, half),
    scannerId: result.personId.slice(half),
    // A verified ticket has five parts, and the last one is its signature.
    nonce: ticket.slice(ticket.lastIndexOf(".") + 1),
  };
}

// ---------- the rules about the event and the people ----------
// The fragments of this slice are polled every few seconds. So each read below is one query whatever the
// number of rows: no page of this slice runs one query per stamp or per person.

/** Not open yet, or closed. Null while the event is open. */
export function eventRefusal(event: EventRow, now: number): Refusal | null {
  if (isEventOpen(event, now)) return null;
  return { rule: now < event.opens_at ? "event_not_open_yet" : "event_closed" };
}

/** A person as a stamp at one event sees them: the account, the check-in there, and the stamps they started lately. */
export interface Member {
  person: Person;
  /** Their check-in at the event: active, removed by the host, or none at all. */
  checkin: "active" | "removed" | "none";
  /** The stamp rows they are part of with created_at in the last hour: pending, complete and void alike. */
  startedLastHour: number;
  /** The same for the last day. */
  startedLastDay: number;
}

type MemberRow = Person & {
  checkin_person: string | null;
  checkin_removed_at: number | null;
  started_hour: number;
  started_day: number;
};

/** Five values: an hour ago, a day ago, the event, and two person ids (the same id twice for one person). */
const MEMBERS = `
  SELECT ${personColumns("p")}, c.person_id AS checkin_person, c.removed_at AS checkin_removed_at,
    (SELECT count(*) FROM stamps s WHERE (s.a_id = p.id OR s.b_id = p.id) AND s.created_at > ?) AS started_hour,
    (SELECT count(*) FROM stamps s WHERE (s.a_id = p.id OR s.b_id = p.id) AND s.created_at > ?) AS started_day
  FROM people p
  LEFT JOIN checkins c ON c.event_id = ? AND c.person_id = p.id
  WHERE p.id IN (?, ?)`;

async function readMembers(db: Db, eventId: string, personId: string, otherId: string, now: number): Promise<Map<string, Member>> {
  const rows = await db.all<MemberRow>(MEMBERS, now - HOUR_SECONDS, now - DAY_SECONDS, eventId, personId, otherId);
  const members = new Map<string, Member>();
  for (const { checkin_person, checkin_removed_at, started_hour, started_day, ...person } of rows) {
    members.set(person.id, {
      person,
      checkin: checkin_person === null ? "none" : checkin_removed_at === null ? "active" : "removed",
      startedLastHour: started_hour,
      startedLastDay: started_day,
    });
  }
  return members;
}

/** One person at one event, in one query. Null when there is no such person. */
export async function readMember(db: Db, eventId: string, personId: string, now: number): Promise<Member | null> {
  return (await readMembers(db, eventId, personId, personId, now)).get(personId) ?? null;
}

/**
 * What keeps one person out of a stamp at this event: the account is removed (under review),
 * there is no check-in, or the host removed the check-in. Null when nothing does.
 */
export function memberRefusal(member: Member): Refusal | null {
  const personId = member.person.id;
  if (member.person.removed_at !== null) return { rule: "under_review", personId };
  if (member.checkin === "active") return null;
  return { rule: member.checkin === "removed" ? "removed_from_event" : "not_checked_in", personId };
}

/** What a stamp between two people at an event depends on. */
export interface PairFacts {
  firstId: string;
  secondId: string;
  /** Null when there is no such event. */
  event: EventRow | null;
  /** Null when there is no such person. */
  first: Member | null;
  second: Member | null;
}

/** The event and the two people, in two queries. */
export async function readPair(db: Db, eventId: string, firstId: string, secondId: string, now: number): Promise<PairFacts> {
  const [event, members] = await Promise.all([getEvent(db, eventId), readMembers(db, eventId, firstId, secondId, now)]);
  return { firstId, secondId, event, first: members.get(firstId) ?? null, second: members.get(secondId) ?? null };
}

export interface Pair {
  event: EventRow;
  first: Member;
  second: Member;
}

/**
 * The rules that hold from the scan to the last confirmation: two different people, an event that is open,
 * neither person removed, both with an active check-in. Gives the first broken rule (the first person's before
 * the second's), or the event and the two people. Reads nothing.
 */
export function judgePair(facts: PairFacts, now: number): ({ ok: true } & Pair) | Refused {
  const { firstId, secondId, event, first, second } = facts;
  if (firstId === secondId) return refuse("same_person", firstId);
  if (event === null) return refuse("no_event");
  const closed = eventRefusal(event, now);
  if (closed !== null) return { ok: false, refusal: closed };
  if (first === null) return refuse("no_person", firstId);
  if (second === null) return refuse("no_person", secondId);
  for (const member of [first, second]) {
    const out = memberRefusal(member);
    if (out !== null) return { ok: false, refusal: out };
  }
  return { ok: true, event, first, second };
}

/** readPair, then judgePair: two queries. */
export async function checkPair(
  db: Db,
  eventId: string,
  firstId: string,
  secondId: string,
  now: number,
): Promise<({ ok: true } & Pair) | Refused> {
  return judgePair(await readPair(db, eventId, firstId, secondId, now), now);
}

// ---------- reading stamps ----------

/** This stamp, for one of its two people. Null for anyone else, exactly as for a stamp that does not exist. */
export function getStampOf(db: Db, stampId: string, personId: string): Promise<Stamp | null> {
  return db.first<Stamp>(
    `SELECT ${STAMP_COLUMNS} FROM stamps WHERE id = ? AND (a_id = ? OR b_id = ?)`,
    stampId,
    personId,
    personId,
  );
}

/** The one row a pair can have at an event, whoever showed the code. */
export function getStampOfPair(db: Db, eventId: string, personId: string, otherId: string): Promise<Stamp | null> {
  return db.first<Stamp>(`SELECT ${STAMP_COLUMNS} FROM stamps WHERE pair_key = ?`, pairKey(eventId, personId, otherId));
}

/**
 * The pending stamp these two people have at this event, whoever showed the code, or null.
 * A void stamp and a complete one are not pending. One query.
 */
export async function getPendingStampOfPair(
  db: Db,
  eventId: string,
  personId: string,
  otherId: string,
  now: number,
): Promise<Stamp | null> {
  const stamp = await getStampOfPair(db, eventId, personId, otherId);
  return stamp !== null && stampState(stamp, now) === "pending" ? stamp : null;
}

/** A pending stamp on the code page of the person who showed the code, with the person who scanned it. */
export interface ShownStamp {
  stamp: Stamp;
  /** Who scanned: b_id of the stamp. */
  other: { id: string; name: string };
}

/**
 * The pending stamps at this event where this person showed the code (a_id), oldest first, each with the person
 * who scanned. A person's code page asks this every few seconds: ONE query, whatever the number of stamps.
 * Void stamps are left out. So is a stamp the other person can no longer confirm (their account is removed, or
 * their check-in is missing or removed): it must not hold the screen.
 */
export async function listPendingShownBy(db: Db, eventId: string, personId: string, now: number): Promise<ShownStamp[]> {
  const rows = await db.all<Stamp & { other_name: string }>(
    `SELECT ${S_COLUMNS}, o.name AS other_name
     FROM stamps s
     JOIN people o ON o.id = s.b_id AND o.removed_at IS NULL
     JOIN checkins c ON c.event_id = s.event_id AND c.person_id = s.b_id AND c.removed_at IS NULL
     WHERE s.event_id = ? AND s.a_id = ? AND s.completed_at IS NULL AND s.created_at >= ?
     ORDER BY s.created_at, s.id`,
    eventId,
    personId,
    now - PENDING_STAMP_SECONDS,
  );
  return rows.map(({ other_name, ...stamp }) => ({ stamp, other: { id: stamp.b_id, name: other_name } }));
}

// ---------- starting a stamp ----------

export interface StartInput {
  eventId: string;
  /** Who showed the code: a_id of the stamp. */
  showerId: string;
  /** Who scanned it: b_id of the stamp. */
  scannerId: string;
  now: number;
}

export type StartCheck =
  | { ok: true; event: EventRow; shower: Person; scanner: Person; /** A pending stamp of this pair to carry on with. */ pending: Stamp | null }
  | Refused;

/**
 * May these two start a stamp now? Reads only, in three queries. The scanner's own broken rule is named before
 * the shower's. A pair with a complete stamp at this event is refused. A pair with a pending stamp carries on
 * with it, whatever the limits say: nothing new is started.
 */
export async function checkStart(db: Db, input: StartInput): Promise<StartCheck> {
  const { eventId, showerId, scannerId, now } = input;
  const [facts, existing] = await Promise.all([
    readPair(db, eventId, scannerId, showerId, now),
    getStampOfPair(db, eventId, showerId, scannerId),
  ]);
  const pair = judgePair(facts, now);
  if (!pair.ok) return pair;
  const found = { ok: true as const, event: pair.event, scanner: pair.first.person, shower: pair.second.person };

  if (existing !== null) {
    const state = stampState(existing, now);
    if (state === "complete") return refuse("already_stamped");
    if (state === "pending") return { ...found, pending: existing };
  }

  for (const member of [pair.first, pair.second]) {
    if (member.startedLastHour >= STAMPS_PER_HOUR) return refuse("hour_limit", member.person.id);
    if (member.startedLastDay >= STAMPS_PER_DAY) return refuse("day_limit", member.person.id);
  }
  return { ...found, pending: null };
}

/**
 * The rules about the event and the two people, as the FROM and WHERE of a statement.
 * Five values: who showed the code, who scanned it, the event, now, now.
 */
const THE_PAIR_MAY_STAMP = `
  FROM events e
  JOIN people pa ON pa.id = ? AND pa.removed_at IS NULL
  JOIN people pb ON pb.id = ? AND pb.removed_at IS NULL AND pb.id <> pa.id
  JOIN checkins ca ON ca.event_id = e.id AND ca.person_id = pa.id AND ca.removed_at IS NULL
  JOIN checkins cb ON cb.event_id = e.id AND cb.person_id = pb.id AND cb.removed_at IS NULL
  WHERE e.id = ? AND e.opens_at <= ? AND e.closes_at > ?`;

/**
 * Both people are under both limits. Eight values: an hour ago and the hourly limit, twice,
 * then a day ago and the daily limit, twice.
 */
const UNDER_THE_LIMITS = `
        (SELECT count(*) FROM stamps s WHERE (s.a_id = pa.id OR s.b_id = pa.id) AND s.created_at > ?) < ?
    AND (SELECT count(*) FROM stamps s WHERE (s.a_id = pb.id OR s.b_id = pb.id) AND s.created_at > ?) < ?
    AND (SELECT count(*) FROM stamps s WHERE (s.a_id = pa.id OR s.b_id = pa.id) AND s.created_at > ?) < ?
    AND (SELECT count(*) FROM stamps s WHERE (s.a_id = pb.id OR s.b_id = pb.id) AND s.created_at > ?) < ?`;

/**
 * One statement that writes the pending stamp only if every rule holds at the moment of the write.
 * The joins are the rules about the event and the people. The four counts are the limits.
 * A row the pair already has is replaced only when it is void: a pending or a complete one is left as it is.
 */
const INSERT_STAMP = `
  INSERT INTO stamps (id, event_id, a_id, b_id, pair_key, created_at)
  SELECT ?, e.id, pa.id, pb.id, ?, ?${THE_PAIR_MAY_STAMP}
    AND ${UNDER_THE_LIMITS}
  ON CONFLICT (pair_key) DO UPDATE SET
    id = excluded.id, a_id = excluded.a_id, b_id = excluded.b_id, created_at = excluded.created_at,
    a_ok_at = NULL, b_ok_at = NULL, completed_at = NULL, expires_at = NULL
  WHERE stamps.completed_at IS NULL AND stamps.created_at < ?`;

/**
 * One statement that spends a ticket: its nonce goes to spent_tickets, where it is the primary key.
 * It runs just before INSERT_STAMP, in the same batch, and writes in every case where INSERT_STAMP will write
 * (the same rules, the same limits, no row of the pair or a void one), and also when the pair carries on with
 * a pending stamp. So a stamp is never written without its ticket being spent in the same batch, and a ticket
 * that was spent before stops the batch on the primary key: nothing of it is written.
 * When a rule is broken it writes nothing, like INSERT_STAMP: a refused request leaves no trace.
 */
const SPEND_TICKET = `
  INSERT INTO spent_tickets (nonce, spent_at)
  SELECT ?, ?${THE_PAIR_MAY_STAMP}
    AND NOT EXISTS (SELECT 1 FROM stamps s WHERE s.pair_key = ? AND s.completed_at IS NOT NULL)
    AND (
      EXISTS (SELECT 1 FROM stamps s WHERE s.pair_key = ? AND s.created_at >= ?)
      OR (${UNDER_THE_LIMITS})
    )`;

/**
 * Starts the pending stamp between the person who showed a code and the person who scanned it.
 * A pending stamp the pair already has at this event is given back, not doubled. A void one is replaced by a
 * new row with a new id, so it shows other characters and needs both confirmations again.
 *
 * nonce is the ticket's own (readStampTicket). A ticket works once: it is spent in the same batch that starts
 * the stamp, or that carries on with a pending one. The same ticket sent again is refused ("ticket_spent") and
 * writes nothing, also after the stamp it started was deleted. To carry on, a person scans a new code: a new ticket.
 * Loading the page of the same code again gives the same ticket (scanTicket), so it starts nothing either.
 * The same batch deletes the spent nonces of tickets too old to pass anyway, as the door does.
 */
export async function startStamp(db: Db, input: StartInput, nonce: string): Promise<{ ok: true; stamp: Stamp } | Refused> {
  const { eventId, showerId, scannerId, now } = input;
  const check = await checkStart(db, input);
  if (!check.ok) return check;

  const id = newId();
  const key = pairKey(eventId, showerId, scannerId);
  const alive = now - PENDING_STAMP_SECONDS;
  const hourAgo = now - HOUR_SECONDS;
  const dayAgo = now - DAY_SECONDS;
  const pair: SqlValue[] = [showerId, scannerId, eventId, now, now];
  const limits: SqlValue[] = [hourAgo, STAMPS_PER_HOUR, hourAgo, STAMPS_PER_HOUR, dayAgo, STAMPS_PER_DAY, dayAgo, STAMPS_PER_DAY];
  try {
    await db.batch([
      { sql: "DELETE FROM spent_tickets WHERE spent_at < ?", params: [now - TICKET_MAX_AGE_SECONDS] },
      { sql: SPEND_TICKET, params: [nonce, now, ...pair, key, key, alive, ...limits] },
      { sql: INSERT_STAMP, params: [id, key, now, ...pair, ...limits, alive] },
    ]);
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    // Nothing of the batch was written. Only the nonce can collide: this ticket was used before.
    const spent = await db.first<{ nonce: string }>("SELECT nonce FROM spent_tickets WHERE nonce = ?", nonce);
    if (spent === null) throw err;
    return refuse("ticket_spent");
  }

  // The row tells what happened: ours, or the pending one the pair carries on with.
  const stamp = await getStampOfPair(db, eventId, showerId, scannerId);
  if (stamp !== null && (stamp.id === id || stampState(stamp, now) === "pending")) return { ok: true, stamp };

  // Nothing was written: something changed between the check and the write. Ask again to name the rule.
  const again = await checkStart(db, input);
  return again.ok ? refuse("try_again") : again;
}

// ---------- confirming and rejecting ----------

/** The rules about the event and the people, written for the WHERE of a statement on stamps. Two values: now, now. */
const STILL_ALLOWED = `
    AND EXISTS (SELECT 1 FROM events e WHERE e.id = stamps.event_id AND e.opens_at <= ? AND e.closes_at > ?)
    AND EXISTS (SELECT 1 FROM people p WHERE p.id = stamps.a_id AND p.removed_at IS NULL)
    AND EXISTS (SELECT 1 FROM people p WHERE p.id = stamps.b_id AND p.removed_at IS NULL)
    AND EXISTS (SELECT 1 FROM checkins c WHERE c.event_id = stamps.event_id AND c.person_id = stamps.a_id AND c.removed_at IS NULL)
    AND EXISTS (SELECT 1 FROM checkins c WHERE c.event_id = stamps.event_id AND c.person_id = stamps.b_id AND c.removed_at IS NULL)`;

/**
 * Marks one person's side of a stamp. Only its two people, only while it is pending, and only while the rules
 * that let it start still hold: the event is open, both people are checked in and neither is removed.
 * Confirming twice changes nothing. The second side sets completed_at and expires_at in the same statement,
 * so two confirmations that arrive together complete the stamp once. A complete stamp is never written again.
 */
export async function confirmStamp(
  db: Db,
  stampId: string,
  personId: string,
  now: number,
): Promise<{ ok: true; stamp: Stamp } | Refused> {
  const stamp = await getStampOf(db, stampId, personId);
  if (stamp === null) return refuse("not_found");

  // The column names come from this file, never from a request.
  const showed = stamp.a_id === personId;
  const side = showed ? "a_id" : "b_id";
  const mine = showed ? "a_ok_at" : "b_ok_at";
  const theirs = showed ? "b_ok_at" : "a_ok_at";
  const { changes } = await db.run(
    `UPDATE stamps SET
       ${mine} = COALESCE(${mine}, ?),
       completed_at = CASE WHEN ${theirs} IS NOT NULL THEN ? END,
       expires_at = CASE WHEN ${theirs} IS NOT NULL THEN ? END
     WHERE id = ? AND ${side} = ? AND completed_at IS NULL AND created_at >= ?${STILL_ALLOWED}`,
    now,
    now,
    now + STAMP_TTL_SECONDS,
    stampId,
    personId,
    now - PENDING_STAMP_SECONDS,
    now,
    now,
  );

  const after = await getStampOf(db, stampId, personId);
  if (after === null) return refuse("not_found");
  // Already complete: the other confirmation got there first, or this is a second tap. Nothing to do.
  if (changes > 0 || after.completed_at !== null) return { ok: true, stamp: after };
  if (stampState(after, now) === "void") return refuse("ran_out");
  const pair = await checkPair(db, after.event_id, personId, otherOf(after, personId), now);
  return pair.ok ? refuse("try_again") : pair;
}

/**
 * "This is not who I met": deletes a pending stamp. Only its two people. A complete stamp cannot be deleted.
 * Gives the event to go back to.
 */
export async function rejectStamp(db: Db, stampId: string, personId: string): Promise<{ ok: true; eventId: string } | Refused> {
  const stamp = await getStampOf(db, stampId, personId);
  if (stamp === null) return refuse("not_found");
  const { changes } = await db.run(
    "DELETE FROM stamps WHERE id = ? AND (a_id = ? OR b_id = ?) AND completed_at IS NULL",
    stampId,
    personId,
    personId,
  );
  if (changes > 0) return { ok: true, eventId: stamp.event_id };
  // Nothing deleted: it is complete by now, or the other person deleted it at the same moment.
  const after = await getStampOf(db, stampId, personId);
  return after === null ? { ok: true, eventId: stamp.event_id } : refuse("cannot_undo");
}
