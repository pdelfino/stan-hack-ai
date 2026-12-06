// Who confirmed a person, and how far that person stands from a host.
// Later slices (links, trust, referral pages) import these four questions; keep their names and their meaning.
import { CONFIRMATIONS_FOR_MET } from "../config";
import type { Db, Person } from "../types";
import { listAllCountingStamps, listCountingStamps } from "./read";

/** One different person who confirmed someone, and the newest way they did it. */
export interface Confirmer {
  id: string;
  name: string;
  slug: string;
  /** "door": the host checked this person in at their event. "stamp": the two stamped each other. */
  how: "door" | "stamp";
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
 * The different people who confirmed this person at this moment, newest first. Each person appears once.
 * Two ways to confirm:
 *   - "door": the host of an event where this person has an active check-in (removed_at null). A host never confirms
 *     themselves at their own event, and a removed host confirms nobody.
 *   - "stamp": the other person of each stamp that counts (listCountingStamps: complete, not expired, both check-ins
 *     active, neither person removed).
 * The host at the door and a stamp with that same host are one confirmer, not two. The same person met at two events is
 * also one. When a person confirmed in several ways, the entry kept is the newest (a stamp wins a tie).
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
  const stamps = await listCountingStamps(db, personId, now);
  const stampRows: ConfirmerRow[] = [];
  for (const stamp of stamps) {
    const otherId = stamp.a_id === personId ? stamp.b_id : stamp.a_id;
    const row = await db.first<ConfirmerRow>(
      `SELECT p.id, p.name, p.slug, e.id AS event_id, e.title, e.city, ? AS at
       FROM people p, events e WHERE p.id = ? AND e.id = ?`,
      stamp.completed_at ?? stamp.created_at,
      otherId,
      stamp.event_id,
    );
    if (row) stampRows.push(row);
  }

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
  const have = (await confirmersOf(db, person.id, now)).length;
  const need = CONFIRMATIONS_FOR_MET;
  const flagged = await db.first<{ person_id: string }>("SELECT person_id FROM flags WHERE person_id = ?", person.id);
  if (person.removed_at !== null || flagged !== null) return { state: "review", have, need };
  return { state: have >= need ? "met" : "pending", have, need };
}

/**
 * The number of stamps on the shortest path from a host (a person with is_root = 1 who is not removed) to this person,
 * following only stamps that count at this moment. 0 for a host, null when no path exists.
 * The door is not a step: trust flows only through stamps.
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
 * These are the people who can introduce the viewer.
 */
export async function mutualConfirmers(
  db: Db,
  viewerId: string,
  personId: string,
  now: number,
): Promise<Array<{ id: string; name: string; slug: string }>> {
  if (viewerId === personId) return [];
  const others = async (id: string): Promise<Set<string>> =>
    new Set((await listCountingStamps(db, id, now)).map((stamp) => (stamp.a_id === id ? stamp.b_id : stamp.a_id)));
  const mine = await others(viewerId);
  const theirs = await others(personId);
  const ids = [...mine].filter((id) => theirs.has(id) && id !== viewerId && id !== personId);
  const people: Array<{ id: string; name: string; slug: string }> = [];
  for (const id of ids) {
    const row = await db.first<{ id: string; name: string; slug: string }>(
      "SELECT id, name, slug FROM people WHERE id = ?",
      id,
    );
    if (row) people.push(row);
  }
  return people.sort((x, y) => x.name.localeCompare(y.name) || x.id.localeCompare(y.id));
}
