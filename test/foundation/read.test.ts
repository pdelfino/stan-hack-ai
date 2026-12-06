import { describe, expect, it } from "vitest";
import { STAMP_TTL_SECONDS } from "../../src/config";
import {
  getActiveCheckin,
  getCountingStamp,
  getEvent,
  getPerson,
  getPersonBySlug,
  isEventOpen,
  listAllCountingStamps,
  listCountingStamps,
  listCountingStampsAtEvent,
  pairKey,
} from "../../src/domain/read";
import type { EventRow, Person } from "../../src/types";
import { makeApp, type TestApp } from "../helpers/app";

/** A host, an open event, and two guests who are checked in. No stamp yet. */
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

function ids(stamps: Array<{ id: string }>): string[] {
  return stamps.map((stamp) => stamp.id);
}

describe("listCountingStamps", () => {
  it("counts a completed stamp, for the one who showed the code and for the one who scanned it", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await app.addStamp(event.id, ana.id, bruno.id);
    expect(await listCountingStamps(app.db, ana.id, app.clock.now)).toEqual([stamp]);
    expect(await listCountingStamps(app.db, bruno.id, app.clock.now)).toEqual([stamp]);
  });

  it("gives nothing to a person who is not part of the stamp", async () => {
    const { app, host, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    expect(await listCountingStamps(app.db, host.id, app.clock.now)).toEqual([]);
  });

  it("leaves out a pending stamp", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id, { completed: false });
    expect(await listCountingStamps(app.db, ana.id, app.clock.now)).toEqual([]);
    expect(await listCountingStamps(app.db, bruno.id, app.clock.now)).toEqual([]);
  });

  it("leaves out a stamp only one of the two has confirmed", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await app.addStamp(event.id, ana.id, bruno.id, { completed: false });
    await app.db.run("UPDATE stamps SET a_ok_at = ? WHERE id = ?", app.clock.now, stamp.id);
    expect(await listCountingStamps(app.db, ana.id, app.clock.now)).toEqual([]);
  });

  it("leaves out a stamp that has an expiry but was never completed", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await app.addStamp(event.id, ana.id, bruno.id, { completed: false });
    await app.db.run("UPDATE stamps SET a_ok_at = ?, expires_at = ? WHERE id = ?", app.clock.now, app.clock.now + STAMP_TTL_SECONDS, stamp.id);
    expect(await listCountingStamps(app.db, ana.id, app.clock.now)).toEqual([]);
    expect(await listCountingStamps(app.db, bruno.id, app.clock.now)).toEqual([]);
  });

  it("counts a stamp until the second before it expires", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await app.addStamp(event.id, ana.id, bruno.id);
    expect(stamp.expires_at).toBe(app.clock.now + STAMP_TTL_SECONDS);
    expect(ids(await listCountingStamps(app.db, ana.id, app.clock.now + STAMP_TTL_SECONDS - 1))).toEqual([stamp.id]);
  });

  it("leaves out an expired stamp, from the second it expires", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    expect(await listCountingStamps(app.db, ana.id, app.clock.now + STAMP_TTL_SECONDS)).toEqual([]);
    expect(await listCountingStamps(app.db, bruno.id, app.clock.now + STAMP_TTL_SECONDS + 1)).toEqual([]);
  });

  it("leaves out a stamp when the host removed the check-in of the person asked about", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?", app.clock.now, event.id, ana.id);
    expect(await listCountingStamps(app.db, ana.id, app.clock.now)).toEqual([]);
  });

  it("leaves out a stamp when the host removed the check-in of the other person", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?", app.clock.now, event.id, bruno.id);
    expect(await listCountingStamps(app.db, ana.id, app.clock.now)).toEqual([]);
    expect(await listCountingStamps(app.db, bruno.id, app.clock.now)).toEqual([]);
  });

  it("leaves out a stamp when one of the two never checked in at that event", async () => {
    const { app, host, ana, event } = await room();
    const carla = (await app.addPerson({ name: "Carla" })).person;
    await app.addStamp(event.id, ana.id, carla.id);
    await app.addStamp(event.id, carla.id, host.id);
    expect(await listCountingStamps(app.db, ana.id, app.clock.now)).toEqual([]);
    expect(await listCountingStamps(app.db, carla.id, app.clock.now)).toEqual([]);
    expect(await listCountingStamps(app.db, host.id, app.clock.now)).toEqual([]);
  });

  it("a check-in removed at one event does not void a stamp made at another", async () => {
    const { app, host, ana, bruno, event } = await room();
    const second = await app.addEvent(host.id, { title: "Second event" });
    await app.addCheckin(second.id, ana.id);
    await app.addCheckin(second.id, bruno.id);
    const first = await app.addStamp(event.id, ana.id, bruno.id);
    const other = await app.addStamp(second.id, bruno.id, ana.id);
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?", app.clock.now, second.id, ana.id);
    expect(ids(await listCountingStamps(app.db, ana.id, app.clock.now))).toEqual([first.id]);
    expect(ids(await listCountingStamps(app.db, bruno.id, app.clock.now))).not.toContain(other.id);
  });

  it("leaves out a stamp with a removed person, whichever of the two it is", async () => {
    for (const removed of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      await app.addStamp(event.id, ana.id, bruno.id);
      const gone = removed === "ana" ? ana : bruno;
      await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, gone.id);
      expect(await listCountingStamps(app.db, ana.id, app.clock.now), removed).toEqual([]);
      expect(await listCountingStamps(app.db, bruno.id, app.clock.now), removed).toEqual([]);
    }
  });

  it("gives the newest first", async () => {
    const { app, host, ana, bruno, event } = await room();
    const oldest = await app.addStamp(event.id, ana.id, bruno.id);
    app.clock.now += 60;
    const newest = await app.addStamp(event.id, host.id, ana.id);
    expect(ids(await listCountingStamps(app.db, ana.id, app.clock.now))).toEqual([newest.id, oldest.id]);
  });

  it("returns whole stamp rows", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    const [stamp] = await listCountingStamps(app.db, ana.id, app.clock.now);
    expect(stamp).toEqual({
      id: expect.stringMatching(/^[a-z2-7]{12}$/),
      event_id: event.id,
      a_id: ana.id,
      b_id: bruno.id,
      pair_key: pairKey(event.id, ana.id, bruno.id),
      created_at: app.clock.now,
      a_ok_at: app.clock.now,
      b_ok_at: app.clock.now,
      completed_at: app.clock.now,
      expires_at: app.clock.now + STAMP_TTL_SECONDS,
    });
  });
});

describe("the other lists of counting stamps follow the same rule", () => {
  it("listAllCountingStamps gives every counting stamp and no other", async () => {
    const { app, host, ana, bruno, event } = await room();
    const counting = await app.addStamp(event.id, ana.id, bruno.id);
    await app.addStamp(event.id, host.id, ana.id, { completed: false });
    const carla = (await app.addPerson({ name: "Carla" })).person;
    await app.addStamp(event.id, host.id, carla.id);
    expect(ids(await listAllCountingStamps(app.db, app.clock.now))).toEqual([counting.id]);
    expect(await listAllCountingStamps(app.db, app.clock.now + STAMP_TTL_SECONDS)).toEqual([]);
  });

  it("listCountingStampsAtEvent keeps to one event", async () => {
    const { app, host, ana, bruno, event } = await room();
    const second = await app.addEvent(host.id);
    await app.addCheckin(second.id, ana.id);
    const here = await app.addStamp(event.id, ana.id, bruno.id);
    const there = await app.addStamp(second.id, host.id, ana.id);
    expect(ids(await listCountingStampsAtEvent(app.db, event.id, app.clock.now))).toEqual([here.id]);
    expect(ids(await listCountingStampsAtEvent(app.db, second.id, app.clock.now))).toEqual([there.id]);
  });

  it("getCountingStamp gives a stamp while it counts and null once it does not", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await app.addStamp(event.id, ana.id, bruno.id);
    expect(await getCountingStamp(app.db, stamp.id, app.clock.now)).toEqual(stamp);
    expect(await getCountingStamp(app.db, "nosuchstamp2", app.clock.now)).toBeNull();
    expect(await getCountingStamp(app.db, stamp.id, app.clock.now + STAMP_TTL_SECONDS)).toBeNull();
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?", app.clock.now, event.id, bruno.id);
    expect(await getCountingStamp(app.db, stamp.id, app.clock.now)).toBeNull();
  });
});

describe("isEventOpen", () => {
  const event: EventRow = { id: "e", host_id: "h", title: "t", city: "c", opens_at: 1000, closes_at: 2000, created_at: 900 };

  it("is open from the second it opens", () => {
    expect(isEventOpen(event, 999)).toBe(false);
    expect(isEventOpen(event, 1000)).toBe(true);
  });

  it("is closed from the second it closes", () => {
    expect(isEventOpen(event, 1999)).toBe(true);
    expect(isEventOpen(event, 2000)).toBe(false);
    expect(isEventOpen(event, 2001)).toBe(false);
  });
});

describe("getActiveCheckin", () => {
  it("gives the check-in of a person who is in", async () => {
    const { app, ana, event } = await room();
    expect(await getActiveCheckin(app.db, event.id, ana.id)).toEqual({
      event_id: event.id,
      person_id: ana.id,
      created_at: app.clock.now,
      removed_at: null,
    });
  });

  it("gives null once the host removed it", async () => {
    const { app, ana, event } = await room();
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?", app.clock.now, event.id, ana.id);
    expect(await getActiveCheckin(app.db, event.id, ana.id)).toBeNull();
  });

  it("gives null for a person who never checked in, and for another event", async () => {
    const { app, host, ana, event } = await room();
    const carla = (await app.addPerson({ name: "Carla" })).person;
    const second = await app.addEvent(host.id);
    expect(await getActiveCheckin(app.db, event.id, carla.id)).toBeNull();
    expect(await getActiveCheckin(app.db, second.id, ana.id)).toBeNull();
  });
});

describe("getPerson, getPersonBySlug and getEvent", () => {
  it("find a person by id and by slug, without key_hash", async () => {
    const app = await makeApp();
    const { person } = await app.addPerson({ name: "Ana Souza", publicUrl: "https://stan.store/ana" });
    const byId = await getPerson(app.db, person.id);
    const bySlug = await getPersonBySlug(app.db, person.slug);
    expect(byId).toEqual(person);
    expect(bySlug).toEqual(person);
    expect(byId).not.toHaveProperty("key_hash");
    expect(bySlug).not.toHaveProperty("key_hash");
  });

  it("give null for an unknown id or slug", async () => {
    const app = await makeApp();
    const { person } = await app.addPerson({ name: "Ana" });
    expect(await getPerson(app.db, "nosuchperson")).toBeNull();
    expect(await getPersonBySlug(app.db, "nobody-aaaa")).toBeNull();
    // An id is not a slug and a slug is not an id.
    expect(await getPerson(app.db, person.slug)).toBeNull();
    expect(await getPersonBySlug(app.db, person.id)).toBeNull();
  });

  it("find an event by id", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ root: true })).person;
    const event = await app.addEvent(host.id, { title: "HackAI", city: "Toronto" });
    expect(await getEvent(app.db, event.id)).toEqual(event);
    expect(await getEvent(app.db, "nosuchevent2")).toBeNull();
  });
});

describe("pairKey", () => {
  it("is the event, then the smaller id, then the larger", () => {
    expect(pairKey("ev", "aaa", "bbb")).toBe("ev:aaa:bbb");
    expect(pairKey("ev", "bbb", "aaa")).toBe("ev:aaa:bbb");
  });

  it("differs for another event", () => {
    expect(pairKey("ev", "aaa", "bbb")).not.toBe(pairKey("ev2", "aaa", "bbb"));
  });
});
