import { describe, expect, it } from "vitest";
import { templateNote } from "../../src/domain/note";
import { facts } from "./facts";

describe("templateNote", () => {
  it("writes the exact text for one set of facts, adding a full stop", () => {
    expect(templateNote(facts())).toBe(
      "I met Ana Kim in person at HackAI Toronto in Toronto on 6 December 2026. " +
        "Ana showed me how she edits her cooking videos. https://thomas.example.dev/r/abc123",
    );
  });

  it("does not double the end punctuation the supporter typed", () => {
    expect(templateNote(facts({ noteRaw: "She is fun." }))).toContain(" She is fun. https://");
    expect(templateNote(facts({ noteRaw: "She is fun!" }))).toContain(" She is fun! https://");
    expect(templateNote(facts({ noteRaw: "She is fun." }))).not.toContain("..");
  });

  it("ends with the link exactly once", () => {
    const text = templateNote(facts());
    expect(text.endsWith(facts().link)).toBe(true);
    expect(text.split(facts().link).length).toBe(2);
  });
});
