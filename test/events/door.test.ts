// The door: scanning the host's code, the check-in form, and the attendee's page.
import { describe, expect, it } from "vitest";
import { CODE_MAX_AGE_SECONDS, TICKET_MAX_AGE_SECONDS } from "../../src/config";
import { signCode, verifyCode } from "../../src/lib/codes";
import {
  CLOSED_EVENT_LINE,
  DOOR_COOKIE,
  HOW_TO_CHECK_IN,
  NOT_OPEN_LINE,
  OLD_CODE_LINE,
  OLD_TICKET_LINE,
  REMOVED_LINE,
  STALE_PAGE_LINE,
} from "../../src/routes/checkin";
import { esc } from "../../src/ui/html";
import { cookieFrom, makeApp, TEST_SECRET } from "../helpers/app";
import { browser, checkinRow, hostWithEvent, rowCounts, ticketFrom } from "./util";

describe("GET /c/:code", () => {
  it("writes nothing and gives a form that carries a checkin_ticket for the event", async () => {
    const app = await makeApp();
    const { event, code } = await hostWithEvent(app);
    const before = await rowCounts(app);
    const res = await app.request(`/c/${code}`);
    expect(res.status).toBe(200);
    expect(await rowCounts(app)).toEqual(before);
    // No session is made by a scan: the only cookie is the door's nonce.
    expect(cookieFrom(res)).toBeNull();
    const html = await res.text();
    expect(html).toContain('name="name"');
    const ticket = await verifyCode(TEST_SECRET, ticketFrom(html), {
      kind: "checkin_ticket",
      now: app.clock.now,
      maxAgeSeconds: TICKET_MAX_AGE_SECONDS,
    });
    expect(ticket.ok).toBe(true);
    if (ticket.ok) {
      expect(ticket.eventId).toBe(event.id);
      expect(ticket.personId).toMatch(/^[a-z2-7]{12}$/);
      expect(ticket.iat).toBe(app.clock.now);
    }
  });

  it("gives a person with a session one button with their name, and still writes nothing", async () => {
    const app = await makeApp();
    const { code } = await hostWithEvent(app);
    const ana = await app.addPerson({ name: "Ana" });
    const before = await rowCounts(app);
    const html = await (await app.request(`/c/${code}`, { as: ana.cookie })).text();
    expect(html).toContain("Check in as Ana");
    expect(html).not.toContain('name="name"');
    expect(await rowCounts(app)).toEqual(before);
  });

  it(`refuses a code ${CODE_MAX_AGE_SECONDS + 1} seconds old`, async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id);
    const code = await signCode(TEST_SECRET, { kind: "checkin", eventId: event.id, personId: "", iat: app.clock.now });
    app.clock.now += CODE_MAX_AGE_SECONDS + 1;
    const res = await app.request(`/c/${code}`);
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain(esc(OLD_CODE_LINE));
    expect(html).not.toContain('name="ticket"');
  });

  it("refuses a code of kind stamp, and a code with one changed character", async () => {
    const app = await makeApp();
    const { host, event, code } = await hostWithEvent(app);
    const stampCode = await signCode(TEST_SECRET, {
      kind: "stamp",
      eventId: event.id,
      personId: host.person.id,
      iat: app.clock.now,
    });
    for (const bad of [stampCode, `${code.slice(0, -1)}${code.endsWith("A") ? "B" : "A"}`]) {
      const res = await app.request(`/c/${bad}`);
      expect(res.status).toBe(400);
      expect(await res.text()).not.toContain('name="ticket"');
    }
  });

  it("refuses a fresh code for a closed event", async () => {
    const app = await makeApp();
    const { host, event, code } = await hostWithEvent(app);
    await app.request(`/e/${event.id}/host/close`, { as: host.cookie, form: {} });
    const res = await app.request(`/c/${code}`);
    expect(res.status).toBe(409);
    const html = await res.text();
    expect(html).toContain(CLOSED_EVENT_LINE);
    expect(html).not.toContain('name="ticket"');
  });

  it("says an event that has not opened yet has not opened, not that it is closed", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id, { opensAt: app.clock.now + 3600 });
    const code = await signCode(TEST_SECRET, { kind: "checkin", eventId: event.id, personId: "", iat: app.clock.now });
    const res = await app.request(`/c/${code}`);
    expect(res.status).toBe(409);
    const html = await res.text();
    expect(html).toContain(NOT_OPEN_LINE);
    expect(html).not.toContain(CLOSED_EVENT_LINE);
    expect(html).not.toContain('name="ticket"');
  });

  it("tells a person the host removed that they were removed, with no ticket", async () => {
    const app = await makeApp();
    const { event, code } = await hostWithEvent(app);
    const ana = await app.addPerson();
    await app.addCheckin(event.id, ana.person.id);
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", app.clock.now, ana.person.id);
    const res = await app.request(`/c/${code}`, { as: ana.cookie });
    expect(res.status).toBe(403);
    const html = await res.text();
    expect(html).toContain(REMOVED_LINE);
    expect(html).not.toContain('name="ticket"');
  });
});

describe("POST /c", () => {
  it("with a good ticket creates the person, sets the cookie and writes one check-in", async () => {
    const app = await makeApp();
    const { event, code } = await hostWithEvent(app);
    const phone = browser(app);
    const ticket = await phone.scan(code);
    const res = await phone.post("/c", { ticket, name: "Ana Souza", link: "stan.store/ana" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/e/${event.id}`);
    const cookie = cookieFrom(res);
    expect(cookie).not.toBeNull();
    const person = await app.db.first<{ id: string; public_url: string }>(
      "SELECT id, public_url FROM people WHERE name = 'Ana Souza'",
    );
    expect(person?.public_url).toBe("https://stan.store/ana");
    expect(await checkinRow(app, event.id, person?.id ?? "")).toEqual({ created_at: app.clock.now, removed_at: null });
    const page = await (await app.request(`/e/${event.id}`, { as: cookie ?? "" })).text();
    expect(page).toContain("You are in.");
  });

  it("twice (two scans) gives one row", async () => {
    const app = await makeApp();
    const { event, code } = await hostWithEvent(app);
    const ana = await app.addPerson();
    const phone = browser(app, ana.cookie);
    expect((await phone.post("/c", { ticket: await phone.scan(code) })).status).toBe(303);
    const first = await checkinRow(app, event.id, ana.person.id);
    app.clock.now += 20;
    expect((await phone.post("/c", { ticket: await phone.scan(code) })).status).toBe(303);
    const rows = await app.db.all("SELECT * FROM checkins WHERE person_id = ?", ana.person.id);
    expect(rows).toHaveLength(1);
    expect(await checkinRow(app, event.id, ana.person.id)).toEqual(first);
  });

  it("leaves the number of people unchanged for a person with an account", async () => {
    const app = await makeApp();
    const { event, code } = await hostWithEvent(app);
    const ana = await app.addPerson();
    const phone = browser(app, ana.cookie);
    const before = (await rowCounts(app)).people;
    const res = await phone.post("/c", { ticket: await phone.scan(code), name: "Someone else" });
    expect(res.status).toBe(303);
    expect(cookieFrom(res)).toBeNull();
    expect((await rowCounts(app)).people).toBe(before);
    expect((await checkinRow(app, event.id, ana.person.id))?.removed_at).toBeNull();
  });

  it(`refuses a ticket older than ${TICKET_MAX_AGE_SECONDS} seconds`, async () => {
    const app = await makeApp();
    const { code } = await hostWithEvent(app);
    const phone = browser(app);
    const ticket = await phone.scan(code);
    app.clock.now += TICKET_MAX_AGE_SECONDS + 1;
    const before = await rowCounts(app);
    const res = await phone.post("/c", { ticket, name: "Ana" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain(esc(OLD_TICKET_LINE));
    expect(await rowCounts(app)).toEqual(before);
  });

  it("refuses a ticket of kind stamp_ticket and a check-in code used as a ticket", async () => {
    const app = await makeApp();
    const { event, code } = await hostWithEvent(app);
    const phone = browser(app);
    await phone.scan(code);
    // Signed with the browser's own nonce, so only the kind is wrong.
    const stampTicket = await signCode(TEST_SECRET, {
      kind: "stamp_ticket",
      eventId: event.id,
      personId: phone.jar.get(DOOR_COOKIE) ?? "",
      iat: app.clock.now,
    });
    const before = await rowCounts(app);
    for (const ticket of [stampTicket, code]) {
      expect((await phone.post("/c", { ticket, name: "Ana" })).status).toBe(400);
    }
    expect(await rowCounts(app)).toEqual(before);
  });

  it("refuses a good ticket once the event has closed", async () => {
    const app = await makeApp();
    const { host, event, code } = await hostWithEvent(app);
    const phone = browser(app);
    const ticket = await phone.scan(code);
    await app.request(`/e/${event.id}/host/close`, { as: host.cookie, form: {} });
    const before = await rowCounts(app);
    const res = await phone.post("/c", { ticket, name: "Ana" });
    expect(res.status).toBe(409);
    expect(await rowCounts(app)).toEqual(before);
  });

  it("shows the form again with one sentence for a bad name, and writes nothing", async () => {
    const app = await makeApp();
    const { code } = await hostWithEvent(app);
    const phone = browser(app);
    const ticket = await phone.scan(code);
    const before = await rowCounts(app);
    const res = await phone.post("/c", { ticket, name: "   " });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('class="error"');
    expect(ticketFrom(html)).toBe(ticket);
    expect(await rowCounts(app)).toEqual(before);
    // The same browser can fix the name and send the form again.
    expect((await phone.post("/c", { ticket, name: "Ana" })).status).toBe(303);
  });

  it("shows the form again and names the sites for a link outside them, and writes nothing", async () => {
    const app = await makeApp();
    const { code } = await hostWithEvent(app);
    const phone = browser(app);
    const ticket = await phone.scan(code);
    const before = await rowCounts(app);
    const res = await phone.post("/c", { ticket, name: "Ana", link: "https://instagram.com.evil.io/ana" });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("instagram.com, tiktok.com");
    expect(html).toContain('value="Ana"');
    expect(await rowCounts(app)).toEqual(before);
  });

  it("keeps a person the host removed removed, after they scan and send the form again", async () => {
    const app = await makeApp();
    const { host, event, code } = await hostWithEvent(app);
    const ana = await app.addPerson();
    const phone = browser(app, ana.cookie);
    await phone.post("/c", { ticket: await phone.scan(code) });
    // A second scan before the removal: a ticket the removal must beat.
    const ticket = await phone.scan(code);
    await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person: ana.person.id } });
    const removedAt = (await checkinRow(app, event.id, ana.person.id))?.removed_at;
    expect(removedAt).not.toBeNull();

    app.clock.now += 5;
    const res = await phone.post("/c", { ticket });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain(REMOVED_LINE);
    expect((await checkinRow(app, event.id, ana.person.id))?.removed_at).toBe(removedAt);
    const page = await (await app.request(`/e/${event.id}`, { as: ana.cookie })).text();
    expect(page).toContain(REMOVED_LINE);
    expect(page).not.toContain("You are in.");
  });
});

describe("the door cookie: one scan, one browser, one check-in", () => {
  it("is set by a good scan with its attributes, and the scan writes nothing to the database", async () => {
    const app = await makeApp();
    const { code } = await hostWithEvent(app);
    const before = await rowCounts(app);
    const res = await app.request(`/c/${code}`);
    expect(await rowCounts(app)).toEqual(before);
    const lines = res.headers.getSetCookie();
    expect(lines).toHaveLength(1);
    const line = lines[0] ?? "";
    const nonce = line.split(";")[0]?.split("=")[1] ?? "";
    expect(line.startsWith(`${DOOR_COOKIE}=`)).toBe(true);
    expect(nonce).toMatch(/^[a-z2-7]{12}$/);
    const attributes = line.split(";").map((part) => part.trim());
    for (const attribute of ["HttpOnly", "SameSite=Lax", "Path=/c", `Max-Age=${TICKET_MAX_AGE_SECONDS}`, "Secure"]) {
      expect(attributes).toContain(attribute);
    }
    const ticket = await verifyCode(TEST_SECRET, ticketFrom(await res.text()), {
      kind: "checkin_ticket",
      now: app.clock.now,
      maxAgeSeconds: TICKET_MAX_AGE_SECONDS,
    });
    expect(ticket.ok && ticket.personId).toBe(nonce);
  });

  it("is not set by a refused scan", async () => {
    const app = await makeApp();
    await hostWithEvent(app);
    const res = await app.request("/c/c.1.abc.-.AAAAAAAAAAAAAAAAAAAAAA");
    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie()).toHaveLength(0);
  });

  it("refuses the ticket from a second browser, with no cookie or another nonce, and writes nothing", async () => {
    const app = await makeApp();
    const { code } = await hostWithEvent(app);
    const first = browser(app);
    const ticket = await first.scan(code);
    const second = browser(app);
    await second.scan(code);
    const before = await rowCounts(app);
    for (const res of [
      await app.request("/c", { form: { ticket, name: "Eve" } }),
      await second.post("/c", { ticket, name: "Eve" }),
    ]) {
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(esc(STALE_PAGE_LINE));
    }
    expect(await rowCounts(app)).toEqual(before);
    expect((await first.post("/c", { ticket, name: "Ana" })).status).toBe(303);
    expect((await rowCounts(app)).people).toBe(before.people + 1);
  });

  it("refuses the ticket of one account posted from another account's browser", async () => {
    const app = await makeApp();
    const { event, code } = await hostWithEvent(app);
    const ana = await app.addPerson();
    const bob = await app.addPerson();
    const ticket = await browser(app, ana.cookie).scan(code);
    const res = await browser(app, bob.cookie).post("/c", { ticket });
    expect(res.status).toBe(400);
    expect(await checkinRow(app, event.id, bob.person.id)).toBeNull();
  });

  it("is cleared after a check-in, so the same ticket sent again is refused", async () => {
    const app = await makeApp();
    const { code } = await hostWithEvent(app);
    const phone = browser(app);
    const ticket = await phone.scan(code);
    const res = await phone.post("/c", { ticket, name: "Ana" });
    expect(res.status).toBe(303);
    const cleared = res.headers.getSetCookie().find((line) => line.startsWith(`${DOOR_COOKIE}=;`));
    expect(cleared).toBeDefined();
    expect(cleared).toContain("Max-Age=0");
    expect(cleared).toContain("Path=/c");
    expect(phone.jar.has(DOOR_COOKIE)).toBe(false);
    const before = await rowCounts(app);
    const again = await phone.post("/c", { ticket, name: "Ana two" });
    expect(again.status).toBe(400);
    expect(await rowCounts(app)).toEqual(before);
  });

  it("makes the first ticket useless after a second scan in the same browser", async () => {
    const app = await makeApp();
    const { code } = await hostWithEvent(app);
    const phone = browser(app);
    const firstTicket = await phone.scan(code);
    app.clock.now += 1;
    const secondTicket = await phone.scan(code);
    const before = await rowCounts(app);
    expect((await phone.post("/c", { ticket: firstTicket, name: "Ana" })).status).toBe(400);
    expect(await rowCounts(app)).toEqual(before);
    expect((await phone.post("/c", { ticket: secondTicket, name: "Ana" })).status).toBe(303);
  });
});

describe("GET /e/:event", () => {
  it("tells a visitor how to check in", async () => {
    const app = await makeApp();
    const { event } = await hostWithEvent(app);
    const html = await (await app.request(`/e/${event.id}`)).text();
    expect(html).toContain(esc(HOW_TO_CHECK_IN));
    expect(html).not.toContain("You are in.");
    expect((await app.request("/e/nosuchevent")).status).toBe(404);
  });

  it("shows a person who is in their code button, the people they met here and their pending stamps", async () => {
    const app = await makeApp();
    const { event } = await hostWithEvent(app);
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const cy = await app.addPerson({ name: "Cy" });
    const dee = await app.addPerson({ name: "Dee" });
    for (const p of [ana, bob, cy, dee]) await app.addCheckin(event.id, p.person.id);
    await app.addStamp(event.id, ana.person.id, bob.person.id);
    const pending = await app.addStamp(event.id, cy.person.id, ana.person.id, { completed: false });
    await app.addStamp(event.id, cy.person.id, dee.person.id);

    const html = await (await app.request(`/e/${event.id}`, { as: ana.cookie })).text();
    expect(html).toContain("You are in.");
    expect(html).toContain(`href="/e/${event.id}/code">Show my code<`);
    expect(html).toContain(`<a href="/p/${bob.person.slug}">Bob</a>`);
    expect(html).toContain(`href="/stamps/${pending.id}"`);
    expect(html).not.toContain("Dee");
  });

  it("does not list a stamp voided by a removed check-in", async () => {
    const app = await makeApp();
    const { host, event } = await hostWithEvent(app);
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    for (const p of [ana, bob]) await app.addCheckin(event.id, p.person.id);
    await app.addStamp(event.id, ana.person.id, bob.person.id);
    await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person: bob.person.id } });
    const html = await (await app.request(`/e/${event.id}`, { as: ana.cookie })).text();
    expect(html).not.toContain(`/p/${bob.person.slug}`);
  });
});
