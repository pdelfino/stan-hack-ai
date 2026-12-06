// The seconds left before a code changes, under every code that changes: the host's door code and my code.
import { describe, expect, it } from "vitest";
import { CODE_STEP_SECONDS } from "../../src/config";
import { currentStep } from "../../src/lib/codes";
import { room } from "./helpers";

/** The number in data-countdown, and the words shown with it. */
function countdownIn(html: string): { left: number; words: string } | null {
  const found = html.match(/<p class="small muted" data-countdown="(\d+)">([^<]*)<\/p>/);
  if (!found) return null;
  return { left: Number(found[1]), words: found[2] ?? "" };
}

/** Moves the clock to the start of the next step, so the next code has just appeared. */
function toStepStart(app: { clock: { now: number } }): void {
  app.clock.now = currentStep(app.clock.now) + CODE_STEP_SECONDS;
}

describe("the countdown under a code that changes", () => {
  it("the host's door code: a full step at a step start, 4 seconds less 4 seconds later", async () => {
    const { app, host, event } = await room();
    toStepStart(app);
    const atStart = await (await app.request(`/e/${event.id}/host/code`, { as: host.cookie })).text();
    expect(countdownIn(atStart)).toEqual({ left: CODE_STEP_SECONDS, words: `New code in ${CODE_STEP_SECONDS} s` });
    app.clock.now += 4;
    const later = await (await app.request(`/e/${event.id}/host/code`, { as: host.cookie })).text();
    expect(countdownIn(later)).toEqual({ left: 11, words: "New code in 11 s" });
  });

  it("the host's screen shows it from the first render, and the region polls faster than a step", async () => {
    const { app, host, event } = await room();
    toStepStart(app);
    app.clock.now += CODE_STEP_SECONDS - 1;
    const html = await (await app.request(`/e/${event.id}/host`, { as: host.cookie })).text();
    expect(countdownIn(html)).toEqual({ left: 1, words: "New code in 1 s" });
    const every = Number(html.match(new RegExp(`data-poll="/e/${event.id}/host/code" data-every="(\\d+)"`))?.[1]);
    expect(every).toBeLessThan(CODE_STEP_SECONDS);
  });

  it("my code: a full step at a step start, 4 seconds less 4 seconds later", async () => {
    const { app, ana, event } = await room();
    toStepStart(app);
    const atStart = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(countdownIn(atStart)).toEqual({ left: CODE_STEP_SECONDS, words: `New code in ${CODE_STEP_SECONDS} s` });
    app.clock.now += 4;
    const later = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(countdownIn(later)).toEqual({ left: 11, words: "New code in 11 s" });
  });

  it("my page shows it from the first render, and the region polls faster than a step", async () => {
    const { app, ana, event } = await room();
    toStepStart(app);
    app.clock.now += 7;
    const html = await (await app.request(`/e/${event.id}/code`, { as: ana.cookie })).text();
    expect(countdownIn(html)).toEqual({ left: CODE_STEP_SECONDS - 7, words: `New code in ${CODE_STEP_SECONDS - 7} s` });
    const every = Number(html.match(new RegExp(`data-poll="/e/${event.id}/code/live" data-every="(\\d+)"`))?.[1]);
    expect(every).toBeLessThan(CODE_STEP_SECONDS);
  });
});
