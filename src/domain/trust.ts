// Who confirmed a person, and how far that person stands from a host.
// Later slices (links, trust, referral pages) import these four questions; keep their names and their meaning.
import { CONFIRMATIONS_FOR_MET } from "../config";
import type { Db, Person } from "../types";
import { listAllCountingStamps } from "./read";

/** One different person who confirmed someone, and the newest way they did it. */
export interface Confirmer {
  id: string;
  name: string;
  slug: string;
  /** "door": the host checked this person in at their event. "stamp": the two stamped each other. */
  how: "door" | "stamp";
  /**
   * True when this person is the host of an event where the confirmed person has an active check-in, whatever how says:
   * a newer stamp with the same host replaces the door entry, and the door is still true.
   */
  atDoor: boolean;
  event: { id: string; title: string; city: string };
  /** When: the check-in time for the door, completed_at for a stamp. Seconds since 1970. */
  at: number;
}

export interface BadgeState {
  /** "met" at CONFIRMATIONS_FOR_MET different confirmers, "pending" below it, "review" when removed or flagged. */
  state: "met" | "pending" | "review";
  /** How many different people confirmed this person (confirmersOf). */
  have: number;
  /** How many the badge needs: CONFIRMATIONS_FOR_MET. */
  need: number;
}

interface ConfirmerRow {
  id: string;
  name: string;
  slug: string;
  event_id: string;
  title: string;
  city: string;
  at: number;
}

/**
 * Every stamp that counts at this moment, as SQL with one bound value (now). The same rule as listCountingStamps in
 * src/domain/read.ts (complete, not expired, both people not removed, both check-ins active), written again here so the
 * pages can join people and events to it in one query. test/profile/trust.test.ts checks that the two agree.
 */
const COUNTING_STAMPS_SQL = `
  SELECT s.id, s.event_id, s.a_id, s.b_id, s.created_at, s.completed_at
  FROM stamps s
  JOIN people pa ON pa.id = s.a_id AND pa.removed_at IS NULL
  JOIN people pb ON pb.id = s.b_id AND pb.removed_at IS NULL
  JOIN checkins ca ON ca.event_id = s.event_id AND ca.person_id = s.a_id AND ca.removed_at IS NULL
  JOIN checkins cb ON cb.event_id = s.event_id AND cb.person_id = s.b_id AND cb.removed_at IS NULL
  WHERE s.completed_at IS NOT NULL AND s.expires_at IS NOT NULL AND s.expires_at > ?`;

/** One stamp of a person that counts, with the other person and the event, read in the same query. */
export interface MetRow {
  stamp_id: string;
  /** completed_at of the stamp. */
  at: number;
  other: { id: string; name: string; slug: string };
  event: { id: string; title: string; city: string };
}

/**
 * The stamps of this person that count at this moment, newest first, each with the other person and the event.
 * One query, whatever the number of stamps: the same stamps as listCountingStamps, with people and events joined.
 */
export async function metBy(db: Db, personId: string, now: number): Promise<MetRow[]> {
  const rows = await db.all<{
    stamp_id: string;
    at: number;
    other_id: string;
    other_name: string;
    other_slug: string;
    event_id: string;
    title: string;
    city: string;
  }>(
    `SELECT c.id AS stamp_id, c.completed_at AS at, o.id AS other_id, o.name AS other_name, o.slug AS other_slug,
            e.id AS event_id, e.title, e.city
     FROM (${COUNTING_STAMPS_SQL} AND (s.a_id = ? OR s.b_id = ?)) c
     JOIN people o ON o.id = CASE WHEN c.a_id = ? THEN c.b_id ELSE c.a_id END
     JOIN events e ON e.id = c.event_id
     ORDER BY c.completed_at DESC, c.created_at DESC, c.id DESC`,
    now,
    personId,
    personId,
    personId,
  );
  return rows.map((row) => ({
    stamp_id: row.stamp_id,
    at: row.at,
    other: { id: row.other_id, name: row.other_name, slug: row.other_slug },
    event: { id: row.event_id, title: row.title, city: row.city },
  }));
}

/**
 * The different people who confirmed this person at this moment, newest first. Each person appears once.
 * Two ways to confirm:
 *   - "door": the host of an event where this person has an active check-in (removed_at null). A host never confirms
 *     themselves at their own event, and a removed host confirms nobody.
 *   - "stamp": the other person of each stamp that counts (listCountingStamps: complete, not expired, both check-ins
 *     active, neither person removed).
 * The host at the door and a stamp with that same host are one confirmer, not two. The same person met at two events is
 * also one. When a person confirmed in several ways, the entry kept is the newest (a stamp wins a tie), and atDoor
 * still says whether that person checked this one in at a door.
 * Two queries, whatever the number of confirmers.
 */
export async function confirmersOf(db: Db, personId: string, now: number): Promise<Confirmer[]> {
  const doors = await db.all<ConfirmerRow>(
    `SELECT p.id, p.name, p.slug, e.id AS event_id, e.title, e.city, c.created_at AS at
     FROM checkins c
     JOIN events e ON e.id = c.event_id
     JOIN people p ON p.id = e.host_id AND p.removed_at IS NULL
     WHERE c.person_id = ? AND c.removed_at IS NULL AND e.host_id <> ?`,
    personId,
    personId,
  );
  const stampRows: ConfirmerRow[] = (await metBy(db, personId, now)).map((row) => ({
    id: row.other.id,
    name: row.other.name,
    slug: row.other.slug,
    event_id: row.event.id,
    title: row.event.title,
    city: row.event.city,
    at: row.at,
  }));

  const hosts = new Set(doors.map((row) => row.id));
  const best = new Map<string, Confirmer>();
  const consider = (row: ConfirmerRow, how: Confirmer["how"]): void => {
    const found = best.get(row.id);
    const newer = !found || row.at > found.at || (row.at === found.at && how === "stamp" && found.how === "door");
    if (!newer) return;
    best.set(row.id, {
      id: row.id,
      name: row.name,
      slug: row.slug,
      how,
      atDoor: hosts.has(row.id),
      event: { id: row.event_id, title: row.title, city: row.city },
      at: row.at,
    });
  };
  for (const row of doors) consider(row, "door");
  for (const row of stampRows) consider(row, "stamp");
  return [...best.values()].sort((x, y) => y.at - x.at || x.id.localeCompare(y.id));
}

/**
 * The badge of a person at this moment.
 * "review" when the person is removed (removed_at set) or has a row in flags, whatever their confirmers.
 * Otherwise "met" when confirmersOf gives at least CONFIRMATIONS_FOR_MET different people, and "pending" below that.
 * have is the number of different confirmers, need is CONFIRMATIONS_FOR_MET.
 */
export async function badgeState(db: Db, person: Person, now: number): Promise<BadgeState> {
  return (await badgeWithConfirmers(db, person, now)).badge;
}

/**
 * badgeState and the confirmersOf it was counted from, read once. For a page that needs both (the profile page says
 * when a host confirmed the person at the door) without reading the confirmers twice. Three queries.
 */
export async function badgeWithConfirmers(
  db: Db,
  person: Person,
  now: number,
): Promise<{ badge: BadgeState; confirmers: Confirmer[] }> {
  const confirmers = await confirmersOf(db, person.id, now);
  const have = confirmers.length;
  const need = CONFIRMATIONS_FOR_MET;
  const flagged = await db.first<{ person_id: string }>("SELECT person_id FROM flags WHERE person_id = ?", person.id);
  if (person.removed_at !== null || flagged !== null) return { badge: { state: "review", have, need }, confirmers };
  return { badge: { state: have >= need ? "met" : "pending", have, need }, confirmers };
}

/**
 * The number of stamps on the shortest path from a host (a person with is_root = 1 who is not removed) to this person,
 * following only stamps that count at this moment. 0 for a host, null when no path exists.
 * The door is not a step: trust flows only through stamps.
 * Known limit: it reads every counting stamp of the whole app (two queries) and walks them in memory, so its cost grows
 * with the size of the app, not with the number of queries.
 */
export async function stepsFromHost(db: Db, personId: string, now: number): Promise<number | null> {
  const roots = await db.all<{ id: string }>("SELECT id FROM people WHERE is_root = 1 AND removed_at IS NULL");
  const neighbours = new Map<string, string[]>();
  for (const stamp of await listAllCountingStamps(db, now)) {
    for (const [from, to] of [
      [stamp.a_id, stamp.b_id],
      [stamp.b_id, stamp.a_id],
    ] as const) {
      const list = neighbours.get(from);
      if (list) list.push(to);
      else neighbours.set(from, [to]);
    }
  }
  const distance = new Map<string, number>();
  let frontier = roots.map((root) => root.id);
  for (const id of frontier) distance.set(id, 0);
  for (let steps = 0; frontier.length > 0; steps++) {
    if (distance.get(personId) === steps) return steps;
    const next: string[] = [];
    for (const id of frontier) {
      for (const other of neighbours.get(id) ?? []) {
        if (distance.has(other)) continue;
        distance.set(other, steps + 1);
        next.push(other);
      }
    }
    frontier = next;
  }
  return distance.get(personId) ?? null;
}

/**
 * The people the viewer has a stamp that counts with who also have a stamp that counts with this person, by name.
 * Neither the viewer nor the person is ever in the list. Empty when the viewer is the person.
 * These are the people who can introduce the viewer. One query, whatever the number of people in common.
 */
export async function mutualConfirmers(
  db: Db,
  viewerId: string,
  personId: string,
  now: number,
): Promise<Array<{ id: string; name: string; slug: string }>> {
  if (viewerId === personId) return [];
  return db.all<{ id: string; name: string; slug: string }>(
    `WITH c AS (${COUNTING_STAMPS_SQL} AND (s.a_id IN (?, ?) OR s.b_id IN (?, ?))),
          edges AS (SELECT a_id AS x, b_id AS y FROM c UNION SELECT b_id AS x, a_id AS y FROM c)
     SELECT p.id, p.name, p.slug
     FROM edges v
     JOIN edges t ON t.y = v.y AND t.x = ?
     JOIN people p ON p.id = v.y
     WHERE v.x = ? AND v.y <> ? AND v.y <> ?
     GROUP BY p.id, p.name, p.slug
     ORDER BY p.name, p.id`,
    now,
    viewerId,
    personId,
    viewerId,
    personId,
    personId,
    viewerId,
    viewerId,
    personId,
  );
}

/** A sentence written by someone the viewer met about this person (from referrals). */
export interface NoteFromMet {
  /** The slug of the referral: /r/<slug>. */
  slug: string;
  note: string;
  author: { id: string; name: string; slug: string };
}

/**
 * What people the viewer met wrote about this person, newest first: referrals about the person whose author has a stamp
 * that counts with the viewer, and whose own stamp still counts. The viewer's own sentences are left out.
 * One query, whatever the number of sentences.
 */
export async function notesFromPeopleMet(db: Db, viewerId: string, personId: string, now: number): Promise<NoteFromMet[]> {
  const rows = await db.all<{ slug: string; note_raw: string; author_id: string; author_name: string; author_slug: string }>(
    `WITH c AS (${COUNTING_STAMPS_SQL})
     SELECT r.slug, r.note_raw, au.id AS author_id, au.name AS author_name, au.slug AS author_slug
     FROM referrals r
     JOIN people au ON au.id = r.author_id
     WHERE r.subject_id = ? AND r.author_id <> ?
       AND r.stamp_id IN (SELECT id FROM c)
       AND EXISTS (SELECT 1 FROM c WHERE (c.a_id = ? AND c.b_id = r.author_id) OR (c.b_id = ? AND c.a_id = r.author_id))
     ORDER BY r.created_at DESC, r.id`,
    now,
    personId,
    viewerId,
    viewerId,
    viewerId,
  );
  return rows.map((row) => ({
    slug: row.slug,
    note: row.note_raw,
    author: { id: row.author_id, name: row.author_name, slug: row.author_slug },
  }));
}
