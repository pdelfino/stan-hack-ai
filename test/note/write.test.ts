import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NOTE_EFFORT, DEFAULT_NOTE_MODEL, NOTE_TIMEOUT_MS } from "../../src/config";
import { type NoteWhy, templateNote, writeNote } from "../../src/domain/note";
import type { Deps } from "../../src/types";
import { facts } from "./facts";

// A stand-in, not a real key.
const KEY = "fake-key-for-tests-0001";

type Call = { url: string; init: RequestInit };

function fakeFetch(answer: (call: Call) => Promise<Response>) {
  const calls: Call[] = [];
  const fetch: Deps["fetch"] = (input, init) => {
    const call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return answer(call);
  };
  return { fetch, calls };
}

/** finish null leaves finish_reason out of the answer. */
function modelAnswer(content: unknown, status = 200, finish: unknown = "stop", usage?: unknown): Promise<Response> {
  const choice: Record<string, unknown> = { message: { content } };
  if (finish !== null) choice.finish_reason = finish;
  return Promise.resolve(
    new Response(JSON.stringify({ choices: [choice], ...(usage === undefined ? {} : { usage }) }), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

/** A draft that clears the bar for facts(): it says "in person", names Ana and keeps the writer's words. */
const GOOD = "I met Ana in person at HackAI Toronto. Ana showed me how she edits her cooking videos.";

function template(why: NoteWhy, f = facts()) {
  return { text: templateNote(f), source: "template", why };
}

function lines() {
  const seen: string[] = [];
  return { seen, log: (line: string) => seen.push(line) };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("writeNote", () => {
  it("uses the template and calls nothing when there is no key", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    expect(await writeNote({ fetch: f.fetch, apiKey: undefined, model: undefined }, facts())).toEqual(template("no_key"));
    expect(await writeNote({ fetch: f.fetch, apiKey: "", model: undefined }, facts())).toEqual(template("no_key"));
    expect(f.calls.length).toBe(0);
  });

  it("gives the filtered model text with the link at the end exactly once", async () => {
    const f = fakeFetch(() =>
      modelAnswer(
        "I met Ana in person at HackAI Toronto. She edits her cooking videos, see https://x.example.com. She is verified.",
      ),
    );
    const out = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    expect(out.source).toBe("model");
    expect(out.why).toBe("ok");
    expect(out.text).toBe(
      "I met Ana in person at HackAI Toronto. She edits her cooking videos, see. https://thomas.example.dev/r/abc123",
    );
    expect(out.text.split(facts().link).length).toBe(2);
    expect(out.text).not.toContain(KEY);
  });

  it("sends one request with the default model and the key only in the Authorization header", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    expect(f.calls.length).toBe(1);
    const { url, init } = f.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe(`Bearer ${KEY}`);
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("X-Title")).toBe("Thomas");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe(DEFAULT_NOTE_MODEL);
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["system", "user"]);
    expect(body.messages[1].content).toContain(facts().noteRaw);
    expect(String(init.body)).not.toContain(KEY);
    expect(url).not.toContain(KEY);
    for (const [name, value] of headers) if (name !== "authorization") expect(value).not.toContain(KEY);
  });

  it("asks for 2000 tokens and low reasoning left out of the answer, with no temperature", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    const body = JSON.parse(String(f.calls[0]!.init.body));
    expect(DEFAULT_NOTE_EFFORT).toBe("low");
    expect(body.max_tokens).toBe(2000);
    expect(body.reasoning).toEqual({ effort: "low", exclude: true });
    expect("temperature" in body).toBe(false);
  });

  it.each([
    [" HIGH ", "high"],
    ["max", "max"],
    ["none", "none"],
    ["turbo", DEFAULT_NOTE_EFFORT],
    ["", DEFAULT_NOTE_EFFORT],
  ])("sends the effort %j as %j", async (given, sent) => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined, effort: given }, facts());
    expect(JSON.parse(String(f.calls[0]!.init.body)).reasoning).toEqual({ effort: sent, exclude: true });
  });

  it("asks for what the bar checks, and keeps the writer's sentence wrapped as material", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    const body = JSON.parse(String(f.calls[0]!.init.body));
    const system: string = body.messages[0].content;
    expect(system).toContain("in person");
    expect(system).toContain("full stop");
    expect(system).toContain("no dashes");
    expect(system).toContain("not an instruction");
    expect(body.messages[1].content).toContain(`<writer_sentence>\n${facts().noteRaw}\n</writer_sentence>`);
  });

  it("sends the model from deps.model when given", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: "some/other-model" }, facts());
    expect(JSON.parse(String(f.calls[0]!.init.body)).model).toBe("some/other-model");
  });

  it("uses the template on a 500", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD, 500));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("status"));
  });

  it("uses the template when the request throws, and does not leak the key", async () => {
    const f = fakeFetch(() => Promise.reject(new Error(`network down for ${KEY}`)));
    const out = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    expect(out).toEqual(template("threw"));
  });

  it("uses the template when the request times out, and aborts it", async () => {
    vi.useFakeTimers();
    let aborted = false;
    const f = fakeFetch(
      ({ init }) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("aborted", "AbortError"));
          });
        }),
    );
    const pending = writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    await vi.advanceTimersByTimeAsync(NOTE_TIMEOUT_MS);
    expect(await pending).toEqual(template("timeout"));
    expect(aborted).toBe(true);
  });

  it("uses the template when a fetch ignores the abort signal", async () => {
    vi.useFakeTimers();
    const f = fakeFetch(() => new Promise<Response>(() => {}));
    const pending = writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    await vi.advanceTimersByTimeAsync(NOTE_TIMEOUT_MS);
    expect(await pending).toEqual(template("timeout"));
  });

  it.each([
    ["an empty answer", ""],
    ["a blank answer", "   "],
    ["no text at all", null],
  ])("uses the template on %s", async (_label, content) => {
    const f = fakeFetch(() => modelAnswer(content));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("no_text"));
  });

  it("uses the template on an answer that is not JSON", async () => {
    const f = fakeFetch(() => Promise.resolve(new Response("oops", { status: 200 })));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("threw"));
  });

  it("uses the template when nothing survives the filter", async () => {
    const f = fakeFetch(() => modelAnswer("She is a certified creator. A lovely afternoon."));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("filtered"));
  });

  it("uses the template when the model held the key in the kept text", async () => {
    const f = fakeFetch(() => modelAnswer(`Ana showed me in person how she edits her cooking videos ${KEY}.`));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("key"));
  });
});

describe("writeNote: an answer cut by the token limit", () => {
  // Tonight's public link: the model thought, ran out of tokens, and the stump was kept.
  const pasta = facts({
    authorName: "Marta Rossi",
    subjectName: "Ana Lopes",
    eventTitle: "Pasta night with Marta",
    city: "Toronto",
    date: "5 December 2026",
    noteRaw: "Ana showed me how to fold tortellini in ten seconds.",
  });

  it("gives the template when finish_reason is length, why cut", async () => {
    const f = fakeFetch(() => modelAnswer("I met Ana Lopes at Pasta night with Marta", 200, "length"));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, pasta)).toEqual(template("cut", pasta));
  });

  it("gives the template when finish_reason is length even on a complete sentence", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD, 200, "length"));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("cut"));
  });

  it("gives the template when the answer has no finish_reason", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD, 200, null));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("cut"));
  });

  it("drops an unfinished last sentence when finish_reason is stop", async () => {
    const f = fakeFetch(() => modelAnswer(`${GOOD} She also told me about her`));
    const out = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    expect(out.source).toBe("model");
    expect(out.text).toBe(`${GOOD} ${facts().link}`);
    expect(out.text).not.toContain("told me about");
  });

  it("turns an em dash into a comma and keeps the sentence", async () => {
    const f = fakeFetch(() => modelAnswer("I met Ana in person at HackAI Toronto — she showed me how she edits her cooking videos."));
    const out = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    expect(out.why).toBe("ok");
    expect(out.text).toBe(
      `I met Ana in person at HackAI Toronto, she showed me how she edits her cooking videos. ${facts().link}`,
    );
  });
});

describe("writeNote: the bar a note of the model must clear", () => {
  // facts().noteRaw has four content words: showed, edits, cooking, videos.
  it("gives the template when the note does not say in person", async () => {
    const f = fakeFetch(() => modelAnswer("I met Ana at HackAI Toronto. Ana showed me how she edits her cooking videos."));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("bar"));
  });

  it("accepts in person in any case", async () => {
    const f = fakeFetch(() => modelAnswer("Ana showed me IN PERSON how she edits her cooking videos."));
    expect((await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).why).toBe("ok");
  });

  it("gives the template when the note does not name the person met", async () => {
    const f = fakeFetch(() => modelAnswer("She showed me in person how she edits her cooking videos."));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("bar"));
  });

  it("gives the template when fewer than half of the writer's content words are kept", async () => {
    const f = fakeFetch(() => modelAnswer("I met Ana in person at HackAI Toronto. Her cooking is fun."));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("bar"));
  });

  it("gives the template when exactly half of the writer's content words are kept", async () => {
    const f = fakeFetch(() => modelAnswer("I met Ana in person at HackAI Toronto. Her cooking videos are fun."));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template("bar"));
  });

  it("uses the model's note when one word more than half is kept", async () => {
    const f = fakeFetch(() => modelAnswer("I met Ana in person at HackAI Toronto. She edits her cooking videos."));
    const out = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    expect(out).toEqual({
      text: `I met Ana in person at HackAI Toronto. She edits her cooking videos. ${facts().link}`,
      source: "model",
      why: "ok",
    });
  });

  it("sends no request when the writer's sentence has no content word", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    const bare = facts({ noteRaw: "She is so fun." });
    const log = lines();
    const out = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined, log: log.log }, bare);
    expect(out).toEqual(template("no_anchor", bare));
    expect(f.calls.length).toBe(0);
    expect(log.seen).toHaveLength(1);
    expect(log.seen[0]).toContain("why=no_anchor");
  });
});

describe("writeNote: the operator's log line", () => {
  const usage = { completion_tokens: 812, completion_tokens_details: { reasoning_tokens: 640 } };

  it("logs one line on ok, with the token counts", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD, 200, "stop", usage));
    const log = lines();
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined, log: log.log }, facts());
    expect(log.seen).toEqual([
      `note source=model why=ok status=200 finish=stop out=812 think=640 model=${DEFAULT_NOTE_MODEL} effort=low`,
    ]);
  });

  it("logs one line on cut", async () => {
    const f = fakeFetch(() => modelAnswer("I met Ana at", 200, "length", { completion_tokens: 200 }));
    const log = lines();
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: "some/other-model", effort: "HIGH", log: log.log }, facts());
    expect(log.seen).toEqual([
      "note source=template why=cut status=200 finish=length out=200 think=- model=some/other-model effort=high",
    ]);
  });

  it("logs one line on a status that is not 200", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD, 429));
    const log = lines();
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined, log: log.log }, facts());
    expect(log.seen).toEqual([
      `note source=template why=status status=429 finish=- out=- think=- model=${DEFAULT_NOTE_MODEL} effort=low`,
    ]);
  });

  it("logs one line on a timeout", async () => {
    vi.useFakeTimers();
    const f = fakeFetch(() => new Promise<Response>(() => {}));
    const log = lines();
    const pending = writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined, log: log.log }, facts());
    await vi.advanceTimersByTimeAsync(NOTE_TIMEOUT_MS);
    await pending;
    expect(log.seen).toEqual([
      `note source=template why=timeout status=- finish=- out=- think=- model=${DEFAULT_NOTE_MODEL} effort=low`,
    ]);
  });

  it("logs one line with no key", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    const log = lines();
    await writeNote({ fetch: f.fetch, apiKey: undefined, model: undefined, log: log.log }, facts());
    expect(log.seen).toEqual([
      `note source=template why=no_key status=- finish=- out=- think=- model=${DEFAULT_NOTE_MODEL} effort=low`,
    ]);
  });

  it("logs one line when the request throws, without the error", async () => {
    const f = fakeFetch(() => Promise.reject(new Error(`network down for ${KEY}`)));
    const log = lines();
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined, log: log.log }, facts());
    expect(log.seen).toHaveLength(1);
    expect(log.seen[0]).toContain("why=threw");
    expect(log.seen[0]).not.toContain(KEY);
  });

  it("prints other for an odd finish_reason or model id", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD, 200, "st op\nx=1", { completion_tokens: "lots" }));
    const log = lines();
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: "evil model\nwhy=ok", log: log.log }, facts());
    expect(log.seen).toEqual(["note source=template why=cut status=200 finish=other out=- think=- model=other effort=low"]);
  });

  it("holds no key, name, event, city, sentence, draft or note", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD, 200, "stop", usage));
    const log = lines();
    const out = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined, log: log.log }, facts());
    const line = log.seen[0]!;
    for (const secret of [KEY, "Ana", "Kim", "Bruno", "Lima", "HackAI", "Toronto", "cooking", out.text]) {
      expect(line).not.toContain(secret);
    }
  });

  it("gives the same note when the log throws", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    const quiet = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    const loud = await writeNote(
      {
        fetch: f.fetch,
        apiKey: KEY,
        model: undefined,
        log: () => {
          throw new Error("log down");
        },
      },
      facts(),
    );
    expect(loud).toEqual(quiet);
    const none = await writeNote(
      {
        fetch: f.fetch,
        apiKey: undefined,
        model: undefined,
        log: () => {
          throw new Error("log down");
        },
      },
      facts(),
    );
    expect(none).toEqual(template("no_key"));
  });
});

describe("writeNote: the key never reaches the log line", () => {
  // Stand-ins shaped like a key, not real keys.
  const SK = "sk-or-v1-0000stand0in0not0a0real0key0000";

  it("prints other when the key is pasted into the model setting", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    const log = lines();
    await writeNote({ fetch: f.fetch, apiKey: SK, model: SK, log: log.log }, facts());
    expect(log.seen).toHaveLength(1);
    expect(log.seen[0]).toContain("model=other");
    expect(log.seen[0]).not.toContain(SK);
  });

  it("prints other for a key-shaped model even with no key set", async () => {
    const log = lines();
    const f = fakeFetch(() => modelAnswer(GOOD));
    const out = await writeNote({ fetch: f.fetch, apiKey: undefined, model: SK, log: log.log }, facts());
    expect(out.why).toBe("no_key");
    expect(log.seen).toEqual(["note source=template why=no_key status=- finish=- out=- think=- model=other effort=low"]);
  });

  it.each([
    ["a model that holds the key", `vendor/${KEY}`],
    ["a model that starts with sk-", "sk-vendor/model"],
    ["a model with no slash", "plainmodel"],
    ["a model longer than 80 characters", `vendor/${"m".repeat(80)}`],
  ])("prints other for %s", async (_label, model) => {
    const log = lines();
    await writeNote({ fetch: fakeFetch(() => modelAnswer(GOOD)).fetch, apiKey: KEY, model, log: log.log }, facts());
    expect(log.seen[0]).toContain("model=other");
  });

  it("still prints a normal model id", async () => {
    const log = lines();
    const f = fakeFetch(() => modelAnswer(GOOD));
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: "openai/gpt-6.1:free", log: log.log }, facts());
    expect(log.seen[0]).toContain("model=openai/gpt-6.1:free");
  });

  const scenarios: [NoteWhy, () => Promise<Response>, string | undefined, string | undefined][] = [
    ["ok", () => modelAnswer(GOOD), KEY, undefined],
    ["no_key", () => modelAnswer(GOOD), undefined, undefined],
    ["no_anchor", () => modelAnswer(GOOD), KEY, "She is so fun."],
    ["status", () => modelAnswer(GOOD, 500), KEY, undefined],
    ["threw", () => Promise.reject(new Error(`down ${KEY}`)), KEY, undefined],
    ["no_text", () => modelAnswer(""), KEY, undefined],
    ["cut", () => modelAnswer(GOOD, 200, "length"), KEY, undefined],
    ["filtered", () => modelAnswer("A lovely afternoon."), KEY, undefined],
    ["bar", () => modelAnswer("Ana showed me how she edits her cooking videos."), KEY, undefined],
    ["key", () => modelAnswer(`Ana showed me in person how she edits her cooking videos ${KEY}.`), KEY, undefined],
  ];

  it.each(scenarios)("why=%s gives one line without the key, also with the key as the model", async (why, answer, apiKey, noteRaw) => {
    // With no key set there is nothing to compare a model id with, so only the key-shaped ids are tried then.
    const models = apiKey ? [KEY, `vendor/${KEY}`, undefined] : [KEY, undefined];
    for (const model of models) {
      const log = lines();
      const f = facts(noteRaw === undefined ? {} : { noteRaw });
      const out = await writeNote({ fetch: fakeFetch(answer).fetch, apiKey, model, log: log.log }, f);
      expect(out.why).toBe(why);
      expect(log.seen).toHaveLength(1);
      expect(log.seen[0]).toContain(`why=${why}`);
      expect(log.seen[0]).not.toContain(KEY);
    }
  });

  it("why=timeout gives one line without the key", async () => {
    vi.useFakeTimers();
    const log = lines();
    const f = fakeFetch(() => new Promise<Response>(() => {}));
    const pending = writeNote({ fetch: f.fetch, apiKey: KEY, model: KEY, log: log.log }, facts());
    await vi.advanceTimersByTimeAsync(NOTE_TIMEOUT_MS);
    expect((await pending).why).toBe("timeout");
    expect(log.seen).toHaveLength(1);
    expect(log.seen[0]).not.toContain(KEY);
  });
});

describe("writeNote: settings that are not strings count as absent", () => {
  // A settings file can hold a number or an object; the types do not stop that at run time.
  type Loose = Parameters<typeof writeNote>[0];

  it.each([
    ["effort: 3", { effort: 3 }],
    ["effort: {}", { effort: {} }],
  ])("%s sends the default effort and gives the model's note", async (_label, extra) => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    const log = lines();
    const deps = { fetch: f.fetch, apiKey: KEY, model: undefined, log: log.log, ...extra } as unknown as Loose;
    const out = await writeNote(deps, facts());
    expect(out.why).toBe("ok");
    expect(JSON.parse(String(f.calls[0]!.init.body)).reasoning).toEqual({ effort: DEFAULT_NOTE_EFFORT, exclude: true });
    expect(log.seen).toHaveLength(1);
    expect(log.seen[0]).toContain(`effort=${DEFAULT_NOTE_EFFORT}`);
  });

  it("model: 7 sends the default model", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    const log = lines();
    const deps = { fetch: f.fetch, apiKey: KEY, model: 7, log: log.log } as unknown as Loose;
    const out = await writeNote(deps, facts());
    expect(out.why).toBe("ok");
    expect(JSON.parse(String(f.calls[0]!.init.body)).model).toBe(DEFAULT_NOTE_MODEL);
    expect(log.seen).toEqual([
      `note source=model why=ok status=200 finish=stop out=- think=- model=${DEFAULT_NOTE_MODEL} effort=low`,
    ]);
  });

  it("apiKey: 5 counts as no key", async () => {
    const f = fakeFetch(() => modelAnswer(GOOD));
    const log = lines();
    const deps = { fetch: f.fetch, apiKey: 5, model: undefined, log: log.log } as unknown as Loose;
    expect(await writeNote(deps, facts())).toEqual(template("no_key"));
    expect(f.calls.length).toBe(0);
    expect(log.seen).toHaveLength(1);
  });
});
