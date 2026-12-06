// Slice: trust.
// The detector (src/detector/rank.ts) on the live database, and the flags table it suggests.
// The detector suggests and the host decides: nothing here writes a flag on its own. replaceFlags runs only when
// the host presses the button (POST /e/:event/host/detect).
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

/** Every row of the flags table. One query. */
export function listFlags(db: Db): Promise<Flag[]> {
  return db.all<Flag>("SELECT person_id, score, reason, run_at FROM flags ORDER BY person_id");
}

/** True when the people in the flags table are not exactly these suspects. */
export function flagsDiffer(flags: Flag[], suspects: Suspect[]): boolean {
  if (flags.length !== suspects.length) return true;
  const held = new Set(flags.map((flag) => flag.person_id));
  return suspects.some((suspect) => !held.has(suspect.id));
}

/**
 * The statements that make the flags table hold exactly these suspects: one DELETE, then INSERTs of at most
 * FLAG_ROWS_PER_STATEMENT rows each, so no statement binds more than 100 values. Run them in one batch.
 */
export function replaceFlagsStatements(suspects: Suspect[], runAt: number): Statement[] {
  const statements: Statement[] = [{ sql: "DELETE FROM flags", params: [] }];
  for (let start = 0; start < suspects.length; start += FLAG_ROWS_PER_STATEMENT) {
    const chunk = suspects.slice(start, start + FLAG_ROWS_PER_STATEMENT);
    statements.push({
      sql: `INSERT INTO flags (person_id, score, reason, run_at) VALUES ${chunk.map(() => "(?, ?, ?, ?)").join(", ")}`,
      params: chunk.flatMap((suspect) => [suspect.id, suspect.score, suspect.reason, runAt]),
    });
  }
  return statements;
}

/** Rewrites the flags table to these suspects, all or nothing. An account that is no longer a suspect leaves it. */
export function replaceFlags(db: Db, suspects: Suspect[], runAt: number): Promise<void> {
  return db.batch(replaceFlagsStatements(suspects, runAt));
}
