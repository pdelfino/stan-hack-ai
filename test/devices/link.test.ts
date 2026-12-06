// The other device: GET /link/:code, the page it lands on after the scan. It never changes state.
import { describe, expect, it } from "vitest";
import { CODE_MAX_AGE_SECONDS, CODE_STEP_SECONDS, TICKET_MAX_AGE_SECONDS } from "../../src/config";
import { type CodeKind, signCode, verifyCode } from "../../src/lib/codes";
import { newId, newSecret } from "../../src/lib/ids";
import { addKey } from "../../src/lib/session";
import {
  OLD_CODE_LINE,
  OWN_ACCOUNT_LINE,
  REMOVED_LINE,
  SAME_ACCOUNT_LINE,
  SWITCH_BUTTON,
  stopUsingLine,
  USE_BUTTON,
  useAccountLine,
} from "../../src/routes/device";
import { esc } from "../../src/ui/html";
import { makeApp, TEST_ORIGIN, TEST_SECRET, type TestApp } from "../helpers/app";
import { everyRow, shownCode, ticketFrom } from "./util";

const OTHER_SECRET = `${TEST_SECRET}-of-another-server`;

/** The time a code was issued at, read from its second part. */
function issuedAt(code: string): number {
  return Number.parseInt(code.split(".")[1] as string, 36);
}

async function secondKey(app: TestApp, personId: string): Promise<string> {
  const setCookie = await addKey({ db: app.db, now: () => app.clock.now, origin: TEST_ORIGIN }, personId);
  return (setCookie.split(";")[0] as string).split("=")[1] as string;
}

describe("GET /link/:code with a good code", () => {
  it("asks the question with the name and gives one button that carries a link_ticket for that person", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana Souza" });
    const code = await shownCode(app, ana.cookie);
    app.clock.now += 4;
    const res = await app.request(`/link/${code}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`<h1>${esc(useAccountLine("Ana Souza"))}</h1>`);
    expect(html).toContain(esc(OWN_ACCOUNT_LINE));
    expect(html).toContain('<form method="post" action="/link">');
    expect(html).toContain(`<button class="btn" type="submit">${esc(USE_BUTTON)}</button>`);
    expect(html.match(/<form/g)).toHaveLength(1);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html.match(/<input/g)).toHaveLength(1);

    const ticket = await verifyCode(TEST_SECRET, ticketFrom(html), {
      kind: "link_ticket",
      now: app.clock.now,
      maxAgeSeconds: TICKET_MAX_AGE_SECONDS,
    });
    // The ticket carries the time of the code, not the time of the scan 4 seconds later.
    expect(ticket).toEqual({ ok: true, kind: "link_ticket", eventId: "", personId: ana.person.id, iat: issuedAt(code) });
    expect(issuedAt(code)).toBe(app.clock.now - 4);
    // A device with no account loses nothing: no sentence about another account.
    expect(html).not.toContain('class="notice"');
  });

  it("writes nothing, sets no cookie and is not kept by the browser, with GET or HEAD", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const code = await shownCode(app, ana.cookie);
    const before = await everyRow(app);
    for (const method of ["GET", "HEAD"]) {
      for (const opts of [{}, { as: bob.cookie }, { as: ana.cookie }, { as: newSecret() }]) {
        const res = await app.request(`/link/${code}`, { ...opts, method });
        expect(res.status).toBe(200);
        expect(res.headers.getSetCookie()).toEqual([]);
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(await everyRow(app), method).toEqual(before);
      }
    }
    expect(before.person_keys).toEqual([]);
    expect(before.spent_tickets).toEqual([]);
  });

  it("is still good at exactly the limit, and refused one second later", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    app.clock.now += 11;
    const code = await shownCode(app, ana.cookie);

    app.clock.now = issuedAt(code) + CODE_MAX_AGE_SECONDS;
    const atTheLimit = await app.request(`/link/${code}`);
    expect(atTheLimit.status).toBe(200);
    expect(ticketFrom(await atTheLimit.text())).toBeTruthy();

    app.clock.now = issuedAt(code) + CODE_MAX_AGE_SECONDS + 1;
    const before = await everyRow(app);
    const late = await app.request(`/link/${code}`);
    expect(late.status).toBe(400);
    const html = await late.text();
    expect(html).toContain(esc(OLD_CODE_LINE));
    expect(html).not.toContain('name="ticket"');
    expect(html).not.toContain("<form");
    expect(await everyRow(app)).toEqual(before);
  });

  it("a code 31 seconds old gives no ticket", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const code = await signCode(TEST_SECRET, { kind: "link", eventId: "", personId: ana.person.id, iat: app.clock.now - 31 });
    const res = await app.request(`/link/${code}`);
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain(esc(OLD_CODE_LINE));
    expect(html).not.toContain('name="ticket"');
    // The name of the person is not given away by an old code.
    expect(html).not.toContain("Ana");
  });

  it("gives every scan of one code the same ticket, whoever scans and whenever, and the next code another one", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const code = await shownCode(app, ana.cookie);
    const first = ticketFrom(await (await app.request(`/link/${code}`)).text());
    app.clock.now += 9;
    const later = ticketFrom(await (await app.request(`/link/${code}`)).text());
    const elsewhere = ticketFrom(await (await app.request(`/link/${code}`, { as: bob.cookie })).text());
    expect(later).toBe(first);
    expect(elsewhere).toBe(first);

    app.clock.now = issuedAt(code) + CODE_STEP_SECONDS;
    const nextCode = await shownCode(app, ana.cookie);
    expect(nextCode).not.toBe(code);
    expect(ticketFrom(await (await app.request(`/link/${nextCode}`)).text())).not.toBe(first);
  });
});

describe("GET /link/:code on a device that has an account", () => {
  it("says the device will stop using the other account", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana Souza" });
    const bob = await app.addPerson({ name: "Bob Lima" });
    const code = await shownCode(app, ana.cookie);
    const html = await (await app.request(`/link/${code}`, { as: bob.cookie })).text();
    expect(html).toContain(esc(useAccountLine("Ana Souza")));
    expect(html).toContain(`<p class="notice">${esc(stopUsingLine("Bob Lima"))}</p>`);
    expect(html.indexOf(esc(stopUsingLine("Bob Lima")))).toBeLessThan(html.indexOf("<form"));
    // The one button takes an account away from this device: it is the danger button, with words of its own.
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain(`<button class="btn btn-danger" type="submit">${esc(SWITCH_BUTTON)}</button>`);
    expect(html).not.toContain(`>${esc(USE_BUTTON)}<`);
    const ticket = await verifyCode(TEST_SECRET, ticketFrom(html), {
      kind: "link_ticket",
      now: app.clock.now,
      maxAgeSeconds: TICKET_MAX_AGE_SECONDS,
    });
    // The ticket is for the account of the code, never for the account the device holds.
    expect(ticket.ok && ticket.personId).toBe(ana.person.id);
  });

  it("says so when the device already uses this account, and gives no button", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const phone = await secondKey(app, ana.person.id);
    const code = await shownCode(app, ana.cookie);
    const before = await everyRow(app);
    for (const cookie of [ana.cookie, phone]) {
      const res = await app.request(`/link/${code}`, { as: cookie });
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(esc(SAME_ACCOUNT_LINE));
      expect(html).not.toContain('name="ticket"');
      expect(html).not.toContain("<form");
      expect(html).not.toContain("<button");
    }
    expect(await everyRow(app)).toEqual(before);
  });

  it("takes two accounts with the same name for two accounts", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana Souza" });
    const namesake = await app.addPerson({ name: "Ana Souza" });
    const code = await shownCode(app, ana.cookie);
    const html = await (await app.request(`/link/${code}`, { as: namesake.cookie })).text();
    expect(html).not.toContain(esc(SAME_ACCOUNT_LINE));
    expect(html).toContain(esc(stopUsingLine("Ana Souza")));
    const ticket = await verifyCode(TEST_SECRET, ticketFrom(html), {
      kind: "link_ticket",
      now: app.clock.now,
      maxAgeSeconds: TICKET_MAX_AGE_SECONDS,
    });
    expect(ticket.ok && ticket.personId).toBe(ana.person.id);
  });

  it("escapes both names", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: '<script>alert("a")</script>' });
    const bob = await app.addPerson({ name: "<img src=x onerror=alert(1)>" });
    const code = await shownCode(app, ana.cookie);
    for (const cookie of [bob.cookie, ana.cookie]) {
      const html = await (await app.request(`/link/${code}`, { as: cookie })).text();
      expect(html).not.toContain("<script>alert");
      expect(html).not.toContain("<img");
      expect(html).toContain("&lt;script&gt;alert(&quot;a&quot;)&lt;/script&gt;");
    }
    const html = await (await app.request(`/link/${code}`, { as: bob.cookie })).text();
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("GET /link/:code with a code that is not a good link code", () => {
  it("gives no ticket for a broken code, a code of another kind, another secret or another person", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Hana Host", root: true });
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const event = await app.addEvent(host.person.id);
    const now = app.clock.now;
    const good = await shownCode(app, ana.cookie);
    const parts = good.split(".");

    const bad: Record<string, string> = {
      "nothing like a code": "hello",
      "a good code cut short": good.slice(0, -1),
      "a good code with one more character": `${good}A`,
      "the person changed to another person": [parts[0], parts[1], parts[2], bob.person.id, parts[4]].join("."),
      "the time changed": [parts[0], (now + 1).toString(36), parts[2], parts[3], parts[4]].join("."),
      "an event put in": [parts[0], parts[1], event.id, parts[3], parts[4]].join("."),
      "signed with another secret": await signCode(OTHER_SECRET, { kind: "link", eventId: "", personId: ana.person.id, iat: now }),
      "from the future": await signCode(TEST_SECRET, { kind: "link", eventId: "", personId: ana.person.id, iat: now + 3600 }),
      "a person who does not exist": await signCode(TEST_SECRET, { kind: "link", eventId: "", personId: newId(), iat: now }),
      "a link ticket in place of a code": await signCode(TEST_SECRET, {
        kind: "link_ticket",
        eventId: "",
        personId: ana.person.id,
        iat: now,
      }),
    };
    for (const kind of ["checkin", "checkin_ticket"] as CodeKind[]) {
      bad[`a ${kind} code`] = await signCode(TEST_SECRET, { kind, eventId: event.id, personId: "", iat: now });
    }
    for (const kind of ["stamp", "stamp_ticket"] as CodeKind[]) {
      bad[`a ${kind} code`] = await signCode(TEST_SECRET, { kind, eventId: event.id, personId: ana.person.id, iat: now });
    }

    const before = await everyRow(app);
    for (const [what, code] of Object.entries(bad)) {
      for (const opts of [{}, { as: bob.cookie }]) {
        const res = await app.request(`/link/${encodeURIComponent(code)}`, opts);
        expect(res.status, what).toBe(400);
        const html = await res.text();
        expect(html, what).toContain(esc(OLD_CODE_LINE));
        expect(html, what).not.toContain('name="ticket"');
        expect(html, what).not.toContain("<form");
        expect(res.headers.getSetCookie(), what).toEqual([]);
      }
    }
    expect(await everyRow(app)).toEqual(before);
  });

  it("gives no ticket for a removed person", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const code = await shownCode(app, ana.cookie);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, ana.person.id);
    const before = await everyRow(app);
    for (const opts of [{}, { as: bob.cookie }, { as: ana.cookie }]) {
      const res = await app.request(`/link/${code}`, opts);
      expect(res.status).toBe(403);
      const html = await res.text();
      expect(html).toContain(esc(REMOVED_LINE));
      expect(html).not.toContain('name="ticket"');
      expect(html).not.toContain("<form");
    }
    expect(await everyRow(app)).toEqual(before);
  });

  it("has no page without a code", async () => {
    const app = await makeApp();
    expect((await app.request("/link")).status).toBe(404);
    expect((await app.request("/link/")).status).toBe(404);
    expect((await app.request("/link/a/b")).status).toBe(404);
  });
});
