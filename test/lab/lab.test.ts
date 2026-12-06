// Slice: lab. The stored picture is what make lab draws, and the page says the room is made up.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { build, measure } from "../../eval/harness";
import { drawLab, LAB_MODULE_PATH, labModule } from "../../scripts/lab-picture";
import { LAB_NUMBERS, LAB_SVG } from "../../src/ui/lab-picture";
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
    expect(threads).toBeGreaterThanOrEqual(LAB_NUMBERS.groups);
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
    for (const value of Object.values(LAB_NUMBERS)) expect(html).toContain(`${value} `);
    expect(html).toContain(LAB_SVG);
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
