// Slice: detector.
// The evaluation itself: a seeded made-up graph with planted fake groups, the detector run on it, and the numbers.
// eval/run.ts prints the report and sets the exit status; test/detector/eval.test.ts checks the same report.
import { findSuspects, type Graph, rank } from "../src/detector/rank";

/** The bar. Keep in step with eval/README.org. */
export const BAR_SHARE_BELOW = 0.8;
export const BAR_MAX_HONEST_FLAGGED = 10;

/** The generator. Fixed: do not tune it to move the numbers. */
const SEED = 2026;
const EVENTS = 5;
const ATTENDEES_PER_EVENT = 40;
const HOST_STAMPS = 8;
const SECOND_EVENT_SHARE = 0.1;
const FAKE_GROUPS = 20;

/** mulberry32: a small seeded generator, so every run builds the same graph. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Built {
  graph: Graph;
  honest: string[];
  fake: string[];
  stamps: number;
}

/** attackEdges: a number per group, or null for the baseline (1 or 2 per group, at random). */
export function build(attackEdges: number | null): Built {
  const rand = mulberry32(SEED);
  const int = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = (from: string[]): string => from[int(0, from.length - 1)]!;

  const nodes: string[] = [];
  const roots: string[] = [];
  const honest: string[] = [];
  const fake: string[] = [];
  const pairs = new Set<string>();
  const edges: Array<[string, string]> = [];
  const stamp = (a: string, b: string): void => {
    if (a === b) return;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (pairs.has(key)) return;
    pairs.add(key);
    edges.push([a, b]);
  };

  // 5 events, each with 1 host (a root) and 40 honest attendees.
  const attendees: string[][] = [];
  for (let e = 0; e < EVENTS; e++) {
    const host = `host${e}`;
    roots.push(host);
    nodes.push(host);
    const people: string[] = [];
    for (let p = 0; p < ATTENDEES_PER_EVENT; p++) people.push(`e${e}p${p}`);
    nodes.push(...people);
    honest.push(...people);
    attendees.push(people);
  }

  // Each attendee stamps with k others of the same event, k uniform in 1 to 5. Each host stamps with 8 attendees.
  for (let e = 0; e < EVENTS; e++) {
    const people = attendees[e]!;
    for (const person of people) {
      const k = int(1, 5);
      const chosen = new Set<string>();
      while (chosen.size < k) {
        const other = pick(people);
        if (other !== person) chosen.add(other);
      }
      for (const other of chosen) stamp(person, other);
    }
    const chosen = new Set<string>();
    while (chosen.size < HOST_STAMPS) chosen.add(pick(people));
    for (const other of chosen) stamp(`host${e}`, other);
  }

  // 10% of attendees also go to a second event and make 1 to 3 stamps there.
  for (let e = 0; e < EVENTS; e++) {
    for (const person of attendees[e]!) {
      if (rand() >= SECOND_EVENT_SHARE) continue;
      let second = int(0, EVENTS - 2);
      if (second >= e) second++;
      const there = attendees[second]!;
      const k = int(1, 3);
      const chosen = new Set<string>();
      while (chosen.size < k) chosen.add(pick(there));
      for (const other of chosen) stamp(person, other);
    }
  }

  // 20 fake groups of 5 to 10 accounts at one random event. Every pair inside is stamped.
  // Every group is drawn before any attack edge, so the harder cases keep the same groups as the baseline.
  const groups: Array<{ members: string[]; event: number; drawn: number }> = [];
  for (let g = 0; g < FAKE_GROUPS; g++) {
    const size = int(5, 10);
    const event = int(0, EVENTS - 1);
    const drawn = int(1, 2);
    const members: string[] = [];
    for (let f = 0; f < size; f++) members.push(`fake${g}x${f}`);
    nodes.push(...members);
    fake.push(...members);
    for (let i = 0; i < size; i++) for (let j = i + 1; j < size; j++) stamp(members[i]!, members[j]!);
    groups.push({ members, event, drawn });
  }

  // The attack edges: stamps with random honest attendees of the group's event.
  for (const { members: group, event, drawn } of groups) {
    const links = attackEdges ?? drawn;
    const people = attendees[event]!;
    const used = new Set<string>();
    while (used.size < links) {
      const inside = pick(group);
      const outside = pick(people);
      const key = `${inside}|${outside}`;
      if (used.has(key)) continue;
      used.add(key);
      stamp(inside, outside);
    }
  }

  return { graph: { nodes, edges, roots }, honest, fake, stamps: edges.length };
}

export interface Numbers {
  honest: number;
  roots: number;
  fake: number;
  stamps: number;
  /** Share of fake accounts whose score is below the lowest score of any honest attendee. */
  shareBelow: number;
  /** Chance that a random honest attendee outranks a random fake account (ties count half). */
  auc: number;
  fakeFlagged: number;
  honestFlagged: number;
}

export function measure(built: Built): Numbers {
  const ranked = rank(built.graph);
  const score = new Map(ranked.map((r) => [r.id, r.score]));
  const honestScores = built.honest.map((id) => score.get(id)!);
  const fakeScores = built.fake.map((id) => score.get(id)!);
  const lowestHonest = Math.min(...honestScores);
  const below = fakeScores.filter((s) => s < lowestHonest).length;

  let wins = 0;
  for (const h of honestScores) {
    for (const f of fakeScores) {
      if (h > f) wins += 1;
      else if (h === f) wins += 0.5;
    }
  }

  const fakeSet = new Set(built.fake);
  let fakeFlagged = 0;
  let honestFlagged = 0;
  for (const s of findSuspects(built.graph, ranked)) {
    if (fakeSet.has(s.id)) fakeFlagged++;
    else honestFlagged++;
  }

  return {
    honest: built.honest.length,
    roots: built.graph.roots.length,
    fake: built.fake.length,
    stamps: built.stamps,
    shareBelow: below / fakeScores.length,
    auc: wins / (honestScores.length * fakeScores.length),
    fakeFlagged,
    honestFlagged,
  };
}

const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;

function section(title: string, n: Numbers): string[] {
  return [
    title,
    `  honest attendees:                          ${n.honest}`,
    `  roots (hosts):                             ${n.roots}`,
    `  fake accounts:                             ${n.fake}`,
    `  stamps:                                    ${n.stamps}`,
    `  fake accounts below every honest attendee: ${pct(n.shareBelow)}`,
    `  chance an honest attendee outranks a fake: ${pct(n.auc)}`,
    `  fake accounts flagged:                     ${n.fakeFlagged} of ${n.fake}`,
    `  honest accounts flagged:                   ${n.honestFlagged}`,
    "",
  ];
}

export interface Report {
  baseline: Numbers;
  lines: string[];
  pass: boolean;
}

export function report(): Report {
  const baseline = measure(build(null));
  const lines = [
    ...section("Baseline: 1 or 2 attack stamps per fake group", baseline),
    ...section("Harder (does not gate): 4 attack stamps per fake group", measure(build(4))),
    ...section("Harder (does not gate): 8 attack stamps per fake group", measure(build(8))),
  ];
  const failures: string[] = [];
  if (baseline.shareBelow < BAR_SHARE_BELOW) {
    failures.push(
      `fake accounts below every honest attendee is ${pct(baseline.shareBelow)}, the bar is at least ${pct(BAR_SHARE_BELOW)}`,
    );
  }
  if (baseline.honestFlagged > BAR_MAX_HONEST_FLAGGED) {
    failures.push(`honest accounts flagged is ${baseline.honestFlagged}, the bar is at most ${BAR_MAX_HONEST_FLAGGED}`);
  }
  lines.push(
    `Bar: at least ${pct(BAR_SHARE_BELOW)} of fake accounts below every honest attendee, at most ${BAR_MAX_HONEST_FLAGGED} honest accounts flagged.`,
  );
  for (const f of failures) lines.push(`Under the bar: ${f}`);
  const pass = failures.length === 0;
  lines.push(pass ? "PASS" : "FAIL");
  return { baseline, lines, pass };
}
