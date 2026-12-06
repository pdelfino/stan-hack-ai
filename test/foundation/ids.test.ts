import { describe, expect, it } from "vitest";
import { base64Url, ID_ALPHABET, newId, newSecret, newSlug, sha256Hex } from "../../src/lib/ids";

describe("newId", () => {
  it("is 12 characters from a-z and 2-7", () => {
    for (let i = 0; i < 200; i++) expect(newId()).toMatch(/^[a-z2-7]{12}$/);
  });

  it("does not repeat", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) seen.add(newId());
    expect(seen.size).toBe(2000);
  });

  it("uses the whole alphabet", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) for (const character of newId()) seen.add(character);
    expect([...seen].sort().join("")).toBe([...ID_ALPHABET].sort().join(""));
  });
});

describe("newSlug", () => {
  it("is the name in lower case, joined by dashes, then four random characters", () => {
    expect(newSlug("Ana Souza")).toMatch(/^ana-souza-[a-z2-7]{4}$/);
  });

  it("turns accented letters into plain ones", () => {
    expect(newSlug("João Délfino")).toMatch(/^joao-delfino-[a-z2-7]{4}$/);
  });

  it("keeps digits and drops everything else", () => {
    expect(newSlug("  Dr. Ana_Souza (2nd)!  ")).toMatch(/^dr-ana-souza-2nd-[a-z2-7]{4}$/);
  });

  it("is person-xxxx for a name with no usable character", () => {
    for (const name of ["", "   ", "!!!", "日本語", "🙂"]) {
      expect(newSlug(name), JSON.stringify(name)).toMatch(/^person-[a-z2-7]{4}$/);
    }
  });

  it("keeps at most 24 characters of the name, and never ends them with a dash", () => {
    const slug = newSlug("abcdefghij klmnopqrstuvw xyz and much more than that");
    expect(slug).toMatch(/^abcdefghij-klmnopqrstuvw-[a-z2-7]{4}$/);
    const cut = newSlug("abcdefghijklmnopqrstuvw xyz");
    expect(cut).toMatch(/^abcdefghijklmnopqrstuvw-[a-z2-7]{4}$/);
    expect(cut.slice(0, -5).length).toBeLessThanOrEqual(24);
  });

  it("has only what a slug may have (the check of make root)", () => {
    for (const name of ["Ana Souza", "<script>alert(1)</script>", "a/b?c=d#e", "../../etc", "Ünï côdé", ""]) {
      expect(newSlug(name)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
  });

  it("differs each time for the same name", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) seen.add(newSlug("Ana"));
    expect(seen.size).toBeGreaterThan(45);
  });
});

describe("newSecret", () => {
  it("is 32 random bytes as base64url", () => {
    for (let i = 0; i < 50; i++) expect(newSecret()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("does not repeat", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) seen.add(newSecret());
    expect(seen.size).toBe(500);
  });
});

describe("base64Url", () => {
  it("uses - and _ and no padding", () => {
    expect(base64Url(new Uint8Array([0xfb, 0xff, 0xfe]))).toBe("-__-");
    expect(base64Url(new Uint8Array([0xff]))).toBe("_w");
    expect(base64Url(new Uint8Array([]))).toBe("");
  });
});

describe("sha256Hex", () => {
  it("is the SHA-256 of the text, in lower case hex", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });

  it("reads the text as UTF-8", async () => {
    expect(await sha256Hex("é")).toBe("4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c");
  });
});
