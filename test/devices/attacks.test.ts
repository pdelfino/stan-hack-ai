// What someone who wants another person's account would try.
// A stamp code names a person and is shown to strangers at an event. It must never work as a link code.
import { describe, expect, it } from "vitest";
import { CODE_STEP_SECONDS } from "../../src/config";
import { type CodeKind, signCode } from "../../src/lib/codes";
import { newId } from "../../src/lib/ids";
import { OLD_CODE_LINE, OLD_TICKET_LINE } from "../../src/routes/device";
import { esc } from "../../src/ui/html";
import { cookieFrom, makeApp, TEST_SECRET, type TestApp } from "../helpers/app";
import { everyRow, personOf, shownCode, signRaw, ticketFor } from "./util";

/** A host, an open event, Ana and Bob checked in, Mallory with an account of her own. */
async function room() {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const ana = await app.addPerson({ name: "Ana" });
  const bob = await app.addPerson({ name: "Bob" });
  const mallory = await app.addPerson({ name: "Mallory" });
  const event = await app.addEvent(host.person.id);
  await app.addCheckin(event.id, ana.person.id);
  await app.addCheckin(event.id, bob.person.id);
  await app.addCheckin(event.id, mallory.person.id);
  return { app, host, ana, bob, mallory, event };
}

/** Refused: a 4xx, no cookie, no redirect. */
function expectNoWayIn(res: Response, what: string): void {
  expect(res.status, what).toBeGreaterThanOrEqual(400);
  expect(res.status, what).toBeLessThan(500);
  expect(res.headers.getSetCookie(), what).toEqual([]);
  expect(res.headers.get("location"), what).toBeNull();
}

const keyCount = async (app: TestApp) => (await app.db.all("SELECT key_hash FROM person_keys")).length;

describe("a code of another kind that names the victim", () => {
  it("a stamp code or a stamp ticket of Ana is not a link ticket: POST /link gives no key", async () => {
    const { app, ana, mallory, event } = await room();
    const now = app.clock.now;
    const before = await everyRow(app);
    for (const kind of ["stamp", "stamp_ticket"] as CodeKind[]) {
      const code = await signCode(TEST_SECRET, { kind, eventId: event.id, personId: ana.person.id, iat: now });
      for (const opts of [{}, { as: mallory.cookie }]) {
        const res = await app.request("/link", { ...opts, form: { ticket: code } });
        expect(res.status, kind).toBe(400);
        expect(res.headers.getSetCookie(), kind).toEqual([]);
        expect(await res.text(), kind).toContain(esc(OLD_TICKET_LINE));
      }
    }
    expect(await everyRow(app)).toEqual(before);
  });

  it("a stamp code or a stamp ticket of Ana is not a link code: GET /link/:code gives no ticket", async () => {
    const { app, ana, mallory, event } = await room();
    const now = app.clock.now;
    for (const kind of ["stamp", "stamp_ticket"] as CodeKind[]) {
      const code = await signCode(TEST_SECRET, { kind, eventId: event.id, personId: ana.person.id, iat: now });
      const res = await app.request(`/link/${code}`, { as: mallory.cookie });
      expect(res.status, kind).toBe(400);
      const html = await res.text();
      expect(html, kind).toContain(esc(OLD_CODE_LINE));
      expect(html, kind).not.toContain('name="ticket"');
    }
  });

  it("a check-in code or ticket is not a link ticket", async () => {
    const { app, mallory, event } = await room();
    const now = app.clock.now;
    const before = await everyRow(app);
    for (const kind of ["checkin", "checkin_ticket"] as CodeKind[]) {
      const code = await signCode(TEST_SECRET, { kind, eventId: event.id, personId: "", iat: now });
      const res = await app.request("/link", { as: mallory.cookie, form: { ticket: code } });
      expect(res.status, kind).toBe(400);
      expect(res.headers.getSetCookie(), kind).toEqual([]);
    }
    expect(await everyRow(app)).toEqual(before);
  });

  it("a link code is not a link ticket, and a link ticket is not a link code", async () => {
    const { app, ana } = await room();
    const code = await shownCode(app, ana.cookie);
    const ticket = await ticketFor(app, ana.cookie);
    const before = await everyRow(app);

    const posted = await app.request("/link", { form: { ticket: code } });
    expect(posted.status).toBe(400);
    expect(posted.headers.getSetCookie()).toEqual([]);

    const opened = await app.request(`/link/${ticket}`);
    expect(opened.status).toBe(400);
    expect(await opened.text()).not.toContain('name="ticket"');
    expect(await everyRow(app)).toEqual(before);
  });

  it("a stamp code of Ana signed over the letter of a link code does not exist: the shape is refused", async () => {
    // Even someone who could sign (they cannot) gets nowhere with an event in a link code.
    const { app, ana, event } = await room();
    const iat = app.clock.now.toString(36);
    const letters = { link: (await shownCode(app, ana.cookie))[0], ticket: (await ticketFor(app, ana.cookie))[0] };
    const before = await everyRow(app);
    const asCode = signRaw(TEST_SECRET, `${letters.link}.${iat}.${event.id}.${ana.person.id}`);
    const asTicket = signRaw(TEST_SECRET, `${letters.ticket}.${iat}.${event.id}.${ana.person.id}`);
    expect((await app.request(`/link/${asCode}`)).status).toBe(400);
    expect((await app.request("/link", { form: { ticket: asTicket } })).status).toBe(400);
    expect(await everyRow(app)).toEqual(before);
  });
});

describe("a link ticket or code used where another kind is expected", () => {
  it("a link ticket is not a check-in ticket: the door makes no account and no check-in with it", async () => {
    const { app, ana, mallory } = await room();
    const ticket = await ticketFor(app, ana.cookie);
    const before = await everyRow(app);
    expectNoWayIn(await app.request("/c", { form: { ticket, name: "Mallory Two" } }), "no session");
    expectNoWayIn(await app.request("/c", { as: mallory.cookie, form: { ticket } }), "with a session");
    expect(await everyRow(app)).toEqual(before);
  });

  it("a link code is not a check-in code: the door gives no form for it", async () => {
    const { app, ana, mallory } = await room();
    const code = await shownCode(app, ana.cookie);
    const before = await everyRow(app);
    for (const opts of [{}, { as: mallory.cookie }]) {
      const res = await app.request(`/c/${code}`, opts);
      expectNoWayIn(res, "GET /c/:code");
      expect(await res.text()).not.toContain('name="ticket"');
    }
    expect(await everyRow(app)).toEqual(before);
  });

  it("a link ticket or code starts no stamp", async () => {
    // Holds whether or not the stamp pages are built: a link code never gives a stamp, a form for one, or a cookie.
    const { app, ana, mallory } = await room();
    const code = await shownCode(app, ana.cookie);
    const ticket = await ticketFor(app, ana.cookie);
    const before = await everyRow(app);

    const scanned = await app.request(`/s/${code}`, { as: mallory.cookie });
    expect(scanned.status).toBeGreaterThanOrEqual(400);
    expect(await scanned.text()).not.toContain('name="ticket"');
    const started = await app.request("/s", { as: mallory.cookie, form: { ticket } });
    expect(started.status).toBeGreaterThanOrEqual(400);
    expect(started.headers.getSetCookie()).toEqual([]);

    expect(await everyRow(app)).toEqual(before);
    expect(await app.db.all("SELECT id FROM stamps")).toEqual([]);
  });
});

describe("a code shown by one person, a ticket posted for another", () => {
  it("a ticket with the person part changed is refused, for a person who exists and for one who does not", async () => {
    const { app, bob, mallory } = await room();
    // Mallory's own ticket is good. She wants Bob's account.
    const ticket = await ticketFor(app, mallory.cookie);
    const parts = ticket.split(".");
    const before = await everyRow(app);
    const bobBefore = await personOf(app, bob.cookie);

    for (const target of [bob.person.id, newId(), "-", ""]) {
      const moved = [parts[0], parts[1], parts[2], target, parts[4]].join(".");
      for (const opts of [{}, { as: mallory.cookie }, { as: bob.cookie }]) {
        const res = await app.request("/link", { ...opts, form: { ticket: moved } });
        expect(res.status, target).toBe(400);
        expect(res.headers.getSetCookie(), target).toEqual([]);
        expect(await res.text(), target).toContain(esc(OLD_TICKET_LINE));
      }
    }
    expect(await everyRow(app)).toEqual(before);
    expect(await keyCount(app)).toBe(0);
    expect(await personOf(app, bob.cookie)).toEqual(bobBefore);
  });

  it("the signature of one person's ticket does not sign another person's", async () => {
    const { app, bob, mallory } = await room();
    const hers = await ticketFor(app, mallory.cookie);
    const his = await signCode(TEST_SECRET, { kind: "link_ticket", eventId: "", personId: bob.person.id, iat: app.clock.now });
    // His payload with her signature.
    const spliced = `${his.slice(0, his.lastIndexOf("."))}.${hers.split(".")[4]}`;
    expect(spliced).not.toBe(his);
    const before = await everyRow(app);
    const res = await app.request("/link", { as: mallory.cookie, form: { ticket: spliced } });
    expect(res.status).toBe(400);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await everyRow(app)).toEqual(before);
  });

  it("a code with the person part changed gives no ticket", async () => {
    const { app, bob, mallory } = await room();
    const code = await shownCode(app, mallory.cookie);
    const parts = code.split(".");
    const moved = [parts[0], parts[1], parts[2], bob.person.id, parts[4]].join(".");
    const res = await app.request(`/link/${moved}`, { as: mallory.cookie });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).not.toContain('name="ticket"');
    expect(html).not.toContain("Bob");
  });

  it("Mallory's own ticket gives her own account and nobody else's, whatever cookie the device holds", async () => {
    const { app, ana, bob, mallory } = await room();
    const people = await app.db.all("SELECT * FROM people ORDER BY id");
    let made = 0;
    for (const cookie of [undefined, ana.cookie, bob.cookie]) {
      // One code links one device: each device scans a code of its own.
      app.clock.now += CODE_STEP_SECONDS;
      const ticket = await ticketFor(app, mallory.cookie, cookie);
      const res = await app.request("/link", { ...(cookie === undefined ? {} : { as: cookie }), form: { ticket } });
      expect(res.status).toBe(303);
      made += 1;
      expect((await personOf(app, cookieFrom(res) as string))?.id).toBe(mallory.person.id);
    }
    // Every key that was made is Mallory's. Ana and Bob are as they were, and their cookies still reach only them.
    expect(await app.db.all("SELECT DISTINCT person_id FROM person_keys")).toEqual([{ person_id: mallory.person.id }]);
    expect(await keyCount(app)).toBe(made);
    expect(await app.db.all("SELECT * FROM people ORDER BY id")).toEqual(people);
    expect((await personOf(app, ana.cookie))?.id).toBe(ana.person.id);
    expect((await personOf(app, bob.cookie))?.id).toBe(bob.person.id);
  });

  it("nobody but the signed-in person is shown that person's code", async () => {
    const { app, ana, mallory } = await room();
    const shown = await shownCode(app, mallory.cookie);
    const parts = shown.split(".");
    expect(parts[3]).toBe(mallory.person.id);
    // No address takes a person: the code is always for the cookie's own account.
    for (const path of [`/me/device/live?person=${ana.person.id}`, `/me/device?id=${ana.person.id}&slug=${ana.person.slug}`]) {
      const html = await (await app.request(path, { as: mallory.cookie })).text();
      expect(html).not.toContain(ana.person.id);
      expect(html).toContain(mallory.person.id);
    }
  });
});
