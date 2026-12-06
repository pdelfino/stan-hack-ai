// Slice: near. A void pending stamp that the pair starts again gets a new id. What the phones sent for the old one
// must neither block the new stamp (a foreign key on the old id) nor carry over to it.
import { describe, expect, it } from "vitest";
import { PENDING_STAMP_SECONDS } from "../../src/config";
import { room, started } from "../stamp/helpers";

describe("a void stamp started again", () => {
  it("starts a new stamp with nothing measured, and the old measurements are gone", async () => {
    const { app, ana, bruno, event } = await room();
    const old = await started(app, ana, bruno, event.id);
    for (const who of [ana, bruno]) {
      const as = who.cookie;
      expect((await app.request(`/stamps/${old.id}/near/token`, { as, form: { token: "QW5h" } })).status).toBe(204);
      expect((await app.request(`/stamps/${old.id}/near/distance`, { as, form: { cm: "40" } })).status).toBe(204);
    }
    expect(await app.db.all("SELECT * FROM stamp_near")).toHaveLength(2);

    app.clock.now += PENDING_STAMP_SECONDS + 1;
    const again = await started(app, ana, bruno, event.id);
    expect(again.id).not.toBe(old.id);
    expect(await app.db.all("SELECT * FROM stamp_near")).toEqual([]);

    for (const who of [ana, bruno]) {
      const res = await app.request(`/stamps/${again.id}/near`, { as: who.cookie });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ peer_token: null, mine_cm: null, peer_cm: null });
      for (const path of [`/stamps/${again.id}`, `/stamps/${again.id}/live`]) {
        const page = await app.request(path, { as: who.cookie });
        expect(page.status).toBe(200);
        expect(await page.text()).not.toContain("The two phones measured each other");
      }
    }
  });

  it("leaves the measurements of another stamp alone", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const old = await started(app, ana, bruno, event.id);
    // Carla shows her code: Ana's own code page is held by the stamp she is waiting on.
    const other = await started(app, carla, bruno, event.id);
    await app.request(`/stamps/${other.id}/near/distance`, { as: carla.cookie, form: { cm: "40" } });
    await app.request(`/stamps/${old.id}/near/distance`, { as: bruno.cookie, form: { cm: "40" } });
    app.clock.now += PENDING_STAMP_SECONDS + 1;
    await started(app, ana, bruno, event.id);
    expect(await app.db.all("SELECT stamp_id, cm FROM stamp_near")).toEqual([{ stamp_id: other.id, cm: 40 }]);
  });
});
