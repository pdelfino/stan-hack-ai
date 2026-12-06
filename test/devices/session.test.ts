// The second key: a second device of the same account (addKey and personFromRequest in src/lib/session.ts).
import { describe, expect, it } from "vitest";
import { COOKIE_MAX_AGE_SECONDS, COOKIE_NAME } from "../../src/config";
import { newSecret, sha256Hex } from "../../src/lib/ids";
import { addKey, personFromRequest } from "../../src/lib/session";
import type { SqlValue, Statement } from "../../src/types";
import { makeApp, TEST_ORIGIN, type TestApp } from "../helpers/app";
import { counted, everyRow, personOf } from "./util";

function ctxOf(app: TestApp, origin = TEST_ORIGIN) {
  return { db: app.db, now: () => app.clock.now, origin };
}

/** The secret in a Set-Cookie value. */
function secretOf(setCookie: string): string {
  const pair = setCookie.split(";")[0] as string;
  expect(pair.startsWith(`${COOKIE_NAME}=`)).toBe(true);
  return pair.slice(COOKIE_NAME.length + 1);
}

interface KeyRow {
  key_hash: string;
  person_id: string;
  created_at: number;
}

const allKeys = (app: TestApp) => app.db.all<KeyRow>("SELECT key_hash, person_id, created_at FROM person_keys");
const peopleRows = (app: TestApp) => app.db.all<Record<string, SqlValue>>("SELECT * FROM people ORDER BY id");

describe("a key of a second device", () => {
  it("gives exactly the person the first key gives", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana Souza", publicUrl: "https://stan.store/ana", root: true });
    const second = secretOf(await addKey(ctxOf(app), ana.person.id));
    expect(second).not.toBe(ana.cookie);

    const viaFirst = await personOf(app, ana.cookie);
    const viaSecond = await personOf(app, second);
    expect(viaFirst).toEqual(ana.person);
    expect(viaSecond).toEqual(viaFirst);
    expect(Object.keys(viaSecond ?? {}).sort()).toEqual(Object.keys(ana.person).sort());
    expect(viaSecond).not.toHaveProperty("key_hash");
    expect(viaSecond).not.toHaveProperty("person_id");
  });

  it("gives the same answer for a removed person", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const second = secretOf(await addKey(ctxOf(app), ana.person.id));
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now + 7, ana.person.id);

    const viaFirst = await personOf(app, ana.cookie);
    const viaSecond = await personOf(app, second);
    expect(viaFirst?.removed_at).toBe(app.clock.now + 7);
    expect(viaSecond).toEqual(viaFirst);
  });

  it("is stored as the SHA-256 of the secret, and the secret is nowhere in the database", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    app.clock.now += 90;
    const second = secretOf(await addKey(ctxOf(app), ana.person.id));

    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await allKeys(app)).toEqual([
      { key_hash: await sha256Hex(second), person_id: ana.person.id, created_at: app.clock.now },
    ]);
    expect(JSON.stringify(await everyRow(app))).not.toContain(second);
  });

  it("leaves the first key as it is: the first device keeps working", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const before = await peopleRows(app);
    await addKey(ctxOf(app), ana.person.id);
    await addKey(ctxOf(app), ana.person.id);

    expect(await peopleRows(app)).toEqual(before);
    expect(before[0]?.key_hash).toBe(await sha256Hex(ana.cookie));
    expect((await personOf(app, ana.cookie))?.id).toBe(ana.person.id);
  });

  it("is one of many: every key of a person is a secret of its own, and each of them works", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const phone = secretOf(await addKey(ctxOf(app), ana.person.id));
    const tablet = secretOf(await addKey(ctxOf(app), ana.person.id));

    expect(new Set([ana.cookie, phone, tablet]).size).toBe(3);
    expect(await allKeys(app)).toHaveLength(2);
    for (const key of [ana.cookie, phone, tablet]) expect((await personOf(app, key))?.id).toBe(ana.person.id);
    expect(await app.db.all("SELECT id FROM people")).toHaveLength(1);
  });

  it("signs in as its own person and as nobody else", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const anaPhone = secretOf(await addKey(ctxOf(app), ana.person.id));
    const bobPhone = secretOf(await addKey(ctxOf(app), bob.person.id));

    expect((await personOf(app, anaPhone))?.id).toBe(ana.person.id);
    expect((await personOf(app, bobPhone))?.id).toBe(bob.person.id);
    expect((await personOf(app, ana.cookie))?.id).toBe(ana.person.id);
    expect((await personOf(app, bob.cookie))?.id).toBe(bob.person.id);
  });

  it("has a cookie with the attributes of the first one", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const overHttps = (await addKey(ctxOf(app, "https://thomas.example.dev"), ana.person.id)).split(";").map((part) => part.trim());
    expect(overHttps[0]).toMatch(new RegExp(`^${COOKIE_NAME}=[A-Za-z0-9_-]{43}$`));
    expect(overHttps).toContain("HttpOnly");
    expect(overHttps).toContain("SameSite=Lax");
    expect(overHttps).toContain("Path=/");
    expect(overHttps).toContain(`Max-Age=${COOKIE_MAX_AGE_SECONDS}`);
    expect(overHttps).toContain("Secure");

    const onTheLaptop = await addKey(ctxOf(app, "http://localhost:8787"), ana.person.id);
    expect(onTheLaptop).not.toMatch(/secure/i);
  });
});

describe("what is not a key", () => {
  it("an unknown secret gives nobody, also when people have second keys", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    await addKey(ctxOf(app), ana.person.id);
    expect(await personOf(app, newSecret())).toBeNull();
  });

  it("what the database holds is not enough to sign in: a stored hash is not a key", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const second = secretOf(await addKey(ctxOf(app), ana.person.id));
    const stored = (await allKeys(app))[0]?.key_hash as string;
    const firstStored = await sha256Hex(ana.cookie);

    expect(stored).toBe(await sha256Hex(second));
    expect(await personOf(app, stored)).toBeNull();
    expect(await personOf(app, firstStored)).toBeNull();
    expect(await personOf(app, ana.person.id.repeat(3))).toBeNull();
  });

  it("a cookie that is not shaped like one of ours is refused without asking the database", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    await addKey(ctxOf(app), ana.person.id);
    app.db.first = () => {
      throw new Error("the database was asked");
    };
    for (const value of ["", "short", "' OR 1=1 --", `${"x".repeat(500)}`, "%' UNION SELECT * FROM person_keys --"]) {
      const req = new Request(`${TEST_ORIGIN}/me`, { headers: { cookie: `${COOKIE_NAME}=${value}` } });
      expect(await personFromRequest(req, app.db), value.slice(0, 20)).toBeNull();
    }
  });
});

describe("addKey writes all or nothing", () => {
  const spend = (nonce: string, at: number): Statement => ({
    sql: "INSERT INTO spent_tickets (nonce, spent_at) VALUES (?, ?)",
    params: [nonce, at],
  });

  it("writes the statements it is given and the key together", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const second = secretOf(await addKey(ctxOf(app), ana.person.id, [spend("nonce-one", app.clock.now)]));
    expect(await app.db.all("SELECT nonce FROM spent_tickets")).toEqual([{ nonce: "nonce-one" }]);
    expect((await personOf(app, second))?.id).toBe(ana.person.id);
  });

  it("writes no key when a statement before it fails", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    await addKey(ctxOf(app), ana.person.id, [spend("nonce-one", app.clock.now)]);
    const before = await everyRow(app);

    await expect(addKey(ctxOf(app), ana.person.id, [spend("nonce-one", app.clock.now)])).rejects.toThrow(/UNIQUE constraint failed/);
    expect(await everyRow(app)).toEqual(before);
    expect(await allKeys(app)).toHaveLength(1);
  });

  it("writes nothing at all for a person who does not exist", async () => {
    const app = await makeApp();
    await app.addPerson({ name: "Ana" });
    const before = await everyRow(app);

    await expect(addKey(ctxOf(app), "nobodyatall22", [spend("nonce-two", app.clock.now)])).rejects.toThrow(/FOREIGN KEY/);
    expect(await everyRow(app)).toEqual(before);
    expect(await app.db.all("SELECT nonce FROM spent_tickets")).toEqual([]);
  });
});

describe("the cost of the lookup", () => {
  it("a request with the cookie of a first device runs one query for the session, and a second device runs no more", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const second = secretOf(await addKey(ctxOf(app), ana.person.id));

    // The code fragment asks the database nothing of its own: what is counted is the session.
    const first = await counted(app, "/me/device/live", { as: ana.cookie });
    expect(first.res.status).toBe(200);
    expect(first.queries).toHaveLength(1);

    const other = await counted(app, "/me/device/live", { as: second });
    expect(other.res.status).toBe(200);
    expect(other.queries).toHaveLength(1);

    const unknown = await counted(app, "/me/device/live", { as: newSecret() });
    expect(unknown.res.status).toBe(403);
    expect(unknown.queries).toHaveLength(1);

    const none = await counted(app, "/me/device/live");
    expect(none.res.status).toBe(403);
    expect(none.queries).toHaveLength(0);
  });

  it("a page costs a second device exactly what it costs the first", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Hana Host", root: true });
    const event = await app.addEvent(host.person.id);
    const phone = secretOf(await addKey(ctxOf(app), host.person.id));

    for (const path of ["/", "/me", "/me/links", "/host", `/e/${event.id}`, `/e/${event.id}/host`, `/p/${host.person.slug}`]) {
      const first = await counted(app, path, { as: host.cookie });
      const second = await counted(app, path, { as: phone });
      expect(second.res.status, path).toBe(first.res.status);
      expect(second.queries, path).toEqual(first.queries);
    }
  });

  it("personFromRequest asks the database once, with one read", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const second = secretOf(await addKey(ctxOf(app), ana.person.id));
    const first = app.db.first.bind(app.db);
    let reads = 0;
    app.db.first = <T>(sql: string, ...params: SqlValue[]) => {
      reads += 1;
      return first<T>(sql, ...params);
    };
    const forbidden = (): never => {
      throw new Error("the session lookup is one read");
    };
    app.db.all = forbidden;
    app.db.run = forbidden;
    app.db.batch = forbidden;

    for (const [key, expected] of [
      [ana.cookie, ana.person.id],
      [second, ana.person.id],
      [newSecret(), undefined],
    ] as const) {
      reads = 0;
      expect((await personOf(app, key))?.id).toBe(expected);
      expect(reads).toBe(1);
    }
  });

  it("the lookup goes through an index in both tables: no table is read from end to end", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const { queries } = await counted(app, "/me/device/live", { as: ana.cookie });
    const hash = await sha256Hex(ana.cookie);
    const plan = await app.db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${queries[0]}`, hash, hash);
    const steps = plan.map((row) => row.detail);

    expect(steps.filter((step) => step.includes("SCAN"))).toEqual([]);
    expect(steps.filter((step) => step.startsWith("SEARCH") && step.includes("INDEX"))).toHaveLength(3);
  });

  it("the first key is looked up first: a hash in both tables signs in as the person of people", async () => {
    // This cannot happen with secrets of 32 random bytes. It pins the order of the two parts of the lookup.
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    await app.db.run(
      "INSERT INTO person_keys (key_hash, person_id, created_at) VALUES (?, ?, ?)",
      await sha256Hex(ana.cookie),
      bob.person.id,
      app.clock.now,
    );
    expect((await personOf(app, ana.cookie))?.id).toBe(ana.person.id);
  });
});
