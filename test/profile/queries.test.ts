// The real database allows about 50 queries per request. A page must not run one query per person it shows.
import { describe, expect, it } from "vitest";
import type { Person } from "../../src/types";
import { makeApp, type TestApp } from "../helpers/app";

const BUDGET = 12;

/** Counts every query the app sends to the test database (all, first, run, and each statement of a batch). */
function countQueries(app: TestApp): { count: number } {
  const counter = { count: 0 };
  const db = app.db;
  const all = db.all.bind(db);
  const first = db.first.bind(db);
  const run = db.run.bind(db);
  const batch = db.batch.bind(db);
  db.all = (sql, ...params) => {
    counter.count += 1;
    return all(sql, ...params);
  };
  db.first = (sql, ...params) => {
    counter.count += 1;
    return first(sql, ...params);
  };
  db.run = (sql, ...params) => {
    counter.count += 1;
    return run(sql, ...params);
  };
  db.batch = (statements) => {
    counter.count += statements.length;
    return batch(statements);
  };
  return counter;
}

/**
 * A host, Ana, and a viewer. Ana stamped with n people, the viewer stamped with the same n people, and each of those
 * n people wrote a sentence about Ana. So Ana has n + 1 confirmers (the door too), the viewer and Ana have n people in
 * common, and /me of Ana lists n people.
 */
async function crowd(n: number): Promise<{ app: TestApp; ana: Person; anaCookie: string; viewerCookie: string }> {
  const app = await makeApp();
  const host = (await app.addPerson({ name: "Helena", root: true })).person;
  const a = await app.addPerson({ name: "Ana" });
  const viewer = await app.addPerson({ name: "Vera" });
  const event = await app.addEvent(host.id);
  await app.addCheckin(event.id, a.person.id);
  await app.addCheckin(event.id, viewer.person.id);
  for (let i = 0; i < n; i++) {
    const other = (await app.addPerson({ name: `Guest ${i}` })).person;
    await app.addCheckin(event.id, other.id);
    const stamp = await app.addStamp(event.id, a.person.id, other.id);
    await app.addStamp(event.id, viewer.person.id, other.id);
    await app.db.run(
      `INSERT INTO referrals (id, stamp_id, author_id, subject_id, slug, note_raw, forward_note, note_source, created_at)
       VALUES (?, ?, ?, ?, ?, 'We cooked together.', 'x', 'template', ?)`,
      `ref-${i}`,
      stamp.id,
      other.id,
      a.person.id,
      `ref-slug-${i}`,
      app.clock.now,
    );
  }
  return { app, ana: a.person, anaCookie: a.cookie, viewerCookie: viewer.cookie };
}

async function queriesOf(n: number, path: (ana: Person) => string, who: "stranger" | "viewer" | "ana"): Promise<number> {
  const { app, ana, anaCookie, viewerCookie } = await crowd(n);
  const counter = countQueries(app);
  const as = who === "viewer" ? viewerCookie : who === "ana" ? anaCookie : undefined;
  const res = await app.request(path(ana), as ? { as } : {});
  expect(res.status).toBe(200);
  return counter.count;
}

describe("the number of queries of a page does not grow with the rows it shows", () => {
  const cases: Array<[string, (ana: Person) => string, "stranger" | "viewer" | "ana"]> = [
    ["the public page seen by a stranger", (ana) => `/p/${ana.slug}`, "stranger"],
    ["the public page seen by a viewer with people in common", (ana) => `/p/${ana.slug}`, "viewer"],
    ["/me", () => "/me", "ana"],
  ];
  for (const [name, path, who] of cases) {
    it(`${name}: the same with 3 and with 30, and at most ${BUDGET}`, async () => {
      const few = await queriesOf(3, path, who);
      const many = await queriesOf(30, path, who);
      expect(many).toBe(few);
      expect(many).toBeLessThanOrEqual(BUDGET);
    });
  }

  it("the viewer with people in common does see them all, and what they wrote", async () => {
    const { app, ana, viewerCookie } = await crowd(30);
    const html = await (await app.request(`/p/${ana.slug}`, { as: viewerCookie })).text();
    expect(html).toContain("30 people you have met also met");
    expect(html).toContain('href="/r/ref-slug-29"');
    expect(html).toContain('href="/r/ref-slug-0"');
  });
});
