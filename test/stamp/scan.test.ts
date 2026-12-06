// The scan: GET /s/:code. It never changes state, and it hands out a ticket only for a fresh code,
// inside an open event, to a person who is checked in, about another person who is checked in.
import { describe, expect, it } from "vitest";
import { CODE_MAX_AGE_SECONDS, CODE_STEP_SECONDS, TICKET_MAX_AGE_SECONDS } from "../../src/config";
import { readStampTicket } from "../../src/domain/stamps";
import { type CodeKind, signCode, verifyCode } from "../../src/lib/codes";
import { TEST_SECRET } from "../helpers/app";
import {
  allStamps,
  closeEvent,
  codePath,
  confirm,
  removeCheckin,
  removePerson,
  room,
  snapshot,
  started,
  textOf,
  ticketIn,
} from "./helpers";

const EVIL = `"><script>alert(1)</script>`;

function stampCode(eventId: string, personId: string, iat: number, secret = TEST_SECRET): Promise<string> {
  return signCode(secret, { kind: "stamp", eventId, personId, iat });
}

describe("GET /s/:code with a fresh code", () => {
  it("shows who the code belongs to and one button that carries a ticket", async () => {
    const { app, bruno, event } = await room();
    const ana = await app.addPerson({ name: "Ana Souza", publicUrl: "https://stan.store/ana" });
    await app.addCheckin(event.id, ana.person.id);
    const res = await app.request(await codePath(app, ana, event.id), { as: bruno.cookie });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Ana Souza");
    expect(html).toContain('<a href="https://stan.store/ana" rel="noopener noreferrer">stan.store</a>');
    expect(html).toContain('<form class="stack" method="post" action="/s">');
    expect(html).toContain("This is who I am with");
    expect(ticketIn(html)).not.toBeNull();
  });

  it("the ticket is of kind stamp_ticket, for this event, and names both people", async () => {
    const { app, ana, bruno, event } = await room();
    const html = await (await app.request(await codePath(app, ana, event.id), { as: bruno.cookie })).text();
    const ticket = ticketIn(html) ?? "";
    expect(await readStampTicket(TEST_SECRET, ticket, app.clock.now)).toEqual({
      ok: true,
      eventId: event.id,
      showerId: ana.person.id,
      scannerId: bruno.person.id,
      nonce: ticket.split(".")[4],
    });
    const asTicket = { kind: "stamp_ticket" as const, now: app.clock.now, maxAgeSeconds: TICKET_MAX_AGE_SECONDS };
    expect(await verifyCode(TEST_SECRET, ticket, asTicket)).toMatchObject({ ok: true, eventId: event.id, iat: app.clock.now });
    // A ticket is not a code: it cannot be scanned again.
    expect((await app.request(`/s/${ticket}`, { as: bruno.cookie })).status).toBe(400);
  });

  it("writes nothing", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const path = await codePath(app, ana, event.id);
    const before = await snapshot(app);
    await app.request(path, { as: bruno.cookie });
    await app.request(path, { as: bruno.cookie });
    await app.request(path, { as: carla.cookie });
    await app.request(path, { as: ana.cookie });
    await app.request(path);
    await app.request(path, { method: "HEAD", as: bruno.cookie });
    expect(await snapshot(app)).toBe(before);
    expect(await allStamps(app)).toEqual([]);
  });

  it("shows no link when the stored link would not pass the check of today", async () => {
    const { app, ana, bruno, event } = await room();
    for (const bad of ["https://evil.example/ana", "javascript:alert(1)", "http://stan.store/ana"]) {
      await app.db.run("UPDATE people SET public_url = ? WHERE id = ?", bad, ana.person.id);
      const html = await (await app.request(await codePath(app, ana, event.id), { as: bruno.cookie })).text();
      expect(html, bad).toContain("Ana");
      expect(html, bad).not.toContain("evil.example");
      expect(html, bad).not.toContain("javascript:");
      expect(html, bad).not.toContain("http://stan.store");
    }
  });

  it("escapes the name on the page", async () => {
    const { app, bruno, event } = await room();
    const mallory = await app.addPerson({ name: EVIL });
    await app.addCheckin(event.id, mallory.person.id);
    const html = await (await app.request(await codePath(app, mallory, event.id), { as: bruno.cookie })).text();
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("one scan, one ticket", () => {
  it("two loads of the same code a few seconds apart give the same ticket, issued at the code's own time", async () => {
    const { app, ana, bruno, event } = await room();
    const path = await codePath(app, ana, event.id);
    const shownAt = app.clock.now;
    const first = ticketIn(await (await app.request(path, { as: bruno.cookie })).text());
    app.clock.now += 7;
    const second = ticketIn(await (await app.request(path, { as: bruno.cookie })).text());
    expect(first).not.toBeNull();
    expect(second).toBe(first);
    const asTicket = { kind: "stamp_ticket" as const, now: app.clock.now, maxAgeSeconds: TICKET_MAX_AGE_SECONDS };
    expect(await verifyCode(TEST_SECRET, second ?? "", asTicket)).toMatchObject({ ok: true, iat: shownAt });
  });

  it("every load of one code over its whole life gives one ticket, and another scanner gets their own", async () => {
    const { app, ana, bruno, carla, event } = await room();
    // A code a little older than now: the step its screen showed it at.
    const code = await stampCode(event.id, ana.person.id, app.clock.now - 4);
    const tickets = new Set<string>();
    for (let age = 4; age <= CODE_MAX_AGE_SECONDS; age++) {
      const res = await app.request(`/s/${code}`, { as: bruno.cookie });
      expect(res.status, `${age} s`).toBe(200);
      tickets.add(ticketIn(await res.text()) ?? "");
      app.clock.now += 1;
    }
    expect([...tickets]).toHaveLength(1);
    const ticket = [...tickets][0] ?? "";
    // The ticket lives TICKET_MAX_AGE_SECONDS from the code's time, not from the last load.
    const asTicket = (now: number) => ({ kind: "stamp_ticket" as const, now, maxAgeSeconds: TICKET_MAX_AGE_SECONDS });
    const issued = app.clock.now - (CODE_MAX_AGE_SECONDS + 1);
    expect(await verifyCode(TEST_SECRET, ticket, asTicket(issued + TICKET_MAX_AGE_SECONDS))).toMatchObject({ ok: true, iat: issued });
    expect(await verifyCode(TEST_SECRET, ticket, asTicket(issued + TICKET_MAX_AGE_SECONDS + 1))).toEqual({ ok: false, reason: "expired" });
    // Carla scans the same code: a ticket of her own, not Bruno's.
    app.clock.now -= 2;
    const hers = ticketIn(await (await app.request(`/s/${code}`, { as: carla.cookie })).text());
    expect(hers).not.toBeNull();
    expect(hers).not.toBe(ticket);
    expect(await readStampTicket(TEST_SECRET, hers ?? "", app.clock.now)).toMatchObject({ ok: true, scannerId: carla.person.id });
  });

  it("after a start and This is not who I met, no load of the same code starts the stamp again", async () => {
    const { app, ana, bruno, event } = await room();
    const path = await codePath(app, ana, event.id);
    const ticket = ticketIn(await (await app.request(path, { as: bruno.cookie })).text()) ?? "";
    const res = await app.request("/s", { as: bruno.cookie, form: { ticket } });
    const stampId = res.headers.get("location")?.split("/")[2] ?? "";
    expect(res.status).toBe(303);
    expect((await app.request(`/stamps/${stampId}/reject`, { as: ana.cookie, form: {} })).status).toBe(303);
    for (let later = 1; later <= CODE_MAX_AGE_SECONDS; later += 3) {
      app.clock.now += 3;
      const page = await app.request(path, { as: bruno.cookie });
      expect(page.status, `${later} s`).toBe(200);
      const again = ticketIn(await page.text()) ?? "";
      const before = await snapshot(app);
      const post = await app.request("/s", { as: bruno.cookie, form: { ticket: again } });
      expect(post.status, `${later} s`).toBe(400);
      // The same code is still on Ana's screen: the words say to wait for the next one, not that the page is old.
      const said = await post.text();
      expect(said).toContain("This code was already used. Wait for the next one, then scan again.");
      expect(said).not.toContain("too old");
      expect(await snapshot(app)).toBe(before);
    }
    expect(await allStamps(app)).toEqual([]);
  });

  it("a fresh code, a new scan, starts a new stamp as before", async () => {
    const { app, ana, bruno, event } = await room();
    const first = await started(app, ana, bruno, event.id);
    expect((await app.request(`/stamps/${first.id}/reject`, { as: bruno.cookie, form: {} })).status).toBe(303);
    app.clock.now += CODE_STEP_SECONDS;
    const second = await started(app, ana, bruno, event.id);
    expect(second.id).not.toBe(first.id);
    expect(await allStamps(app)).toEqual([second]);
  });
});

describe("GET /s/:code refuses", () => {
  it("a code 31 seconds old, and accepts one of exactly 30", async () => {
    const { app, ana, bruno, event } = await room();
    const old = await stampCode(event.id, ana.person.id, app.clock.now - CODE_MAX_AGE_SECONDS - 1);
    const res = await app.request(`/s/${old}`, { as: bruno.cookie });
    const html = await res.text();
    expect(res.status).toBe(400);
    expect(html).toContain("This code is too old.");
    expect(html).toContain(`${CODE_MAX_AGE_SECONDS} seconds`);
    expect(ticketIn(html)).toBeNull();
    expect(html).not.toContain("Ana");
    const atTheLimit = await stampCode(event.id, ana.person.id, app.clock.now - CODE_MAX_AGE_SECONDS);
    expect((await app.request(`/s/${atTheLimit}`, { as: bruno.cookie })).status).toBe(200);
  });

  it("a code replayed after its time: the same address works now and not 31 seconds later", async () => {
    const { app, ana, bruno, event } = await room();
    const path = await codePath(app, ana, event.id);
    expect((await app.request(path, { as: bruno.cookie })).status).toBe(200);
    app.clock.now += CODE_MAX_AGE_SECONDS + 1;
    const replayed = await app.request(path, { as: bruno.cookie });
    expect(replayed.status).toBe(400);
    expect(ticketIn(await replayed.text())).toBeNull();
  });

  it("a code from an event that has closed", async () => {
    const { app, ana, bruno, event } = await room();
    const path = await codePath(app, ana, event.id);
    await closeEvent(app, event.id);
    for (const as of [bruno.cookie, undefined]) {
      const res = await app.request(path, { as });
      const html = await res.text();
      expect(res.status).toBe(409);
      expect(html).toContain("This event is closed.");
      expect(ticketIn(html)).toBeNull();
    }
  });

  it("a code outside its event window: the event has not opened yet, or its last second has passed", async () => {
    const { app, host, ana, bruno } = await room();
    const later = await app.addEvent(host.person.id, { opensAt: app.clock.now + 60, closesAt: app.clock.now + 120 });
    await app.addCheckin(later.id, ana.person.id);
    await app.addCheckin(later.id, bruno.person.id);
    const early = await app.request(`/s/${await stampCode(later.id, ana.person.id, app.clock.now)}`, { as: bruno.cookie });
    expect(early.status).toBe(409);
    expect(await early.text()).toContain("This event has not opened yet.");
    app.clock.now += 60;
    expect((await app.request(`/s/${await stampCode(later.id, ana.person.id, app.clock.now)}`, { as: bruno.cookie })).status).toBe(200);
    app.clock.now += 59;
    expect((await app.request(`/s/${await stampCode(later.id, ana.person.id, app.clock.now)}`, { as: bruno.cookie })).status).toBe(200);
    app.clock.now += 1;
    expect((await app.request(`/s/${await stampCode(later.id, ana.person.id, app.clock.now)}`, { as: bruno.cookie })).status).toBe(409);
  });

  it("my own code", async () => {
    const { app, ana, event } = await room();
    const res = await app.request(await codePath(app, ana, event.id), { as: ana.cookie });
    const html = await res.text();
    expect(res.status).toBe(400);
    expect(html).toContain("This is your own code.");
    expect(ticketIn(html)).toBeNull();
  });

  it("a scanner without a session: told to check in, shown no name, and nothing is written", async () => {
    const { app, ana, event } = await room();
    const path = await codePath(app, ana, event.id);
    const before = await snapshot(app);
    const res = await app.request(path);
    const html = await res.text();
    expect(res.status).toBe(403);
    expect(textOf(html)).toContain("You are not checked in at this event. Scan the code on the host");
    expect(html).not.toContain("Ana");
    expect(ticketIn(html)).toBeNull();
    expect(await snapshot(app)).toBe(before);
  });

  it("a scanner without a check-in: told to check in, shown no name, and nothing is written", async () => {
    const { app, ana, event } = await room();
    const stranger = await app.addPerson({ name: "Stranger" });
    const path = await codePath(app, ana, event.id);
    const before = await snapshot(app);
    const res = await app.request(path, { as: stranger.cookie });
    const html = await res.text();
    expect(res.status).toBe(403);
    expect(textOf(html)).toContain("You are not checked in at this event. Scan the code on the host");
    expect(html).not.toContain("Ana");
    expect(ticketIn(html)).toBeNull();
    expect(await snapshot(app)).toBe(before);
  });

  it("a scanner the host removed", async () => {
    const { app, ana, bruno, event } = await room();
    const path = await codePath(app, ana, event.id);
    await removeCheckin(app, event.id, bruno.person.id);
    const res = await app.request(path, { as: bruno.cookie });
    const html = await res.text();
    expect(res.status).toBe(403);
    expect(html).toContain("The host removed this account from this event.");
    expect(ticketIn(html)).toBeNull();
  });

  it("the code of a person whose check-in was removed: they cannot be stamped", async () => {
    const { app, ana, bruno, event } = await room();
    const path = await codePath(app, ana, event.id);
    await removeCheckin(app, event.id, ana.person.id);
    const res = await app.request(path, { as: bruno.cookie });
    const html = await res.text();
    expect(res.status).toBe(403);
    expect(html).toContain("The other person is not checked in at this event.");
    expect(ticketIn(html)).toBeNull();
    // And no new code for them either.
    expect((await app.request(`/e/${event.id}/code`, { as: ana.cookie })).status).toBe(403);
  });

  it("a code from another event: being checked in somewhere else is not enough", async () => {
    const { app, host, ana, bruno } = await room();
    const other = await app.addEvent(host.person.id, { title: "Other event" });
    await app.addCheckin(other.id, ana.person.id);
    // Bruno is checked in at the first event only.
    const res = await app.request(await codePath(app, ana, other.id), { as: bruno.cookie });
    const html = await res.text();
    expect(res.status).toBe(403);
    expect(html).toContain("You are not checked in at this event.");
    expect(ticketIn(html)).toBeNull();
    // A code for an event where the one who shows it never checked in gives nothing either.
    const fromSomeoneNotThere = await stampCode(other.id, bruno.person.id, app.clock.now);
    const second = await app.request(`/s/${fromSomeoneNotThere}`, { as: ana.cookie });
    const secondHtml = await second.text();
    expect(second.status).toBe(403);
    expect(secondHtml).toContain("The other person is not checked in at this event.");
    expect(ticketIn(secondHtml)).toBeNull();
  });

  it("an account under review, whether it shows the code or scans it", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const path = await codePath(app, ana, event.id);
    await removePerson(app, ana.person.id);
    const asScanner = await app.request(path, { as: bruno.cookie });
    expect(asScanner.status).toBe(403);
    expect(ticketIn(await asScanner.text())).toBeNull();
    const fromReviewed = await app.request(await codePath(app, carla, event.id), { as: ana.cookie });
    expect(fromReviewed.status).toBe(403);
    expect(ticketIn(await fromReviewed.text())).toBeNull();
  });

  it("a code of any other kind, even fresh and signed by us", async () => {
    const { app, ana, bruno, event } = await room();
    const kinds: Array<[CodeKind, string]> = [
      ["checkin", ""],
      ["checkin_ticket", ""],
      ["stamp_ticket", ana.person.id],
      ["stamp_ticket", ana.person.id + bruno.person.id],
    ];
    for (const [kind, personId] of kinds) {
      const code = await signCode(TEST_SECRET, { kind, eventId: event.id, personId, iat: app.clock.now });
      const res = await app.request(`/s/${code}`, { as: bruno.cookie });
      const html = await res.text();
      expect(res.status, kind).toBe(400);
      expect(html, kind).toContain("This code is not valid.");
      expect(ticketIn(html), kind).toBeNull();
    }
  });

  it("a code signed with another secret, a changed code, and anything that is not a code", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const good = await stampCode(event.id, ana.person.id, app.clock.now);
    const parts = good.split(".");
    const forged = await stampCode(event.id, ana.person.id, app.clock.now, "the-secret-of-another-server");
    const movedToCarla = [parts[0], parts[1], parts[2], carla.person.id, parts[4]].join(".");
    const renewed = [parts[0], (app.clock.now + 3).toString(36), parts[2], parts[3], parts[4]].join(".");
    const before = await snapshot(app);
    for (const code of [forged, movedToCarla, renewed, `${good}A`, good.slice(0, -1), "nonsense", "a.b.c.d.e", "%3Cscript%3E"]) {
      const res = await app.request(`/s/${code}`, { as: bruno.cookie });
      const html = await res.text();
      expect(res.status, code).toBe(400);
      expect(ticketIn(html), code).toBeNull();
      expect(html, code).not.toContain("<script>alert");
    }
    expect(await snapshot(app)).toBe(before);
  });

  it("a pair that already has a stamp from this event", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    await confirm(app, bruno, stamp.id);
    for (const [shower, scanner] of [
      [ana, bruno],
      [bruno, ana],
    ] as const) {
      const res = await app.request(await codePath(app, shower, event.id), { as: scanner.cookie });
      const html = await res.text();
      expect(res.status).toBe(409);
      expect(html).toContain("You two already have a stamp from this event.");
      expect(ticketIn(html)).toBeNull();
    }
  });
});
