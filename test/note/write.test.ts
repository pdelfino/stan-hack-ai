import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NOTE_MODEL, NOTE_TIMEOUT_MS } from "../../src/config";
import { templateNote, writeNote } from "../../src/domain/note";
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

function modelAnswer(content: unknown, status = 200): Promise<Response> {
  return Promise.resolve(
    new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

const template = { text: templateNote(facts()), source: "template" };

afterEach(() => {
  vi.useRealTimers();
});

describe("writeNote", () => {
  it("uses the template and calls nothing when there is no key", async () => {
    const f = fakeFetch(() => modelAnswer("Her cooking videos."));
    expect(await writeNote({ fetch: f.fetch, apiKey: undefined, model: undefined }, facts())).toEqual(template);
    expect(await writeNote({ fetch: f.fetch, apiKey: "", model: undefined }, facts())).toEqual(template);
    expect(f.calls.length).toBe(0);
  });

  it("gives the filtered model text with the link at the end exactly once", async () => {
    const f = fakeFetch(() =>
      modelAnswer("I met Ana at HackAI Toronto. Her cooking videos are great, see https://x.example.com. She is verified."),
    );
    const out = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    expect(out.source).toBe("model");
    expect(out.text).toBe(
      "I met Ana at HackAI Toronto. Her cooking videos are great, see. https://thomas.example.dev/r/abc123",
    );
    expect(out.text.split(facts().link).length).toBe(2);
    expect(out.text).not.toContain(KEY);
  });

  it("sends one request with the default model and the key only in the Authorization header", async () => {
    const f = fakeFetch(() => modelAnswer("Her cooking videos."));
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
    expect(body.max_tokens).toBe(200);
    expect(body.temperature).toBe(0.4);
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["system", "user"]);
    expect(body.messages[1].content).toContain(facts().noteRaw);
    expect(String(init.body)).not.toContain(KEY);
    expect(url).not.toContain(KEY);
    for (const [name, value] of headers) if (name !== "authorization") expect(value).not.toContain(KEY);
  });

  it("sends the model from deps.model when given", async () => {
    const f = fakeFetch(() => modelAnswer("Her cooking videos."));
    await writeNote({ fetch: f.fetch, apiKey: KEY, model: "some/other-model" }, facts());
    expect(JSON.parse(String(f.calls[0]!.init.body)).model).toBe("some/other-model");
  });

  it("uses the template on a 500", async () => {
    const f = fakeFetch(() => modelAnswer("Her cooking videos.", 500));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template);
  });

  it("uses the template when the request throws, and does not leak the key", async () => {
    const f = fakeFetch(() => Promise.reject(new Error(`network down for ${KEY}`)));
    const out = await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    expect(out).toEqual(template);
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
    expect(await pending).toEqual(template);
    expect(aborted).toBe(true);
  });

  it("uses the template when a fetch ignores the abort signal", async () => {
    vi.useFakeTimers();
    const f = fakeFetch(() => new Promise<Response>(() => {}));
    const pending = writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts());
    await vi.advanceTimersByTimeAsync(NOTE_TIMEOUT_MS);
    expect(await pending).toEqual(template);
  });

  it.each([
    ["an empty answer", ""],
    ["a blank answer", "   "],
    ["no text at all", null],
  ])("uses the template on %s", async (_label, content) => {
    const f = fakeFetch(() => modelAnswer(content));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template);
  });

  it("uses the template on an answer that is not JSON", async () => {
    const f = fakeFetch(() => Promise.resolve(new Response("oops", { status: 200 })));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template);
  });

  it("uses the template when nothing survives the filter", async () => {
    const f = fakeFetch(() => modelAnswer("She is a certified creator. A lovely afternoon."));
    expect(await writeNote({ fetch: f.fetch, apiKey: KEY, model: undefined }, facts())).toEqual(template);
  });
});
