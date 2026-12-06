import { describe, expect, it } from "vitest";
import { BAR_MAX_HONEST_FLAGGED, BAR_SHARE_BELOW, build, report } from "../../eval/harness";

describe("the evaluation (make eval)", () => {
  it("builds the fixed graph: 200 honest attendees, 5 roots, fake groups of 5 to 10", () => {
    const b = build(null);
    expect(b.honest).toHaveLength(200);
    expect(b.graph.roots).toHaveLength(5);
    expect(b.fake.length).toBeGreaterThanOrEqual(100);
    expect(b.fake.length).toBeLessThanOrEqual(200);
  });

  it("builds the same graph every run", () => {
    expect(build(null)).toEqual(build(null));
  });

  it("the baseline meets the bar and the report ends with PASS", () => {
    const r = report();
    console.log(r.lines.join("\n"));
    expect(r.baseline.shareBelow).toBeGreaterThanOrEqual(BAR_SHARE_BELOW);
    expect(r.baseline.honestFlagged).toBeLessThanOrEqual(BAR_MAX_HONEST_FLAGGED);
    expect(r.lines.at(-1)).toBe("PASS");
    expect(r.pass).toBe(true);
  });
});
