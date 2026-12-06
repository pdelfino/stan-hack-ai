import { describe, expect, it } from "vitest";
import { ALLOWED_LINK_HOSTS, LINK_MAX, NAME_MAX, NOTE_MAX, TITLE_MAX } from "../../src/config";
import { cleanLink, cleanName, cleanNote, cleanTitle } from "../../src/lib/validate";
import { TEST_ORIGIN } from "../helpers/app";

/** The address of a page here, without its scheme, as a person would paste it into a query. */
const OUR_PAGE = `${new URL(TEST_ORIGIN).host}/p/ana-k7qm`;

/** Emoji made of several code points, joined by U+200D or spelled with tag characters. */
const JOINED_EMOJI = [
  ["a woman and a laptop", "\u{1F469}\u{200D}\u{1F4BB}"],
  ["the same with a skin tone", "\u{1F469}\u{1F3FD}\u{200D}\u{1F4BB}"],
  ["a family of three", "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}"],
  ["a heart on fire", "\u{2764}\u{FE0F}\u{200D}\u{1F525}"],
  ["the flag of Scotland", "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}"],
  ["a red heart", "\u{2764}\u{FE0F}"],
  ["the keycap one", "1\u{FE0F}\u{20E3}"],
  ["a rainbow flag", "\u{1F3F3}\u{FE0F}\u{200D}\u{1F308}"],
  ["a woman running", "\u{1F3C3}\u{200D}\u{2640}\u{FE0F}"],
] as const;

describe("cleanName", () => {
  it("trims and collapses the spaces inside", () => {
    expect(cleanName("  Ana   Souza  ")).toBe("Ana Souza");
  });

  it("turns tabs and line breaks into one space", () => {
    expect(cleanName("Ana\tSouza\r\nLima")).toBe("Ana Souza Lima");
  });

  it("removes control characters", () => {
    expect(cleanName("An\u0000a\u0007 So\u001buza\u007f")).toBe("Ana Souza");
  });

  it("removes the marks that reorder or hide text", () => {
    expect(cleanName("Ana‮ Souza​")).toBe("Ana Souza");
    expect(cleanName("⁦Ana⁩")).toBe("Ana");
  });

  // Each of these draws nothing, so a name made of them looks blank on the host's list and on a page.
  const BLANK = [
    ["U+3164, the Hangul filler", "\u{3164}"],
    ["U+115F, the Hangul choseong filler", "\u{115F}"],
    ["U+1160, the Hangul jungseong filler", "\u{1160}"],
    ["U+2800, the blank Braille pattern", "\u{2800}"],
    ["U+200D, the zero width joiner", "\u{200D}"],
    ["U+00AD, the soft hyphen", "\u{AD}"],
    ["U+180E, the Mongolian vowel separator", "\u{180E}"],
    ["U+FFA0, the halfwidth Hangul filler", "\u{FFA0}"],
    ["U+E0000, the first tag character", "\u{E0000}"],
    ["U+E0041, a tag letter", "\u{E0041}"],
    ["U+E007F, the last tag character", "\u{E007F}"],
    ["U+034F, the combining grapheme joiner", "\u{34F}"],
    ["U+FE0F, the emoji variation selector", "\u{FE0F}"],
    ["U+FE00, the first variation selector", "\u{FE00}"],
    ["U+E0100, a supplementary variation selector", "\u{E0100}"],
    ["U+200C, the zero width non-joiner", "\u{200C}"],
    ["U+2062, the invisible times", "\u{2062}"],
    ["U+1D173, a musical format character", "\u{1D173}"],
    ["U+FFF9, the interlinear annotation anchor", "\u{FFF9}"],
    ["U+1BCA0, a shorthand format character", "\u{1BCA0}"],
    ["U+180B, a Mongolian variation selector", "\u{180B}"],
    ["U+17B4, a Khmer inherent vowel", "\u{17B4}"],
    ["U+1D159, the musical null notehead", "\u{1D159}"],
    ["U+16FE4, the Khitan small script filler", "\u{16FE4}"],
  ] as const;

  it("refuses a name of the Hangul filler and the combining grapheme joiner, in either order", () => {
    expect(cleanName("\u{3164}\u{34F}")).toBeNull();
    expect(cleanName("\u{34F}\u{3164}")).toBeNull();
    expect(cleanName("\u{2800}\u{34F}\u{FE0F}\u{200D}\u{200C}")).toBeNull();
  });

  it("refuses a name made of any one default ignorable code point, every one of them", () => {
    const ignorable = /\p{Default_Ignorable_Code_Point}/u;
    const accepted: string[] = [];
    let checked = 0;
    for (let point = 0; point <= 0x10ffff; point++) {
      if (point >= 0xd800 && point <= 0xdfff) continue;
      const character = String.fromCodePoint(point);
      if (!ignorable.test(character)) continue;
      checked += 1;
      if (cleanName(character) !== null || cleanName(`${character}${character}`) !== null) accepted.push(point.toString(16));
    }
    expect(checked).toBeGreaterThan(4000);
    expect(accepted).toEqual([]);
  });

  it.each(BLANK)("refuses a name made only of %s", (_label, blank) => {
    expect(cleanName(blank)).toBeNull();
    expect(cleanName(blank.repeat(3))).toBeNull();
    expect(cleanName(` ${blank} ${blank} `)).toBeNull();
  });

  it.each(BLANK)("removes %s from a name", (_label, blank) => {
    expect(cleanName(`Ana${blank}`)).toBe("Ana");
    expect(cleanName(`${blank}Ana`)).toBe("Ana");
    expect(cleanName(`Ana ${blank} Souza`)).toBe("Ana Souza");
  });

  it("refuses a name made of all of them together", () => {
    expect(cleanName(BLANK.map(([, blank]) => blank).join(""))).toBeNull();
  });

  it("removes U+200D and the tag characters that join no emoji", () => {
    expect(cleanName("Ana\u{200D}")).toBe("Ana");
    expect(cleanName("A\u{200D}na")).toBe("Ana");
    expect(cleanName("Ana\u{200D}\u{1F4BB}")).toBe("Ana\u{1F4BB}");
    expect(cleanName("\u{1F469}\u{200D}Ana")).toBe("\u{1F469}Ana");
    expect(cleanName("Ana\u{E0067}\u{E0062}\u{E007F}")).toBe("Ana");
    expect(cleanName("\u{200D}\u{200D}")).toBeNull();
    expect(cleanName("\u{E0067}\u{E0062}\u{E007F}")).toBeNull();
  });

  it("keeps U+FE0F and U+200D only inside an emoji sequence", () => {
    expect(cleanName("Ana\u{FE0F}")).toBe("Ana");
    expect(cleanName("1\u{FE0F}")).toBe("1");
    expect(cleanName("Ana \u{2764}\u{FE0F}")).toBe("Ana \u{2764}\u{FE0F}");
    expect(cleanName("\u{200D}\u{FE0F}")).toBeNull();
    expect(cleanName("\u{FE0F}\u{200D}\u{FE0F}")).toBeNull();
    // A joiner with an emoji on one side only goes; the emoji stays.
    expect(cleanName("\u{1F469}\u{200D}\u{200D}\u{1F4BB}")).toBe("\u{1F469}\u{1F4BB}");
  });

  it("keeps tag characters only in a flag: 2 to 7 tag digits or small tag letters, then the cancel tag", () => {
    const flag = (tags: string) => `\u{1F3F4}${tags}\u{E007F}`;
    expect(cleanName(`Ana ${flag("\u{E0067}\u{E0062}")}`)).toBe(`Ana ${flag("\u{E0067}\u{E0062}")}`);
    expect(cleanName(`Ana ${flag("\u{E0031}\u{E0032}\u{E0061}")}`)).toBe(`Ana ${flag("\u{E0031}\u{E0032}\u{E0061}")}`);
    // Too short, too long, capital tag letters, tag spaces, or no cancel tag: the black flag stays, the tags go.
    for (const tags of ["\u{E0067}", "\u{E0067}".repeat(8), "\u{E0047}\u{E0042}", "\u{E0020}\u{E0020}"]) {
      expect(cleanName(`Ana ${flag(tags)}`)).toBe("Ana \u{1F3F4}");
    }
    expect(cleanName("Ana \u{1F3F4}\u{E0067}\u{E0062}")).toBe("Ana \u{1F3F4}");
  });

  it("keeps U+200C between two letters, where Persian needs it, and drops it anywhere else", () => {
    const persian = "\u{645}\u{6CC}\u{200C}\u{634}\u{648}\u{62F}";
    expect(cleanName(persian)).toBe(persian);
    expect(cleanName("Ana\u{200C}")).toBe("Ana");
    expect(cleanName("\u{200C}Ana")).toBe("Ana");
    expect(cleanName("Ana \u{200C} Souza")).toBe("Ana Souza");
    expect(cleanName("\u{200C}\u{200C}")).toBeNull();
    // Between a Hangul filler and a letter it does not count as between letters: the filler goes first.
    expect(cleanName("\u{3164}\u{200C}\u{3164}")).toBeNull();
  });

  it("cleans a very long name quickly, whatever it is made of", () => {
    const long = [
      "\u{1F469}\u{200D}".repeat(100_000),
      `\u{1F3F4}${"\u{E0067}".repeat(100_000)}`,
      `\u{1F3F4}${"\u{E0067}".repeat(50)}`.repeat(4000),
      "\u{1F469}\u{FE0F}".repeat(100_000),
      "\u{1F469}\u{200D}a".repeat(100_000),
      "a\u{200C}".repeat(100_000),
      "\u{3164}".repeat(1_000_000),
    ];
    for (const text of long) {
      const start = performance.now();
      cleanName(text);
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });

  it.each(JOINED_EMOJI)("keeps %s whole in a name", (_label, emoji) => {
    expect(cleanName(`Ana ${emoji}`)).toBe(`Ana ${emoji}`);
    expect(cleanName(`${emoji}Ana${emoji}`)).toBe(`${emoji}Ana${emoji}`);
  });

  it("keeps accents and emoji", () => {
    expect(cleanName("João Délfino 🙂")).toBe("João Délfino 🙂");
  });

  it("is null when nothing is left", () => {
    expect(cleanName("")).toBeNull();
    expect(cleanName("   \t\n ")).toBeNull();
    expect(cleanName("\u0000​")).toBeNull();
    expect(cleanName(undefined)).toBeNull();
  });

  it("accepts a name at the limit and refuses one character more", () => {
    expect(cleanName("a".repeat(NAME_MAX))).toBe("a".repeat(NAME_MAX));
    expect(cleanName("a".repeat(NAME_MAX + 1))).toBeNull();
  });

  it("measures the name after cleaning it", () => {
    expect(cleanName(`  ${"a".repeat(NAME_MAX)}  `)).toBe("a".repeat(NAME_MAX));
  });

  it("does not cut a long name short: it refuses it", () => {
    expect(cleanName(`${"a".repeat(NAME_MAX)} and more`)).toBeNull();
  });

  it("is null for anything that is not text", () => {
    expect(cleanName(42 as unknown as string)).toBeNull();
    expect(cleanName(null as unknown as string)).toBeNull();
  });
});

describe("cleanTitle", () => {
  it("cleans like a name", () => {
    expect(cleanTitle("  HackAI \n Toronto ")).toBe("HackAI Toronto");
    expect(cleanTitle(" ")).toBeNull();
  });

  it.each(JOINED_EMOJI)("keeps %s unchanged", (_label, emoji) => {
    expect(cleanTitle(`Pasta night ${emoji}`)).toBe(`Pasta night ${emoji}`);
  });

  it("keeps the blank characters a name loses: titles keep the set they had", () => {
    expect(cleanTitle("Pasta\u{AD}night")).toBe("Pasta\u{AD}night");
    expect(cleanTitle("Pasta\u{200D}night")).toBe("Pasta\u{200D}night");
    expect(cleanTitle("Ana\u{200B}\u{2066}")).toBe("Ana");
  });

  it("accepts a title at the limit and refuses one character more", () => {
    expect(TITLE_MAX).toBeGreaterThan(NAME_MAX);
    expect(cleanTitle("t".repeat(TITLE_MAX))).toBe("t".repeat(TITLE_MAX));
    expect(cleanTitle("t".repeat(TITLE_MAX + 1))).toBeNull();
  });
});

describe("cleanNote", () => {
  it.each(JOINED_EMOJI)("keeps %s unchanged", (_label, emoji) => {
    expect(cleanNote(`She fixed my bike ${emoji} in an hour.`)).toBe(`She fixed my bike ${emoji} in an hour.`);
  });

  it("trims, keeps single spaces and removes control characters", () => {
    expect(cleanNote("  She fixed\n\nmy   bike\u0000 in an hour.  ")).toBe("She fixed my bike in an hour.");
  });

  it("is null when empty", () => {
    expect(cleanNote("")).toBeNull();
    expect(cleanNote(undefined)).toBeNull();
  });

  it("accepts a note at the limit and refuses one character more", () => {
    expect(cleanNote("n".repeat(NOTE_MAX))).toBe("n".repeat(NOTE_MAX));
    expect(cleanNote("n".repeat(NOTE_MAX + 1))).toBeNull();
  });

  it("leaves markup as text: escaping is the job of the h template", () => {
    expect(cleanNote("<b>bold</b> & more")).toBe("<b>bold</b> & more");
  });
});

describe("cleanLink", () => {
  it.each([
    ["https://stan.store/ana", "https://stan.store/ana"],
    ["instagram.com/ana", "https://instagram.com/ana"],
    ["https://www.instagram.com/ana", "https://www.instagram.com/ana"],
    ["  https://github.com/ana  ", "https://github.com/ana"],
    ["HTTPS://GitHub.com/Ana", "https://github.com/Ana"],
    ["x.com/ana", "https://x.com/ana"],
    ["https://ana.substack.com/p/hello?utm=1#top", "https://ana.substack.com/p/hello"],
    ["linktr.ee/ana", "https://linktr.ee/ana"],
    ["https://github.com:443/ana", "https://github.com/ana"],
  ])("accepts %s", (input, expected) => {
    expect(cleanLink(input)).toBe(expected);
  });

  it.each([
    ["plain http", "http://instagram.com/ana"],
    ["an allowed name used as a subdomain of another site", "https://instagram.com.evil.io/x"],
    ["an allowed name at the end of another name", "https://evilinstagram.com/x"],
    ["a name that only ends like x.com", "https://netflix.com/x"],
    ["javascript", "javascript:alert(1)"],
    ["javascript in capitals", "JavaScript:alert(1)"],
    ["data", "data:text/html,<script>alert(1)</script>"],
    ["credentials", "https://user:pw@github.com/x"],
    ["a user name", "https://user@github.com/x"],
    ["an allowed name as the user name of another site", "https://github.com@evil.io/x"],
    ["the same without a scheme", "github.com@evil.io/x"],
    ["a port", "https://github.com:8443/x"],
    ["a port without a scheme", "github.com:8443/x"],
    ["a host outside the list", "https://example.com/ana"],
    ["a host that ends with a dot", "https://instagram.com./ana"],
    ["a look-alike letter", "https://ínstagram.com/ana"],
    ["a space inside", "https://instagram.com/a na"],
    ["a line break inside", "https://instagram.com/ana\nx"],
    ["a tab inside the scheme", "java\tscript:alert(1)"],
    ["a backslash", "https://instagram.com\\@evil.io/x"],
    ["two slashes that lead to another site", "//evil.io/instagram.com"],
    ["ftp", "ftp://github.com/x"],
    ["mail", "mailto:ana@github.com"],
    ["only a scheme", "https://"],
    ["an address made of numbers", "https://192.168.0.1/x"],
    ["nothing", ""],
    ["only spaces", "   "],
  ])("refuses %s", (_what, input) => {
    expect(cleanLink(input)).toBeNull();
    expect(cleanLink(input, { keepQuery: true })).toBeNull();
  });

  it("refuses a link longer than the limit", () => {
    const base = "https://instagram.com/";
    const atLimit = base + "a".repeat(LINK_MAX - base.length);
    expect(atLimit.length).toBe(LINK_MAX);
    expect(cleanLink(atLimit)).toBe(atLimit);
    expect(cleanLink(`${atLimit}a`)).toBeNull();
  });

  it("refuses a typed link longer than the limit, even one that would shrink under it", () => {
    const path = "a".repeat(LINK_MAX - "https://github.com/".length);
    const typed = `https://github.com:443/${path}`;
    expect(typed.length).toBe(LINK_MAX + 4);
    expect(new URL(typed).href.length).toBe(LINK_MAX);
    expect(cleanLink(typed)).toBeNull();
    expect(cleanLink(`https://github.com/${path}`)).toBe(`https://github.com/${path}`);
  });

  it("refuses a link that grows past the limit once it is normalized", () => {
    const short = `instagram.com/${"a".repeat(LINK_MAX - "instagram.com/".length)}`;
    expect(short.length).toBe(LINK_MAX);
    expect(cleanLink(short)).toBeNull();
  });

  it("is null for undefined and for anything that is not text", () => {
    expect(cleanLink(undefined)).toBeNull();
    expect(cleanLink({} as unknown as string)).toBeNull();
  });

  it("accepts every host of the list, with and without a subdomain, and always gives https", () => {
    for (const host of ALLOWED_LINK_HOSTS) {
      expect(cleanLink(`${host}/ana`)).toBe(`https://${host}/ana`);
      expect(cleanLink(`https://www.${host}/ana`)).toBe(`https://www.${host}/ana`);
      expect(cleanLink(`https://${host}.example.org/ana`)).toBeNull();
      expect(cleanLink(`https://not${host}/ana`)).toBeNull();
    }
  });

  it("keeps no query: a link with one is accepted and stored as its origin and path", () => {
    expect(cleanLink(`github.com/famous?tab=repositories&q=${OUR_PAGE}`)).toBe("https://github.com/famous");
    expect(cleanLink("https://www.instagram.com/ana.souza/?hl=en")).toBe("https://www.instagram.com/ana.souza/");
    expect(cleanLink("https://stan.store/ana?")).toBe("https://stan.store/ana");
    for (const host of ALLOWED_LINK_HOSTS) {
      expect(cleanLink(`https://${host}/famous?q=${OUR_PAGE}`)).toBe(`https://${host}/famous`);
    }
  });

  it("keeps no fragment", () => {
    expect(cleanLink(`https://linktr.ee/ana#${OUR_PAGE}`)).toBe("https://linktr.ee/ana");
    expect(cleanLink("x.com/ana#")).toBe("https://x.com/ana");
    expect(cleanLink("https://github.com/ana?q=1#top")).toBe("https://github.com/ana");
  });

  it("with keepQuery, keeps the query and the fragment, and every other rule stays", () => {
    const store = "https://stan.store/ana/offer?code=FRIENDS#x";
    expect(cleanLink(store, { keepQuery: true })).toBe(store);
    expect(cleanLink(store)).toBe("https://stan.store/ana/offer");
    expect(cleanLink("HTTPS://Stan.Store:443/ana?code=FRIENDS", { keepQuery: true })).toBe("https://stan.store/ana?code=FRIENDS");
    expect(cleanLink("http://stan.store/ana?code=FRIENDS", { keepQuery: true })).toBeNull();
    expect(cleanLink("https://evil.io/?u=stan.store", { keepQuery: true })).toBeNull();
    expect(cleanLink("https://user@stan.store/ana?code=FRIENDS", { keepQuery: true })).toBeNull();
    expect(cleanLink("https://stan.store:8443/ana?code=FRIENDS", { keepQuery: true })).toBeNull();
    const base = "https://stan.store/ana?code=";
    const atLimit = base + "a".repeat(LINK_MAX - base.length);
    expect(cleanLink(atLimit, { keepQuery: true })).toBe(atLimit);
    expect(cleanLink(`${atLimit}a`, { keepQuery: true })).toBeNull();
  });

  it("leaves an honest link as it is", () => {
    expect(cleanLink("https://instagram.com/ana")).toBe("https://instagram.com/ana");
    expect(cleanLink("https://www.youtube.com/@ana")).toBe("https://www.youtube.com/@ana");
    expect(cleanLink("https://www.linkedin.com/in/ana-souza/")).toBe("https://www.linkedin.com/in/ana-souza/");
  });

  it("what it returns is safe to clean again", () => {
    for (const input of ["instagram.com/ana", "HTTPS://GitHub.com/Ana?x=1", "stan.store"]) {
      const once = cleanLink(input);
      expect(once).not.toBeNull();
      expect(cleanLink(once ?? undefined)).toBe(once);
    }
  });
});
