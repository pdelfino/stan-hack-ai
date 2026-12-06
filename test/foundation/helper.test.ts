// The test helper is what every other slice builds its tests on, so its own promises are tested here.
import { describe, expect, it } from "vitest";
import { COOKIE_NAME, EVENT_DEFAULT_HOURS, STAMP_TTL_SECONDS } from "../../src/config";
import { getActiveCheckin, getEvent, pairKey } from "../../src/domain/read";
import { redirect } from "../../src/lib/http";
import { personFromRequest, sessionCookie } from "../../src/lib/session";
import { cookieFrom, makeApp, TEST_ORIGIN, TEST_SECRET } from "../helpers/app";

describe("makeApp", () => {
  it("starts with every table of the migrations and no row", async () => {
    const app = await makeApp();
    const tables = await app.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
    const names = tables.map((table) => table.name);
    // The tables of migrations/0001_init.sql. A later migration may add more.
    expect(names).toEqual(expect.arrayContaining(["checkins", "events", "flags", "people", "referrals", "stamps", "visits"]));
    for (const name of names) {
      expect(await app.db.first<{ n: number }>(`SELECT count(*) AS n FROM ${name}`), name).toEqual({ n: 0 });
    }
  });

  it("gives each test its own database", async () => {
    const first = await makeApp();
    const second = await makeApp();
    await first.addPerson({ name: "Ana" });
    expect(await first.db.all("SELECT id FROM people")).toHaveLength(1);
    expect(await second.db.all("SELECT id FROM people")).toEqual([]);
  });

  it("turns foreign keys on, as D1 does", async () => {
    const app = await makeApp();
    await expect(app.db.run("INSERT INTO checkins (event_id, person_id, created_at) VALUES (?, ?, ?)", "noevent", "nobody", 1)).rejects.toThrow(
      /FOREIGN KEY constraint failed/,
    );
  });

  it("starts the clock at 1_800_000_000 and lets a test move it", async () => {
    const app = await makeApp();
    expect(app.clock.now).toBe(1_800_000_000);
    app.clock.now += 60;
    const { person } = await app.addPerson();
    expect(person.created_at).toBe(1_800_000_060);
  });

  it("gives the app the test secret and the test origin", async () => {
    const app = await makeApp();
    expect(app.env.CODE_SECRET).toBe(TEST_SECRET);
    expect(app.env.APP_ORIGIN).toBe(TEST_ORIGIN);
    expect(() => app.env.DB.prepare("SELECT 1")).toThrow(/deps\.db/);
  });

  it("fails loudly when a test reaches the network", async () => {
    const app = await makeApp();
    expect(() => app.outbound.handler("https://openrouter.ai/api/v1/chat/completions")).toThrow(/reached the network \(openrouter\.ai\)/);
    await expect(app.deps.fetch("https://openrouter.ai/api/v1/chat/completions")).rejects.toThrow(/reached the network/);
  });

  it("gives the app the clock of the test, not the clock of the machine", async () => {
    const app = await makeApp();
    expect(app.deps.now()).toBe(1_800_000_000);
    app.clock.now += 3600;
    expect(app.deps.now()).toBe(1_800_003_600);
  });

  it("answers the app's outbound requests with the handler of the test", async () => {
    const app = await makeApp();
    const seen: Array<{ url: string; method: string | undefined }> = [];
    app.outbound.handler = (url, init) => {
      seen.push({ url, method: init?.method });
      return new Response("from the test", { status: 203 });
    };
    const res = await app.deps.fetch("https://openrouter.ai/api/v1/chat/completions", { method: "POST" });
    expect(res.status).toBe(203);
    expect(await res.text()).toBe("from the test");
    await app.deps.fetch(new URL("https://stan.store/ana"));
    await app.deps.fetch(new Request("https://github.com/ana"));
    expect(seen).toEqual([
      { url: "https://openrouter.ai/api/v1/chat/completions", method: "POST" },
      { url: "https://stan.store/ana", method: undefined },
      { url: "https://github.com/ana", method: undefined },
    ]);
  });

  it("gives the app the same database, environment and clock that the test holds", async () => {
    const app = await makeApp();
    expect(app.deps.db).toBe(app.db);
    expect(app.deps.env).toBe(app.env);
  });

  it("finishes the work handed to waitUntil before request returns, and survives its failure", async () => {
    const app = await makeApp();
    let finished = false;
    app.deps.waitUntil(
      new Promise<void>((resolve) => {
        setTimeout(() => {
          finished = true;
          resolve();
        }, 20);
      }),
    );
    app.deps.waitUntil(Promise.reject(new Error("background work failed")));
    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(finished).toBe(true);
  });
});

describe("the test database behaves like D1", () => {
  it("run returns the number of changed rows", async () => {
    const app = await makeApp();
    await app.addPerson({ name: "Ana" });
    await app.addPerson({ name: "Bruno" });
    expect(await app.db.run("UPDATE people SET name = ? WHERE name = ?", "Carla", "Nobody")).toEqual({ changes: 0 });
    expect(await app.db.run("UPDATE people SET is_root = 1")).toEqual({ changes: 2 });
    expect(await app.db.run("DELETE FROM people WHERE name = ?", "Ana")).toEqual({ changes: 1 });
  });

  it("an insert that is ignored changes no row", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ root: true })).person;
    const event = await app.addEvent(host.id);
    const again = await app.db.run("INSERT OR IGNORE INTO checkins (event_id, person_id, created_at) VALUES (?, ?, ?)", event.id, host.id, 5);
    expect(again).toEqual({ changes: 0 });
  });

  it("first gives the first row or null, all gives every row", async () => {
    const app = await makeApp();
    await app.addPerson({ name: "Ana" });
    await app.addPerson({ name: "Bruno" });
    expect(await app.db.first("SELECT name FROM people ORDER BY name")).toEqual({ name: "Ana" });
    expect(await app.db.first("SELECT name FROM people WHERE name = ?", "Nobody")).toBeNull();
    expect(await app.db.all("SELECT name FROM people ORDER BY name DESC")).toEqual([{ name: "Bruno" }, { name: "Ana" }]);
  });

  it("refuses BEGIN and COMMIT, which D1 does not have: all or nothing is db.batch", async () => {
    const app = await makeApp();
    await expect(app.db.run("BEGIN")).rejects.toThrow(/db\.batch/);
    await expect(app.db.run("  commit")).rejects.toThrow(/db\.batch/);
    await expect(app.db.batch([{ sql: "SAVEPOINT x", params: [] }])).rejects.toThrow(/db\.batch/);
  });

  it("refuses more than 100 values in one statement, as D1 does", async () => {
    const app = await makeApp();
    const marks = (count: number) => Array.from({ length: count }, () => "?").join(", ");
    const values = (count: number) => Array.from({ length: count }, (_, index) => `id${index}`);
    expect(await app.db.all(`SELECT id FROM people WHERE id IN (${marks(100)})`, ...values(100))).toEqual([]);
    await expect(app.db.all(`SELECT id FROM people WHERE id IN (${marks(101)})`, ...values(101))).rejects.toThrow(/at most 100/);
  });
});

describe("request", () => {
  it("sends the cookie of the person given in as", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson({ name: "Ana" });
    expect(await (await app.request("/", { as: cookie })).text()).toContain('href="/me/links"');
    expect(await (await app.request("/")).text()).not.toContain('href="/me/links"');
  });

  it("sends a form as a POST from our own origin", async () => {
    const app = await makeApp();
    const res = await app.request("/host", { form: { name: "Ana" } });
    expect(res.status).not.toBe(404);
    expect(await res.text()).not.toContain("sent from another site");
  });

  it("lets the headers of a test win over its own", async () => {
    const app = await makeApp();
    const res = await app.request("/host", { form: { name: "Ana" }, headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
  });

  it("does not add an Origin to a request without a form", async () => {
    const app = await makeApp();
    expect((await app.request("/host", { method: "POST" })).status).toBe(403);
  });
});

describe("addPerson", () => {
  it("returns the person and a cookie that signs in as them", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson({ name: "Ana Souza", publicUrl: "https://stan.store/ana" });
    const req = new Request(`${TEST_ORIGIN}/me`, { headers: { cookie: `${COOKIE_NAME}=${cookie}` } });
    expect(await personFromRequest(req, app.db)).toEqual(person);
    expect(person).toMatchObject({ name: "Ana Souza", public_url: "https://stan.store/ana", is_root: 0, removed_at: null });
    expect(person).not.toHaveProperty("key_hash");
  });

  it("makes a host when asked", async () => {
    const app = await makeApp();
    expect((await app.addPerson({ root: true })).person.is_root).toBe(1);
    expect((await app.addPerson()).person.is_root).toBe(0);
  });

  it("gives people without a name different names", async () => {
    const app = await makeApp();
    const first = (await app.addPerson()).person;
    const second = (await app.addPerson()).person;
    expect(first.name).not.toBe(second.name);
    expect(first.id).not.toBe(second.id);
  });
});

describe("addEvent, addCheckin and addStamp", () => {
  it("addEvent opens an event now for the default hours and checks the host in", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ root: true })).person;
    const event = await app.addEvent(host.id);
    expect(event).toMatchObject({
      host_id: host.id,
      opens_at: app.clock.now,
      closes_at: app.clock.now + EVENT_DEFAULT_HOURS * 3600,
      created_at: app.clock.now,
    });
    expect(await getEvent(app.db, event.id)).toEqual(event);
    expect(await getActiveCheckin(app.db, event.id, host.id)).toMatchObject({ created_at: app.clock.now, removed_at: null });
  });

  it("addEvent takes a title, a city and its own times", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ root: true })).person;
    const event = await app.addEvent(host.id, { title: "HackAI", city: "Montreal", opensAt: 100, closesAt: 200 });
    expect(await getEvent(app.db, event.id)).toMatchObject({ title: "HackAI", city: "Montreal", opens_at: 100, closes_at: 200 });
  });

  it("addEvent refuses a host who does not exist", async () => {
    const app = await makeApp();
    await expect(app.addEvent("nobody")).rejects.toThrow(/FOREIGN KEY/);
    expect(await app.db.all("SELECT id FROM events")).toEqual([]);
  });

  it("addCheckin checks a person in at the time of the clock", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ root: true })).person;
    const ana = (await app.addPerson({ name: "Ana" })).person;
    const event = await app.addEvent(host.id);
    expect(await getActiveCheckin(app.db, event.id, ana.id)).toBeNull();
    app.clock.now += 10;
    await app.addCheckin(event.id, ana.id);
    expect(await getActiveCheckin(app.db, event.id, ana.id)).toEqual({
      event_id: event.id,
      person_id: ana.id,
      created_at: app.clock.now,
      removed_at: null,
    });
  });

  it("addStamp makes a completed stamp with its expiry", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ root: true })).person;
    const ana = (await app.addPerson({ name: "Ana" })).person;
    const event = await app.addEvent(host.id);
    const stamp = await app.addStamp(event.id, host.id, ana.id);
    expect(stamp).toMatchObject({
      event_id: event.id,
      a_id: host.id,
      b_id: ana.id,
      pair_key: pairKey(event.id, host.id, ana.id),
      created_at: app.clock.now,
      a_ok_at: app.clock.now,
      b_ok_at: app.clock.now,
      completed_at: app.clock.now,
      expires_at: app.clock.now + STAMP_TTL_SECONDS,
    });
    expect(await app.db.first("SELECT * FROM stamps WHERE id = ?", stamp.id)).toEqual(stamp);
  });

  it("addStamp makes a pending stamp when asked", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ root: true })).person;
    const ana = (await app.addPerson({ name: "Ana" })).person;
    const event = await app.addEvent(host.id);
    const stamp = await app.addStamp(event.id, host.id, ana.id, { completed: false });
    expect(stamp).toMatchObject({ a_ok_at: null, b_ok_at: null, completed_at: null, expires_at: null });
    expect(await app.db.first("SELECT * FROM stamps WHERE id = ?", stamp.id)).toEqual(stamp);
  });

  it("the same pair cannot be stamped twice at one event, in either order", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ root: true })).person;
    const ana = (await app.addPerson({ name: "Ana" })).person;
    const event = await app.addEvent(host.id);
    await app.addStamp(event.id, host.id, ana.id);
    await expect(app.addStamp(event.id, ana.id, host.id)).rejects.toThrow(/UNIQUE constraint failed: stamps\.pair_key/);
  });
});

describe("cookieFrom", () => {
  it("gives the value of the session cookie a response sets", () => {
    const res = redirect("/host", sessionCookie("the-value-of-the-cookie", TEST_ORIGIN));
    expect(cookieFrom(res)).toBe("the-value-of-the-cookie");
  });

  it("finds it among other cookies", () => {
    const res = new Response(null);
    res.headers.append("set-cookie", "theme=dark; Path=/");
    res.headers.append("set-cookie", `${COOKIE_NAME}=abc123; Path=/; HttpOnly`);
    expect(cookieFrom(res)).toBe("abc123");
  });

  it("gives null when the response sets no session cookie", () => {
    expect(cookieFrom(new Response("x"))).toBeNull();
    expect(cookieFrom(redirect("/host", "theme=dark; Path=/"))).toBeNull();
    expect(cookieFrom(redirect("/host", `${COOKIE_NAME}_other=abc; Path=/`))).toBeNull();
  });
});
