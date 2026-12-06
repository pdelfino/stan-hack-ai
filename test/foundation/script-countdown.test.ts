// The one script, its third part: "New code in N s" under a code, counted down each second in the browser.
// Run in a stand-in for the browser with a clock and a timer the test moves by hand.
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { APP_JS } from "../../src/ui/assets";

class FakeLine {
  textContent: string;
  innerHTML: string;
  thomasCountdownAt?: number;
  constructor(
    private attributes: Record<string, string>,
    text: string,
  ) {
    this.textContent = text;
    this.innerHTML = text;
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
}

function browser() {
  const clock = { now: 1_765_000_000_000 };
  const lines: FakeLine[] = [];
  const timers: Array<() => void> = [];
  const document = {
    hidden: false,
    body: {},
    documentElement: {},
    activeElement: null,
    querySelectorAll: (selector: string) => (selector === "[data-countdown]" ? lines.slice() : []),
    createElement: () => ({ innerHTML: "" }),
    addEventListener: () => undefined,
  };
  const context = vm.createContext({
    document,
    window: { addEventListener: () => undefined },
    Date: { now: () => clock.now },
    fetch: () => Promise.reject(new Error("no network in a test")),
    setInterval: () => 0,
    clearInterval: () => undefined,
    setTimeout: (run: () => void, ms: number) => {
      if (ms === 1000) timers.push(run);
      return 0;
    },
    clearTimeout: () => undefined,
  });
  return {
    clock,
    lines,
    timers,
    start: () => vm.runInContext(APP_JS, context),
    /** One second goes by and the ticker runs once. */
    second() {
      clock.now += 1000;
      const run = timers.shift();
      if (run) run();
    },
  };
}

describe("the script served at /app.js, the countdown under a code", () => {
  it("counts down each second from the server's number, with textContent only", () => {
    const page = browser();
    const line = new FakeLine({ "data-countdown": "12" }, "New code in 12 s");
    page.lines.push(line);
    page.start();
    expect(page.timers).toHaveLength(1);
    page.second();
    expect(line.textContent).toBe("New code in 11 s");
    page.second();
    page.second();
    expect(line.textContent).toBe("New code in 9 s");
    // Never written as HTML.
    expect(line.innerHTML).toBe("New code in 12 s");
    expect(page.timers).toHaveLength(1);
  });

  it("stops at 0 and never goes below", () => {
    const page = browser();
    const line = new FakeLine({ "data-countdown": "2" }, "New code in 2 s");
    page.lines.push(line);
    page.start();
    for (let i = 0; i < 5; i++) page.second();
    expect(line.textContent).toBe("New code in 0 s");
  });

  it("a new line from the poller starts again from its own number", () => {
    const page = browser();
    const first = new FakeLine({ "data-countdown": "3" }, "New code in 3 s");
    page.lines.push(first);
    page.start();
    page.second();
    page.second();
    expect(first.textContent).toBe("New code in 1 s");
    // The poller put in a new fragment: the old line is gone, a new one is there.
    page.lines.splice(0, 1, new FakeLine({ "data-countdown": "15" }, "New code in 15 s"));
    page.second();
    page.second();
    expect(page.lines[0]?.textContent).toBe("New code in 14 s");
  });

  it("a clock set back counts as no time gone", () => {
    const page = browser();
    const line = new FakeLine({ "data-countdown": "10" }, "New code in 10 s");
    page.lines.push(line);
    page.start();
    page.clock.now -= 60_000;
    page.second();
    expect(line.textContent).toBe("New code in 10 s");
  });

  it("leaves a line alone when its number is not a number", () => {
    const page = browser();
    const line = new FakeLine({ "data-countdown": "soon" }, "New code soon");
    page.lines.push(line);
    page.start();
    page.second();
    expect(line.textContent).toBe("New code soon");
  });
});
