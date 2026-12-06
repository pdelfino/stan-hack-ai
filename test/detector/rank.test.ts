import { describe, expect, it } from "vitest";
import { findSuspects, type Graph, rank } from "../../src/detector/rank";

/** A small seeded generator for the test graphs (no Math.random). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 40 honest accounts h0..h39 and one root: a ring (so it is connected) plus random stamps; the root stamps with 8. */
function honestGraph(seed = 7): Graph {
  const rand = seeded(seed);
  const nodes = ["root"];
  const edges: Array<[string, string]> = [];
  for (let i = 0; i < 40; i++) nodes.push(`h${i}`);
  for (let i = 0; i < 40; i++) edges.push([`h${i}`, `h${(i + 1) % 40}`]);
  for (let i = 0; i < 40; i++) {
    const k = 1 + Math.floor(rand() * 3);
    for (let j = 0; j < k; j++) {
      const other = Math.floor(rand() * 40);
      if (other !== i) edges.push([`h${i}`, `h${other}`]);
    }
  }
  for (let i = 0; i < 8; i++) edges.push(["root", `h${i * 5}`]);
  return { nodes, edges, roots: ["root"] };
}

function withClique(base: Graph): { graph: Graph; fake: string[] } {
  const fake = Array.from({ length: 8 }, (_, i) => `f${i}`);
  const edges = [...base.edges];
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) edges.push([fake[i]!, fake[j]!]);
  edges.push(["f0", "h17"]);
  return { graph: { nodes: [...base.nodes, ...fake], edges, roots: base.roots }, fake };
}

const byId = (graph: Graph) => new Map(rank(graph).map((r) => [r.id, r]));

describe("rank", () => {
  it("a root outranks an account far from it", () => {
    const nodes = ["r", "a", "b", "c", "d", "e"];
    const edges: Array<[string, string]> = [
      ["r", "a"],
      ["a", "b"],
      ["b", "c"],
      ["c", "d"],
      ["d", "e"],
    ];
    const ranked = rank({ nodes, edges, roots: ["r"] });
    const m = new Map(ranked.map((x) => [x.id, x.score]));
    expect(m.get("r")!).toBeGreaterThan(m.get("e")!);
    expect(ranked.findIndex((x) => x.id === "r")).toBeLessThan(ranked.findIndex((x) => x.id === "e"));
  });

  it("gives trust 0 and steps null to an account with no path to a root", () => {
    const m = byId({
      nodes: ["r", "a", "x", "y"],
      edges: [
        ["r", "a"],
        ["x", "y"],
      ],
      roots: ["r"],
    });
    expect(m.get("x")).toEqual({ id: "x", score: 0, steps: null });
    expect(m.get("y")).toEqual({ id: "y", score: 0, steps: null });
    expect(m.get("a")!.score).toBeGreaterThan(0);
  });

  it("counts the stamps on the shortest path to a root", () => {
    const m = byId({
      nodes: ["r", "a", "b", "c", "lonely"],
      edges: [
        ["r", "a"],
        ["a", "b"],
        ["b", "c"],
        ["r", "c"],
      ],
      roots: ["r"],
    });
    expect(m.get("r")!.steps).toBe(0);
    expect(m.get("a")!.steps).toBe(1);
    expect(m.get("b")!.steps).toBe(2);
    expect(m.get("c")!.steps).toBe(1);
    expect(m.get("lonely")!.steps).toBeNull();
  });

  it("ignores duplicate edges and self loops", () => {
    const base = honestGraph();
    const noisy: Graph = {
      nodes: base.nodes,
      roots: base.roots,
      edges: [
        ...base.edges,
        ...base.edges.map(([a, b]) => [b, a] as [string, string]),
        ["h3", "h3"],
        ["root", "root"],
      ],
    };
    expect(rank(noisy)).toEqual(rank(base));
  });

  it("is deterministic and keeps the order of nodes on ties", () => {
    const graph: Graph = {
      nodes: ["z", "r", "m", "a", "q"],
      edges: [
        ["r", "z"],
        ["r", "m"],
        ["r", "a"],
      ],
      roots: ["r"],
    };
    const first = rank(graph);
    expect(rank(graph)).toEqual(first);
    // z, m and a sit in the same place and tie; q has no stamps and no path (score 0).
    expect(first.map((x) => x.id).filter((id) => id !== "r" && id !== "q")).toEqual(["z", "m", "a"]);
    const zma = first.filter((x) => ["z", "m", "a"].includes(x.id)).map((x) => x.score);
    expect(new Set(zma).size).toBe(1);
  });
});

describe("findSuspects", () => {
  it("ranks a clique of 8 joined by one stamp below every honest account, and flags it", () => {
    const { graph, fake } = withClique(honestGraph());
    const ranked = rank(graph);
    const score = new Map(ranked.map((r) => [r.id, r.score]));
    const lowestHonest = Math.min(...graph.nodes.filter((n) => n.startsWith("h")).map((n) => score.get(n)!));
    for (const f of fake) expect(score.get(f)!).toBeLessThan(lowestHonest);

    const suspects = findSuspects(graph, ranked);
    const flagged = new Set(suspects.map((s) => s.id));
    for (const f of fake) expect(flagged.has(f)).toBe(true);
    for (const s of suspects) {
      expect(s.id.startsWith("f")).toBe(true);
      expect(s.reason.length).toBeGreaterThan(10);
    }
  });

  it("flags nothing in an honest graph of 40 accounts", () => {
    for (const seed of [1, 7, 42]) {
      const graph = honestGraph(seed);
      expect(findSuspects(graph, rank(graph))).toEqual([]);
    }
  });

  it("flags nothing in a room where the host stamped everyone (a graph with no odd loop)", () => {
    const people = Array.from({ length: 12 }, (_, i) => `p${i}`);
    const graph: Graph = {
      nodes: ["host", ...people],
      edges: people.map((p) => ["host", p] as [string, string]),
      roots: ["host"],
    };
    const ranked = rank(graph);
    for (const r of ranked) expect(r.score).toBeGreaterThan(0);
    expect(findSuspects(graph, ranked)).toEqual([]);
  });

  it("flags nothing when fewer than 10 accounts have stamps", () => {
    const nodes = ["r", "a", "b", "c", "x1", "x2", "x3", "x4", "x5", "n1", "n2", "n3"];
    const edges: Array<[string, string]> = [
      ["r", "a"],
      ["a", "b"],
      ["b", "c"],
      ["x1", "x2"],
      ["x2", "x3"],
      ["x3", "x4"],
      ["x4", "x5"],
    ];
    // 9 accounts with stamps (n1..n3 have none). x1..x5 have no path to a root, still nothing is flagged.
    expect(findSuspects({ nodes, edges, roots: ["r"] }, rank({ nodes, edges, roots: ["r"] }))).toEqual([]);
  });

  it("flags an account with stamps and no path to a root, but not one with no stamps", () => {
    const base = honestGraph();
    const graph: Graph = {
      nodes: [...base.nodes, "x", "y", "alone"],
      edges: [...base.edges, ["x", "y"]],
      roots: base.roots,
    };
    const ids = findSuspects(graph, rank(graph)).map((s) => s.id);
    expect(ids).toContain("x");
    expect(ids).toContain("y");
    expect(ids).not.toContain("alone");
  });

  it("never flags a root, even one with almost no trust", () => {
    const { graph } = withClique(honestGraph());
    // A second root that only stamps inside the fake clique.
    const g: Graph = { ...graph, roots: ["root", "f3"] };
    const ids = findSuspects(g, rank(g)).map((s) => s.id);
    expect(ids).not.toContain("root");
    expect(ids).not.toContain("f3");

    // A root with no path to the other root and its own small group.
    const h: Graph = {
      nodes: [...graph.nodes, "r2", "p", "q"],
      edges: [...graph.edges, ["r2", "p"], ["p", "q"]],
      roots: ["root", "r2"],
    };
    expect(findSuspects(h, rank(h)).map((s) => s.id)).not.toContain("r2");
  });
});
