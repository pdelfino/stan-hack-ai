// Slice: lab. The stored picture is what make lab draws, and the page says the room is made up.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { build, measure } from "../../eval/harness";
import { drawLab, LAB_MODULE_PATH, labModule } from "../../scripts/lab-picture";
import { LAB_MARKS, LAB_NUMBERS, LAB_SVG } from "../../src/ui/lab-picture";
import { makeApp } from "../helpers/app";

const lab = drawLab();

/** The account marks of the picture: one <circle data-k="..."> each. */
function marks(svg: string): string[] {
  return [...svg.matchAll(/<circle data-k="(host|dot|ring)"/g)].map((m) => m[1]!);
}

describe("the stored picture", () => {
  it("is exactly what the generator draws, byte for byte", () => {
    expect(readFileSync(LAB_MODULE_PATH, "utf8")).toBe(labModule(lab));
    expect(LAB_SVG).toBe(lab.svg);
    expect({ ...LAB_NUMBERS }).toEqual(lab.numbers);
  });

  it("draws the same file twice", () => {
    expect(labModule(drawLab())).toBe(labModule(lab));
  });

  it("has the numbers of make eval's baseline", () => {
    const n = measure(build(null));
    expect(LAB_NUMBERS.hosts).toBe(n.roots);
    expect(LAB_NUMBERS.attendees).toBe(n.honest);
    expect(LAB_NUMBERS.planted).toBe(n.fake);
    expect(LAB_NUMBERS.stamps).toBe(n.stamps);
    expect(LAB_NUMBERS.accounts).toBe(n.roots + n.honest + n.fake);
    expect(LAB_NUMBERS.plantedFlagged).toBe(n.fakeFlagged);
    expect(LAB_NUMBERS.honestFlagged).toBe(n.honestFlagged);
    expect(LAB_NUMBERS.flagged).toBe(n.fakeFlagged + n.honestFlagged);
  });

  it("has one mark per account: a host, a dot or a ring for each one flagged", () => {
    const all = marks(LAB_SVG);
    expect(all.length).toBe(LAB_NUMBERS.accounts);
    expect(all.filter((k) => k === "host").length).toBe(LAB_NUMBERS.hosts);
    expect(all.filter((k) => k === "ring").length).toBe(LAB_NUMBERS.flagged);
  });

  it("draws one thread per stamp between a planted group and the room", () => {
    const graph = build(null).graph;
    const fake = (id: string): boolean => id.startsWith("fake");
    const threads = graph.edges.filter(([a, b]) => fake(a) !== fake(b)).length;
    const d = /<path d="([^"]*)" fill="none" stroke="#c0341d"/.exec(LAB_SVG)?.[1] ?? "";
    expect(d.split("M").length - 1).toBe(threads);
  });

  it("ties each planted group to the room by one or two stamps, as the page says", () => {
    const perGroup = new Map<string, number>();
    for (const [a, b] of build(null).graph.edges) {
      const inside = [a, b].filter((id) => id.startsWith("fake"));
      if (inside.length !== 1) continue;
      const group = inside[0]!.split("x")[0]!;
      perGroup.set(group, (perGroup.get(group) ?? 0) + 1);
    }
    expect(perGroup.size).toBe(LAB_NUMBERS.groups);
    for (const count of perGroup.values()) {
      expect(count).toBeGreaterThanOrEqual(1);
      expect(count).toBeLessThanOrEqual(2);
    }
  });

  it("holds only dots and lines, and the legend's marks are drawn like the picture's", () => {
    expect(LAB_SVG).not.toMatch(/<text|<rect/);
    const attrs = (kind: string): string => {
      const group = new RegExp(`<g ([^>]*)><circle data-k="${kind}"`).exec(LAB_SVG);
      return group?.[1] ?? "missing";
    };
    expect(LAB_MARKS.host).toContain(attrs("host"));
    expect(LAB_MARKS.dot).toContain(attrs("dot"));
    expect(LAB_MARKS.ring).toContain(attrs("ring"));
    const thread = /<path d="[^"]*" (fill="none" stroke="#c0341d"[^/]*)\/>/.exec(LAB_SVG)?.[1] ?? "missing";
    expect(LAB_MARKS.thread).toContain(thread);
    for (const m of Object.values(LAB_MARKS)) {
      expect(m).toMatch(/^<svg [^>]*aria-hidden="true">/);
      expect(m).not.toMatch(/style/i);
    }
  });

  it("names its counts in the label for a reader who cannot see it", () => {
    const label = / aria-label="([^"]+)"/.exec(LAB_SVG)?.[1] ?? "";
    expect(label).toContain(`${LAB_NUMBERS.groups} planted groups`);
    expect(label).toContain(`${LAB_NUMBERS.hosts} events`);
    expect(label).toContain(`${LAB_NUMBERS.flagged} accounts are hollow rings`);
    expect(label).toContain(`${LAB_NUMBERS.plantedNotFlagged} planted fake accounts are not flagged`);
  });

  it("is at most 200 KB, with coordinates of at most one decimal and no style attribute", () => {
    expect(new TextEncoder().encode(LAB_SVG).length).toBeLessThanOrEqual(200 * 1024);
    const coordinates = [
      ...[...LAB_SVG.matchAll(/ (?:cx|cy|x|y)="([^"]*)"/g)].map((m) => m[1]!),
      ...[...LAB_SVG.matchAll(/ d="([^"]*)"/g)].flatMap((m) => m[1]!.split(/[MLH ]/).filter(Boolean)),
    ];
    expect(coordinates.length).toBeGreaterThan(LAB_NUMBERS.accounts * 2);
    for (const c of coordinates) expect(c).toMatch(/^-?\d+(\.\d)?$/);
    expect(LAB_SVG).not.toMatch(/\sstyle\s*=/i);
    expect(LAB_SVG).not.toMatch(/<style/i);
    expect(LAB_SVG.startsWith("<svg ")).toBe(true);
    expect(LAB_SVG).toMatch(/ role="img" aria-label="[^"]+"/);
  });
});

describe("GET /lab", () => {
  it("says the room is made up, gives the numbers and shows the picture", async () => {
    const app = await makeApp();
    const res = await app.request("/lab");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("This room is made up.");
    expect(html).toContain("made up");
    const n = LAB_NUMBERS;
    const lines = [
      `${n.accounts} accounts in the made-up room, with ${n.stamps} stamps between them.`,
      `${n.hosts} hosts, where trust starts, and ${n.attendees} honest attendees around them.`,
      `${n.planted} planted fake accounts, in ${n.groups} groups.`,
      `${n.flagged} accounts flagged for review. ${n.plantedFlagged} of them are planted fake accounts.`,
      `${n.plantedNotFlagged} planted fake accounts not flagged`,
      `${n.honestFlagged} honest accounts flagged for review.`,
    ];
    for (const line of lines) expect(html).toContain(`<li>${line}`);
    expect(n.plantedNotFlagged).toBe(n.planted - n.plantedFlagged);
    // The line of the missed accounts comes right after the line of the flagged ones.
    expect(html.indexOf(lines[4]!)).toBeGreaterThan(html.indexOf(lines[3]!));
    expect(html.indexOf(lines[4]!)).toBeLessThan(html.indexOf(lines[5]!));
    expect(html).toContain(LAB_SVG);
    for (const m of Object.values(LAB_MARKS)) expect(html).toContain(m);
    expect(html).toContain("Each knot at the rim is a planted group of fake accounts.");
    expect(html).toContain('class="two-col"');
    expect(marks(html).length).toBe(LAB_NUMBERS.accounts);
    expect(html).toContain('href="/about"');
    expect(html).toContain("flagged for review");
  });

  it("has no style attribute and none of the words the product never uses", async () => {
    const app = await makeApp();
    const html = await (await app.request("/lab")).text();
    expect(html).not.toMatch(/\sstyle\s*=/i);
    const text = html.replace(/<[^>]*>/g, " ").toLowerCase();
    for (const word of ["verified", "certified", "human", "real person", "trusted", String.fromCharCode(0x2014)]) {
      expect(text).not.toContain(word);
    }
  });
});
