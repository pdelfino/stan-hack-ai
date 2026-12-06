// The first device: GET /me/device and the fragment it polls, GET /me/device/live.
import { describe, expect, it } from "vitest";
import { CODE_MAX_AGE_SECONDS, CODE_STEP_SECONDS } from "../../src/config";
import { currentStep, verifyCode } from "../../src/lib/codes";
import { newSecret } from "../../src/lib/ids";
import { addKey } from "../../src/lib/session";
import {
  ACCOUNT_ELSEWHERE,
  DEVICE_POLL_SECONDS,
  HOW_TO_GET_ONE,
  NO_ACCOUNT_LINE,
  REMOVED_LINE,
  SCAN_LINE,
  THE_RISK,
  WHAT_IT_DOES,
} from "../../src/routes/device";
import { esc } from "../../src/ui/html";
import { qrSvg } from "../../src/ui/qr";
import { cookieFrom, makeApp, TEST_ORIGIN, TEST_SECRET, type TestApp } from "../helpers/app";
import { everyRow, linkCodeFrom, shownCode } from "./util";

const asLink = (app: TestApp) => ({ kind: "link" as const, now: app.clock.now, maxAgeSeconds: CODE_MAX_AGE_SECONDS });

describe("GET /me/device", () => {
  it("without an account says how to get one and shows no code", async () => {
    const app = await makeApp();
    await app.addPerson({ name: "Ana" });
    for (const opts of [{}, { as: newSecret() }]) {
      const res = await app.request("/me/device", opts);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(esc(NO_ACCOUNT_LINE));
      expect(html).toContain(esc(HOW_TO_GET_ONE));
      expect(html).toContain(esc(ACCOUNT_ELSEWHERE));
      expect(html).not.toContain("/link/");
      expect(html).not.toContain("data-poll");
      expect(html).not.toContain('class="qr');
    }
  });

  it("says what this does and the risk, with the number of seconds of the protocol", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const res = await app.request("/me/device", { as: ana.cookie });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(THE_RISK).toBe(
      `Show this code only to your own device: whoever scans it within ${CODE_MAX_AGE_SECONDS} seconds can use your account.`,
    );
    expect(html).toContain(esc(WHAT_IT_DOES));
    expect(html).toContain(esc(THE_RISK));
    expect(html.indexOf(esc(WHAT_IT_DOES))).toBeLessThan(html.indexOf(esc(THE_RISK)));
    expect(html.indexOf(esc(THE_RISK))).toBeLessThan(html.indexOf("data-poll"));
  });

  it("holds the region that asks for the fragment every 3 seconds, and shows at once what the fragment shows", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const html = await (await app.request("/me/device", { as: ana.cookie })).text();
    const fragment = await (await app.request("/me/device/live", { as: ana.cookie })).text();
    expect(DEVICE_POLL_SECONDS).toBe(3);
    expect(html).toContain(`<div data-poll="/me/device/live" data-every="${DEVICE_POLL_SECONDS}">${fragment}</div>`);
    expect(fragment).toContain("<svg");
  });

  it("is not kept by the browser and sets no cookie", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    for (const path of ["/me/device", "/me/device/live"]) {
      const res = await app.request(path, { as: ana.cookie });
      expect(res.headers.get("cache-control"), path).toBe("no-store");
      expect(cookieFrom(res), path).toBeNull();
      expect(res.headers.getSetCookie(), path).toEqual([]);
    }
  });
});

describe("GET /me/device/live", () => {
  it("shows a link code for me, issued at the current step", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    app.clock.now += 7;
    const code = await shownCode(app, ana.cookie);
    expect(await verifyCode(TEST_SECRET, code, asLink(app))).toEqual({
      ok: true,
      kind: "link",
      eventId: "",
      personId: ana.person.id,
      iat: currentStep(app.clock.now),
    });
    expect(currentStep(app.clock.now)).toBeLessThan(app.clock.now);
  });

  it("draws the QR of <origin>/link/<code> and puts the same address under it as a link", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const res = await app.request("/me/device/live", { as: ana.cookie });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    const url = `${TEST_ORIGIN}/link/${linkCodeFrom(fragment)}`;
    expect(fragment).toContain(qrSvg(url).value);
    expect(fragment).toContain(`<a href="${url}">Or open this link</a>`);
    expect(fragment).toContain(esc(SCAN_LINE));
    // A fragment, not a page.
    expect(fragment).not.toContain("<html");
    expect(fragment.match(/\/link\//g)).toHaveLength(1);
  });

  it("without an account gives no code", async () => {
    const app = await makeApp();
    await app.addPerson({ name: "Ana" });
    for (const opts of [{}, { as: newSecret() }]) {
      const res = await app.request("/me/device/live", opts);
      expect(res.status).toBe(403);
      const html = await res.text();
      expect(html).not.toContain("/link/");
      expect(html).not.toContain('class="qr');
    }
  });

  it("shows each person a code for themselves and for nobody else", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const bob = await app.addPerson({ name: "Bob" });
    const anaCode = await verifyCode(TEST_SECRET, await shownCode(app, ana.cookie), asLink(app));
    const bobCode = await verifyCode(TEST_SECRET, await shownCode(app, bob.cookie), asLink(app));
    expect(anaCode.ok && anaCode.personId).toBe(ana.person.id);
    expect(bobCode.ok && bobCode.personId).toBe(bob.person.id);
  });

  it("keeps the code for one step and changes it at the next", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    app.clock.now = currentStep(app.clock.now);
    const first = await shownCode(app, ana.cookie);
    app.clock.now += CODE_STEP_SECONDS - 1;
    expect(await shownCode(app, ana.cookie)).toBe(first);
    app.clock.now += 1;
    const next = await shownCode(app, ana.cookie);
    expect(next).not.toBe(first);
    expect((await verifyCode(TEST_SECRET, next, asLink(app))).ok).toBe(true);
  });

  it("a second device shows a code for the same person", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const setCookie = await addKey({ db: app.db, now: () => app.clock.now, origin: TEST_ORIGIN }, ana.person.id);
    const phone = (setCookie.split(";")[0] as string).split("=")[1] as string;
    expect(await shownCode(app, phone)).toBe(await shownCode(app, ana.cookie));
  });
});

describe("a removed person", () => {
  it("gets no code on the page or in the fragment", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, ana.person.id);

    const page = await app.request("/me/device", { as: ana.cookie });
    expect(page.status).toBe(403);
    const html = await page.text();
    expect(html).toContain(esc(REMOVED_LINE));
    expect(html).not.toContain("/link/");
    expect(html).not.toContain("data-poll");

    const fragment = await (await app.request("/me/device/live", { as: ana.cookie })).text();
    expect(fragment).toContain(esc(REMOVED_LINE));
    expect(fragment).not.toContain("/link/");
    expect(fragment).not.toContain("<svg");
  });

  it("removed while the page is open, loses the code at the next refresh", async () => {
    const app = await makeApp();
    const ana = await app.addPerson({ name: "Ana" });
    const open = await app.request("/me/device/live", { as: ana.cookie });
    expect(await open.text()).toContain("/link/");

    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, ana.person.id);
    const refreshed = await app.request("/me/device/live", { as: ana.cookie });
    // 200, so the script puts the sentence where the code was: any other status would leave the old code on the screen.
    expect(refreshed.status).toBe(200);
    const fragment = await refreshed.text();
    expect(fragment).toContain(esc(REMOVED_LINE));
    expect(fragment).not.toContain("/link/");
  });
});

describe("showing a code writes nothing", () => {
  it("neither address changes a row, for anyone, with GET or HEAD", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Hana Host", root: true });
    const ana = await app.addPerson({ name: "Ana" });
    const gone = await app.addPerson({ name: "Gone" });
    const event = await app.addEvent(host.person.id);
    await app.addCheckin(event.id, ana.person.id);
    await app.addStamp(event.id, host.person.id, ana.person.id);
    await addKey({ db: app.db, now: () => app.clock.now, origin: TEST_ORIGIN }, ana.person.id);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, gone.person.id);
    const before = await everyRow(app);
    expect(before.person_keys).toHaveLength(1);

    for (const path of ["/me/device", "/me/device/live"]) {
      for (const method of ["GET", "HEAD"]) {
        for (const opts of [{}, { as: ana.cookie }, { as: host.cookie }, { as: gone.cookie }, { as: newSecret() }]) {
          app.clock.now += 1;
          await app.request(path, { ...opts, method });
          expect(await everyRow(app), `${method} ${path}`).toEqual(before);
        }
      }
    }
  });
});
