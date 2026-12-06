// The guest's event page reads the people of its stamps in one query, not one per stamp. The free plan of the
// database allows 50 queries per request, and a guest who met many people loads this page often.
import { describe, expect, it } from "vitest";
import { listMetHere, listPendingHere } from "../../src/domain/events";
import { listCountingStampsAtEvent } from "../../src/domain/read";
import { makeApp, type TestApp } from "../helpers/app";
import { countQueries } from "../stamp/helpers";

/** A host, an open event, Ana checked in, and `count` other guests: half met Ana, half wait on a pending stamp. */
async function roomWith(count: number) {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const event = await app.addEvent(host.person.id);
  const ana = await app.addPerson({ name: "Ana" });
  await app.addCheckin(event.id, ana.person.id);
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const name = `Guest ${String(i).padStart(3, "0")}`;
    const other = (await app.addPerson({ name })).person;
    await app.addCheckin(event.id, other.id);
    const completed = i % 2 === 0;
    await app.addStamp(event.id, i % 3 === 0 ? ana.person.id : other.id, i % 3 === 0 ? other.id : ana.person.id, { completed });
    names.push(name);
    app.clock.now += 1;
  }
  return { app, event, ana, names };
}

async function pageQueries(app: TestApp, eventId: string, cookie: string): Promise<{ queries: number; html: string }> {
  const { result, queries } = await countQueries(app, async () => {
    const res = await app.request(`/e/${eventId}`, { as: cookie });
    expect(res.status).toBe(200);
    return res.text();
  });
  return { queries, html: result };
}

describe("the guest's event page", () => {
  it("sends the same number of queries with 2 stamps and with 20", async () => {
    const small = await roomWith(2);
    const large = await roomWith(20);
    const few = await pageQueries(small.app, small.event.id, small.ana.cookie);
    const many = await pageQueries(large.app, large.event.id, large.ana.cookie);
    expect(many.queries).toBe(few.queries);
    // Every other person is on the page, met or waiting.
    for (const name of large.names) expect(many.html, name).toContain(name);
  });

  it("lists the people in the order of the stamps, newest first, with each stamp", async () => {
    const { app, event, ana } = await roomWith(9);
    const now = app.clock.now;
    const met = await listMetHere(app.db, event.id, ana.person.id, now);
    const counting = (await listCountingStampsAtEvent(app.db, event.id, now)).filter(
      (s) => s.a_id === ana.person.id || s.b_id === ana.person.id,
    );
    expect(met.map((m) => m.stamp)).toEqual(counting);
    expect(met.map((m) => m.other.id)).toEqual(counting.map((s) => (s.a_id === ana.person.id ? s.b_id : s.a_id)));
    expect(met.map((m) => m.other.name)).toEqual(["Guest 008", "Guest 006", "Guest 004", "Guest 002", "Guest 000"]);
    const pending = await listPendingHere(app.db, event.id, ana.person.id, now);
    expect(pending.map((m) => m.other.name)).toEqual(["Guest 007", "Guest 005", "Guest 003", "Guest 001"]);
    expect(pending.every((m) => m.stamp.completed_at === null)).toBe(true);
  });

  it("reads more than 100 people in chunks of at most 100 values, in order", async () => {
    const { app, event, ana } = await roomWith(250);
    const now = app.clock.now;
    const { result: met, queries } = await countQueries(app, () => listMetHere(app.db, event.id, ana.person.id, now));
    expect(met).toHaveLength(125);
    // One for the stamps, then two IN lists of 100 and 25.
    expect(queries).toBe(3);
    expect(met[0]?.other.name).toBe("Guest 248");
    expect(met[124]?.other.name).toBe("Guest 000");
  });
});
