// The button: POST /link. The only step that writes. One key and one spent ticket, both or neither.
import { describe, expect, it, vi } from "vitest";
import {
  CODE_MAX_AGE_SECONDS,
  CODE_STEP_SECONDS,
  COOKIE_MAX_AGE_SECONDS,
  COOKIE_NAME,
  TICKET_MAX_AGE_SECONDS,
} from "../../src/config";
import { currentStep, signCode } from "../../src/lib/codes";
import { newSecret, sha256Hex } from "../../src/lib/ids";
import { OLD_TICKET_LINE, REMOVED_LINE } from "../../src/routes/device";
import type { SqlValue } from "../../src/types";
import { esc } from "../../src/ui/html";
import { cookieFrom, makeApp, TEST_SECRET, type TestApp } from "../helpers/app";
import { counted, everyRow, personOf, scannedTicket, shownCode, ticketFor } from "./util";

interface KeyRow {
  key_hash: string;
  person_id: string;
  created_at: number;
}

const keysOf = (app: TestApp) => app.db.all<KeyRow>("SELECT key_hash, person_id, created_at FROM person_keys");
const spentOf = (app: TestApp) => app.db.all<{ nonce: string; spent_at: number }>("SELECT nonce, spent_at FROM spent_tickets");
const peopleOf = (app: TestApp) => app.db.all<Record<string, SqlValue>>("SELECT * FROM people ORDER BY id");

/** A post that was refused: the status, the sentence, no cookie. */
async function expectRefused(res: Response, status: number, line: string, what = ""): Promise<void> {
  expect(res.status, what).toBe(status);
  expect(res.headers.getSetCookie(), what).toEqual([]);
  expect(res.headers.get("location"), what).toBeNull();
  expect(await res.text(), what).toContain(esc(line));
}

describe("POST /link with a good ticket", () => {
  it("signs the second device in as the same person, and the first device keeps working", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana Souza", publicUrl: "https://stan.store/ana" });
    const peopleBefore = await peopleOf(app);
    const ticket = await ticketFor(app, ana.cookie);
    app.clock.now += 20;

    const res = await app.request("/link", { form: { ticket } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/me");
    expect(await res.text()).toBe("");
    const phone = cookieFrom(res) as string;
    expect(phone).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(phone).not.toBe(ana.cookie);

    expect(await personOf(app, phone)).toEqual(ana.person);
    expect(await personOf(app, ana.cookie)).toEqual(ana.person);
    for (const cookie of [phone, ana.cookie]) {
      const me = await app.request("/me", { as: cookie });
      expect(me.status).toBe(200);
      const html = await me.text();
      expect(html).toContain(`/p/${ana.person.slug}`);
      expect(html).toContain("Ana Souza");
    }
    // Still one account, and its first key is the one it had.
    expect(await peopleOf(app)).toEqual(peopleBefore);
    expect(peopleBefore).toHaveLength(1);
  });

  it("stores a hash: the secret of the cookie is in no table", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    app.clock.now += 3;
    const phone = cookieFrom(await app.request("/link", { form: { ticket } })) as string;

    expect(await keysOf(app)).toEqual([{ key_hash: await sha256Hex(phone), person_id: ana.person.id, created_at: app.clock.now }]);
    const everything = JSON.stringify(await everyRow(app));
    expect(everything).not.toContain(phone);
    expect(everything).toContain(await sha256Hex(phone));
  });

  it("writes the signature of the ticket to spent_tickets, with the time", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    app.clock.now += 3;
    await app.request("/link", { form: { ticket } });
    expect(await spentOf(app)).toEqual([{ nonce: ticket.split(".")[4], spent_at: app.clock.now }]);
  });

  it("sets a cookie with the attributes of the first one", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const res = await app.request("/link", { form: { ticket: await ticketFor(app, ana.cookie) } });
    const lines = res.headers.getSetCookie();
    expect(lines).toHaveLength(1);
    const attributes = (lines[0] as string).split(";").map((part) => part.trim());
    expect(attributes[0]).toMatch(new RegExp(`^${COOKIE_NAME}=[A-Za-z0-9_-]{43}$`));
    expect(attributes).toContain("HttpOnly");
    expect(attributes).toContain("SameSite=Lax");
    expect(attributes).toContain("Path=/");
    expect(attributes).toContain(`Max-Age=${COOKIE_MAX_AGE_SECONDS}`);
    expect(attributes).toContain("Secure");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("gives the second device what the first has: a change made on one shows on the other", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const phone = cookieFrom(await app.request("/link", { form: { ticket: await ticketFor(app, ana.cookie) } })) as string;

    const changed = await app.request("/me", { as: phone, form: { name: "Ana Maria", link: "" } });
    expect(changed.status).toBe(303);
    expect((await personOf(app, ana.cookie))?.name).toBe("Ana Maria");
    expect(await personOf(app, phone)).toEqual(await personOf(app, ana.cookie));
  });

  it("makes a host with a laptop and a phone one person, not two", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Hana Host", root: true });
    const event = await app.addEvent(host.person.id);
    const phone = cookieFrom(await app.request("/link", { form: { ticket: await ticketFor(app, host.cookie) } })) as string;

    for (const cookie of [host.cookie, phone]) {
      expect((await app.request(`/e/${event.id}/host`, { as: cookie })).status).toBe(200);
      expect((await app.request(`/e/${event.id}/host/room`, { as: cookie })).status).toBe(200);
    }
    expect(await app.db.all("SELECT id FROM people")).toEqual([{ id: host.person.id }]);
    expect(await app.db.all("SELECT person_id FROM checkins WHERE event_id = ?", event.id)).toEqual([{ person_id: host.person.id }]);
  });

  it("works at exactly the age limit of a ticket, and is refused one second later", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    app.clock.now = currentStep(app.clock.now);
    const issued = app.clock.now;
    const atTheLimit = await ticketFor(app, ana.cookie);
    app.clock.now = issued + CODE_STEP_SECONDS;
    const tooOld = await ticketFor(app, ana.cookie);
    expect(tooOld).not.toBe(atTheLimit);

    app.clock.now = issued + TICKET_MAX_AGE_SECONDS;
    expect((await app.request("/link", { form: { ticket: atTheLimit } })).status).toBe(303);

    app.clock.now = issued + CODE_STEP_SECONDS + TICKET_MAX_AGE_SECONDS + 1;
    const before = await everyRow(app);
    await expectRefused(await app.request("/link", { form: { ticket: tooOld } }), 400, OLD_TICKET_LINE);
    expect(await everyRow(app)).toEqual(before);
    expect(await keysOf(app)).toHaveLength(1);
  });

  it("counts the age of a ticket from its code: a late scan does not buy more time", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    app.clock.now = currentStep(app.clock.now);
    const issued = app.clock.now;
    const code = await shownCode(app, ana.cookie);
    // Scanned in the last second the code is good for.
    app.clock.now = issued + CODE_MAX_AGE_SECONDS;
    const ticket = await scannedTicket(app, code);

    app.clock.now = issued + TICKET_MAX_AGE_SECONDS + 1;
    const before = await everyRow(app);
    await expectRefused(await app.request("/link", { form: { ticket } }), 400, OLD_TICKET_LINE);
    expect(await everyRow(app)).toEqual(before);
  });
});

describe("a link ticket is good for one use", () => {
  it("three posts of one ticket make one key, not three", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);

    const first = await app.request("/link", { form: { ticket } });
    expect(first.status).toBe(303);
    const afterFirst = await everyRow(app);
    for (const _ of [2, 3]) {
      app.clock.now += 1;
      await expectRefused(await app.request("/link", { form: { ticket } }), 400, OLD_TICKET_LINE);
      // The refused post wrote nothing at all.
      expect(await everyRow(app)).toEqual(afterFirst);
    }
    expect(await keysOf(app)).toHaveLength(1);
    expect(await spentOf(app)).toHaveLength(1);
    // The one key that was made still works.
    expect((await personOf(app, cookieFrom(first) as string))?.id).toBe(ana.person.id);
  });

  it("three posts of one ticket at the same moment make one key", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    const answers = await Promise.all([1, 2, 3].map(() => app.request("/link", { form: { ticket } })));
    expect(answers.map((res) => res.status).sort()).toEqual([303, 400, 400]);
    expect(answers.filter((res) => cookieFrom(res) !== null)).toHaveLength(1);
    expect(await keysOf(app)).toHaveLength(1);
  });

  it("a used ticket is refused from every device: no cookie, another account's cookie, an unknown cookie", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const ticket = await ticketFor(app, ana.cookie);
    expect((await app.request("/link", { form: { ticket } })).status).toBe(303);
    const before = await everyRow(app);
    for (const opts of [{}, { as: bob.cookie }, { as: newSecret() }]) {
      await expectRefused(await app.request("/link", { ...opts, form: { ticket } }), 400, OLD_TICKET_LINE);
    }
    expect(await everyRow(app)).toEqual(before);
  });

  it("a used ticket cannot be dressed up as a new one", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    expect((await app.request("/link", { form: { ticket } })).status).toBe(303);
    const before = await everyRow(app);

    const parts = ticket.split(".") as [string, string, string, string, string];
    const withoutLast = ticket.slice(0, -1);
    const spellings = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"];
    const dressed = [
      ` ${ticket} `,
      `${ticket}\n`,
      `${ticket}=`,
      `${ticket}==`,
      `${ticket}.`,
      ticket.toUpperCase(),
      [parts[0], `0${parts[1]}`, parts[2], parts[3], parts[4]].join("."),
      [parts[0], parts[1].toUpperCase(), parts[2], parts[3], parts[4]].join("."),
      [parts[0], parts[1], parts[2], parts[3], parts[4].replace(/-/g, "+").replace(/_/g, "/")].join("."),
      // The last of the 22 characters holds 2 bits of the signature and 4 spare ones: every other spelling of it.
      ...spellings.filter((character) => character !== ticket.at(-1)).map((character) => withoutLast + character),
    ];
    expect(dressed.length).toBeGreaterThan(70);
    for (const again of dressed) {
      const res = await app.request("/link", { form: { ticket: again } });
      expect(res.status, JSON.stringify(again)).toBe(400);
      expect(res.headers.getSetCookie(), JSON.stringify(again)).toEqual([]);
    }
    expect(await everyRow(app)).toEqual(before);
    expect(await keysOf(app)).toHaveLength(1);
  });

  it("one code links one device: whoever else saw the same code gets nothing once it is used", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const mallory = await app.addPerson({ name: "Mallory" });
    app.clock.now = currentStep(app.clock.now);
    const code = await shownCode(app, ana.cookie);

    // Ana's phone scans. Mallory, who saw the same code over her shoulder, scans a few seconds later.
    const phone = await scannedTicket(app, code);
    app.clock.now += 5;
    const overTheShoulder = await scannedTicket(app, code, mallory.cookie);
    expect((await app.request("/link", { form: { ticket: phone } })).status).toBe(303);

    app.clock.now += 5;
    await expectRefused(
      await app.request("/link", { as: mallory.cookie, form: { ticket: overTheShoulder } }),
      400,
      OLD_TICKET_LINE,
    );
    // Scanning the used code again, from any device and at any second, gives no way in either.
    for (const opts of [{}, { as: mallory.cookie }]) {
      for (const _ of [1, 2, 3]) {
        app.clock.now += 1;
        const again = await scannedTicket(app, code, opts.as);
        await expectRefused(await app.request("/link", { ...opts, form: { ticket: again } }), 400, OLD_TICKET_LINE);
      }
    }
    expect(await keysOf(app)).toHaveLength(1);
    expect(await spentOf(app)).toHaveLength(1);
    expect((await personOf(app, mallory.cookie))?.id).toBe(mallory.person.id);
  });

  it("the next code links the next device", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    app.clock.now = currentStep(app.clock.now);
    const phone = await ticketFor(app, ana.cookie);
    expect((await app.request("/link", { form: { ticket: phone } })).status).toBe(303);

    app.clock.now += CODE_STEP_SECONDS;
    const tablet = await ticketFor(app, ana.cookie);
    expect(tablet).not.toBe(phone);
    expect((await app.request("/link", { form: { ticket: tablet } })).status).toBe(303);
    expect(await keysOf(app)).toHaveLength(2);
    expect(await spentOf(app)).toHaveLength(2);
  });
});

describe("the write is one batch", () => {
  it("spends the ticket and adds the key in one batch, after one read of the person", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    const { res, queries, batches } = await counted(app, "/link", { form: { ticket } });
    expect(res.status).toBe(303);
    // No cookie, so no session lookup: the person of the ticket, then the batch.
    expect(queries).toHaveLength(2);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(2);
    expect(batches[0]?.[0]).toContain("INSERT INTO spent_tickets");
    expect(batches[0]?.[1]).toContain("INSERT INTO person_keys");
  });

  it("a ticket is not used up when its key could not be written", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const first = await ticketFor(app, ana.cookie);
    app.clock.now += CODE_STEP_SECONDS;
    const second = await ticketFor(app, ana.cookie);
    expect(second).not.toBe(first);

    // Both posts are handed the same 32 random bytes: the second key is the first one again, and its insert fails.
    const real = crypto.getRandomValues.bind(crypto);
    const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation(((array: Uint8Array<ArrayBuffer>) => {
      if (array.length !== 32) return real(array);
      array.fill(7);
      return array;
    }) as typeof crypto.getRandomValues);
    let afterFirst: Record<string, string[]> = {};
    try {
      expect((await app.request("/link", { form: { ticket: first } })).status).toBe(303);
      afterFirst = await everyRow(app);
      const failed = await app.request("/link", { form: { ticket: second } });
      expect(failed.status).toBe(400);
      expect(failed.headers.getSetCookie()).toEqual([]);
    } finally {
      spy.mockRestore();
    }
    expect(await everyRow(app)).toEqual(afterFirst);
    expect(await spentOf(app)).toHaveLength(1);
    // The second ticket was not spent: it still works.
    expect((await app.request("/link", { form: { ticket: second } })).status).toBe(303);
    expect(await keysOf(app)).toHaveLength(2);
  });

  it("a refused post costs at most two reads and no write", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const ticket = await ticketFor(app, ana.cookie);

    const garbage = await counted(app, "/link", { as: bob.cookie, form: { ticket: "not-a-ticket" } });
    expect(garbage.res.status).toBe(400);
    // The session lookup only: a ticket that does not verify never reaches the database.
    expect(garbage.queries).toHaveLength(1);
    expect(garbage.batches).toEqual([]);

    const foreign = await counted(app, "/link", { as: bob.cookie, form: { ticket }, headers: { origin: "https://evil.example" } });
    expect(foreign.res.status).toBe(403);
    expect(foreign.queries).toEqual([]);
  });
});

describe("POST /link refuses", () => {
  it("a post with no ticket, an empty ticket, a ticket in the address or a body that is not a form", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    const before = await everyRow(app);

    await expectRefused(await app.request("/link", { form: {} }), 400, OLD_TICKET_LINE, "no field");
    await expectRefused(await app.request("/link", { form: { ticket: "" } }), 400, OLD_TICKET_LINE, "empty");
    await expectRefused(await app.request("/link", { form: { ticket: "   " } }), 400, OLD_TICKET_LINE, "spaces");
    await expectRefused(await app.request("/link", { form: { code: ticket } }), 400, OLD_TICKET_LINE, "another field");
    await expectRefused(
      await app.request(`/link?ticket=${encodeURIComponent(ticket)}`, { form: {} }),
      400,
      OLD_TICKET_LINE,
      "in the address",
    );
    await expectRefused(
      await app.request("/link", { form: { ticket }, headers: { "content-type": "application/json" } }),
      400,
      OLD_TICKET_LINE,
      "not a form",
    );
    await expectRefused(
      await app.request("/link", { form: { ticket }, headers: { "content-type": "multipart/form-data; boundary=x" } }),
      400,
      OLD_TICKET_LINE,
      "multipart",
    );
    await expectRefused(await app.request("/link", { form: { ticket: `${ticket}${ticket}` } }), 400, OLD_TICKET_LINE, "twice");
    expect(await everyRow(app)).toEqual(before);

    // None of that used the ticket up.
    expect((await app.request("/link", { form: { ticket } })).status).toBe(303);
  });

  it("a ticket made with another secret", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const forged = await signCode(`${TEST_SECRET}-of-another-server`, {
      kind: "link_ticket",
      eventId: "",
      personId: ana.person.id,
      iat: app.clock.now,
    });
    const before = await everyRow(app);
    await expectRefused(await app.request("/link", { form: { ticket: forged } }), 400, OLD_TICKET_LINE);
    expect(await everyRow(app)).toEqual(before);
  });

  it("a ticket from the future", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const early = await signCode(TEST_SECRET, { kind: "link_ticket", eventId: "", personId: ana.person.id, iat: app.clock.now + 3600 });
    const before = await everyRow(app);
    await expectRefused(await app.request("/link", { form: { ticket: early } }), 400, OLD_TICKET_LINE);
    expect(await everyRow(app)).toEqual(before);
  });

  it("a post from another site, and leaves the ticket unused", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const ticket = await ticketFor(app, ana.cookie);
    const before = await everyRow(app);

    for (const origin of ["https://evil.example", "null", "https://thomas.test.evil.example", "http://thomas.test"]) {
      for (const opts of [{}, { as: bob.cookie }]) {
        const res = await app.request("/link", { ...opts, form: { ticket }, headers: { origin } });
        expect(res.status, origin).toBe(403);
        expect(res.headers.getSetCookie(), origin).toEqual([]);
        expect(res.headers.get("location"), origin).toBeNull();
      }
    }
    expect(await everyRow(app)).toEqual(before);
    expect((await personOf(app, bob.cookie))?.id).toBe(bob.person.id);
    expect((await app.request("/link", { form: { ticket } })).status).toBe(303);
  });
});

describe("a removed person cannot be linked", () => {
  it("removed between the scan and the button: no key, no cookie, nothing written", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, ana.person.id);
    const before = await everyRow(app);

    await expectRefused(await app.request("/link", { form: { ticket } }), 403, REMOVED_LINE);
    expect(await everyRow(app)).toEqual(before);
    expect(await keysOf(app)).toEqual([]);
    expect(await spentOf(app)).toEqual([]);
  });

  it("is refused from every device, the person's own devices included", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const phone = cookieFrom(await app.request("/link", { form: { ticket: await ticketFor(app, ana.cookie) } })) as string;
    app.clock.now += CODE_STEP_SECONDS;
    const ticket = await ticketFor(app, ana.cookie);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, ana.person.id);
    const before = await everyRow(app);
    expect(before.spent_tickets?.join()).not.toContain(ticket.split(".")[4]);

    for (const opts of [{}, { as: bob.cookie }, { as: ana.cookie }, { as: phone }]) {
      await expectRefused(await app.request("/link", { ...opts, form: { ticket } }), 403, REMOVED_LINE);
    }
    expect(await everyRow(app)).toEqual(before);
    expect(await keysOf(app)).toHaveLength(1);
  });

  it("removed in the instant between the check and the write: still no key", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    const batch = app.db.batch.bind(app.db);
    let writes = 0;
    app.db.batch = async (statements) => {
      writes += 1;
      // The operator's removal lands after the handler read the person and before it writes the key.
      await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, ana.person.id);
      return batch(statements);
    };

    await expectRefused(await app.request("/link", { form: { ticket } }), 403, REMOVED_LINE);
    expect(writes).toBe(1);
    expect(await keysOf(app)).toEqual([]);
    expect(await spentOf(app)).toEqual([]);
  });

  it("a person who is gone from the database gets no key either", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    await app.db.run("DELETE FROM people WHERE id = ?", ana.person.id);
    const before = await everyRow(app);
    await expectRefused(await app.request("/link", { form: { ticket } }), 400, OLD_TICKET_LINE);
    expect(await everyRow(app)).toEqual(before);
  });

  it("a person deleted in the instant between the check and the write gets no key", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    const batch = app.db.batch.bind(app.db);
    app.db.batch = async (statements) => {
      await app.db.run("DELETE FROM people WHERE id = ?", ana.person.id);
      return batch(statements);
    };
    await expectRefused(await app.request("/link", { form: { ticket } }), 400, OLD_TICKET_LINE);
    expect(await keysOf(app)).toEqual([]);
    expect(await spentOf(app)).toEqual([]);
  });

  it("removed after the link: both devices get the same answer", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const phone = cookieFrom(await app.request("/link", { form: { ticket: await ticketFor(app, ana.cookie) } })) as string;
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, ana.person.id);

    expect(await personOf(app, phone)).toEqual(await personOf(app, ana.cookie));
    expect((await personOf(app, phone))?.removed_at).toBe(app.clock.now);
    for (const path of ["/me/device", "/me/device/live", "/me", "/host"]) {
      const onLaptop = await app.request(path, { as: ana.cookie });
      const onPhone = await app.request(path, { as: phone });
      expect(onPhone.status, path).toBe(onLaptop.status);
      expect(await onPhone.text(), path).toBe(await onLaptop.text());
    }
  });
});

describe("the device that presses the button", () => {
  it("already holds this account: no second key, nothing written, and it lands on its page", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    const before = await everyRow(app);

    const res = await app.request("/link", { as: ana.cookie, form: { ticket } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/me");
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await everyRow(app)).toEqual(before);
    expect(await keysOf(app)).toEqual([]);
  });

  it("is a second device of this account already: no third key", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const phone = cookieFrom(await app.request("/link", { form: { ticket: await ticketFor(app, ana.cookie) } })) as string;
    app.clock.now += 60;
    const again = await ticketFor(app, ana.cookie);
    const before = await everyRow(app);

    for (const cookie of [phone, ana.cookie]) {
      const res = await app.request("/link", { as: cookie, form: { ticket: again } });
      expect(res.status).toBe(303);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    expect(await everyRow(app)).toEqual(before);
    expect(await keysOf(app)).toHaveLength(1);
  });

  it("pressing the button again after it worked makes no second key", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    const phone = cookieFrom(await app.request("/link", { form: { ticket } })) as string;
    const before = await everyRow(app);

    // The browser went back and sent the form again, now with its new cookie.
    const res = await app.request("/link", { as: phone, form: { ticket } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/me");
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(await everyRow(app)).toEqual(before);
  });

  it("holds another account: the cookie is replaced and the other account is untouched", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob", publicUrl: "https://stan.store/bob" });
    const bobBefore = await app.db.first<Record<string, SqlValue>>("SELECT * FROM people WHERE id = ?", bob.person.id);
    const ticket = await ticketFor(app, ana.cookie, bob.cookie);

    const res = await app.request("/link", { as: bob.cookie, form: { ticket } });
    expect(res.status).toBe(303);
    const replaced = cookieFrom(res) as string;
    expect(replaced).not.toBe(bob.cookie);
    expect(replaced).not.toBe(ana.cookie);

    // The device is Ana now.
    expect((await personOf(app, replaced))?.id).toBe(ana.person.id);
    // Bob's account is as it was: the same row, the same key, no key of his in person_keys.
    expect(await app.db.first("SELECT * FROM people WHERE id = ?", bob.person.id)).toEqual(bobBefore);
    expect((await personOf(app, bob.cookie))?.id).toBe(bob.person.id);
    expect(await keysOf(app)).toEqual([
      { key_hash: await sha256Hex(replaced), person_id: ana.person.id, created_at: app.clock.now },
    ]);
    expect(await app.db.all("SELECT id FROM people")).toHaveLength(2);
  });

  it("holds an account with the same name: it is another account, and it gets the key", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana Souza" });
    const namesake = await app.addPerson({ name: "Ana Souza" });
    const ticket = await ticketFor(app, ana.cookie, namesake.cookie);

    const res = await app.request("/link", { as: namesake.cookie, form: { ticket } });
    expect(res.status).toBe(303);
    expect((await personOf(app, cookieFrom(res) as string))?.id).toBe(ana.person.id);
    expect((await keysOf(app)).map((row) => row.person_id)).toEqual([ana.person.id]);
    expect((await personOf(app, namesake.cookie))?.id).toBe(namesake.person.id);
  });

  it("sends an unknown cookie: it is treated as a device with no account", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    const res = await app.request("/link", { as: newSecret(), form: { ticket } });
    expect(res.status).toBe(303);
    expect((await personOf(app, cookieFrom(res) as string))?.id).toBe(ana.person.id);
  });
});

describe("where the button leads", () => {
  it("always to /me, whatever the request asks for", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const ticket = await ticketFor(app, ana.cookie);
    const res = await app.request("/link?to=https://evil.example&next=//evil.example&redirect=/host", {
      form: { ticket, to: "https://evil.example", next: "//evil.example", redirect: "https://evil.example", location: "/host" },
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/me");
  });

  it("the account is the one of the ticket: no field of the form names another", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const ticket = await ticketFor(app, ana.cookie);
    const res = await app.request(`/link?person=${bob.person.id}`, {
      form: { ticket, person: bob.person.id, person_id: bob.person.id, personId: bob.person.id, slug: bob.person.slug, id: bob.person.id },
    });
    expect(res.status).toBe(303);
    expect((await personOf(app, cookieFrom(res) as string))?.id).toBe(ana.person.id);
    expect((await keysOf(app)).map((row) => row.person_id)).toEqual([ana.person.id]);
  });
});
