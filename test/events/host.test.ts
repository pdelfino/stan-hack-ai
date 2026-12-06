// The host: who may open an event, the host's screen and its fragments, removing a person, closing.
import { describe, expect, it } from "vitest";
import { EVENT_DEFAULT_HOURS, EVENT_MAX_HOURS } from "../../src/config";
import { CLOSED_LINE, HOST_SELF_LINE, SCAN_LINE, WAITING_LINE } from "../../src/routes/host";
import { verifyCode } from "../../src/lib/codes";
import { CODE_MAX_AGE_SECONDS } from "../../src/config";
import { cookieFrom, makeApp, TEST_SECRET } from "../helpers/app";
import { checkinCodeFrom, checkinRow, rowCounts } from "./util";

describe("GET /host", () => {
  it("asks a visitor with no session for a name", async () => {
    const app = await makeApp();
    const res = await app.request("/host");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('action="/host"');
    expect(html).toContain('name="name"');
  });

  it("tells a person who is not a host to wait, with their slug in large type", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const html = await (await app.request("/host", { as: ana.cookie })).text();
    expect(html).toContain(WAITING_LINE);
    expect(html).toContain(`<p class="big">${ana.person.slug}</p>`);
    expect(html).not.toContain('action="/events"');
  });

  it("gives a host the form to open an event and their events, newest first", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    await app.addEvent(host.person.id, { title: "First night" });
    app.clock.now += 60;
    await app.addEvent(host.person.id, { title: "Second night" });
    const html = await (await app.request("/host", { as: host.cookie })).text();
    expect(html).toContain('action="/events"');
    expect(html.indexOf("Second night")).toBeLessThan(html.indexOf("First night"));
  });
});

describe("POST /host", () => {
  it("creates the person, sets the cookie and leads back to /host", async () => {
    const app = await makeApp();
    const res = await app.request("/host", { form: { name: "Bea", link: "instagram.com/bea" } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/host");
    expect(cookieFrom(res)).not.toBeNull();
    const row = await app.db.first<{ name: string; public_url: string; is_root: number }>(
      "SELECT name, public_url, is_root FROM people",
    );
    expect(row).toEqual({ name: "Bea", public_url: "https://instagram.com/bea", is_root: 0 });
  });

  it("refuses a link outside the allowed sites, names them, and writes nothing", async () => {
    const app = await makeApp();
    const res = await app.request("/host", { form: { name: "Bea", link: "https://evil.example/x" } });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("stan.store");
    expect((await rowCounts(app)).people).toBe(0);
  });

  it("only redirects when there is a session already", async () => {
    const app = await makeApp();
    const ana = await app.addPerson();
    const res = await app.request("/host", { as: ana.cookie, form: { name: "Other" } });
    expect(res.status).toBe(303);
    expect((await rowCounts(app)).people).toBe(1);
  });
});

describe("POST /events", () => {
  it("refuses a person who is not a host with 403 and writes nothing", async () => {
    const app = await makeApp();
    const ana = await app.addPerson();
    const before = await rowCounts(app);
    const res = await app.request("/events", { as: ana.cookie, form: { title: "Party", city: "Toronto", hours: "3" } });
    expect(res.status).toBe(403);
    expect(await rowCounts(app)).toEqual(before);
  });

  it("refuses a visitor with no session", async () => {
    const app = await makeApp();
    const res = await app.request("/events", { form: { title: "Party", city: "Toronto" } });
    expect(res.status).toBe(403);
    expect((await rowCounts(app)).events).toBe(0);
  });

  it("refuses a host the operator removed", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, host.person.id);
    const res = await app.request("/events", { as: host.cookie, form: { title: "Party", city: "Toronto" } });
    expect(res.status).toBe(403);
    expect((await rowCounts(app)).events).toBe(0);
  });

  it("lets a host open an event from now, and checks the host in to it", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const res = await app.request("/events", { as: host.cookie, form: { title: "  Pasta   night ", city: "Toronto", hours: "2" } });
    expect(res.status).toBe(303);
    const event = await app.db.first<{ id: string; title: string; opens_at: number; closes_at: number; host_id: string }>(
      "SELECT id, title, opens_at, closes_at, host_id FROM events",
    );
    expect(event).not.toBeNull();
    expect(res.headers.get("location")).toBe(`/e/${event?.id}/host`);
    expect(event?.title).toBe("Pasta night");
    expect(event?.host_id).toBe(host.person.id);
    expect(event?.opens_at).toBe(app.clock.now);
    expect(event?.closes_at).toBe(app.clock.now + 2 * 3600);
    const checkin = await checkinRow(app, event?.id ?? "", host.person.id);
    expect(checkin).toEqual({ created_at: app.clock.now, removed_at: null });
  });

  it("uses the default hours when none is given", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    await app.request("/events", { as: host.cookie, form: { title: "Party", city: "Toronto" } });
    const event = await app.db.first<{ closes_at: number }>("SELECT closes_at FROM events");
    expect(event?.closes_at).toBe(app.clock.now + EVENT_DEFAULT_HOURS * 3600);
  });

  it.each(["0", String(EVENT_MAX_HOURS + 1), "2.5", "-1", "abc"])("refuses %s hours and writes nothing", async (hours) => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const res = await app.request("/events", { as: host.cookie, form: { title: "Party", city: "Toronto", hours } });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(`from 1 to ${EVENT_MAX_HOURS}`);
    expect((await rowCounts(app)).events).toBe(0);
  });

  it("refuses an empty title or city", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    expect((await app.request("/events", { as: host.cookie, form: { title: " ", city: "Toronto" } })).status).toBe(400);
    expect((await app.request("/events", { as: host.cookie, form: { title: "Party", city: "" } })).status).toBe(400);
    expect((await rowCounts(app)).events).toBe(0);
  });
});

describe("the host's screen", () => {
  it("is shown only to the host of the event, and so are its fragments", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const otherHost = await app.addPerson({ root: true });
    const guest = await app.addPerson();
    const event = await app.addEvent(host.person.id);
    await app.addCheckin(event.id, guest.person.id);
    for (const path of ["", "/code", "/room"]) {
      const url = `/e/${event.id}/host${path}`;
      expect((await app.request(url, { as: host.cookie })).status).toBe(200);
      expect((await app.request(url, { as: otherHost.cookie })).status).toBe(403);
      expect((await app.request(url, { as: guest.cookie })).status).toBe(403);
      expect((await app.request(url)).status).toBe(403);
    }
    expect((await app.request("/e/nosuchevent/host", { as: host.cookie })).status).toBe(404);
  });

  it.each([
    ["removed by the operator", "UPDATE people SET removed_at = 1 WHERE id = ?"],
    ["no longer approved", "UPDATE people SET is_root = 0 WHERE id = ?"],
  ])("is refused, with its fragments, remove and close, to a host %s", async (_label, sql) => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id);
    const ana = await app.addPerson();
    await app.addCheckin(event.id, ana.person.id);
    await app.db.run(sql, host.person.id);
    for (const path of ["", "/code", "/room"]) {
      expect((await app.request(`/e/${event.id}/host${path}`, { as: host.cookie })).status).toBe(403);
    }
    const remove = await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person: ana.person.id } });
    expect(remove.status).toBe(403);
    expect((await checkinRow(app, event.id, ana.person.id))?.removed_at).toBeNull();
    const close = await app.request(`/e/${event.id}/host/close`, { as: host.cookie, form: {} });
    expect(close.status).toBe(403);
    const row = await app.db.first<{ closes_at: number }>("SELECT closes_at FROM events WHERE id = ?", event.id);
    expect(row?.closes_at).toBe(event.closes_at);
  });

  it("is wide, in two columns, with the three polled regions, my own code and the close button", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id, { title: "Pasta night", city: "Montreal" });
    const html = await (await app.request(`/e/${event.id}/host`, { as: host.cookie })).text();
    expect(html).toContain('<body class="wide">');
    expect(html).toContain('class="two-col"');
    expect(html).toContain("Pasta night");
    expect(html).toContain("Montreal");
    expect(html).toContain(SCAN_LINE);
    expect(html).toContain(`data-poll="/e/${event.id}/host/code" data-every="5"`);
    expect(html).toContain(`data-poll="/e/${event.id}/host/room" data-every="3"`);
    expect(html).toContain(`data-poll="/e/${event.id}/host/trust" data-every="10"`);
    expect(html).toContain(`href="/e/${event.id}/code">My own code<`);
    expect(html).toContain(`action="/e/${event.id}/host/close"`);
  });

  it("shows a check-in code that verifies as kind checkin for this event", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id);
    const html = await (await app.request(`/e/${event.id}/host/code`, { as: host.cookie })).text();
    expect(html).toContain("<svg");
    const result = await verifyCode(TEST_SECRET, checkinCodeFrom(html), {
      kind: "checkin",
      now: app.clock.now,
      maxAgeSeconds: CODE_MAX_AGE_SECONDS,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.eventId).toBe(event.id);
      expect(result.personId).toBe("");
    }
  });

  it("escapes a <script> in a name in the room", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id);
    const bad = await app.addPerson({ name: "<script>alert(1)</script> Bob" });
    await app.addCheckin(event.id, bad.person.id);
    const html = await (await app.request(`/e/${event.id}/host`, { as: host.cookie })).text();
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; Bob");
  });

  it("lists the room with a remove button for everyone but the host, and draws counting stamps only", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Hana Host", root: true });
    const event = await app.addEvent(host.person.id);
    const ana = await app.addPerson({ name: "Ana Souza" });
    const bob = await app.addPerson({ name: "Bob Lee" });
    const cy = await app.addPerson({ name: "Cy Chen" });
    for (const p of [ana, bob, cy]) await app.addCheckin(event.id, p.person.id);
    await app.addStamp(event.id, ana.person.id, bob.person.id);
    await app.addStamp(event.id, ana.person.id, cy.person.id, { completed: false });
    const html = await (await app.request(`/e/${event.id}/host/room`, { as: host.cookie })).text();
    expect(html).toContain("4 checked in");
    expect(html.match(/>Remove</g)).toHaveLength(3);
    expect(html).not.toContain(`name="person" value="${host.person.id}"`);
    expect(html.match(/class="map-edge"/g)).toHaveLength(1);
    expect(html).toContain("map-node map-root");
    expect(html).toContain(">Ana</text>");
  });
});

describe("the room piece", () => {
  /** A host and three guests who check in ten seconds apart: Ana, then Bob, then Cy. */
  async function roomOfFour() {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Hana Host", root: true });
    const event = await app.addEvent(host.person.id);
    const guests = [];
    for (const name of ["Ana Souza", "Bob Lee", "Cy Chen"]) {
      app.clock.now += 10;
      const guest = await app.addPerson({ name });
      await app.addCheckin(event.id, guest.person.id);
      guests.push(guest);
    }
    const room = async () => (await app.request(`/e/${event.id}/host/room`, { as: host.cookie })).text();
    return { app, host, event, guests, room };
  }

  /** The names of the list's rows, top to bottom. */
  function listNames(html: string): string[] {
    return [...html.matchAll(/<li class="row"><span>([^<]+?) <span/g)].map((match) => match[1] ?? "");
  }

  /** The labels of the map's dots, in the order they are drawn. */
  function mapLabels(html: string): string[] {
    return [...html.matchAll(/<text class="map-label"[^>]*>([^<]*)<\/text>/g)].map((match) => match[1] ?? "");
  }

  it("shows the heading, then the map, then the list", async () => {
    const { room } = await roomOfFour();
    const html = await room();
    const heading = html.indexOf("<h2>");
    const map = html.indexOf('<svg class="map"');
    const list = html.indexOf('<ul class="list">');
    expect(heading).toBeGreaterThanOrEqual(0);
    expect(map).toBeGreaterThan(heading);
    expect(list).toBeGreaterThan(map);
  });

  it("lists the host first, then the guests newest first", async () => {
    const { room } = await roomOfFour();
    expect(listNames(await room())).toEqual(["Hana Host", "Cy Chen", "Bob Lee", "Ana Souza"]);
  });

  it("keeps a removed guest in the list, placed by check-in time, and off the map", async () => {
    const { app, host, event, guests, room } = await roomOfFour();
    const bob = guests[1];
    if (!bob) throw new Error("no Bob");
    app.clock.now += 10;
    const res = await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person: bob.person.id } });
    expect(res.status).toBe(303);
    const html = await room();
    expect(listNames(html)).toEqual(["Hana Host", "Cy Chen", "Bob Lee", "Ana Souza"]);
    expect(html).toMatch(/<li class="row"><span>Bob Lee <span[^>]*>[^<]*<\/span><\/span><span class="muted small">Removed<\/span><\/li>/);
    expect(mapLabels(html)).toEqual(["Hana", "Ana", "Cy"]);
  });

  it("draws the map's dots in order of arrival, so a new arrival does not move the earlier ones", async () => {
    const { app, event, room } = await roomOfFour();
    expect(mapLabels(await room())).toEqual(["Hana", "Ana", "Bob", "Cy"]);
    app.clock.now += 10;
    const dee = await app.addPerson({ name: "Dee Park" });
    await app.addCheckin(event.id, dee.person.id);
    expect(mapLabels(await room())).toEqual(["Hana", "Ana", "Bob", "Cy", "Dee"]);
  });

  it("gives guests who check in in the same second the same order on every request", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Hana Host", root: true });
    const event = await app.addEvent(host.person.id);
    app.clock.now += 10;
    for (const name of ["Zoe Ray", "Ana Souza", "Max Ito"]) {
      const guest = await app.addPerson({ name });
      await app.addCheckin(event.id, guest.person.id);
    }
    const first = listNames(await (await app.request(`/e/${event.id}/host/room`, { as: host.cookie })).text());
    const second = listNames(await (await app.request(`/e/${event.id}/host/room`, { as: host.cookie })).text());
    expect(first[0]).toBe("Hana Host");
    expect(first).toHaveLength(4);
    expect(second).toEqual(first);
  });
});

describe("removing a person", () => {
  it("sets removed_at, takes them off the map and the count, and they stay removed", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id);
    const ana = await app.addPerson({ name: "Ana" });
    await app.addCheckin(event.id, ana.person.id);
    app.clock.now += 10;
    const res = await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person: ana.person.id } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/e/${event.id}/host`);
    expect((await checkinRow(app, event.id, ana.person.id))?.removed_at).toBe(app.clock.now);
    const html = await (await app.request(`/e/${event.id}/host/room`, { as: host.cookie })).text();
    expect(html).toContain("1 checked in");
    expect(html).toContain("Removed");
  });

  it("removing the same guest a second time keeps the time of the first removal", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id);
    const ana = await app.addPerson({ name: "Ana" });
    await app.addCheckin(event.id, ana.person.id);
    app.clock.now += 10;
    const first = app.clock.now;
    expect((await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person: ana.person.id } })).status).toBe(303);
    app.clock.now += 60;
    const again = await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person: ana.person.id } });
    expect(again.status).toBe(303);
    expect((await checkinRow(app, event.id, ana.person.id))?.removed_at).toBe(first);
  });

  it("does not let the host remove themselves", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id);
    const res = await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person: host.person.id } });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(HOST_SELF_LINE);
    expect((await checkinRow(app, event.id, host.person.id))?.removed_at).toBeNull();
  });

  it("is refused to anyone but the host", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id);
    const ana = await app.addPerson();
    const bob = await app.addPerson();
    await app.addCheckin(event.id, ana.person.id);
    await app.addCheckin(event.id, bob.person.id);
    const res = await app.request(`/e/${event.id}/host/remove`, { as: bob.cookie, form: { person: ana.person.id } });
    expect(res.status).toBe(403);
    expect((await checkinRow(app, event.id, ana.person.id))?.removed_at).toBeNull();
  });
});

describe("closing an event", () => {
  it("sets closes_at to now, ends the code and is refused to anyone but the host", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const guest = await app.addPerson();
    const event = await app.addEvent(host.person.id);
    expect((await app.request(`/e/${event.id}/host/close`, { as: guest.cookie, form: {} })).status).toBe(403);
    app.clock.now += 100;
    const res = await app.request(`/e/${event.id}/host/close`, { as: host.cookie, form: {} });
    expect(res.status).toBe(303);
    const row = await app.db.first<{ closes_at: number }>("SELECT closes_at FROM events WHERE id = ?", event.id);
    expect(row?.closes_at).toBe(app.clock.now);
    const code = await (await app.request(`/e/${event.id}/host/code`, { as: host.cookie })).text();
    expect(code).toContain(CLOSED_LINE);
    expect(code).not.toContain("<svg");
    app.clock.now += 100;
    await app.request(`/e/${event.id}/host/close`, { as: host.cookie, form: {} });
    const again = await app.db.first<{ closes_at: number }>("SELECT closes_at FROM events WHERE id = ?", event.id);
    expect(again?.closes_at).toBe(row?.closes_at);
  });
});
