// The event page of an account under review: the words of the code page, never "You are in" or a code button.
import { describe, expect, it } from "vitest";
import { UNDER_REVIEW_LINE } from "../../src/routes/checkin";
import { makeApp } from "../helpers/app";
import { rowCounts } from "./util";

/** A host, an open event, and Rita checked in to it. */
async function roomWithRita() {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const event = await app.addEvent(host.person.id);
  const rita = await app.addPerson({ name: "Rita Reis" });
  await app.addCheckin(event.id, rita.person.id);
  const putUnderReview = () =>
    app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, rita.person.id);
  return { app, host, event, rita, putUnderReview };
}

describe("GET /e/:event for an account under review", () => {
  it("says what the code page says, with no 'You are in' and no 'Show my code'", async () => {
    const { app, event, rita, putUnderReview } = await roomWithRita();
    // Before the review: in, with the button.
    const before = await (await app.request(`/e/${event.id}`, { as: rita.cookie })).text();
    expect(before).toContain("You are in.");
    expect(before).toContain(`href="/e/${event.id}/code"`);

    await putUnderReview();
    const res = await app.request(`/e/${event.id}`, { as: rita.cookie });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(UNDER_REVIEW_LINE);
    expect(html).not.toContain("You are in.");
    expect(html).not.toContain("Show my code");
    expect(html).not.toContain(`href="/e/${event.id}/code"`);

    // The same words as the code page the button led to, which refuses this account.
    const code = await app.request(`/e/${event.id}/code`, { as: rita.cookie });
    expect(code.status).toBe(403);
    expect(await code.text()).toContain(UNDER_REVIEW_LINE);
  });

  it("says the same at an event the account never checked in to, not how to check in", async () => {
    const { app, host, rita, putUnderReview } = await roomWithRita();
    const other = await app.addEvent(host.person.id, { title: "Second night" });
    await putUnderReview();
    const html = await (await app.request(`/e/${other.id}`, { as: rita.cookie })).text();
    expect(html).toContain(UNDER_REVIEW_LINE);
    expect(html).not.toContain("To check in, scan");
  });

  it("changes nothing", async () => {
    const { app, event, rita, putUnderReview } = await roomWithRita();
    await putUnderReview();
    const before = await rowCounts(app);
    await app.request(`/e/${event.id}`, { as: rita.cookie });
    expect(await rowCounts(app)).toEqual(before);
  });

  it("leaves the page of the other people in the room as it was", async () => {
    const { app, host, event, putUnderReview } = await roomWithRita();
    await putUnderReview();
    const html = await (await app.request(`/e/${event.id}`, { as: host.cookie })).text();
    expect(html).toContain("You are in.");
    expect(html).not.toContain(UNDER_REVIEW_LINE);
  });
});
