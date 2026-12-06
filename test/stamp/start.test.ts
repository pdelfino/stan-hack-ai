// Starting a stamp: POST /s. Every rule is checked here again, whatever the scan page said a moment ago:
// the ticket, the two people, the event, one stamp per pair per event, and the limits.
import { describe, expect, it } from "vitest";
import {
  CODE_STEP_SECONDS,
  PENDING_STAMP_SECONDS,
  STAMPS_PER_DAY,
  STAMPS_PER_HOUR,
  TICKET_MAX_AGE_SECONDS,
} from "../../src/config";
import { pairKey } from "../../src/domain/read";
import { stampCode, stampTicket } from "../../src/domain/stamps";
import { type CodeKind, matchCode, signCode } from "../../src/lib/codes";
import type { TestApp } from "../helpers/app";
import { TEST_SECRET } from "../helpers/app";
import {
  allStamps,
  closeEvent,
  codeOn,
  codePath,
  confirm,
  cookieHeader,
  doorPath,
  doorScan,
  type Guest,
  guestAt,
  justBefore,
  reject,
  removeCheckin,
  removePerson,
  room,
  scanFor,
  scanPath,
  signatureOf,
  snapshot,
  spentTickets,
  stampIdFrom,
  start,
  started,
  ticketIn,
  WRITES_A_STAMP,
} from "./helpers";

/** A ticket as the scan page would make it, for a case the page itself would never hand out. */
function ticketFor(app: TestApp, eventId: string, shower: Guest, scanner: Guest, iat = app.clock.now, secret = TEST_SECRET): Promise<string> {
  return stampTicket(secret, { eventId, showerId: shower.person.id, scannerId: scanner.person.id }, iat);
}

/** Sends a ticket as a person and expects a refusal that writes nothing. */
async function refused(app: TestApp, as: string | undefined, ticket: string, status: number, words?: string): Promise<void> {
  const before = await snapshot(app);
  const res = await app.request("/s", { as, form: { ticket } });
  const html = await res.text();
  expect(res.status, html.slice(0, 300)).toBe(status);
  if (words !== undefined) expect(html).toContain(words);
  expect(await snapshot(app)).toBe(before);
}

/** Rows that fill a person's limit: stamps with people who are not in the room. */
async function fill(app: TestApp, eventId: string, guest: Guest, count: number, completed = true): Promise<void> {
  for (let i = 0; i < count; i++) {
    const other = (await app.addPerson()).person;
    await app.addStamp(eventId, i % 2 === 0 ? guest.person.id : other.id, i % 2 === 0 ? other.id : guest.person.id, { completed });
  }
}

describe("POST /s with a good ticket", () => {
  it("starts a pending stamp: who showed the code is a, who scanned is b", async () => {
    const { app, ana, bruno, event } = await room();
    const res = await start(app, ana, bruno, event.id);
    expect(res.status).toBe(303);
    const stamps = await allStamps(app);
    expect(stamps).toHaveLength(1);
    expect(res.headers.get("location")).toBe(`/stamps/${stamps[0]?.id}`);
    expect(stamps[0]).toEqual({
      id: expect.stringMatching(/^[a-z2-7]{12}$/),
      event_id: event.id,
      a_id: ana.person.id,
      b_id: bruno.person.id,
      pair_key: pairKey(event.id, ana.person.id, bruno.person.id),
      created_at: app.clock.now,
      a_ok_at: null,
      b_ok_at: null,
      completed_at: null,
      expires_at: null,
    });
  });

  it("the same two people the other way round, while it is pending, carry on with the same stamp", async () => {
    const { app, ana, bruno, event } = await room();
    const first = await started(app, ana, bruno, event.id);
    const again = await started(app, bruno, ana, event.id);
    expect(again).toEqual(first);
    expect(await allStamps(app)).toHaveLength(1);
  });

  it("a second scan of the same code, while it is pending, gives the same ticket and leads to the same stamp", async () => {
    const { app, ana, bruno, event } = await room();
    const path = await codePath(app, ana, event.id);
    const ticket = await scanPath(app, path, bruno);
    const first = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } }));
    expect(first).not.toBeNull();
    const spent = await spentTickets(app);
    // A moment later Bruno scans the same code again: the same ticket, already spent, and the way to his stamp.
    app.clock.now += 2;
    const again = await scanPath(app, path, bruno);
    expect(again).toBe(ticket);
    const before = await snapshot(app);
    expect(stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket: again } }))).toBe(first);
    expect(await snapshot(app)).toBe(before);
    expect(await spentTickets(app)).toEqual(spent);
  });

  it("a scan of the next code on the screen, while it is pending, carries on with the same stamp: a new code gives a new ticket", async () => {
    const { app, ana, bruno, event } = await room();
    const firstTicket = await scanFor(app, ana, bruno, event.id);
    const first = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket: firstTicket } }));
    expect(first).not.toBeNull();
    // Ana's screen moves on to its next code (her code page now shows the stamp to confirm, so the code is made
    // here as her screen would make it).
    app.clock.now += CODE_STEP_SECONDS;
    const secondTicket = await scanPath(app, `/s/${await stampCode(TEST_SECRET, event.id, ana.person.id, app.clock.now)}`, bruno);
    expect(secondTicket).not.toBe(firstTicket);
    expect(stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket: secondTicket } }))).toBe(first);
    expect(await allStamps(app)).toHaveLength(1);
    // Each of the two tickets is spent, once.
    expect((await spentTickets(app)).map((row) => row.nonce).sort()).toEqual([signatureOf(firstTicket), signatureOf(secondTicket)].sort());
  });

  it("a ticket still works at exactly its limit, and not one second later", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    app.clock.now += TICKET_MAX_AGE_SECONDS + 1;
    await refused(app, bruno.cookie, ticket, 400, "This took too long.");
    app.clock.now -= 1;
    expect((await app.request("/s", { as: bruno.cookie, form: { ticket } })).status).toBe(303);
  });
});

describe("a ticket works once", () => {
  // The same code is still on the other person's screen for a few seconds after a stamp was refused: the words
  // say to wait for the next code, not that the page is old.
  const ALREADY_USED = "This code was already used. Wait for the next one, then scan again.";

  /** Sends a ticket that was used before, and expects the way to the stamp it started: 303, and nothing written. */
  async function leadsTo(app: TestApp, sender: Guest, ticket: string, stampId: string): Promise<void> {
    const before = await snapshot(app);
    const res = await app.request("/s", { as: sender.cookie, form: { ticket } });
    expect(res.status, (await res.clone().text()).slice(0, 300)).toBe(303);
    expect(res.headers.get("location")).toBe(`/stamps/${stampId}`);
    expect(await snapshot(app)).toBe(before);
  }

  it("a double tap on the button: 303 twice to the same stamp, one stamp and one spent ticket in the tables", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    const first = await app.request("/s", { as: bruno.cookie, form: { ticket } });
    const second = await app.request("/s", { as: bruno.cookie, form: { ticket } });
    const stamps = await allStamps(app);
    expect(stamps).toHaveLength(1);
    for (const res of [first, second]) {
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`/stamps/${stamps[0]?.id}`);
    }
    // The ticket was spent by the first tap, in the same write as the stamp: its signature, at this second.
    expect(await spentTickets(app)).toEqual([{ nonce: signatureOf(ticket), spent_at: app.clock.now }]);
    // The stamp is the one the first tap wrote, as it wrote it.
    expect(stamps[0]).toMatchObject({ a_id: ana.person.id, b_id: bruno.person.id, created_at: app.clock.now, a_ok_at: null, b_ok_at: null });
  });

  it("the same ticket sent again starts nothing and writes nothing, however often: it only leads to its stamp", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    const stampId = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } })) ?? "";
    // Ana confirms. A ticket sent again must not start the stamp over: her confirmation stays.
    app.clock.now += 4;
    expect((await confirm(app, ana, stampId)).status).toBe(303);
    const row = await allStamps(app);
    // At once, and a little later while the ticket would still pass by its age.
    for (const later of [0, 20, 200]) {
      app.clock.now += later;
      await leadsTo(app, bruno, ticket, stampId);
    }
    expect(await allStamps(app)).toEqual(row);
    expect(row[0]?.a_ok_at).not.toBeNull();
    expect(await spentTickets(app)).toHaveLength(1);
  });

  it("another account with a ticket that was used is refused as before, and is not led to the stamp", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    const stampId = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } })) ?? "";
    expect(stampId).not.toBe("");
    const before = await snapshot(app);
    // Carla is in the room. Ana is the other person of the stamp: the ticket was still not made for her.
    for (const [sender, words] of [
      [carla.cookie, "This form was made for another account."],
      [ana.cookie, "This form was made for another account."],
      [undefined, "You are not checked in at this event."],
    ] as const) {
      const res = await app.request("/s", { as: sender, form: { ticket } });
      const html = await res.text();
      expect(res.status).toBe(403);
      expect(html).toContain(words);
      expect(res.headers.get("location")).toBeNull();
      expect(html).not.toContain(stampId);
    }
    expect(await snapshot(app)).toBe(before);
  });

  it("a ticket that was used leads to the pending stamp only: a complete pair and a closed event keep their own sentence", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    const stampId = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } })) ?? "";
    await leadsTo(app, bruno, ticket, stampId);
    // The host removes Ana for a moment: that rule is named first.
    await removeCheckin(app, event.id, ana.person.id);
    await refused(app, bruno.cookie, ticket, 403, "The other person is not checked in at this event.");
    await app.db.run("UPDATE checkins SET removed_at = NULL WHERE event_id = ? AND person_id = ?", event.id, ana.person.id);
    // Both confirm: the pair has its stamp.
    await confirm(app, ana, stampId);
    await confirm(app, bruno, stampId);
    await refused(app, bruno.cookie, ticket, 409, "You two already have a stamp from this event.");
    await closeEvent(app, event.id);
    await refused(app, bruno.cookie, ticket, 409, "This event is closed.");
  });

  it("an old ticket leads to the pending stamp the two have now, whichever ticket started it, and changes nothing", async () => {
    const { app, ana, bruno, event } = await room();
    const old = await scanFor(app, ana, bruno, event.id);
    const firstId = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket: old } })) ?? "";
    await reject(app, ana, firstId);
    await refused(app, bruno.cookie, old, 400, ALREADY_USED);
    // The two start again, the other way round: Ana scans Bruno's code.
    app.clock.now += 5;
    const second = await started(app, bruno, ana, event.id);
    expect(second.id).not.toBe(firstId);
    await leadsTo(app, bruno, old, second.id);
    expect(await allStamps(app)).toEqual([second]);
  });

  it("after This is not who I met, the same ticket starts nothing", async () => {
    for (const who of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      const ticket = await scanFor(app, ana, bruno, event.id);
      const stampId = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } })) ?? "";
      expect((await reject(app, who === "ana" ? ana : bruno, stampId)).status).toBe(303);
      expect(await allStamps(app)).toEqual([]);
      // Bruno keeps the page of the scan open and sends its form again.
      app.clock.now += 5;
      await refused(app, bruno.cookie, ticket, 400, ALREADY_USED);
      expect(await allStamps(app), who).toEqual([]);
      // Loading the page of the same code again gives the same ticket: it starts nothing either.
      const reloaded = await scanFor(app, ana, bruno, event.id);
      expect(reloaded).toBe(ticket);
      await refused(app, bruno.cookie, reloaded, 400, ALREADY_USED);
      // A scan of the next code on the screen is the way back in: a new ticket, and that one starts a new stamp.
      app.clock.now += CODE_STEP_SECONDS;
      const again = await started(app, ana, bruno, event.id);
      expect(again.id).not.toBe(stampId);
      expect(await allStamps(app)).toEqual([again]);
    }
  });

  it("two taps at the same instant, and three: one stamp, one spent ticket, and every answer leads to the stamp", async () => {
    for (const taps of [2, 3]) {
      const { app, ana, bruno, event } = await room();
      const ticket = await scanFor(app, ana, bruno, event.id);
      const responses = await Promise.all(Array.from({ length: taps }, () => app.request("/s", { as: bruno.cookie, form: { ticket } })));
      const stamps = await allStamps(app);
      expect(stamps, `${taps} taps`).toHaveLength(1);
      for (const res of responses) {
        expect(res.status, `${taps} taps`).toBe(303);
        expect(res.headers.get("location"), `${taps} taps`).toBe(`/stamps/${stamps[0]?.id}`);
      }
      expect(await spentTickets(app), `${taps} taps`).toEqual([{ nonce: signatureOf(ticket), spent_at: app.clock.now }]);
    }
  });

  it("the second tap overtakes the first, between its check and its write: still one stamp, and both land on it", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    // The first tap has passed its check, with no stamp there yet, when the second runs from start to end.
    let second: Response | undefined;
    justBefore(app, WRITES_A_STAMP, async () => {
      second = await app.request("/s", { as: bruno.cookie, form: { ticket } });
    });
    const first = await app.request("/s", { as: bruno.cookie, form: { ticket } });
    const stamps = await allStamps(app);
    expect(stamps).toHaveLength(1);
    for (const res of [first, second]) {
      expect(res?.status).toBe(303);
      expect(res?.headers.get("location")).toBe(`/stamps/${stamps[0]?.id}`);
    }
    expect(await spentTickets(app)).toEqual([{ nonce: signatureOf(ticket), spent_at: app.clock.now }]);
  });

  it("a ticket that is refused is not spent: it works once the rule holds again", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    await removeCheckin(app, event.id, bruno.person.id);
    await refused(app, bruno.cookie, ticket, 403, "The host removed this account from this event.");
    expect(await spentTickets(app)).toEqual([]);
    // The host lets Bruno back in.
    await app.db.run("UPDATE checkins SET removed_at = NULL WHERE event_id = ? AND person_id = ?", event.id, bruno.person.id);
    const stampId = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } })) ?? "";
    expect(stampId).not.toBe("");
    // Now it is spent: once Ana says no, it starts nothing.
    expect((await reject(app, ana, stampId)).status).toBe(303);
    await refused(app, bruno.cookie, ticket, 400, ALREADY_USED);
  });

  it("the write that spends a ticket also deletes the nonces of tickets too old to pass, and only those", async () => {
    const { app, ana, bruno, event } = await room();
    const insert = "INSERT INTO spent_tickets (nonce, spent_at) VALUES (?, ?)";
    await app.db.run(insert, "tooold", app.clock.now - TICKET_MAX_AGE_SECONDS - 1);
    await app.db.run(insert, "atthelimit", app.clock.now - TICKET_MAX_AGE_SECONDS);
    const ticket = await scanFor(app, ana, bruno, event.id);
    expect((await app.request("/s", { as: bruno.cookie, form: { ticket } })).status).toBe(303);
    expect((await spentTickets(app)).map((row) => row.nonce)).toEqual(["atthelimit", signatureOf(ticket)]);
  });

  it("a nonce is never deleted while its ticket could still pass", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    const stampId = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } })) ?? "";
    await reject(app, ana, stampId);
    // Other people keep starting stamps until the last second the ticket lives: each of those writes cleans up.
    app.clock.now += TICKET_MAX_AGE_SECONDS;
    const carla = await guestAt(app, event.id, "Carla Two");
    const dora = await guestAt(app, event.id, "Dora");
    await started(app, carla, dora, event.id);
    await refused(app, bruno.cookie, ticket, 400, ALREADY_USED);
    // One second later the ticket is too old on its own.
    app.clock.now += 1;
    await refused(app, bruno.cookie, ticket, 400, "This took too long.");
  });
});

describe("POST /s refuses a ticket that is not a stamp ticket of ours", () => {
  it("a ticket of the wrong kind: a check-in ticket, a check-in code, a stamp code", async () => {
    const { app, ana, bruno, event } = await room();
    const kinds: Array<[CodeKind, string]> = [
      ["checkin_ticket", ""],
      ["checkin", ""],
      ["stamp", ana.person.id],
      ["stamp", ana.person.id + bruno.person.id],
    ];
    for (const [kind, personId] of kinds) {
      const ticket = await signCode(TEST_SECRET, { kind, eventId: event.id, personId, iat: app.clock.now });
      await refused(app, bruno.cookie, ticket, 400, "This form is not valid.");
    }
  });

  it("no ticket, an empty one, nonsense, a changed one, and one signed with another secret", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const good = await ticketFor(app, event.id, ana, bruno);
    const parts = good.split(".");
    const forged = await ticketFor(app, event.id, ana, bruno, app.clock.now, "the-secret-of-another-server");
    const movedToCarla = [parts[0], parts[1], parts[2], ana.person.id + carla.person.id, parts[4]].join(".");
    for (const ticket of ["", "nonsense", "t.1.a.b.c", forged, movedToCarla, `${good}A`, good.slice(0, -1)]) {
      await refused(app, bruno.cookie, ticket, 400, "This form is not valid.");
    }
    const before = await snapshot(app);
    expect((await app.request("/s", { as: bruno.cookie, form: {} })).status).toBe(400);
    expect(await snapshot(app)).toBe(before);
  });

  it("a ticket that names one person only", async () => {
    const { app, ana, bruno, event } = await room();
    const onlyTheShower = await signCode(TEST_SECRET, { kind: "stamp_ticket", eventId: event.id, personId: ana.person.id, iat: app.clock.now });
    await refused(app, bruno.cookie, onlyTheShower, 403);
  });
});

describe("POST /s refuses a ticket made for someone else, or for somewhere else", () => {
  it("a ticket made for another person: only the account that scanned can use it", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const brunosTicket = await scanFor(app, ana, bruno, event.id);
    // Carla is in the room and checked in. Bruno hands her his ticket.
    await refused(app, carla.cookie, brunosTicket, 403, "This form was made for another account.");
    // The person who showed the code cannot use it on herself either.
    await refused(app, ana.cookie, brunosTicket, 403, "This form was made for another account.");
    // Bruno still can.
    expect((await app.request("/s", { as: bruno.cookie, form: { ticket: brunosTicket } })).status).toBe(303);
    expect(await allStamps(app)).toHaveLength(1);
  });

  it("a ticket without a session", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    await refused(app, undefined, ticket, 403, "You are not checked in at this event.");
  });

  it("a ticket made for another event: the one who sends it is not checked in there", async () => {
    const { app, host, ana, bruno, event } = await room();
    const other = await app.addEvent(host.person.id, { title: "Other event" });
    await app.addCheckin(other.id, ana.person.id);
    await refused(app, bruno.cookie, await ticketFor(app, other.id, ana, bruno), 403, "You are not checked in at this event.");
    // And the other way round: the one who showed the code is not checked in there.
    await app.addCheckin(other.id, bruno.person.id);
    const carla = await guestAt(app, event.id, "Carla Two");
    await refused(app, bruno.cookie, await ticketFor(app, other.id, carla, bruno), 403, "The other person is not checked in at this event.");
    expect(await allStamps(app)).toEqual([]);
  });

  it("a ticket for an event that does not exist, and for a person who does not exist", async () => {
    const { app, ana, bruno, event } = await room();
    const nowhere = await stampTicket(TEST_SECRET, { eventId: "nosuchevent2", showerId: ana.person.id, scannerId: bruno.person.id }, app.clock.now);
    await refused(app, bruno.cookie, nowhere, 404);
    const nobody = await stampTicket(TEST_SECRET, { eventId: event.id, showerId: "nosuchperson", scannerId: bruno.person.id }, app.clock.now);
    await refused(app, bruno.cookie, nobody, 404);
  });

  it("a ticket for a stamp with myself", async () => {
    const { app, ana, event } = await room();
    await refused(app, ana.cookie, await ticketFor(app, event.id, ana, ana), 400, "This is your own code.");
  });

  it("a form sent from another site", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    const before = await snapshot(app);
    const res = await app.request("/s", { as: bruno.cookie, form: { ticket }, headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(await snapshot(app)).toBe(before);
  });
});

describe("POST /s checks the people and the event again, after the scan", () => {
  it("the host removed the scanner between the scan and the button", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    await removeCheckin(app, event.id, bruno.person.id);
    await refused(app, bruno.cookie, ticket, 403, "The host removed this account from this event.");
  });

  it("the host removed the one who showed the code between the scan and the button", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    await removeCheckin(app, event.id, ana.person.id);
    await refused(app, bruno.cookie, ticket, 403, "The other person is not checked in at this event.");
  });

  it("an account was put under review between the scan and the button", async () => {
    for (const who of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      const ticket = await scanFor(app, ana, bruno, event.id);
      await removePerson(app, (who === "ana" ? ana : bruno).person.id);
      await refused(app, bruno.cookie, ticket, 403, "under review");
    }
  });

  it("the event closed between the scan and the button", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    await closeEvent(app, event.id);
    await refused(app, bruno.cookie, ticket, 409, "This event is closed.");
  });

  it("the event reached its last second between the scan and the button", async () => {
    const { app, host, ana, bruno } = await room();
    const short = await app.addEvent(host.person.id, { closesAt: app.clock.now + 60 });
    await app.addCheckin(short.id, ana.person.id);
    await app.addCheckin(short.id, bruno.person.id);
    const ticket = await scanFor(app, ana, bruno, short.id);
    app.clock.now += 60;
    await refused(app, bruno.cookie, ticket, 409, "This event is closed.");
  });
});

describe("POST /s holds its rules at the moment of the write, not only a moment before", () => {
  // In each of these the rule breaks after the request checked it. Neither the stamp nor the spent ticket is written.
  it("the host removes a person after the check and before the write: nothing is written", async () => {
    for (const who of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      const ticket = await scanFor(app, ana, bruno, event.id);
      let after = "";
      justBefore(app, WRITES_A_STAMP, async () => {
        await removeCheckin(app, event.id, (who === "ana" ? ana : bruno).person.id);
        after = await snapshot(app);
      });
      const res = await app.request("/s", { as: bruno.cookie, form: { ticket } });
      expect(res.status, who).toBe(403);
      expect(await allStamps(app), who).toEqual([]);
      expect(await spentTickets(app), who).toEqual([]);
      expect(await snapshot(app), who).toBe(after);
    }
  });

  it("the event closes after the check and before the write: nothing is written", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    let after = "";
    justBefore(app, WRITES_A_STAMP, async () => {
      await closeEvent(app, event.id);
      after = await snapshot(app);
    });
    const res = await app.request("/s", { as: bruno.cookie, form: { ticket } });
    expect(res.status).toBe(409);
    expect(await allStamps(app)).toEqual([]);
    expect(await spentTickets(app)).toEqual([]);
    expect(await snapshot(app)).toBe(after);
  });

  it("an account goes under review after the check and before the write: nothing is written", async () => {
    for (const who of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      const ticket = await scanFor(app, ana, bruno, event.id);
      let after = "";
      justBefore(app, WRITES_A_STAMP, async () => {
        await removePerson(app, (who === "ana" ? ana : bruno).person.id);
        after = await snapshot(app);
      });
      const res = await app.request("/s", { as: bruno.cookie, form: { ticket } });
      expect(res.status, who).toBe(403);
      expect(await allStamps(app), who).toEqual([]);
      expect(await spentTickets(app), who).toEqual([]);
      expect(await snapshot(app), who).toBe(after);
    }
  });

  it("the write carries the whole window of the event, its first second included", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    let after = "";
    justBefore(app, WRITES_A_STAMP, async () => {
      await app.db.run("UPDATE events SET opens_at = ? WHERE id = ?", app.clock.now + 1, event.id);
      after = await snapshot(app);
    });
    const res = await app.request("/s", { as: bruno.cookie, form: { ticket } });
    expect(res.status).toBe(409);
    expect(await allStamps(app)).toEqual([]);
    expect(await spentTickets(app)).toEqual([]);
    expect(await snapshot(app)).toBe(after);
  });

  it("the other person says no after the check and before the write of a spent ticket: still nothing is written", async () => {
    const { app, ana, bruno, event } = await room();
    const ticket = await scanFor(app, ana, bruno, event.id);
    const stampId = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } })) ?? "";
    // Bruno sends the same ticket again. It passes the check as a pending stamp to carry on with; then Ana says no.
    let after = "";
    justBefore(app, WRITES_A_STAMP, async () => {
      expect((await reject(app, ana, stampId)).status).toBe(303);
      after = await snapshot(app);
    });
    const res = await app.request("/s", { as: bruno.cookie, form: { ticket } });
    expect(res.status).toBe(400);
    expect(await allStamps(app)).toEqual([]);
    expect(await snapshot(app)).toBe(after);
  });

  it("two starts of one person arrive together at a limit: one is written", async () => {
    for (const who of ["scanner", "shower"] as const) {
      for (const [window, limit] of [
        ["hour", STAMPS_PER_HOUR],
        ["day", STAMPS_PER_DAY],
      ] as const) {
        const { app, host, ana, bruno, carla } = await room();
        const long = await app.addEvent(host.person.id, { closesAt: app.clock.now + 3 * 24 * 3600 });
        for (const guest of [ana, bruno, carla]) await app.addCheckin(long.id, guest.person.id);
        // Bruno is the busy one. He is one stamp under the limit, with few enough in the last hour for the day's case.
        let left = limit - 1;
        while (left > 0) {
          const batch = window === "hour" ? left : Math.min(left, STAMPS_PER_HOUR - 2);
          await fill(app, long.id, bruno, batch);
          left -= batch;
          if (left > 0) app.clock.now += 3600;
        }
        // Two tickets with Bruno in them: as the one who scans twice, or as the one whose code two people scan.
        const tickets =
          who === "scanner"
            ? [await ticketFor(app, long.id, ana, bruno), await ticketFor(app, long.id, carla, bruno)]
            : [await ticketFor(app, long.id, bruno, ana), await ticketFor(app, long.id, bruno, carla)];
        const senders = who === "scanner" ? [bruno, bruno] : [ana, carla];
        // The first request has passed its check when the second one runs from start to end.
        let second: Response | undefined;
        justBefore(app, WRITES_A_STAMP, async () => {
          second = await app.request("/s", { as: senders[1]?.cookie, form: { ticket: tickets[1] as string } });
        });
        const first = await app.request("/s", { as: senders[0]?.cookie, form: { ticket: tickets[0] as string } });
        const label = `${who}, ${window}`;
        expect(second?.status, label).toBe(303);
        expect(first.status, label).toBe(429);
        expect(await first.text(), label).toContain(`${limit} stamps in ${window === "hour" ? "an hour" : "a day"}`);
        const since = app.clock.now - (window === "hour" ? 3600 : 24 * 3600);
        const rows = await app.db.first<{ n: number }>(
          "SELECT count(*) AS n FROM stamps WHERE (a_id = ? OR b_id = ?) AND created_at > ?",
          bruno.person.id,
          bruno.person.id,
          since,
        );
        expect(rows?.n, label).toBe(limit);
        // The ticket of the request that lost is not spent: it started nothing.
        expect((await spentTickets(app)).map((row) => row.nonce), label).toEqual([signatureOf(tickets[1] as string)]);
      }
    }
  });

  it("the two people scan each other at the same moment: one stamp, and both land on it", async () => {
    const { app, ana, bruno, event } = await room();
    const brunosTicket = await scanFor(app, ana, bruno, event.id);
    const anasTicket = await scanFor(app, bruno, ana, event.id);
    let second: Response | undefined;
    justBefore(app, WRITES_A_STAMP, async () => {
      second = await app.request("/s", { as: ana.cookie, form: { ticket: anasTicket } });
    });
    const first = await app.request("/s", { as: bruno.cookie, form: { ticket: brunosTicket } });
    const stamps = await allStamps(app);
    expect(stamps).toHaveLength(1);
    expect(stampIdFrom(first)).toBe(stamps[0]?.id);
    expect(second && stampIdFrom(second)).toBe(stamps[0]?.id);
  });

  it("two starts sent together without any help give one stamp", async () => {
    const { app, ana, bruno, event } = await room();
    const brunosTicket = await scanFor(app, ana, bruno, event.id);
    const anasTicket = await scanFor(app, bruno, ana, event.id);
    const [first, second, copy] = await Promise.all([
      app.request("/s", { as: bruno.cookie, form: { ticket: brunosTicket } }),
      app.request("/s", { as: ana.cookie, form: { ticket: anasTicket } }),
      app.request("/s", { as: bruno.cookie, form: { ticket: brunosTicket } }),
    ]);
    const stamps = await allStamps(app);
    expect(stamps).toHaveLength(1);
    // Ana's ticket and both copies of Bruno's land on the one stamp. Each ticket is spent once.
    for (const res of [first, second, copy]) expect(stampIdFrom(res)).toBe(stamps[0]?.id);
    expect((await spentTickets(app)).map((row) => row.nonce).sort()).toEqual([signatureOf(brunosTicket), signatureOf(anasTicket)].sort());
  });
});

describe("one stamp per pair per event", () => {
  it("the same pair cannot stamp twice in one event, in either direction", async () => {
    const { app, ana, bruno, event } = await room();
    // Both tickets are in hand before the stamp is complete.
    const sameWay = await ticketFor(app, event.id, ana, bruno);
    const otherWay = await ticketFor(app, event.id, bruno, ana);
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    await confirm(app, bruno, stamp.id);
    const complete = await allStamps(app);
    expect(complete).toHaveLength(1);
    expect(complete[0]?.completed_at).not.toBeNull();

    await refused(app, bruno.cookie, sameWay, 409, "You two already have a stamp from this event.");
    await refused(app, ana.cookie, otherWay, 409, "You two already have a stamp from this event.");
    expect(await allStamps(app)).toEqual(complete);
  });

  it("the same pair can stamp at another event", async () => {
    const { app, host, ana, bruno, event } = await room();
    const first = await started(app, ana, bruno, event.id);
    await confirm(app, ana, first.id);
    await confirm(app, bruno, first.id);
    const other = await app.addEvent(host.person.id, { title: "Other event" });
    await app.addCheckin(other.id, ana.person.id);
    await app.addCheckin(other.id, bruno.person.id);
    const second = await started(app, bruno, ana, other.id);
    expect(second.id).not.toBe(first.id);
    expect(second.event_id).toBe(other.id);
    expect(await allStamps(app)).toHaveLength(2);
  });

  it("a pending stamp that ran out of time does not block a new one: it is replaced, with other characters", async () => {
    const { app, ana, bruno, event } = await room();
    const old = await started(app, ana, bruno, event.id);
    // One of the two confirmed the old one. That must not carry over.
    await confirm(app, ana, old.id);
    app.clock.now += PENDING_STAMP_SECONDS + 1;
    const fresh = await started(app, bruno, ana, event.id);
    expect(fresh.id).not.toBe(old.id);
    expect(fresh).toMatchObject({
      a_id: bruno.person.id,
      b_id: ana.person.id,
      created_at: app.clock.now,
      a_ok_at: null,
      b_ok_at: null,
      completed_at: null,
      expires_at: null,
    });
    expect(await allStamps(app)).toEqual([fresh]);
    const page = await (await app.request(`/stamps/${fresh.id}`, { as: ana.cookie })).text();
    expect(codeOn(page)).toBe(await matchCode(TEST_SECRET, fresh.id));
    // The old address is gone for both.
    expect((await app.request(`/stamps/${old.id}`, { as: ana.cookie })).status).toBe(404);
  });

  it("a pending stamp at exactly its limit is still the one the pair carries on with", async () => {
    const { app, ana, bruno, event } = await room();
    const old = await started(app, ana, bruno, event.id);
    app.clock.now += PENDING_STAMP_SECONDS;
    expect(await started(app, bruno, ana, event.id)).toEqual(old);
    expect(await allStamps(app)).toEqual([old]);
  });
});

describe("the limits", () => {
  it("the 13th stamp in an hour is refused for the scanner, through the pages", async () => {
    const { app, bruno, event } = await room();
    expect(STAMPS_PER_HOUR).toBe(12);
    const others: Guest[] = [];
    for (let i = 0; i < STAMPS_PER_HOUR + 1; i++) others.push(await guestAt(app, event.id));
    // The ticket for the 13th is in hand before the limit is reached.
    const thirteenth = await scanFor(app, others[STAMPS_PER_HOUR] as Guest, bruno, event.id);
    for (let i = 0; i < STAMPS_PER_HOUR; i++) {
      expect((await start(app, others[i] as Guest, bruno, event.id)).status, `stamp ${i + 1}`).toBe(303);
    }
    await refused(app, bruno.cookie, thirteenth, 429, `${STAMPS_PER_HOUR} stamps in an hour`);
    expect(await allStamps(app)).toHaveLength(STAMPS_PER_HOUR);
    // The scan page says it too, and gives no ticket.
    const scan = await app.request(await codePath(app, others[STAMPS_PER_HOUR] as Guest, event.id), { as: bruno.cookie });
    expect(scan.status).toBe(429);
    expect(ticketIn(await scan.text())).toBeNull();
  });

  it("the hour is the last 3600 seconds: the limit frees when the oldest stamps leave it", async () => {
    const { app, ana, bruno, event } = await room();
    await fill(app, event.id, bruno, STAMPS_PER_HOUR);
    app.clock.now += 3599;
    await refused(app, bruno.cookie, await ticketFor(app, event.id, ana, bruno), 429);
    app.clock.now += 1;
    const res = await app.request("/s", { as: bruno.cookie, form: { ticket: await ticketFor(app, event.id, ana, bruno) } });
    expect(res.status).toBe(303);
  });

  it("the 13th is refused also when the one who showed the code is at the limit", async () => {
    const { app, ana, bruno, event } = await room();
    await fill(app, event.id, ana, STAMPS_PER_HOUR);
    await refused(app, bruno.cookie, await ticketFor(app, event.id, ana, bruno), 429, "The other person has reached the limit");
    // One below the limit passes.
    const { app: app2, ana: ana2, bruno: bruno2, event: event2 } = await room();
    await fill(app2, event2.id, ana2, STAMPS_PER_HOUR - 1);
    expect((await start(app2, ana2, bruno2, event2.id)).status).toBe(303);
  });

  it("pending and void stamps count toward the limit as well", async () => {
    const { app, ana, bruno, event } = await room();
    await fill(app, event.id, bruno, STAMPS_PER_HOUR, false);
    app.clock.now += PENDING_STAMP_SECONDS + 1;
    // All twelve are void now, and still inside the hour.
    await refused(app, bruno.cookie, await ticketFor(app, event.id, ana, bruno), 429);
  });

  it("carrying on with a pending stamp is not a new start: the limit does not refuse it", async () => {
    const { app, ana, bruno, event } = await room();
    await fill(app, event.id, bruno, STAMPS_PER_HOUR - 1);
    const path = await codePath(app, ana, event.id);
    const ticket = await scanPath(app, path, bruno);
    const first = stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } }));
    expect(first).not.toBeNull();
    // Bruno is at the limit now. A second tap, scanning the same code again, or the other way round: still the same stamp.
    expect(stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket } }))).toBe(first);
    app.clock.now += 1;
    const scannedAgain = await scanPath(app, path, bruno);
    expect(stampIdFrom(await app.request("/s", { as: bruno.cookie, form: { ticket: scannedAgain } }))).toBe(first);
    expect((await started(app, bruno, ana, event.id)).id).toBe(first);
    expect((await confirm(app, bruno, first ?? "")).status).toBe(303);
    expect(await allStamps(app)).toHaveLength(STAMPS_PER_HOUR);
  });

  it("the daily limit holds, for the scanner and for the one who showed the code", async () => {
    expect(STAMPS_PER_DAY).toBeGreaterThan(STAMPS_PER_HOUR);
    for (const who of ["scanner", "shower"] as const) {
      const { app, host, ana, bruno } = await room();
      const long = await app.addEvent(host.person.id, { closesAt: app.clock.now + 3 * 24 * 3600 });
      await app.addCheckin(long.id, ana.person.id);
      await app.addCheckin(long.id, bruno.person.id);
      const startOfDay = app.clock.now;
      const busy = who === "scanner" ? bruno : ana;
      // Never more than the hourly limit in one hour, so only the day can refuse.
      let left = STAMPS_PER_DAY;
      while (left > 0) {
        const batch = Math.min(left, STAMPS_PER_HOUR - 1);
        await fill(app, long.id, busy, batch);
        left -= batch;
        app.clock.now += 3600;
      }
      const who_ = who === "scanner" ? "You have" : "The other person has";
      await refused(app, bruno.cookie, await ticketFor(app, long.id, ana, bruno), 429, `${who_} reached the limit: ${STAMPS_PER_DAY} stamps in a day`);
      // One second before a day has passed since the first batch, it still counts. Then it has left the window.
      app.clock.now = startOfDay + 24 * 3600 - 1;
      await refused(app, bruno.cookie, await ticketFor(app, long.id, ana, bruno), 429);
      app.clock.now += 1;
      const res = await app.request("/s", { as: bruno.cookie, form: { ticket: await ticketFor(app, long.id, ana, bruno) } });
      expect(res.status, who).toBe(303);
    }
  });
});

// The door is the real one (the events slice): its code comes from the host's screen and its ticket from its own page.
describe("a ticket of one slice is not a ticket of the other", () => {
  async function checkinOf(app: TestApp, eventId: string, personId: string): Promise<unknown> {
    return app.db.first("SELECT person_id FROM checkins WHERE event_id = ? AND person_id = ?", eventId, personId);
  }

  it("a stamp_ticket cannot be used at POST /c: it checks nobody in and makes no account", async () => {
    const { app, host, ana, bruno, event } = await room();
    const stampTicketOfBruno = await scanFor(app, ana, bruno, event.id);
    // Mallory has an account and no check-in. She scanned the door too, so her browser holds the door's cookie.
    const mallory = await app.addPerson({ name: "Mallory" });
    const door = await doorScan(app, host, event.id, mallory);
    const doorCookieName = door.doorCookie.slice(0, door.doorCookie.indexOf("="));
    const forgedCookie = `${doorCookieName}=${stampTicketOfBruno.split(".")[3]}`;
    const before = await snapshot(app);
    for (const session of [undefined, mallory, bruno]) {
      for (const others of [[], [door.doorCookie], [forgedCookie]]) {
        const res = await app.request("/c", {
          form: { ticket: stampTicketOfBruno, name: "Mallory Two" },
          headers: cookieHeader(session, ...others),
        });
        expect(res.status, `${session?.person.name}, ${others.length}`).toBe(400);
      }
    }
    expect(await snapshot(app)).toBe(before);
    expect(await checkinOf(app, event.id, mallory.person.id)).toBeNull();
    // The same browser with the door's own ticket is let in: what was refused above is the ticket.
    const real = await app.request("/c", { form: { ticket: door.ticket }, headers: cookieHeader(mallory, door.doorCookie) });
    expect(real.status).toBe(303);
    expect(await checkinOf(app, event.id, mallory.person.id)).not.toBeNull();
  });

  it("the door refuses the kind itself: a ticket shaped like its own, with the cookie to match, signed as another kind", async () => {
    const { app, host, event } = await room();
    const mallory = await app.addPerson({ name: "Mallory" });
    const door = await doorScan(app, host, event.id, mallory);
    const doorCookieName = door.doorCookie.slice(0, door.doorCookie.indexOf("="));
    // Everything a door ticket has: this event, this second, a nonce, and the same nonce in the door's cookie.
    const nonce = "aaaabbbbcccc";
    const headers = cookieHeader(mallory, `${doorCookieName}=${nonce}`);
    const signed = (kind: CodeKind): Promise<string> => signCode(TEST_SECRET, { kind, eventId: event.id, personId: nonce, iat: app.clock.now });
    const before = await snapshot(app);
    for (const kind of ["stamp_ticket", "stamp", "checkin"] as const) {
      const res = await app.request("/c", { form: { ticket: await signed(kind) }, headers });
      expect(res.status, kind).toBe(400);
    }
    expect(await snapshot(app)).toBe(before);
    // Only the kind differs from a ticket the door takes.
    const res = await app.request("/c", { form: { ticket: await signed("checkin_ticket") }, headers });
    expect(res.status).toBe(303);
    expect(await checkinOf(app, event.id, mallory.person.id)).not.toBeNull();
  });

  it("a checkin_ticket cannot be used at POST /s: the real one from the door starts nothing", async () => {
    const { app, host, ana, bruno, event } = await room();
    const door = await doorScan(app, host, event.id, bruno);
    expect(door.ticket.startsWith("k.")).toBe(true);
    const before = await snapshot(app);
    for (const session of [bruno, ana, undefined]) {
      for (const others of [[], [door.doorCookie]]) {
        const res = await app.request("/s", { form: { ticket: door.ticket }, headers: cookieHeader(session, ...others) });
        expect(res.status).toBe(400);
        expect(await res.text()).toContain("This form is not valid.");
      }
    }
    expect(await snapshot(app)).toBe(before);
    expect(await allStamps(app)).toEqual([]);
  });

  it("POST /s refuses the kind itself: a ticket for these two people at this event, signed as a door ticket", async () => {
    const { app, ana, bruno, event } = await room();
    const signed = (kind: CodeKind): Promise<string> =>
      signCode(TEST_SECRET, { kind, eventId: event.id, personId: ana.person.id + bruno.person.id, iat: app.clock.now });
    for (const kind of ["checkin_ticket", "checkin", "stamp"] as const) {
      await refused(app, bruno.cookie, await signed(kind), 400, "This form is not valid.");
    }
    expect(await allStamps(app)).toEqual([]);
    // Only the kind differs from a ticket that starts a stamp.
    const real = await signed("stamp_ticket");
    expect(real).toBe(await ticketFor(app, event.id, ana, bruno));
    expect((await app.request("/s", { as: bruno.cookie, form: { ticket: real } })).status).toBe(303);
    expect(await allStamps(app)).toHaveLength(1);
  });

  it("the code on the host's screen is not a stamp code, and a stamp code is not a door code", async () => {
    const { app, host, ana, bruno, event } = await room();
    const stranger = await app.addPerson({ name: "Stranger" });
    const doorCode = (await doorPath(app, host, event.id)).slice("/c/".length);
    const stampCodeOfAna = (await codePath(app, ana, event.id)).slice("/s/".length);
    const before = await snapshot(app);
    // The door's code, scanned as if it were a person's.
    const atTheStamp = await app.request(`/s/${doorCode}`, { as: bruno.cookie });
    expect(atTheStamp.status).toBe(400);
    expect(ticketIn(await atTheStamp.text())).toBeNull();
    // A person's code, scanned as if it were the door: no form, no ticket, and no cookie of the door.
    for (const as of [stranger.cookie, undefined]) {
      const atTheDoor = await app.request(`/c/${stampCodeOfAna}`, { as });
      expect(atTheDoor.status).toBe(400);
      expect(ticketIn(await atTheDoor.text())).toBeNull();
      expect(atTheDoor.headers.getSetCookie()).toEqual([]);
    }
    expect(await snapshot(app)).toBe(before);
    // Both codes are good where they belong.
    expect((await app.request(`/c/${doorCode}`, { as: stranger.cookie })).status).toBe(200);
    expect((await app.request(`/s/${stampCodeOfAna}`, { as: bruno.cookie })).status).toBe(200);
  });
});
