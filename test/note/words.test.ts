// Words with a dot that a person typed survive the filter: names with an initial, titles, cities, product names.
// A link the model adds on its own is still removed.
import { describe, expect, it } from "vitest";
import { filterNote, type NoteFacts, splitSentences, templateNote, writeNote } from "../../src/domain/note";
import type { Deps } from "../../src/types";
import { facts } from "./facts";

// A stand-in, not a real key.
const KEY = "fake-key-for-tests-0001";

/** A fetch that answers every request with the same draft. It never reaches the network. */
function answering(content: string): Deps["fetch"] {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
}

function note(f: NoteFacts, draft: string) {
  return writeNote({ fetch: answering(draft), apiKey: KEY, model: undefined }, f);
}

const VIDEOS = "Ana showed me how she edits her cooking videos.";

describe("writeNote keeps the words with a dot that the person typed", () => {
  it.each<[string, Partial<NoteFacts>, string]>([
    [
      "the event title Node.js Night",
      { eventTitle: "Node.js Night" },
      `I met Ana in person at Node.js Night in Toronto. ${VIDEOS}`,
    ],
    [
      "Stan.store in the writer's sentence",
      { noteRaw: "Ana sells her cooking videos on Stan.store." },
      "I met Ana in person at HackAI Toronto. Ana sells her cooking videos on Stan.store.",
    ],
    [
      "Next.js in the writer's sentence",
      { noteRaw: "Ana builds her cooking site with Next.js and edits the videos herself." },
      "I met Ana in person at HackAI Toronto. Ana builds her cooking site with Next.js and edits the videos herself.",
    ],
    [
      "the subject Ana B. Souza",
      { subjectName: "Ana B. Souza" },
      `I met Ana B. Souza in person at HackAI Toronto. ${VIDEOS}`,
    ],
    [
      "the subject Dr. Ana Kim",
      { subjectName: "Dr. Ana Kim" },
      `I met Dr. Ana Kim in person at HackAI Toronto. ${VIDEOS}`,
    ],
    [
      "the subject J.R. Smith",
      { subjectName: "J.R. Smith", noteRaw: "He showed me how he edits his cooking videos" },
      "I met J.R. Smith in person at HackAI Toronto. He showed me how he edits his cooking videos.",
    ],
    [
      "the city St. Louis",
      { eventTitle: "Demo Night", city: "St. Louis" },
      `I met Ana in person at Demo Night in St. Louis. ${VIDEOS}`,
    ],
    [
      "the event title HackAI Toronto Vol. 2",
      { eventTitle: "HackAI Toronto Vol. 2" },
      `I met Ana in person at HackAI Toronto Vol. 2. ${VIDEOS}`,
    ],
  ])("keeps %s, word for word, as the model's note", async (_label, over, draft) => {
    const f = facts(over);
    expect(await note(f, draft)).toEqual({ text: `${draft} ${f.link}`, source: "model", why: "ok" });
  });

  it("gives back the input as the person typed it when the model changed its case", async () => {
    const f = facts({ noteRaw: "Ana sells her cooking videos on Stan.store." });
    const out = await note(f, "I met Ana in person at HackAI Toronto. Ana sells her cooking videos on stan.store.");
    expect(out.source).toBe("model");
    expect(out.text).toBe(`I met Ana in person at HackAI Toronto. Ana sells her cooking videos on Stan.store. ${f.link}`);
  });

  it("keeps Node.js Night when the model leaves the city out, so the note is not the template", async () => {
    const f = facts({ eventTitle: "Node.js Night" });
    const draft = `I met Ana in person at Node.js Night. ${VIDEOS}`;
    expect(await note(f, draft)).toEqual({ text: `${draft} ${f.link}`, source: "model", why: "ok" });
  });
});

describe("filterNote still removes a link the model adds", () => {
  // The writer typed Stan.store, so the filter protects that word, and only that word.
  const f = facts({ noteRaw: "Ana sells her cooking videos on Stan.store." });

  it.each([
    ["a full link", "https://x.example/a", "x.example"],
    ["a www address", "www.x.example", "x.example"],
    ["a bare host", "evil.example", "evil.example"],
    ["a short link", "bit.ly/abc", "bit.ly"],
    ["a link built on the typed word", "https://stan.store/evil", "/evil"],
    ["a path added to the typed word", "Stan.store/evil", "/evil"],
    ["a host that ends with the typed word", "evil.Stan.store", "evil."],
    ["the typed word as a host name", "Stan.store.example", ".example"],
  ])("removes %s", (_label, link, gone) => {
    const out = filterNote(`Ana sells her cooking videos, visit ${link} today.`, f);
    expect(out).toBe("Ana sells her cooking videos, visit today.");
    expect(out.toLowerCase()).not.toContain(gone.toLowerCase());
  });

  // A path or a query glued to the typed word makes it a link again: the link filter takes the word, as it did
  // before the word was protected. What it leaves of the path or the query ("?ref") is not a link; a symbol it
  // leaves ("=") drops the sentence.
  it.each([
    ["a path that starts with a dash", "Stan.store/-ana", "/-ana"],
    ["a path in brackets", "Stan.store/(ana)", "(ana"],
    ["a query", "Stan.store?ref", "stan.store"],
    ["a colon and a path", "Stan.store:/x", "stan.store"],
    ["an escaped path", "Stan.store/%41na", "%41na"],
    ["a path that starts with &", "Stan.store/&x", "&x"],
    ["a fragment", "Stan.store#ana", "stan.store"],
    ["a percent sign", "Stan.store%2Fana", "stan.store"],
    ["an ampersand", "Stan.store&ref=1", "stan.store"],
    ["an equals sign", "Stan.store=ana", "stan.store"],
  ])("removes the typed word with %s glued to it", (_label, link, gone) => {
    const out = filterNote(`Ana sells her cooking videos, visit ${link} today.`, f);
    expect(out.toLowerCase()).not.toContain("stan.store");
    expect(out.toLowerCase()).not.toContain(gone.toLowerCase());
  });

  it("removes a typed short link when the model adds to its path", async () => {
    const g = facts({ noteRaw: "Ana sells her cooking videos on bit.ly/ana" });
    expect(filterNote("Ana sells her cooking videos, visit bit.ly/ana/-x today.", g)).toBe(
      "Ana sells her cooking videos, visit today.",
    );
    const out = await note(g, "I met Ana in person at HackAI Toronto. Ana sells her cooking videos on bit.ly/ana/-x.");
    expect(out.text).not.toContain("bit.ly");
  });

  it.each([
    ["a full stop", "Ana sells her cooking videos on Stan.store."],
    ["a comma", "Ana sells her cooking videos on Stan.store, she said."],
    ["a colon", "Ana sells her cooking videos on Stan.store: all of them."],
    ["a question mark", "Did you know Ana sells her cooking videos on Stan.store?"],
    ["a bracket", "Ana sells her cooking videos (on Stan.store)."],
  ])("keeps the typed word followed by %s", (_label, draft) => {
    expect(filterNote(draft, f)).toBe(draft);
  });

  it("removes a link the model adds next to the typed word, and keeps the word", () => {
    const out = filterNote("Ana sells her cooking videos on Stan.store, see bit.ly/abc now.", f);
    expect(out).toBe("Ana sells her cooking videos on Stan.store, see now.");
  });

  it("does not protect a link-shaped word that is in no input", () => {
    expect(filterNote("Ana builds her cooking videos with Node.js now.", facts())).toBe(
      "Ana builds her cooking videos with now.",
    );
  });

  it("removes the link from the model's note, or falls back to the template when nothing is left", async () => {
    const g = facts({ noteRaw: "Ana sells cooking videos" });
    const out = await note(g, "I met Ana in person at HackAI Toronto. Ana sells cooking videos, visit bit.ly/abc.");
    expect(out).toEqual({
      text: `I met Ana in person at HackAI Toronto. Ana sells cooking videos, visit. ${g.link}`,
      source: "model",
      why: "ok",
    });
    const bare = await note(g, "Visit bit.ly/abc.");
    expect(bare).toEqual({ text: templateNote(g), source: "template", why: "filtered" });
  });

  it("does not let the model forge the filter's own markers", () => {
    const g = facts({ subjectName: "Ana B. Souza" });
    expect(filterNote("I met  in person. Her cooking videos are fun.", g)).toBe(
      "Her cooking videos are fun.",
    );
  });

  it("still drops a claim inside a sentence that holds a typed word", () => {
    const g = facts({ eventTitle: "Node.js Night" });
    expect(filterNote(`Ana is verified at Node.js Night. ${VIDEOS}`, g)).toBe(VIDEOS);
  });
});

describe("splitSentences", () => {
  it.each([
    ["a middle initial", "I met Ana B. Souza today. She cooks.", ["I met Ana B. Souza today.", "She cooks."]],
    ["initials", "I met J.R. Smith today. He cooks.", ["I met J.R. Smith today.", "He cooks."]],
    ["Dr", "I met Dr. Ana Kim. She cooks.", ["I met Dr. Ana Kim.", "She cooks."]],
    ["St", "We met in St. Louis. She cooks.", ["We met in St. Louis.", "She cooks."]],
    ["Vol", "It was Bread Night Vol. 2. She cooks.", ["It was Bread Night Vol. 2.", "She cooks."]],
    [
      "Mr, Mrs, Ms, Jr, Sr and No",
      "Mr. A and Mrs. B and Ms. C met Sam Jr. and Sam Sr. at No. 5. Fun.",
      ["Mr. A and Mrs. B and Ms. C met Sam Jr. and Sam Sr. at No. 5.", "Fun."],
    ],
  ])("does not split after %s", (_label, text, parts) => {
    expect(splitSentences(text)).toEqual(parts);
  });

  it("splits after an ordinary word, a lower case word from the list or a word that only ends like one, and not after Dr", () => {
    expect(splitSentences("She said no. Then she left. Ask the Dr. Okay")).toEqual([
      "She said no.",
      "Then she left.",
      "Ask the Dr. Okay",
    ]);
    expect(splitSentences("We went to the West. It was fun. I met Bob. Yes!")).toEqual([
      "We went to the West.",
      "It was fun.",
      "I met Bob.",
      "Yes!",
    ]);
  });
});
