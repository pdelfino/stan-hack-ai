// The one script, its second part: a second tap on the same POST form is held back for 10 seconds.
// Run in a stand-in for the browser with a clock the test moves by hand.
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { APP_JS } from "../../src/ui/assets";

type Listener = (event: object) => void;

class FakeForm {
  constructor(
    public method: unknown,
    private attributes: Record<string, string> = {},
  ) {}
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
}

function browser() {
  const clock = { now: 1_765_000_000_000 };
  const listeners: Array<{ key: string; listener: Listener; capture: unknown }> = [];
  const on = (prefix: string) => (type: string, listener: Listener, capture?: unknown) => {
    listeners.push({ key: `${prefix}${type}`, listener, capture });
  };
  const context = vm.createContext({
    document: {
      hidden: false,
      body: {},
      documentElement: {},
      activeElement: null,
      querySelectorAll: () => [],
      createElement: () => ({ innerHTML: "" }),
      addEventListener: on(""),
    },
    window: { addEventListener: on("window:") },
    Date: { now: () => clock.now },
    fetch: () => Promise.reject(new Error("no network in a test")),
    setInterval: () => 0,
    clearInterval: () => undefined,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
  });
  vm.runInContext(APP_JS, context);

  return {
    clock,
    listeners,
    /** The browser fires submit on a form. True when the script let it go. */
    submit(form: object): boolean {
      let prevented = false;
      const event = {
        type: "submit",
        target: form,
        preventDefault: () => {
          prevented = true;
        },
      };
      for (const entry of listeners) if (entry.key === "submit") entry.listener(event);
      return !prevented;
    },
    pageshow(persisted: boolean) {
      for (const entry of listeners) if (entry.key === "window:pageshow") entry.listener({ persisted });
    },
  };
}

describe("the script served at /app.js, a form sent twice", () => {
  it("listens for submit on the document, in the capture phase", () => {
    const page = browser();
    const submits = page.listeners.filter((entry) => entry.key === "submit");
    expect(submits).toHaveLength(1);
    expect(submits[0]?.capture).toBe(true);
  });

  it("holds back the same POST form sent again 1 second later", () => {
    const page = browser();
    const door = new FakeForm("post");
    expect(page.submit(door)).toBe(true);
    page.clock.now += 1000;
    expect(page.submit(door)).toBe(false);
  });

  it("holds it back for the whole 10 seconds, counted from the first send", () => {
    const page = browser();
    const door = new FakeForm("post");
    expect(page.submit(door)).toBe(true);
    page.clock.now += 5000;
    expect(page.submit(door)).toBe(false);
    page.clock.now += 4999;
    expect(page.submit(door)).toBe(false);
    page.clock.now += 1;
    expect(page.submit(door)).toBe(true);
  });

  it("lets the same POST form go again 11 seconds later", () => {
    const page = browser();
    const door = new FakeForm("post");
    expect(page.submit(door)).toBe(true);
    page.clock.now += 11_000;
    expect(page.submit(door)).toBe(true);
    // And that send starts a new hold.
    page.clock.now += 1000;
    expect(page.submit(door)).toBe(false);
  });

  it("reads the method without regard to case", () => {
    const page = browser();
    const door = new FakeForm("POST");
    expect(page.submit(door)).toBe(true);
    expect(page.submit(door)).toBe(false);
  });

  it("reads the attribute when a field named method hides form.method", () => {
    const page = browser();
    const door = new FakeForm({ name: "method" }, { method: "post" });
    expect(page.submit(door)).toBe(true);
    expect(page.submit(door)).toBe(false);
  });

  it("never holds back a GET form", () => {
    const page = browser();
    const search = new FakeForm("get");
    for (let i = 0; i < 4; i++) expect(page.submit(search)).toBe(true);
  });

  it("does not let two different POST forms hold each other back", () => {
    const page = browser();
    const confirm = new FakeForm("post");
    const reject = new FakeForm("post");
    expect(page.submit(confirm)).toBe(true);
    expect(page.submit(reject)).toBe(true);
    expect(page.submit(confirm)).toBe(false);
    expect(page.submit(reject)).toBe(false);
  });

  it.each([true, false])("lets the same form go again after a pageshow (persisted: %s)", (persisted) => {
    const page = browser();
    const door = new FakeForm("post");
    const link = new FakeForm("post");
    expect(page.submit(door)).toBe(true);
    expect(page.submit(link)).toBe(true);
    page.pageshow(persisted);
    page.clock.now += 1000;
    expect(page.submit(door)).toBe(true);
    expect(page.submit(link)).toBe(true);
    expect(page.submit(door)).toBe(false);
  });

  it("lets the form go when the clock was set back, so it is never held for good", () => {
    const page = browser();
    const door = new FakeForm("post");
    expect(page.submit(door)).toBe(true);
    page.clock.now -= 60_000;
    expect(page.submit(door)).toBe(true);
  });

  it("ignores a submit event without a form", () => {
    const page = browser();
    expect(page.submit(null as unknown as object)).toBe(true);
  });

  it("keeps the buttons enabled: it never writes disabled", () => {
    expect(APP_JS).not.toMatch(/\.disabled\b|["']disabled["']/);
  });
});
