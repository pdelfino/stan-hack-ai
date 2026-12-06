// CONTRACT STUB. Slice: detector.
// Trust flows from hosts through stamps. A group of accounts that mostly stamp each other gets almost none.
// The method is SybilRank (Cao, Sirivianos, Yang, Pregueiro: "Aiding the Detection of Fake Accounts in
// Large Scale Social Online Services", NSDI 2012). Pure functions: no database, no clock, no randomness.

export interface Graph {
  /** Every account. */
  nodes: string[];
  /** One entry per pair of accounts joined by a counting stamp. Undirected. The door (a check-in) is not an edge. */
  edges: Array<[string, string]>;
  /** Hosts and creators checked some other way. Trust starts here. */
  roots: string[];
}

export interface Ranked {
  id: string;
  /** Trust after the walk, divided by the account's number of stamps. Higher is more trusted. 0 with no path to a root. */
  score: number;
  /** Stamps on the shortest path to a root (a root is 0), or null when there is no path. */
  steps: number | null;
}

export interface Suspect {
  id: string;
  score: number;
  /** One plain sentence a host can read. */
  reason: string;
}

/**
 * Ranks every account, most trusted first.
 *   1. All trust starts on the roots, in equal parts.
 *   2. For ceil(log2(number of nodes)) rounds, every account passes its trust to its neighbours in equal parts.
 *      The walk stops early on purpose: trust has no time to leak far into a region joined by few edges.
 *   3. The final trust of an account is divided by its number of edges.
 * Ties keep the order of graph.nodes. Duplicate edges and self loops are ignored.
 */
export function rank(_graph: Graph): Ranked[] {
  throw new Error("not built yet: detector slice");
}

/**
 * The accounts to flag for review, from a ranking. Never a root. Nothing at all when the graph has fewer than
 * 10 accounts with stamps (too small to judge). The cut is documented in eval/README.org and measured by make eval.
 */
export function findSuspects(_graph: Graph, _ranked: Ranked[]): Suspect[] {
  throw new Error("not built yet: detector slice");
}
