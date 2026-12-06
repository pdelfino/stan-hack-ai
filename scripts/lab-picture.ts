// Slice: lab.
// make lab: draws the picture of the lab page (GET /lab) and writes it to src/ui/lab-picture.ts.
// The room is the baseline of make eval (eval/harness.ts, same seed), ranked by src/detector/rank.ts.
// The layout is fixed and seeded: the same room gives the same file, byte for byte. test/lab checks that the stored
// file is exactly what this script draws, so the picture cannot drift from the detector.
//
// What the picture shows, in five seconds:
//   - each event is a disc of attendees gathered around its host (the red dot in the middle);
//   - each planted group is a knot at the rim, every pair inside it stamped, tied to the room by its one or two threads;
//   - an account flagged for review is a hollow ring, any other account a filled dot.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../eval/harness";
import { findSuspects, rank } from "../src/detector/rank";

/** The colours of the stylesheet (src/ui/assets.ts). A presentation attribute cannot read a CSS variable. */
const PAPER = "#f5f0e6";
const INK = "#1a1714";
const STAMP = "#c0341d";

/**
 * The canvas the room is laid out in. Wider than tall, for a projector. The picture holds only dots and lines: the
 * legend is text on the page, so it reads on a phone. The viewBox is cut to the marks, with MARGIN around them.
 */
const WIDTH = 960;
const ROOM_HEIGHT = 700;
const CX = WIDTH / 2;
const CY = ROOM_HEIGHT / 2;
const MARGIN = 16;
/** The room is laid out on circles stretched sideways by this much, to use the width of a screen. */
const STRETCH_X = 1.3;
/** Distance from the middle of the room to the middle of each event's disc, and to each knot. */
const DISC_DISTANCE = 140;
const KNOT_DISTANCE = 292;
/** Angle between two knots of the same event, in degrees. */
const KNOT_SPREAD = 15;
/** The disc of an event: attendees on a sunflower spiral around the host. */
const SPIRAL_STEP = 9.6;
const SPIRAL_OFFSET = 3;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** The outermost slots of a disc, where the attendees a thread reaches are placed. */
const OUTER_SLOTS = 16;
/** Sizes of the marks. */
const HOST_R = 10;
const DOT_R = 5;
const RING_R = 5.5;
const RING_STROKE = 2.4;
/** The seed of the layout's shuffles. */
const LAYOUT_SEED = 2026;

export interface LabNumbers {
  /** Every account in the made-up room: hosts, honest attendees and planted fake accounts. */
  accounts: number;
  /** Hosts: where trust starts. */
  hosts: number;
  /** Honest attendees (not hosts). */
  attendees: number;
  /** Stamps between two accounts. */
  stamps: number;
  /** Planted fake accounts, and the groups they come in. */
  planted: number;
  groups: number;
  /** Accounts the detector flags for review, and how many of them are planted or honest. */
  flagged: number;
  plantedFlagged: number;
  /** Planted fake accounts the detector does not flag: the ones it misses. */
  plantedNotFlagged: number;
  honestFlagged: number;
}

/** The four marks of the legend, each a small inline SVG drawn with the same attributes as in the picture. */
export interface LabMarks {
  host: string;
  dot: string;
  ring: string;
  thread: string;
}

export interface Lab {
  svg: string;
  numbers: LabNumbers;
  marks: LabMarks;
}

/** The attributes of each mark, shared by the picture and the legend. */
const HOST_ATTRS = `fill="${STAMP}" stroke="${PAPER}" stroke-width="2.5"`;
const DOT_ATTRS = `fill="${INK}"`;
const RING_ATTRS = `fill="${PAPER}" stroke="${INK}" stroke-width="${RING_STROKE}"`;
const THREAD_ATTRS = `fill="none" stroke="${STAMP}" stroke-width="3.5" stroke-linecap="round"`;

/**
 * A mark of the legend, sized to sit on a line of text: 20 by 16 pixels, the mark's centre about 6 pixels above the
 * baseline (an inline SVG sits on the baseline, and the page may write no CSS to move it).
 */
function legendMark(inner: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="16" viewBox="0 0 30 24" aria-hidden="true">${inner}</svg>`;
}

const MARKS: LabMarks = {
  host: legendMark(`<circle cx="15" cy="15" r="${HOST_R}" ${HOST_ATTRS}/>`),
  dot: legendMark(`<circle cx="15" cy="15" r="${DOT_R}" ${DOT_ATTRS}/>`),
  ring: legendMark(`<circle cx="15" cy="15" r="${RING_R}" ${RING_ATTRS}/>`),
  thread: legendMark(`<path d="M3 15H27" ${THREAD_ATTRS}/>`),
};

interface Point {
  x: number;
  y: number;
}

/** mulberry32: a small seeded generator, so the layout is the same on every run. */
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

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** One decimal, and no "-0". */
function num(x: number): string {
  const r = Math.round(x * 10) / 10;
  return String(r === 0 ? 0 : r);
}

const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** A point of the stretched circle around the middle of the room. */
function onRoom(radius: number, angle: number): Point {
  return { x: CX + STRETCH_X * radius * Math.cos(angle), y: CY + radius * Math.sin(angle) };
}

/** What the harness calls each account. A name it does not use stops the script, so a change there fails loudly. */
function kindOf(id: string): { kind: "host"; event: number } | { kind: "attendee"; event: number } | { kind: "fake"; group: number } {
  let m = /^host(\d+)$/.exec(id);
  if (m) return { kind: "host", event: Number(m[1]) };
  m = /^e(\d+)p\d+$/.exec(id);
  if (m) return { kind: "attendee", event: Number(m[1]) };
  m = /^fake(\d+)x\d+$/.exec(id);
  if (m) return { kind: "fake", group: Number(m[1]) };
  throw new Error(`lab picture: an account name the layout does not know: ${id}`);
}

export function drawLab(): Lab {
  const built = build(null);
  const { graph } = built;
  const ranked = rank(graph);
  const flagged = new Set(findSuspects(graph, ranked).map((s) => s.id));
  const roots = new Set(graph.roots);
  const rand = mulberry32(LAYOUT_SEED);

  // Who is where: the events with their host and attendees, the groups with their members.
  const hostOf = new Map<number, string>();
  const attendeesOf = new Map<number, string[]>();
  const membersOf = new Map<number, string[]>();
  for (const id of graph.nodes) {
    const k = kindOf(id);
    if (k.kind === "host") hostOf.set(k.event, id);
    else if (k.kind === "attendee") attendeesOf.set(k.event, [...(attendeesOf.get(k.event) ?? []), id]);
    else membersOf.set(k.group, [...(membersOf.get(k.group) ?? []), id]);
  }
  const events = [...hostOf.keys()].sort((a, b) => a - b);
  const groups = [...membersOf.keys()].sort((a, b) => a - b);

  // The edges, sorted into three kinds: inside the room, inside a knot, and the threads between the two.
  const isFake = (id: string): boolean => kindOf(id).kind === "fake";
  const roomEdges: Array<[string, string]> = [];
  const knotEdges: Array<[string, string]> = [];
  const threads: Array<{ fake: string; honest: string }> = [];
  for (const [a, b] of graph.edges) {
    if (isFake(a) && isFake(b)) knotEdges.push([a, b]);
    else if (isFake(a)) threads.push({ fake: a, honest: b });
    else if (isFake(b)) threads.push({ fake: b, honest: a });
    else roomEdges.push([a, b]);
  }

  // The event each group was planted at: the event of the attendees its threads reach.
  const groupOfFake = (id: string): number => {
    const k = kindOf(id);
    if (k.kind !== "fake") throw new Error("lab picture: not a fake account");
    return k.group;
  };
  const eventOfHonest = (id: string): number => {
    const k = kindOf(id);
    if (k.kind === "fake") throw new Error("lab picture: not an honest account");
    return k.event;
  };
  const threadsOf = new Map<number, Array<{ fake: string; honest: string }>>();
  for (const t of threads) {
    const g = groupOfFake(t.fake);
    threadsOf.set(g, [...(threadsOf.get(g) ?? []), t]);
  }
  const eventOfGroup = new Map<number, number>();
  for (const g of groups) {
    const first = threadsOf.get(g)?.[0];
    if (!first) throw new Error(`lab picture: group ${g} has no thread into the room`);
    eventOfGroup.set(g, eventOfHonest(first.honest));
  }

  const pos = new Map<string, Point>();

  // The events: one disc each, evenly around the middle, the first at the top.
  const eventAngle = (i: number): number => -Math.PI / 2 + (2 * Math.PI * i) / events.length;
  const discCentre = new Map<number, Point>();
  events.forEach((e, i) => {
    discCentre.set(e, onRoom(DISC_DISTANCE, eventAngle(i)));
  });

  // The knots: a fan at the rim, centred on the direction of their event.
  const spread = (KNOT_SPREAD * Math.PI) / 180;
  const knotCentre = new Map<number, Point>();
  const knotRadius = new Map<number, number>();
  events.forEach((e, i) => {
    const mine = groups.filter((g) => eventOfGroup.get(g) === e);
    mine.forEach((g, j) => {
      const angle = eventAngle(i) + (j - (mine.length - 1) / 2) * spread;
      knotCentre.set(g, onRoom(KNOT_DISTANCE, angle));
      const n = membersOf.get(g)!.length;
      knotRadius.set(g, Math.max(14, (n * 15.5) / (2 * Math.PI)));
    });
  });

  // Inside each disc: the host in the middle, the attendees a thread reaches on the edge that faces their knot,
  // the people the host stamped in the inner slots left, the others shuffled into the rest.
  for (const e of events) {
    const centre = discCentre.get(e)!;
    const host = hostOf.get(e)!;
    pos.set(host, centre);
    const people = attendeesOf.get(e)!;
    const slots: Point[] = people.map((_, i) => {
      const r = SPIRAL_STEP * Math.sqrt(i + SPIRAL_OFFSET);
      const a = i * GOLDEN_ANGLE;
      return { x: centre.x + r * Math.cos(a), y: centre.y + r * Math.sin(a) };
    });
    const free = new Set(slots.map((_, i) => i));
    const take = (person: string, slot: number): void => {
      pos.set(person, slots[slot]!);
      free.delete(slot);
    };

    // Each attendee a thread reaches takes the free slot of the outer ring nearest to its knot, so no thread
    // crosses the crowd.
    const outer = [...slots.keys()].slice(-OUTER_SLOTS);
    for (const t of threads) {
      if (eventOfHonest(t.honest) !== e || pos.has(t.honest)) continue;
      const knot = knotCentre.get(groupOfFake(t.fake))!;
      const candidates = outer.filter((s) => free.has(s));
      const best = candidates.reduce((x, y) => (dist(slots[y]!, knot) < dist(slots[x]!, knot) ? y : x));
      take(t.honest, best);
    }
    // Then swap two of them while that shortens the threads: two threads that cross are longer than the same two
    // uncrossed, so this takes the crossings out.
    const reached = people.filter((p) => pos.has(p));
    const threadLength = (): number =>
      threads.reduce((sum, t) => (pos.has(t.honest) ? sum + dist(pos.get(t.honest)!, knotCentre.get(groupOfFake(t.fake))!) : sum), 0);
    for (let improved = true; improved; ) {
      improved = false;
      for (let i = 0; i < reached.length; i++) {
        for (let j = i + 1; j < reached.length; j++) {
          const a = reached[i]!;
          const b = reached[j]!;
          const before = threadLength();
          const pa = pos.get(a)!;
          pos.set(a, pos.get(b)!);
          pos.set(b, pa);
          if (threadLength() < before - 0.01) improved = true;
          else {
            pos.set(b, pos.get(a)!);
            pos.set(a, pa);
          }
        }
      }
    }

    const stampedByHost = new Set<string>();
    for (const [a, b] of roomEdges) {
      if (a === host) stampedByHost.add(b);
      if (b === host) stampedByHost.add(a);
    }
    const inner = people.filter((p) => stampedByHost.has(p) && !pos.has(p));
    const innerSlots = [...free].sort((a, b) => a - b);
    inner.forEach((p, i) => {
      take(p, innerSlots[i]!);
    });

    const rest = shuffle(
      people.filter((p) => !pos.has(p)),
      rand,
    );
    const left = [...free].sort((a, b) => a - b);
    rest.forEach((p, i) => {
      take(p, left[i]!);
    });
  }

  // Each knot is a ring of its members, every pair joined; the members with a thread face the room.
  for (const g of groups) {
    const centre = knotCentre.get(g)!;
    const radius = knotRadius.get(g)!;
    const members = membersOf.get(g)!;
    // The members with a thread face the attendees they reach, in the order of those attendees around the knot,
    // so the threads of one knot do not cross each other.
    const angleTo = (p: Point): number => Math.atan2(p.y - centre.y, p.x - centre.x);
    const room = discCentre.get(eventOfGroup.get(g)!)!;
    const towardRoom = angleTo(room);
    const turn = (a: number): number => Math.atan2(Math.sin(a - towardRoom), Math.cos(a - towardRoom));
    const aim = new Map<string, number>();
    for (const t of threadsOf.get(g)!) {
      const a = turn(angleTo(pos.get(t.honest)!));
      aim.set(t.fake, Math.max(aim.get(t.fake) ?? -Math.PI, a));
    }
    const tied = [...aim.keys()].sort((x, y) => aim.get(x)! - aim.get(y)! || members.indexOf(x) - members.indexOf(y));
    const order = [...tied, ...shuffle(members.filter((m) => !aim.has(m)), rand)];
    const meanAim = tied.reduce((s, m) => s + aim.get(m)!, 0) / tied.length;
    const step = (2 * Math.PI) / members.length;
    const first = towardRoom + meanAim - ((tied.length - 1) * step) / 2;
    order.forEach((m, i) => {
      const a = first + i * step;
      pos.set(m, { x: centre.x + radius * Math.cos(a), y: centre.y + radius * Math.sin(a) });
    });
  }

  for (const id of graph.nodes) if (!pos.has(id)) throw new Error(`lab picture: ${id} has no place`);

  // No two marks may overlap.
  const placed = graph.nodes.map((id) => pos.get(id)!);
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const gap = roots.has(graph.nodes[i]!) || roots.has(graph.nodes[j]!) ? HOST_R + DOT_R + 1 : 2 * RING_R + 1;
      if (dist(placed[i]!, placed[j]!) < gap) {
        throw new Error(`lab picture: ${graph.nodes[i]} and ${graph.nodes[j]} overlap`);
      }
    }
  }

  // The drawing. Every account is one <circle data-k="...">: host, dot (not flagged) or ring (flagged for review).
  const path = (edges: Array<[string, string]>): string =>
    edges
      .map(([a, b]) => {
        const p = pos.get(a)!;
        const q = pos.get(b)!;
        return `M${num(p.x)} ${num(p.y)}L${num(q.x)} ${num(q.y)}`;
      })
      .join("");
  const circle = (id: string, kind: string, r: number): string => {
    const p = pos.get(id)!;
    return `<circle data-k="${kind}" cx="${num(p.x)}" cy="${num(p.y)}" r="${num(r)}"/>`;
  };

  const honestIds = graph.nodes.filter((id) => !isFake(id) && !roots.has(id));
  const fakeIds = graph.nodes.filter(isFake);
  const dots = [...honestIds, ...fakeIds].filter((id) => !flagged.has(id));
  const rings = [...honestIds, ...fakeIds].filter((id) => flagged.has(id));
  const hosts = graph.nodes.filter((id) => roots.has(id));

  // The viewBox: the marks and a margin, nothing else, so no empty band shows inside the picture's box.
  const xs = placed.map((p) => p.x);
  const ys = placed.map((p) => p.y);
  const left = Math.floor(Math.min(...xs) - MARGIN);
  const top = Math.floor(Math.min(...ys) - MARGIN);
  const width = Math.ceil(Math.max(...xs) + MARGIN) - left;
  const height = Math.ceil(Math.max(...ys) + MARGIN) - top;

  // The words for a reader who cannot see the picture, from the room itself.
  const threadCounts = groups.map((g) => threadsOf.get(g)!.length);
  const fewest = Math.min(...threadCounts);
  const most = Math.max(...threadCounts);
  const ties = fewest === most ? `${fewest}` : `${fewest} to ${most}`;
  const missed = fakeIds.filter((id) => !flagged.has(id)).length;
  const label =
    `A made-up room: ${events.length} events, each a crowd of attendees around its host, and ${groups.length} planted groups ` +
    `of fake accounts at the rim, each tied to the room by ${ties} stamps. ${flagged.size} accounts are hollow rings, flagged for review; ` +
    `${missed} planted fake accounts are not flagged.`;

  const svg = [
    `<svg class="map" xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" role="img" aria-label="${label}">`,
    `<path d="${path(roomEdges)}" fill="none" stroke="${INK}" stroke-width="1" stroke-opacity="0.17"/>`,
    `<path d="${path(knotEdges)}" fill="none" stroke="${INK}" stroke-width="1.1" stroke-opacity="0.5"/>`,
    `<path d="${path(threads.map((t) => [t.fake, t.honest]))}" ${THREAD_ATTRS}/>`,
    `<g ${DOT_ATTRS}>${dots.map((id) => circle(id, "dot", DOT_R)).join("")}</g>`,
    `<g ${RING_ATTRS}>${rings.map((id) => circle(id, "ring", RING_R)).join("")}</g>`,
    `<g ${HOST_ATTRS}>${hosts.map((id) => circle(id, "host", HOST_R)).join("")}</g>`,
    "</svg>",
  ].join("");

  const plantedFlagged = fakeIds.filter((id) => flagged.has(id)).length;
  const numbers: LabNumbers = {
    accounts: graph.nodes.length,
    hosts: hosts.length,
    attendees: built.honest.length,
    stamps: built.stamps,
    planted: built.fake.length,
    groups: groups.length,
    flagged: flagged.size,
    plantedFlagged,
    plantedNotFlagged: built.fake.length - plantedFlagged,
    honestFlagged: flagged.size - plantedFlagged,
  };
  return { svg, numbers, marks: MARKS };
}

/** The file src/ui/lab-picture.ts, exactly as make lab writes it. */
export function labModule(lab: Lab): string {
  const fields = Object.entries(lab.numbers)
    .map(([k, v]) => `  ${k}: ${v},`)
    .join("\n");
  return `// Generated by scripts/lab-picture.ts (make lab). Do not edit by hand: test/lab fails when this file and the script differ.
// The made-up room of make eval, ranked by src/detector/rank.ts and drawn once, so the lab page costs no computing.

/** The numbers of the room drawn in LAB_SVG. */
export const LAB_NUMBERS = {
${fields}
} as const;

/** The picture: an inline SVG of dots and lines, with presentation attributes only (no style attribute). */
export const LAB_SVG =
  ${JSON.stringify(lab.svg)};

/** The marks of the legend under the picture: small inline SVGs drawn like the marks of LAB_SVG. */
export const LAB_MARKS = {
${Object.entries(lab.marks)
  .map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`)
  .join("\n")}
} as const;
`;
}

export const LAB_MODULE_PATH = resolve(fileURLToPath(new URL("../src/ui/lab-picture.ts", import.meta.url)));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const lab = drawLab();
  const text = labModule(lab);
  writeFileSync(LAB_MODULE_PATH, text);
  console.log(`Wrote ${LAB_MODULE_PATH}: ${lab.numbers.accounts} accounts, ${lab.svg.length} bytes of SVG.`);
}
