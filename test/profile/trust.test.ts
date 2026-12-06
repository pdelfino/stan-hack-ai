// The four questions of src/domain/trust.ts, on small rooms built straight in the database.
import { describe, expect, it } from "vitest";
import { CONFIRMATIONS_FOR_MET, STAMP_TTL_SECONDS } from "../../src/config";
import { getPerson, listCountingStamps } from "../../src/domain/read";
import { badgeState, confirmersOf, metBy, mutualConfirmers, stepsFromHost } from "../../src/domain/trust";
import type { EventRow, Person } from "../../src/types";
import { makeApp, type TestApp } from "../helpers/app";

/** A host (a root), an open event, and two guests checked in at the door. No stamp yet. */
async function room(): Promise<{ app: TestApp; host: Person; ana: Person; bruno: Person; event: EventRow }> {
  const app = await makeApp();
  const host = (await app.addPerson({ name: "Host", root: true })).person;
  const ana = (await app.addPerson({ name: "Ana" })).person;
  const bruno = (await app.addPerson({ name: "Bruno" })).person;
  const event = await app.addEvent(host.id);
  await app.addCheckin(event.id, ana.id);
  await app.addCheckin(event.id, bruno.id);
  return { app, host, ana, bruno, event };
}

async function fresh(app: TestApp, person: Person): Promise<Person> {
  const found = await getPerson(app.db, person.id);
  if (!found) throw new Error("person is gone");
  return found;
}

describe("confirmersOf and badgeState", () => {
  it("one confirmer (the host at the door) gives pending, 1 of 2", async () => {
    const { app, host, ana } = await room();
    const confirmers = await confirmersOf(app.db, ana.id, app.clock.now);
    expect(confirmers.map((c) => [c.id, c.how])).toEqual([[host.id, "door"]]);
    expect(await badgeState(app.db, ana, app.clock.now)).toEqual({
      state: "pending",
      have: 1,
      need: CONFIRMATIONS_FOR_MET,
    });
  });

  it("the door plus a stamp with another person gives met", async () => {
    const { app, host, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    const ids = (await confirmersOf(app.db, ana.id, app.clock.now)).map((c) => c.id).sort();
    expect(ids).toEqual([host.id, bruno.id].sort());
    expect((await badgeState(app.db, ana, app.clock.now)).state).toBe("met");
  });

  it("the door plus a stamp with that same host is one confirmer: pending, 1 of 2", async () => {
    const { app, host, ana, event } = await room();
    app.clock.now += 60;
    await app.addStamp(event.id, host.id, ana.id);
    const confirmers = await confirmersOf(app.db, ana.id, app.clock.now);
    expect(confirmers).toHaveLength(1);
    expect(confirmers[0]?.how).toBe("stamp");
    expect(await badgeState(app.db, ana, app.clock.now)).toMatchObject({ state: "pending", have: 1 });
  });

  it("atDoor stays true for the host after a newer stamp with that host, and is false for a guest", async () => {
    const { app, host, ana, bruno, event } = await room();
    const door = await confirmersOf(app.db, ana.id, app.clock.now);
    expect(door.map((c) => [c.id, c.how, c.atDoor])).toEqual([[host.id, "door", true]]);
    app.clock.now += 60;
    await app.addStamp(event.id, host.id, ana.id);
    await app.addStamp(event.id, ana.id, bruno.id);
    const after = await confirmersOf(app.db, ana.id, app.clock.now);
    expect(after).toHaveLength(2);
    expect(after.find((c) => c.id === host.id)).toMatchObject({ how: "stamp", atDoor: true });
    expect(after.find((c) => c.id === bruno.id)).toMatchObject({ how: "stamp", atDoor: false });
  });

  it("two stamps with the same person at two events count once", async () => {
    const app = await makeApp();
    const ana = (await app.addPerson({ name: "Ana" })).person;
    const bruno = (await app.addPerson({ name: "Bruno" })).person;
    // Ana hosts both events, so no other host confirms Bruno at the door.
    const first = await app.addEvent(ana.id);
    const second = await app.addEvent(ana.id);
    await app.addCheckin(first.id, bruno.id);
    await app.addCheckin(second.id, bruno.id);
    await app.addStamp(first.id, ana.id, bruno.id);
    app.clock.now += 3600;
    await app.addStamp(second.id, bruno.id, ana.id);
    const confirmers = await confirmersOf(app.db, bruno.id, app.clock.now);
    expect(confirmers.map((c) => c.id)).toEqual([ana.id]);
    expect(confirmers[0]?.event.id).toBe(second.id);
    expect(await badgeState(app.db, bruno, app.clock.now)).toMatchObject({ state: "pending", have: 1 });
  });

  it("the host of my own event does not confirm me", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ name: "Host", root: true })).person;
    await app.addEvent(host.id);
    expect(await confirmersOf(app.db, host.id, app.clock.now)).toEqual([]);
    expect(await badgeState(app.db, host, app.clock.now)).toMatchObject({ state: "pending", have: 0 });
  });

  it("a removed host confirms nobody at the door", async () => {
    const { app, host, ana } = await room();
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, host.id);
    expect(await confirmersOf(app.db, ana.id, app.clock.now)).toEqual([]);
  });

  it("an expired stamp does not count", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    app.clock.now += STAMP_TTL_SECONDS;
    expect(await badgeState(app.db, ana, app.clock.now)).toMatchObject({ state: "pending", have: 1 });
  });

  it("a stamp voided by a removed check-in does not count", async () => {
    const { app, host, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.db.run(
      "UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?",
      app.clock.now,
      event.id,
      bruno.id,
    );
    const confirmers = await confirmersOf(app.db, ana.id, app.clock.now);
    expect(confirmers.map((c) => c.id)).toEqual([host.id]);
    expect((await badgeState(app.db, ana, app.clock.now)).state).toBe("pending");
  });

  it("a pending stamp does not count", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id, { completed: false });
    expect((await badgeState(app.db, ana, app.clock.now)).state).toBe("pending");
  });

  it("a flagged person and a removed person are under review, whatever their confirmers", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.db.run(
      "INSERT INTO flags (person_id, score, reason, run_at) VALUES (?, ?, ?, ?)",
      ana.id,
      0,
      "test",
      app.clock.now,
    );
    expect((await badgeState(app.db, ana, app.clock.now)).state).toBe("review");
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, bruno.id);
    expect((await badgeState(app.db, await fresh(app, bruno), app.clock.now)).state).toBe("review");
  });
});

describe("stepsFromHost", () => {
  it("is 0 for a host, 1, 2 along stamps, and null with no path", async () => {
    const { app, host, ana, bruno, event } = await room();
    const carla = (await app.addPerson({ name: "Carla" })).person;
    const dani = (await app.addPerson({ name: "Dani" })).person;
    await app.addCheckin(event.id, carla.id);
    await app.addCheckin(event.id, dani.id);
    await app.addStamp(event.id, host.id, ana.id);
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.addStamp(event.id, carla.id, dani.id);
    const now = app.clock.now;
    expect(await stepsFromHost(app.db, host.id, now)).toBe(0);
    expect(await stepsFromHost(app.db, ana.id, now)).toBe(1);
    expect(await stepsFromHost(app.db, bruno.id, now)).toBe(2);
    // Carla is at the door of the host's event, but the door is not a step.
    expect(await stepsFromHost(app.db, carla.id, now)).toBeNull();
  });

  it("takes the shortest path", async () => {
    const { app, host, ana, bruno, event } = await room();
    await app.addStamp(event.id, host.id, ana.id);
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.addStamp(event.id, host.id, bruno.id);
    expect(await stepsFromHost(app.db, bruno.id, app.clock.now)).toBe(1);
  });

  it("follows only stamps that count", async () => {
    const { app, host, ana, event } = await room();
    await app.addStamp(event.id, host.id, ana.id);
    app.clock.now += STAMP_TTL_SECONDS;
    expect(await stepsFromHost(app.db, ana.id, app.clock.now)).toBeNull();
  });
});

describe("mutualConfirmers", () => {
  it("lists the people the viewer met who also met the person, never the two themselves", async () => {
    const { app, host, ana, bruno, event } = await room();
    const carla = (await app.addPerson({ name: "Carla" })).person;
    await app.addCheckin(event.id, carla.id);
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.addStamp(event.id, bruno.id, carla.id);
    await app.addStamp(event.id, ana.id, carla.id);
    const now = app.clock.now;
    expect((await mutualConfirmers(app.db, ana.id, carla.id, now)).map((p) => p.id)).toEqual([bruno.id]);
    // The host only met them at the door: that is not a stamp.
    expect((await mutualConfirmers(app.db, host.id, carla.id, now)).map((p) => p.id)).toEqual([]);
    expect(await mutualConfirmers(app.db, ana.id, ana.id, now)).toEqual([]);
  });
});

describe("metBy", () => {
  it("gives the same stamps as listCountingStamps, in the same order, through expiry, removals and pending stamps", async () => {
    const { app, host, ana, bruno, event } = await room();
    const people = [host, ana, bruno];
    for (const name of ["Carla", "Dani", "Edu"]) {
      const other = (await app.addPerson({ name })).person;
      await app.addCheckin(event.id, other.id);
      people.push(other);
    }
    const [, , , carla, dani, edu] = people as [Person, Person, Person, Person, Person, Person];
    await app.addStamp(event.id, ana.id, bruno.id);
    app.clock.now += 10;
    await app.addStamp(event.id, carla.id, ana.id);
    app.clock.now += 10;
    await app.addStamp(event.id, ana.id, dani.id);
    await app.addStamp(event.id, ana.id, edu.id, { completed: false });
    await app.addStamp(event.id, host.id, ana.id);
    // The same removals on the other side of a stamp, at a second event: Carla on the b side, Dani on the a side.
    // And a pending stamp given an expiry by hand, which still must not count.
    const second = await app.addEvent(host.id);
    for (const person of [ana, carla, dani, edu]) await app.addCheckin(second.id, person.id);
    await app.addStamp(second.id, ana.id, carla.id);
    await app.addStamp(second.id, dani.id, ana.id);
    const pending = await app.addStamp(second.id, edu.id, ana.id, { completed: false });
    await app.db.run("UPDATE stamps SET expires_at = ? WHERE id = ?", app.clock.now + STAMP_TTL_SECONDS, pending.id);
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", app.clock.now, dani.id);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, carla.id);
    const same = async (): Promise<void> => {
      for (const person of people) {
        const want = (await listCountingStamps(app.db, person.id, app.clock.now)).map((stamp) => stamp.id);
        const got = (await metBy(app.db, person.id, app.clock.now)).map((row) => row.stamp_id);
        expect(got).toEqual(want);
      }
    };
    await same();
    expect((await metBy(app.db, ana.id, app.clock.now)).map((row) => row.other.id)).toEqual([host.id, bruno.id]);
    app.clock.now += STAMP_TTL_SECONDS - 5;
    await same();
  });
});
