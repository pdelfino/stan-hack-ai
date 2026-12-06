// The detector on the live room: the host's fragment and the button that puts flagged accounts under review.
import { describe, expect, it } from "vitest";
import { STAMP_TTL_SECONDS } from "../../src/config";
import { MIN_ACCOUNTS_WITH_STAMPS, REASON_LOW_TRUST, REASON_NO_PATH } from "../../src/detector/rank";
import { liveGraph, liveRanking, roomFlagsStatements } from "../../src/domain/flags";
import { DETECT_BUTTON, FLAGGED_LINE, NO_HOST_STAMP_LINE, NO_PATH_HELP_LINE, tooSmallLine } from "../../src/routes/trust";
import { esc } from "../../src/ui/html";
import { makeApp, type TestApp } from "../helpers/app";
import { buildRoom, countQueries, flaggedIds, itemOf, rowCounts } from "./util";

const sorted = (ids: string[]): string[] => [...ids].sort();

async function fragment(app: TestApp, eventId: string, cookie?: string): Promise<{ status: number; html: string }> {
  const res = await app.request(`/e/${eventId}/host/trust`, { as: cookie });
  return { status: res.status, html: await res.text() };
}

function detect(app: TestApp, eventId: string, cookie?: string, form: Record<string, string> = {}): Promise<Response> {
  return app.request(`/e/${eventId}/host/detect`, { as: cookie, form });
}

describe("who may use the trust panel", () => {
  it("gives 404 to anyone but the event's approved host, on both, and writes nothing", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 12, ring: 4 });
    const attendee = await app.addPerson({ name: "Attendee" });
    await app.addCheckin(room.event.id, attendee.person.id);
    const otherHost = await app.addPerson({ name: "Other Host", root: true });
    const before = await rowCounts(app);

    for (const cookie of [undefined, attendee.cookie, otherHost.cookie]) {
      expect((await fragment(app, room.event.id, cookie)).status).toBe(404);
      expect((await detect(app, room.event.id, cookie)).status).toBe(404);
    }
    expect((await fragment(app, "no-such-event", room.host.cookie)).status).toBe(404);
    expect((await detect(app, "no-such-event", room.host.cookie)).status).toBe(404);
    expect(await rowCounts(app)).toEqual(before);
  });

  it("gives 404 to the host of the event once the operator removed them or took the approval back", async () => {
    for (const change of ["UPDATE people SET removed_at = 1 WHERE id = ?", "UPDATE people SET is_root = 0 WHERE id = ?"]) {
      const app = await makeApp();
      const room = await buildRoom(app, { honest: 12, ring: 4 });
      await app.db.run(change, room.host.person.id);
      expect((await fragment(app, room.event.id, room.host.cookie)).status).toBe(404);
      expect((await detect(app, room.event.id, room.host.cookie)).status).toBe(404);
      expect(await flaggedIds(app)).toEqual([]);
    }
  });

  it("refuses a POST from another site and writes nothing", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 12, ring: 4 });
    const res = await app.request(`/e/${room.event.id}/host/detect`, {
      as: room.host.cookie,
      form: {},
      headers: { origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(await flaggedIds(app)).toEqual([]);
  });
});

describe("the fragment", () => {
  it("names the members of a group hung by one stamp, with the detector's reason, and no honest person", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 15, ring: 5 });
    const { status, html } = await fragment(app, room.event.id, room.host.cookie);
    expect(status).toBe(200);
    for (const person of room.ring) {
      const item = itemOf(html, person.name);
      expect(item).toContain(FLAGGED_LINE);
      expect(item).toContain(esc(REASON_LOW_TRUST));
    }
    for (const person of [room.host.person, ...room.honest]) {
      const item = itemOf(html, person.name);
      expect(item).not.toBe("");
      expect(item).not.toContain(FLAGGED_LINE);
    }
    expect(itemOf(html, room.host.person.name)).toContain("Host");
    expect(itemOf(html, room.honest[0]!.name)).toContain("1 step from a host");
    expect(itemOf(html, room.ring[0]!.name)).toContain("2 steps from a host");
    expect(html).toContain(DETECT_BUTTON);
  });

  it("changes nothing in the database", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 15, ring: 5 });
    const before = await rowCounts(app);
    await fragment(app, room.event.id, room.host.cookie);
    await fragment(app, room.event.id, room.host.cookie);
    expect(await rowCounts(app)).toEqual(before);
    expect(await flaggedIds(app)).toEqual([]);
  });

  it("never calls an account of the room fake, a bot, a fraud or suspicious", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 15, ring: 5 });
    const { html } = await fragment(app, room.event.id, room.host.cookie);
    await detect(app, room.event.id, room.host.cookie);
    const after = await fragment(app, room.event.id, room.host.cookie);
    for (const text of [html, after.html]) {
      expect(text).not.toMatch(/\b(fake|bot|bots|fraud|fraudulent|suspicious|verified|certified|trusted)\b/i);
    }
  });

  it("under the minimum flags no one and says so with the number", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 3, ring: 3 });
    const live = await liveRanking(app.db, app.clock.now);
    expect(live.accountsWithStamps).toBeLessThan(MIN_ACCOUNTS_WITH_STAMPS);
    expect(live.suspects).toEqual([]);
    const { html } = await fragment(app, room.event.id, room.host.cookie);
    expect(html).toContain(esc(tooSmallLine(live.accountsWithStamps)));
    expect(html).toContain(String(live.accountsWithStamps));
    expect(html).not.toContain(FLAGGED_LINE);
    expect(html).not.toContain(DETECT_BUTTON);
    expect((await detect(app, room.event.id, room.host.cookie)).status).toBe(303);
    expect(await flaggedIds(app)).toEqual([]);
  });

  it("escapes a <script> in a name", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 12, ring: 4 });
    const { person } = await app.addPerson({ name: "<script>alert(1)</script>" });
    await app.addCheckin(room.event.id, person.id);
    const { html } = await fragment(app, room.event.id, room.host.cookie);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain(esc("<script>alert(1)</script>"));
  });

  it("lists only people with an active check-in who were not removed", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 12, ring: 4 });
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", app.clock.now, room.honest[0]!.id);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, room.honest[1]!.id);
    const { html } = await fragment(app, room.event.id, room.host.cookie);
    expect(itemOf(html, room.honest[0]!.name)).toBe("");
    expect(itemOf(html, room.honest[1]!.name)).toBe("");
    expect(itemOf(html, room.honest[2]!.name)).not.toBe("");
  });

  it("runs the same number of queries, at most 12, in a small room and a large one", async () => {
    const small = await makeApp();
    const smallRoom = await buildRoom(small, { honest: 3, ring: 0 });
    const smallCount = countQueries(small);
    expect((await fragment(small, smallRoom.event.id, smallRoom.host.cookie)).status).toBe(200);

    const large = await makeApp();
    const largeRoom = await buildRoom(large, { honest: 80, ring: 30 });
    const largeCount = countQueries(large);
    expect((await fragment(large, largeRoom.event.id, largeRoom.host.cookie)).status).toBe(200);

    expect(largeCount.count()).toBe(smallCount.count());
    expect(largeCount.count()).toBeLessThanOrEqual(12);
    expect(largeCount.maxParams()).toBeLessThanOrEqual(100);
  });
});

describe("the button", () => {
  it("puts exactly the flagged accounts under review, then hides itself", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 15, ring: 5 });
    const res = await detect(app, room.event.id, room.host.cookie);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/e/${room.event.id}/host`);
    expect(await flaggedIds(app)).toEqual(sorted(room.ring.map((p) => p.id)));
    const rows = await app.db.all<{ reason: string; run_at: number; score: number }>("SELECT reason, run_at, score FROM flags");
    for (const row of rows) {
      expect(row.reason).toBe(REASON_LOW_TRUST);
      expect(row.run_at).toBe(app.clock.now);
      expect(typeof row.score).toBe("number");
    }
    const { html } = await fragment(app, room.event.id, room.host.cookie);
    expect(html).not.toContain(DETECT_BUTTON);
    expect(itemOf(html, room.ring[0]!.name)).toContain("Under review");
    expect(itemOf(html, room.honest[0]!.name)).not.toContain("Under review");
  });

  it("writes only what the detector says, never a person named by the request", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 15, ring: 5 });
    const victim = room.honest[3]!.id;
    await detect(app, room.event.id, room.host.cookie, { person: victim, person_id: victim, id: victim });
    expect(await flaggedIds(app)).toEqual(sorted(room.ring.map((p) => p.id)));
  });

  it("empties the table once the group has stamps with honest people", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 15, ring: 5 });
    await detect(app, room.event.id, room.host.cookie);
    expect((await flaggedIds(app)).length).toBe(room.ring.length);

    for (let i = 0; i < room.ring.length; i++) {
      await app.addStamp(room.event.id, room.host.person.id, room.ring[i]!.id);
      for (const k of [5, 9]) await app.addStamp(room.event.id, room.ring[i]!.id, room.honest[(i + k) % room.honest.length]!.id);
    }
    expect((await fragment(app, room.event.id, room.host.cookie)).html).toContain(DETECT_BUTTON);
    await detect(app, room.event.id, room.host.cookie);
    expect(await flaggedIds(app)).toEqual([]);
  });

  it("never flags a host, even one whose only stamps are inside the group", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 15, ring: 5 });
    const insider = await app.addPerson({ name: "Inside Host", root: true });
    await app.addCheckin(room.event.id, insider.person.id);
    for (const person of room.ring) await app.addStamp(room.event.id, insider.person.id, person.id);
    await detect(app, room.event.id, room.host.cookie);
    const flagged = await flaggedIds(app);
    expect(flagged).not.toContain(insider.person.id);
    expect(flagged).not.toContain(room.host.person.id);
  });

  it("writes more than 100 flagged accounts in statements of at most 100 values", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 20, ring: 0 });
    // 120 accounts in pairs that stamp each other, with no chain to any host.
    const loners: string[] = [];
    for (let i = 0; i < 60; i++) {
      const a = await app.addPerson({ name: `Pair ${i} A` });
      const b = await app.addPerson({ name: `Pair ${i} B` });
      await app.addCheckin(room.event.id, a.person.id);
      await app.addCheckin(room.event.id, b.person.id);
      await app.addStamp(room.event.id, a.person.id, b.person.id);
      loners.push(a.person.id, b.person.id);
    }
    const live = await liveRanking(app.db, app.clock.now);
    expect(live.suspects.length).toBeGreaterThan(100);
    expect(live.suspects.every((s) => s.reason === REASON_NO_PATH)).toBe(true);
    const roomIds = [room.host.person.id, ...room.honest.map((p) => p.id), ...loners];
    for (const statement of roomFlagsStatements(roomIds, live.suspects, app.clock.now)) {
      expect(statement.params.length).toBeLessThanOrEqual(100);
    }

    const counter = countQueries(app);
    expect((await detect(app, room.event.id, room.host.cookie)).status).toBe(303);
    expect(counter.maxParams()).toBeLessThanOrEqual(100);
    expect(await flaggedIds(app)).toEqual(sorted(loners));
  });
});

describe("the live graph", () => {
  it("has no edge for a stamp that no longer counts, and no removed person", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Host", root: true });
    const removedHost = await app.addPerson({ name: "Gone Host", root: true });
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, removedHost.person.id);
    const event = await app.addEvent(host.person.id);
    const people = [];
    for (let i = 0; i < 6; i++) {
      const { person } = await app.addPerson({ name: `P${i}` });
      await app.addCheckin(event.id, person.id);
      people.push(person);
    }
    const [p0, p1, p2, p3, p4, p5] = people.map((p) => p.id) as [string, string, string, string, string, string];
    await app.addStamp(event.id, host.person.id, p0);
    await app.addStamp(event.id, p0, p1, { completed: false }); // pending
    // expires
    const expiring = await app.addStamp(event.id, p1, p2);
    await app.db.run("UPDATE stamps SET expires_at = ? WHERE id = ?", app.clock.now, expiring.id);
    // the host removed p3 at the door
    await app.addStamp(event.id, p2, p3);
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", app.clock.now, p3);
    // the operator removed p5
    await app.addStamp(event.id, p4, p5);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, p5);

    const graph = await liveGraph(app.db, app.clock.now);
    expect(graph.edges).toEqual([[host.person.id, p0].sort() as [string, string]]);
    expect(graph.roots).toEqual([host.person.id]);
    expect(sorted(graph.nodes)).toEqual(sorted([host.person.id, p0]));
    expect(graph.nodes).not.toContain(removedHost.person.id);

    // A counting stamp stops being an edge when it expires.
    app.clock.now += STAMP_TTL_SECONDS;
    expect((await liveGraph(app.db, app.clock.now)).edges).toEqual([]);
  });

  it("joins two stamps of the same pair at two events into one edge", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Host", root: true });
    const ana = await app.addPerson({ name: "Ana" });
    for (let i = 0; i < 2; i++) {
      const event = await app.addEvent(host.person.id);
      await app.addCheckin(event.id, ana.person.id);
      await app.addStamp(event.id, ana.person.id, host.person.id);
    }
    expect((await liveGraph(app.db, app.clock.now)).edges).toHaveLength(1);
  });
});

/** Inserts a flag row by hand, as if an earlier press had written it. */
async function setFlag(app: TestApp, personId: string): Promise<void> {
  await app.db.run("INSERT INTO flags (person_id, score, reason, run_at) VALUES (?, 0, ?, ?)", personId, REASON_LOW_TRUST, 1);
}

describe("a host decides about their own room", () => {
  it("writes and clears only rows of people checked in to the room of the press", async () => {
    const app = await makeApp();
    const a = await buildRoom(app, { honest: 15, ring: 5 });
    const b = await buildRoom(app, { honest: 15, ring: 5, ringName: "Group" });
    const aRing = a.ring.map((p) => p.id);
    const bRing = b.ring.map((p) => p.id);
    // Both groups are flagged by the detector, which ranks the whole graph.
    const suspects = (await liveRanking(app.db, app.clock.now)).suspects.map((s) => s.id);
    for (const id of [...aRing, ...bRing]) expect(suspects).toContain(id);

    // Rows set before the press: one in A the detector does not flag, one of a person only in B.
    await setFlag(app, a.honest[0]!.id);
    await setFlag(app, b.honest[0]!.id);

    expect((await detect(app, a.event.id, a.host.cookie)).status).toBe(303);
    // A's group written, A's stale row cleared; B's row still there, B's group never written by A's press.
    expect(await flaggedIds(app)).toEqual(sorted([...aRing, b.honest[0]!.id]));
    // What the detector says about room A now matches the table: no button there. Room B still differs.
    expect((await fragment(app, a.event.id, a.host.cookie)).html).not.toContain(DETECT_BUTTON);
    expect((await fragment(app, b.event.id, b.host.cookie)).html).toContain(DETECT_BUTTON);

    expect((await detect(app, b.event.id, b.host.cookie)).status).toBe(303);
    expect(await flaggedIds(app)).toEqual(sorted([...aRing, ...bRing]));
    expect((await fragment(app, b.event.id, b.host.cookie)).html).not.toContain(DETECT_BUTTON);
  });

  it("a person checked in to both rooms follows the press of either", async () => {
    const app = await makeApp();
    const a = await buildRoom(app, { honest: 15, ring: 5 });
    const b = await buildRoom(app, { honest: 15, ring: 0 });
    const shared = a.ring[0]!;
    await app.addCheckin(b.event.id, shared.id);

    // B's press puts the shared person under review, and no one of A's group who is not in B.
    await detect(app, b.event.id, b.host.cookie);
    expect(await flaggedIds(app)).toEqual([shared.id]);

    // A's press writes the rest of A's group.
    await detect(app, a.event.id, a.host.cookie);
    expect(await flaggedIds(app)).toEqual(sorted(a.ring.map((p) => p.id)));

    // The group gets stamps with honest people; B's press takes the shared person out and leaves A's rows.
    for (let i = 0; i < a.ring.length; i++) {
      await app.addStamp(a.event.id, a.host.person.id, a.ring[i]!.id);
      for (const k of [5, 9]) await app.addStamp(a.event.id, a.ring[i]!.id, a.honest[(i + k) % a.honest.length]!.id);
    }
    expect((await liveRanking(app.db, app.clock.now)).suspects.map((s) => s.id)).not.toContain(shared.id);
    await detect(app, b.event.id, b.host.cookie);
    expect(await flaggedIds(app)).toEqual(sorted(a.ring.slice(1).map((p) => p.id)));
    await detect(app, a.event.id, a.host.cookie);
    expect(await flaggedIds(app)).toEqual([]);
  });
});

describe("a guest the host removed at the door", () => {
  it("keeps a row the host's button can clear, and the button shows for it", async () => {
    const app = await makeApp();
    const a = await buildRoom(app, { honest: 15, ring: 5 });
    const b = await buildRoom(app, { honest: 15, ring: 5, ringName: "Group" });
    await setFlag(app, b.honest[0]!.id); // a row of a person who never checked in to A

    await detect(app, a.event.id, a.host.cookie);
    const gone = a.ring[0]!;
    expect(await flaggedIds(app)).toContain(gone.id);

    // The host removes the guest at the door: no longer in the list, but the stale row shows the button.
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?", app.clock.now, a.event.id, gone.id);
    expect((await liveRanking(app.db, app.clock.now)).suspects.map((s) => s.id)).not.toContain(gone.id);
    const { html } = await fragment(app, a.event.id, a.host.cookie);
    expect(itemOf(html, gone.name)).toBe("");
    expect(html).toContain(DETECT_BUTTON);

    const counter = countQueries(app);
    expect((await detect(app, a.event.id, a.host.cookie)).status).toBe(303);
    expect(counter.maxParams()).toBeLessThanOrEqual(100);
    // Gone from the table; the rest of A's group still flagged; B's hand-set row kept; B's group never written by A.
    expect(await flaggedIds(app)).toEqual(sorted([...a.ring.slice(1).map((p) => p.id), b.honest[0]!.id]));
    expect((await fragment(app, a.event.id, a.host.cookie)).html).not.toContain(DETECT_BUTTON);
  });
});

describe("a host with no stamp in the room", () => {
  async function hostWithoutStamps(app: TestApp) {
    const host = await app.addPerson({ name: "Hana Host", root: true });
    const event = await app.addEvent(host.person.id);
    const guests = [];
    for (let i = 0; i < 12; i++) {
      const { person } = await app.addPerson({ name: `Guest ${i + 1}` });
      await app.addCheckin(event.id, person.id);
      guests.push(person);
    }
    for (let i = 0; i < guests.length; i++) await app.addStamp(event.id, guests[i]!.id, guests[(i + 1) % guests.length]!.id);
    return { host, event, guests };
  }

  it("sees the notice, the list without flags and no button; the POST answers 409 and writes nothing", async () => {
    const app = await makeApp();
    const { host, event, guests } = await hostWithoutStamps(app);
    // The detector alone would flag every guest.
    expect((await liveRanking(app.db, app.clock.now)).suspects).toHaveLength(guests.length);

    const { html } = await fragment(app, event.id, host.cookie);
    expect(html).toContain(esc(NO_HOST_STAMP_LINE));
    for (const guest of guests) expect(itemOf(html, guest.name)).not.toBe("");
    expect(html).not.toContain(FLAGGED_LINE);
    expect(html).not.toContain(DETECT_BUTTON);
    expect(html).not.toContain(esc(NO_PATH_HELP_LINE));

    const before = await rowCounts(app);
    const res = await detect(app, event.id, host.cookie);
    expect(res.status).toBe(409);
    expect(await res.text()).toContain(esc(NO_HOST_STAMP_LINE));
    expect(await rowCounts(app)).toEqual(before);
    expect(await flaggedIds(app)).toEqual([]);
  });

  it("loses the notice once the host stamps with one guest", async () => {
    const app = await makeApp();
    const { host, event, guests } = await hostWithoutStamps(app);
    await app.addStamp(event.id, host.person.id, guests[0]!.id);
    const { html } = await fragment(app, event.id, host.cookie);
    expect(html).not.toContain(esc(NO_HOST_STAMP_LINE));
    expect((await detect(app, event.id, host.cookie)).status).toBe(303);
  });
});

describe("the line about accounts with no chain to a host", () => {
  it("appears when an account of the room is flagged for no chain", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 15, ring: 2, bridges: 0 });
    const { html } = await fragment(app, room.event.id, room.host.cookie);
    expect(itemOf(html, room.ring[0]!.name)).toContain(esc(REASON_NO_PATH));
    expect(itemOf(html, room.ring[0]!.name)).toContain("No chain of stamps to a host yet");
    expect(html).not.toContain("No path to a host");
    expect(html).toContain(esc(NO_PATH_HELP_LINE));
  });

  it("does not appear when no account is flagged for that reason", async () => {
    const app = await makeApp();
    const room = await buildRoom(app, { honest: 15, ring: 5 });
    const { html } = await fragment(app, room.event.id, room.host.cookie);
    expect(html).toContain(esc(REASON_LOW_TRUST));
    expect(html).not.toContain(esc(REASON_NO_PATH));
    expect(html).not.toContain(esc(NO_PATH_HELP_LINE));
  });
});
