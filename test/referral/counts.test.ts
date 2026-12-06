// countsSql is a copy of the rule "a stamp counts" in src/domain/read.ts. This test keeps the two the same.
import { describe, expect, it } from "vitest";
import { STAMP_TTL_SECONDS } from "../../src/config";
import { getCountingStamp } from "../../src/domain/read";
import { countsSql } from "../../src/domain/referrals";
import { makeApp } from "../helpers/app";

describe("countsSql", () => {
  it("agrees with getCountingStamp on every way a stamp stops counting", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ root: true });
    const event = await app.addEvent(host.person.id);
    const people = [];
    for (let i = 0; i < 12; i++) {
      const p = await app.addPerson();
      await app.addCheckin(event.id, p.person.id);
      people.push(p.person.id);
    }
    const [a, b, c, d, e, f, g, h, i, j, k, l] = people as [string, ...string[]];
    const counting = await app.addStamp(event.id, a, b);
    await app.addStamp(event.id, c, d, { completed: false });
    await app.addStamp(event.id, e, f);
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", app.clock.now, f);
    await app.addStamp(event.id, g, h);
    await app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", app.clock.now, g);
    await app.addStamp(event.id, i, j);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, j);
    await app.addStamp(event.id, k, l);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, k);

    for (const now of [app.clock.now, app.clock.now + STAMP_TTL_SECONDS - 1, app.clock.now + STAMP_TTL_SECONDS]) {
      const all = await app.db.all<{ id: string; counts: number }>(
        `SELECT s.id, CASE WHEN ${countsSql("s")} THEN 1 ELSE 0 END AS counts FROM stamps s`,
        now,
      );
      expect(all).toHaveLength(6);
      for (const row of all) {
        const byRead = (await getCountingStamp(app.db, row.id, now)) !== null;
        expect(row.counts === 1).toBe(byRead);
      }
      const yes = all.filter((row) => row.counts === 1).map((row) => row.id);
      expect(yes).toEqual(now < app.clock.now + STAMP_TTL_SECONDS ? [counting.id] : []);
    }
  });
});
