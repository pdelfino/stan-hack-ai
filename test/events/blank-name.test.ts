// A name that only looks blank is refused at the door and at /host, as an empty one is.
import { describe, expect, it } from "vitest";
import { NAME_MAX } from "../../src/config";
import { makeApp } from "../helpers/app";
import { browser, hostWithEvent, rowCounts } from "./util";

const EMPTY_NAME = `A name has 1 to ${NAME_MAX} characters.`;

describe("a name that looks blank", () => {
  it.each(["\u{3164}", "\u{2800}\u{2800}", "\u{FFA0} \u{115F}", "\u{E0041}\u{E0042}"])(
    "is refused at the door and makes no account (%j)",
    async (name) => {
      const app = await makeApp();
      const { code } = await hostWithEvent(app);
      const phone = browser(app);
      const ticket = await phone.scan(code);
      const before = await rowCounts(app);
      const res = await phone.post("/c", { ticket, name });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(EMPTY_NAME);
      expect(await rowCounts(app)).toEqual(before);
    },
  );

  it("is refused at /host", async () => {
    const app = await makeApp();
    const res = await app.request("/host", { form: { name: "\u{3164}" } });
    expect(res.status).toBe(400);
    expect((await rowCounts(app)).people).toBe(0);
  });

  it("loses the blank characters at the door: Ana plus a filler is stored as Ana", async () => {
    const app = await makeApp();
    const { code } = await hostWithEvent(app);
    const phone = browser(app);
    const ticket = await phone.scan(code);
    const res = await phone.post("/c", { ticket, name: "Ana\u{3164}" });
    expect(res.status).toBe(303);
    const row = await app.db.first<{ name: string }>("SELECT name FROM people WHERE is_root = 0");
    expect(row?.name).toBe("Ana");
  });
});
