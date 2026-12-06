// The one script, run in a stand-in for the browser: enough of a page to see what it fetches and what it replaces.
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { APP_JS } from "../../src/ui/assets";

type Answer = { status: number; body: string } | "fail" | "never";

class FakeElement {
  isConnected = true;
  /** Elements inside this one, for contains(). */
  inside: object[] = [];
  /** Regions found inside this one after its content was replaced. */
  nested: FakeElement[] = [];
  constructor(
    private attributes: Record<string, string>,
    public innerHTML: string,
  ) {}
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
  contains(other: object): boolean {
    return other === this || this.inside.includes(other);
  }
  querySelectorAll(): FakeElement[] {
    return this.nested;
  }
}

/** Lets every promise that is ready run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function browser(regions: FakeElement[]) {
  const intervals: Array<{ run: () => void; ms: number; cleared: boolean }> = [];
  const listeners: Record<string, Array<(event: { persisted?: boolean }) => void>> = {};
  const answers: Answer[] = [];
  const fetched: Array<{ url: string; init: Record<string, unknown> }> = [];
  const body = {};
  const document = {
    hidden: false,
    body,
    documentElement: {},
    activeElement: body as object | null,
    querySelectorAll: () => regions,
    createElement: () => ({ innerHTML: "" }),
    addEventListener: (type: string, listener: () => void) => {
      listeners[type] = [...(listeners[type] ?? []), listener];
    },
  };
  const context = vm.createContext({
    document,
    window: {
      addEventListener: (type: string, listener: () => void) => {
        listeners[`window:${type}`] = [...(listeners[`window:${type}`] ?? []), listener];
      },
    },
    fetch: (url: string, init: Record<string, unknown>) => {
      fetched.push({ url, init });
      const answer = answers.shift() ?? "fail";
      if (answer === "never") return new Promise(() => undefined);
      if (answer === "fail") return Promise.reject(new Error("offline"));
      return Promise.resolve({ status: answer.status, text: () => Promise.resolve(answer.body) });
    },
    setInterval: (run: () => void, ms: number) => intervals.push({ run, ms, cleared: false }),
    clearInterval: (id: number) => {
      const interval = intervals[id - 1];
      if (interval) interval.cleared = true;
    },
    setTimeout: () => 0,
    clearTimeout: () => undefined,
  });
  vm.runInContext(APP_JS, context);
  return {
    document,
    intervals,
    fetched,
    /** What the server will answer next, in order. */
    answer: (...next: Answer[]) => answers.push(...next),
    /** The timer of one region fires, and its request finishes. */
    async tick(index = 0) {
      const interval = intervals[index];
      if (interval && !interval.cleared) interval.run();
      await settle();
    },
    async fire(type: string, event: { persisted?: boolean } = {}) {
      for (const listener of listeners[type] ?? []) listener(event);
      await settle();
    },
  };
}

function region(url = "/e/abc/host/room", every = "3", html = "<p>old</p>"): FakeElement {
  return new FakeElement({ "data-poll": url, "data-every": every }, html);
}

describe("the script served at /app.js", () => {
  it("fetches the url of each region on its own interval, with the cookie, from this site only", async () => {
    const room = region("/e/abc/host/room", "3");
    const code = region("/e/abc/host/code", "5");
    const page = browser([room, code]);
    expect(page.intervals.map((interval) => interval.ms)).toEqual([3000, 5000]);
    expect(page.fetched).toEqual([]);

    page.answer({ status: 200, body: "<p>room</p>" }, { status: 200, body: "<p>code</p>" });
    await page.tick(0);
    await page.tick(1);
    expect(page.fetched.map((call) => call.url)).toEqual(["/e/abc/host/room", "/e/abc/host/code"]);
    expect(page.fetched[0]?.init).toMatchObject({ credentials: "same-origin", cache: "no-store", redirect: "error" });
    expect(room.innerHTML).toBe("<p>room</p>");
    expect(code.innerHTML).toBe("<p>code</p>");
  });

  it("replaces the content of the region on a 200", async () => {
    const el = region();
    const page = browser([el]);
    page.answer({ status: 200, body: "<p>new</p>" });
    await page.tick();
    expect(el.innerHTML).toBe("<p>new</p>");
  });

  it.each([204, 303, 403, 404, 500])("leaves the old content on a %i", async (status) => {
    const el = region();
    const page = browser([el]);
    page.answer({ status, body: "<p>an error page</p>" });
    await page.tick();
    expect(page.fetched).toHaveLength(1);
    expect(el.innerHTML).toBe("<p>old</p>");
  });

  it("leaves the old content when the request fails, and tries again at the next turn", async () => {
    const el = region();
    const page = browser([el]);
    page.answer("fail", { status: 200, body: "<p>back</p>" });
    await page.tick();
    expect(el.innerHTML).toBe("<p>old</p>");
    await page.tick();
    expect(el.innerHTML).toBe("<p>back</p>");
  });

  it("does not replace the region when the fragment is the same as the last one", async () => {
    const el = region();
    const page = browser([el]);
    page.answer({ status: 200, body: "<p>new</p>" }, { status: 200, body: "<p>new</p>" }, { status: 200, body: "<p>newer</p>" });
    await page.tick();
    expect(el.innerHTML).toBe("<p>new</p>");
    // Something the person did to the region since (opened a detail, say). The same answer must not undo it.
    el.innerHTML = "<p>new, and touched</p>";
    await page.tick();
    expect(page.fetched).toHaveLength(2);
    expect(el.innerHTML).toBe("<p>new, and touched</p>");
    await page.tick();
    expect(el.innerHTML).toBe("<p>newer</p>");
  });

  it("does not replace the region when the first fragment is what the server rendered", async () => {
    const el = region("/x", "3", "<p>same</p>");
    let writes = 0;
    let html = el.innerHTML;
    Object.defineProperty(el, "innerHTML", {
      get: () => html,
      set: (value: string) => {
        writes += 1;
        html = value;
      },
    });
    const page = browser([el]);
    page.answer({ status: 200, body: "<p>same</p>" }, { status: 200, body: "<p>changed</p>" });
    await page.tick();
    expect(writes).toBe(0);
    await page.tick();
    expect(writes).toBe(1);
    expect(html).toBe("<p>changed</p>");
  });

  it("never replaces a region that contains the focused element", async () => {
    const el = region();
    const input = {};
    el.inside.push(input);
    const page = browser([el]);
    page.document.activeElement = input;
    page.answer({ status: 200, body: "<p>new</p>" }, { status: 200, body: "<p>new</p>" });
    await page.tick();
    expect(el.innerHTML).toBe("<p>old</p>");
    // The focus leaves: the same fragment is now put in, so it was not counted as shown.
    page.document.activeElement = page.document.body;
    await page.tick();
    expect(el.innerHTML).toBe("<p>new</p>");
  });

  it("replaces a region while the focus is somewhere else on the page", async () => {
    const el = region();
    const page = browser([el]);
    page.document.activeElement = {};
    page.answer({ status: 200, body: "<p>new</p>" });
    await page.tick();
    expect(el.innerHTML).toBe("<p>new</p>");
  });

  it("stops while the tab is hidden", async () => {
    const el = region();
    const page = browser([el]);
    page.document.hidden = true;
    page.answer({ status: 200, body: "<p>new</p>" });
    await page.tick();
    await page.tick();
    expect(page.fetched).toEqual([]);
    expect(el.innerHTML).toBe("<p>old</p>");
  });

  it("refreshes at once when the tab is shown again", async () => {
    const el = region();
    const page = browser([el]);
    page.document.hidden = true;
    await page.fire("visibilitychange");
    expect(page.fetched).toEqual([]);
    page.document.hidden = false;
    page.answer({ status: 200, body: "<p>fresh</p>" });
    await page.fire("visibilitychange");
    expect(page.fetched).toHaveLength(1);
    expect(el.innerHTML).toBe("<p>fresh</p>");
  });

  it("refreshes at once when the page comes back from the browser's history", async () => {
    const el = region();
    const page = browser([el]);
    page.answer({ status: 200, body: "<p>fresh</p>" });
    await page.fire("window:pageshow", { persisted: false });
    expect(page.fetched).toEqual([]);
    await page.fire("window:pageshow", { persisted: true });
    expect(el.innerHTML).toBe("<p>fresh</p>");
  });

  it("does not start a second request while one is still on its way", async () => {
    const el = region();
    const page = browser([el]);
    page.answer("never");
    await page.tick();
    await page.tick();
    await page.tick();
    expect(page.fetched).toHaveLength(1);
  });

  it("stops the timer of a region that left the page", async () => {
    const el = region();
    const page = browser([el]);
    el.isConnected = false;
    await page.tick();
    expect(page.fetched).toEqual([]);
    expect(page.intervals[0]?.cleared).toBe(true);
  });

  it("starts a region that arrives inside a fragment", async () => {
    const outer = region("/outer", "3");
    const inner = region("/inner", "10");
    const page = browser([outer]);
    outer.nested = [inner];
    page.answer({ status: 200, body: '<div data-poll="/inner" data-every="10"></div>' }, { status: 200, body: "<p>inner</p>" });
    await page.tick(0);
    expect(page.intervals.map((interval) => interval.ms)).toEqual([3000, 10000]);
    await page.tick(1);
    expect(inner.innerHTML).toBe("<p>inner</p>");
  });

  it("ignores a region without a url or with an interval that is not a positive number", () => {
    const page = browser([region("", "3"), region("/x", "0"), region("/x", "soon"), region("/x", "-2")]);
    expect(page.intervals).toEqual([]);
  });

  it("never polls faster than once a second", () => {
    const page = browser([region("/x", "0.2")]);
    expect(page.intervals.map((interval) => interval.ms)).toEqual([1000]);
  });

  it("is written for old phones: no arrow function, no let, no const, no template text", () => {
    expect(APP_JS).not.toMatch(/=>|\blet\b|\bconst\b|`|\basync\b|\bawait\b/);
  });
});
