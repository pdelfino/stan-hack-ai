// Slice: near. A stamp deleted between the read and the write of a token or a distance: the other person pressed
// "This is not who I met" at that moment. The routes answer 404, as for any stamp that does not exist, and write
// nothing. Before the fix the write failed on the foreign key and the request answered 500.
import { describe, expect, it } from "vitest";
import { makeApp, type TestApp } from "../helpers/app";
import { justBefore } from "../stamp/helpers";

const WRITES_NEAR = /INSERT INTO stamp_near/;

async function pendingPair() {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const ana = await app.addPerson({ name: "Ana" });
  const bruno = await app.addPerson({ name: "Bruno" });
  const event = await app.addEvent(host.person.id);
  for (const p of [ana, bruno]) await app.addCheckin(event.id, p.person.id);
  const stamp = await app.addStamp(event.id, ana.person.id, bruno.person.id, { completed: false });
  return { app, ana, bruno, stamp };
}

function nearRows(app: TestApp): Promise<unknown[]> {
  return app.db.all("SELECT * FROM stamp_near ORDER BY stamp_id, person_id");
}

function stampRows(app: TestApp): Promise<unknown[]> {
  return app.db.all("SELECT id FROM stamps");
}

const POSTS = [
  { route: "token", form: { token: "QUJD" } },
  { route: "distance", form: { cm: "40" } },
] as const;

describe("a stamp deleted between the read and the write", () => {
  for (const { route, form } of POSTS) {
    it(`POST /stamps/:stamp/near/${route} answers 404 and writes nothing`, async () => {
      const { app, ana, bruno, stamp } = await pendingPair();
      let rejected = 0;
      justBefore(app, WRITES_NEAR, async () => {
        rejected = (await app.request(`/stamps/${stamp.id}/reject`, { as: bruno.cookie, form: {} })).status;
      });
      const res = await app.request(`/stamps/${stamp.id}/near/${route}`, { as: ana.cookie, form });
      expect(rejected).toBe(303);
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("This stamp does not exist.");
      expect(await stampRows(app)).toEqual([]);
      expect(await nearRows(app)).toEqual([]);
    });

    it(`POST /stamps/:stamp/near/${route} answers 404 when my earlier row went with the stamp`, async () => {
      const { app, ana, bruno, stamp } = await pendingPair();
      // Ana's phone sent both before: a row of hers exists, so the write would be an update.
      expect((await app.request(`/stamps/${stamp.id}/near/token`, { as: ana.cookie, form: { token: "AAAA" } })).status).toBe(204);
      expect((await app.request(`/stamps/${stamp.id}/near/distance`, { as: ana.cookie, form: { cm: "90" } })).status).toBe(204);
      justBefore(app, WRITES_NEAR, () => app.request(`/stamps/${stamp.id}/reject`, { as: bruno.cookie, form: {} }));
      const res = await app.request(`/stamps/${stamp.id}/near/${route}`, { as: ana.cookie, form });
      expect(res.status).toBe(404);
      expect(await stampRows(app)).toEqual([]);
      expect(await nearRows(app)).toEqual([]);
    });
  }

  it("a stamp that is still there is written as before", async () => {
    const { app, ana, stamp } = await pendingPair();
    for (const { route, form } of POSTS) {
      expect((await app.request(`/stamps/${stamp.id}/near/${route}`, { as: ana.cookie, form })).status, route).toBe(204);
    }
    expect(await nearRows(app)).toEqual([{ stamp_id: stamp.id, person_id: ana.person.id, token: "QUJD", cm: 40, updated_at: app.clock.now }]);
  });
});
