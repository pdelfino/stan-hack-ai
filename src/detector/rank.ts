// Slice: detector.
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

/** Below this many accounts with stamps the graph is too small to judge. */
export const MIN_ACCOUNTS_WITH_STAMPS = 10;

/**
 * The cut used by findSuspects: an account with stamps is flagged when its score is below this share of the
 * median score of the accounts with stamps that are not roots. Measured in eval/README.org.
 */
export const SUSPECT_SHARE_OF_MEDIAN = 0.5;

export const REASON_LOW_TRUST =
  "Little trust reaches this account from a host: the chains of stamps that lead to it are few or long.";
export const REASON_NO_PATH = "No chain of stamps links this account to any host.";

interface Prepared {
  index: Map<string, number>;
  neighbours: number[][];
}

/** Distinct neighbours of each node. Self loops, duplicate edges and edges to unknown accounts are ignored. */
function prepare(graph: Graph): Prepared {
  const index = new Map<string, number>();
  for (const id of graph.nodes) {
    if (!index.has(id)) index.set(id, index.size);
  }
  const sets: Array<Set<number>> = Array.from({ length: index.size }, () => new Set<number>());
  for (const [a, b] of graph.edges) {
    const i = index.get(a);
    const j = index.get(b);
    if (i === undefined || j === undefined || i === j) continue;
    sets[i]!.add(j);
    sets[j]!.add(i);
  }
  // Sorted so that the sums run in the same order every time.
  const neighbours = sets.map((s) => [...s].sort((x, y) => x - y));
  return { index, neighbours };
}

function rootIndexes(graph: Graph, index: Map<string, number>): number[] {
  const seen = new Set<number>();
  for (const r of graph.roots) {
    const i = index.get(r);
    if (i !== undefined) seen.add(i);
  }
  return [...seen].sort((x, y) => x - y);
}

/**
 * Ranks every account, most trusted first.
 *   1. All trust starts on the roots, in equal parts.
 *   2. For ceil(log2(number of nodes)) rounds, every account passes its trust to its neighbours in equal parts.
 *      The walk stops early on purpose: trust has no time to leak far into a region joined by few edges.
 *      The trust kept is the average of that round and one more, so a graph with no odd loop (a host and the
 *      people she stamped) does not leave every other account at 0.
 *   3. The final trust of an account is divided by its number of edges.
 * Ties keep the order of graph.nodes. Duplicate edges and self loops are ignored.
 */
export function rank(graph: Graph): Ranked[] {
  const { index, neighbours } = prepare(graph);
  const n = index.size;
  const roots = rootIndexes(graph, index);

  const start = new Array<number>(n).fill(0);
  for (const r of roots) start[r] = 1 / roots.length;

  const rounds = n > 1 ? Math.ceil(Math.log2(n)) : 0;
  const step = (trust: number[]): number[] => {
    const next = new Array<number>(n).fill(0);
    for (let i = 0; i < n; i++) {
      const t = trust[i]!;
      if (t === 0) continue;
      const out = neighbours[i]!;
      if (out.length === 0) {
        // An account with no stamps keeps what it has: there is nowhere to pass it.
        next[i]! += t;
        continue;
      }
      const share = t / out.length;
      for (const j of out) next[j]! += share;
    }
    return next;
  };

  let trust = start;
  for (let round = 0; round < rounds; round++) trust = step(trust);
  // A graph with no odd loop (a host and the people she stamped, a chain) puts all trust on every other account
  // after a given number of rounds. Averaging this round with one more evens that out.
  if (rounds > 0) {
    const after = step(trust);
    trust = trust.map((t, i) => (t + after[i]!) / 2);
  }

  // Shortest path to a root, counted in stamps (breadth first from every root at once).
  const steps: Array<number | null> = new Array<number | null>(n).fill(null);
  const queue: number[] = [];
  for (const r of roots) {
    steps[r] = 0;
    queue.push(r);
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    for (const j of neighbours[i]!) {
      if (steps[j] === null) {
        steps[j] = steps[i]! + 1;
        queue.push(j);
      }
    }
  }

  const ids = [...index.keys()];
  const ranked = ids.map((id, i) => ({
    id,
    score: steps[i] === null ? 0 : trust[i]! / Math.max(1, neighbours[i]!.length),
    steps: steps[i] ?? null,
    order: i,
  }));
  ranked.sort((a, b) => b.score - a.score || a.order - b.order);
  return ranked.map(({ id, score, steps: s }) => ({ id, score, steps: s }));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * The accounts to flag for review, from a ranking. Never a root. Nothing at all when the graph has fewer than
 * 10 accounts with stamps (too small to judge). The cut is documented in eval/README.org and measured by make eval.
 *
 * The cut: an account with at least one stamp is flagged when it has no path to a root, or when its score is below
 * SUSPECT_SHARE_OF_MEDIAN times the median score of the accounts with stamps that are not roots. The cut is relative,
 * so it does not depend on the size of the graph or the number of hosts.
 */
export function findSuspects(graph: Graph, ranked: Ranked[]): Suspect[] {
  const { index, neighbours } = prepare(graph);
  const roots = new Set(rootIndexes(graph, index));
  const hasStamps = (id: string): boolean => {
    const i = index.get(id);
    return i !== undefined && neighbours[i]!.length > 0;
  };

  let withStamps = 0;
  for (const nb of neighbours) if (nb.length > 0) withStamps++;
  if (withStamps < MIN_ACCOUNTS_WITH_STAMPS) return [];

  const candidates = ranked.filter((r) => {
    const i = index.get(r.id);
    return i !== undefined && !roots.has(i) && hasStamps(r.id);
  });
  const cut = SUSPECT_SHARE_OF_MEDIAN * median(candidates.filter((r) => r.steps !== null).map((r) => r.score));

  const suspects: Suspect[] = [];
  for (const r of candidates) {
    if (r.steps === null) {
      suspects.push({ id: r.id, score: r.score, reason: REASON_NO_PATH });
    } else if (r.score < cut) {
      suspects.push({ id: r.id, score: r.score, reason: REASON_LOW_TRUST });
    }
  }
  return suspects;
}
