// Slice: trust.
// The detector (src/detector/rank.ts) on the live database, and the flags table it suggests.
// The detector suggests and the host decides: nothing here writes a flag on its own. writeRoomFlags runs only when
// the host presses the button (POST /e/:event/host/detect), and only for the people of that host's room.
//
// Cost: liveGraph reads the database twice, whatever the size of the graph. The ranking runs in memory.
import { findSuspects, type Graph, type Ranked, rank, type Suspect } from "../detector/rank";
import type { Db, Flag, Statement } from "../types";
import { listAllCountingStamps } from "./read";

/** D1 binds at most 100 values in one statement. A flag row binds 4, so one statement writes at most 25 rows. */
export const FLAG_ROWS_PER_STATEMENT = 25;

/**
 * The graph of the live database at this moment.
 *   nodes: every host (is_root = 1, not removed) and every account with a stamp that counts.
 *   edges: one per pair of people with a stamp that counts (listAllCountingStamps). Two stamps of the same pair at two
 *          events are one edge. The door is not an edge.
 *   roots: the hosts.
 * A person the operator removed is not in the graph: a removed host is not a root, and a stamp with a removed person
 * does not count. Two queries.
 */
export async function liveGraph(db: Db, now: number): Promise<Graph> {
  const hosts = await db.all<{ id: string }>("SELECT id FROM people WHERE is_root = 1 AND removed_at IS NULL ORDER BY id");
  const stamps = await listAllCountingStamps(db, now);
  const nodes: string[] = [];
  const seen = new Set<string>();
  const add = (id: string): void => {
    if (!seen.has(id)) {
      seen.add(id);
      nodes.push(id);
    }
  };
  for (const host of hosts) add(host.id);
  const pairs = new Set<string>();
  const edges: Array<[string, string]> = [];
  for (const stamp of stamps) {
    const [a, b] = stamp.a_id < stamp.b_id ? [stamp.a_id, stamp.b_id] : [stamp.b_id, stamp.a_id];
    add(a);
    add(b);
    const key = `${a} ${b}`;
    if (pairs.has(key)) continue;
    pairs.add(key);
    edges.push([a, b]);
  }
  return { nodes, edges, roots: hosts.map((host) => host.id) };
}

export interface LiveRanking {
  graph: Graph;
  /** Every account of the graph, most trusted first. */
  ranked: Ranked[];
  /** The accounts the detector flags for review. Never a host. */
  suspects: Suspect[];
  /** How many accounts have at least one stamp that counts. Under MIN_ACCOUNTS_WITH_STAMPS nothing is flagged. */
  accountsWithStamps: number;
}

/** The ranking and the suspects of the live database at this moment. Two queries; the rest runs in memory. */
export async function liveRanking(db: Db, now: number): Promise<LiveRanking> {
  const graph = await liveGraph(db, now);
  const ranked = rank(graph);
  const roots = new Set(graph.roots);
  // findSuspects never returns a root; the filter keeps that true here whatever happens to the detector.
  const suspects = findSuspects(graph, ranked).filter((suspect) => !roots.has(suspect.id));
  const withStamps = new Set<string>();
  for (const [a, b] of graph.edges) {
    withStamps.add(a);
    withStamps.add(b);
  }
  return { graph, ranked, suspects, accountsWithStamps: withStamps.size };
}

/**
 * The rows of the flags table for everyone with a check-in at this event, removed or not: the people whose rows this
 * event's host keeps in step with the detector. A guest whose check-in the host removed is in it, so the host's button
 * can still clear their row. One query.
 */
export function listRoomFlags(db: Db, eventId: string): Promise<Flag[]> {
  return db.all<Flag>(
    `SELECT f.person_id, f.score, f.reason, f.run_at
     FROM flags f
     JOIN checkins c ON c.person_id = f.person_id AND c.event_id = ?
     ORDER BY f.person_id`,
    eventId,
  );
}

/** The suspects that are among these people, in the detector's order. */
export function suspectsIn(suspects: Suspect[], personIds: Iterable<string>): Suspect[] {
  const wanted = new Set(personIds);
  return suspects.filter((suspect) => wanted.has(suspect.id));
}

/** True when the people in these flag rows are not exactly these suspects. */
export function flagsDiffer(flags: Flag[], suspects: Suspect[]): boolean {
  if (flags.length !== suspects.length) return true;
  const held = new Set(flags.map((flag) => flag.person_id));
  return suspects.some((suspect) => !held.has(suspect.id));
}

/**
 * True when this host has a stamp that counts with at least one of these people. Trust starts at hosts and flows
 * along stamps: without one, nobody in the room has a chain to this host, and the detector has nothing to follow.
 * Reads the graph already loaded; no query.
 */
export function hostHasStampIn(graph: Graph, hostId: string, personIds: Iterable<string>): boolean {
  const room = new Set(personIds);
  room.delete(hostId);
  return graph.edges.some(([a, b]) => (a === hostId && room.has(b)) || (b === hostId && room.has(a)));
}

/** At most this many ids in one DELETE, so no statement binds more than 100 values. */
export const FLAG_IDS_PER_DELETE = 100;

/**
 * The statements that make the flags rows of these people hold exactly these suspects. The caller passes everyone
 * with a check-in at the event, removed or not, so a guest the host removed at the door loses a stale row and keeps
 * one only if the detector flags them now. DELETEs of the
 * rows of these people, at most FLAG_IDS_PER_DELETE ids each, then INSERTs of at most FLAG_ROWS_PER_STATEMENT rows
 * each. A suspect who is not one of these people is not written. A row of anyone else is left as it is.
 * Run them in one batch.
 */
export function roomFlagsStatements(personIds: string[], suspects: Suspect[], runAt: number): Statement[] {
  const ids = [...new Set(personIds)];
  const toWrite = suspectsIn(suspects, ids);
  const statements: Statement[] = [];
  for (let start = 0; start < ids.length; start += FLAG_IDS_PER_DELETE) {
    const chunk = ids.slice(start, start + FLAG_IDS_PER_DELETE);
    statements.push({ sql: `DELETE FROM flags WHERE person_id IN (${chunk.map(() => "?").join(", ")})`, params: chunk });
  }
  for (let start = 0; start < toWrite.length; start += FLAG_ROWS_PER_STATEMENT) {
    const chunk = toWrite.slice(start, start + FLAG_ROWS_PER_STATEMENT);
    statements.push({
      sql: `INSERT INTO flags (person_id, score, reason, run_at) VALUES ${chunk.map(() => "(?, ?, ?, ?)").join(", ")}`,
      params: chunk.flatMap((suspect) => [suspect.id, suspect.score, suspect.reason, runAt]),
    });
  }
  return statements;
}

/** Writes the flags of these people (one event's check-ins), all or nothing. Rows of anyone else are not touched. */
export async function writeRoomFlags(db: Db, personIds: string[], suspects: Suspect[], runAt: number): Promise<void> {
  const statements = roomFlagsStatements(personIds, suspects, runAt);
  if (statements.length > 0) await db.batch(statements);
}
