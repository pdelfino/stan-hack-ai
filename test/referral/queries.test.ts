// The number of queries a page runs must not grow with the number of rows: the real database allows about 50 a request.
import { describe, expect, it } from "vitest";
import type { Referral, SqlValue } from "../../src/types";
import { makeApp, type TestApp } from "../helpers/app";

const BUDGET = 12;

/** Counts every query the app runs during one request (a batch counts as one). */
async function queriesOf(app: TestApp, path: string, opts: { as?: string; method?: string } = {}): Promise<number> {
  const db = app.db;
  const saved = { all: db.all, first: db.first, run: db.run, batch: db.batch };
  const all = db.all.bind(db);
  const first = db.first.bind(db);
  const run = db.run.bind(db);
  const batch = db.batch.bind(db);
  let count = 0;
  db.all = <T>(sql: string, ...params: SqlValue[]) => {
    count += 1;
    return all<T>(sql, ...params);
  };
  db.first = <T>(sql: string, ...params: SqlValue[]) => {
    count += 1;
    return first<T>(sql, ...params);
  };
  db.run = (sql: string, ...params: SqlValue[]) => {
    count += 1;
    return run(sql, ...params);
  };
  db.batch = (statements) => {
    count += 1;
    return batch(statements);
  };
  try {
    await app.request(path, opts);
  } finally {
    Object.assign(db, saved);
  }
  return count;
}

/**
 * Me, and n people I met. Each wrote a link about me and I wrote one about each; each of them also met a
 * third person and wrote a link about them (which shows under "From people you met"). Every link has visits.
 */
async function busyRoom(n: number) {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const me = await app.addPerson({ name: "Ana Souza" });
  const event = await app.addEvent(host.person.id, { title: "Bread Night" });
  await app.addCheckin(event.id, me.person.id);
  for (let i = 0; i < n; i++) {
    const friend = await app.addPerson({ name: `Friend ${i}`, publicUrl: "https://stan.store/friend" });
    const third = await app.addPerson({ name: `Third ${i}` });
    await app.addCheckin(event.id, friend.person.id);
    await app.addCheckin(event.id, third.person.id);
    const ours = await app.addStamp(event.id, me.person.id, friend.person.id);
    const theirs = await app.addStamp(event.id, friend.person.id, third.person.id);
    for (const [who, stamp] of [
      [me, ours],
      [friend, ours],
      [friend, theirs],
    ] as const) {
      const res = await app.request("/referrals", { as: who.cookie, form: { stamp: stamp.id, note: `Bread talk ${i}.` } });
      expect(res.status).toBe(303);
    }
  }
  const links = await app.db.all<Referral>("SELECT * FROM referrals");
  for (const link of links) {
    await app.request(`/r/${link.slug}`);
    await app.request(`/r/${link.slug}/go`);
  }
  return { app, me, links };
}

describe("queries per request", () => {
  it("/me/links runs the same number of queries with 3 links and with 30, within the budget", async () => {
    const small = await busyRoom(3);
    const large = await busyRoom(30);
    expect(large.links).toHaveLength(90);
    const few = await queriesOf(small.app, "/me/links", { as: small.me.cookie });
    const many = await queriesOf(large.app, "/me/links", { as: large.me.cookie });
    expect(many).toBe(few);
    expect(many).toBeLessThanOrEqual(BUDGET);

    const html = await (await large.app.request("/me/links", { as: large.me.cookie })).text();
    expect(html).toContain("Friend 29");
    expect(html).toContain("Third 29");
  });

  it("/me/links with the form runs within the budget", async () => {
    const { app, me } = await busyRoom(3);
    const host = await app.db.first<{ id: string }>("SELECT id FROM people WHERE is_root = 1");
    const event = await app.db.first<{ id: string }>("SELECT id FROM events");
    const late = await app.addPerson({ name: "Late Comer" });
    await app.addCheckin(event?.id ?? "", late.person.id);
    const stamp = await app.addStamp(event?.id ?? "", me.person.id, late.person.id);
    expect(host).not.toBeNull();
    expect(await queriesOf(app, `/me/links?stamp=${stamp.id}`, { as: me.cookie })).toBeLessThanOrEqual(BUDGET);
  });

  it("/r/:slug and /r/:slug/go each run within the budget, the same for few and many visits", async () => {
    const small = await busyRoom(1);
    const large = await busyRoom(30);
    for (const suffix of ["", "/go"]) {
      const few = await queriesOf(small.app, `/r/${small.links[0]?.slug}${suffix}`);
      const many = await queriesOf(large.app, `/r/${large.links[0]?.slug}${suffix}`);
      expect(many).toBe(few);
      expect(many).toBeLessThanOrEqual(BUDGET);
    }
  });
});
