// My code: GET /e/:event/code and its fragment. Who gets a code, what the code is, and what the page asks instead.
import { describe, expect, it } from "vitest";
import { CODE_MAX_AGE_SECONDS, CODE_STEP_SECONDS, PENDING_STAMP_SECONDS } from "../../src/config";
import { currentStep, matchCode, verifyCode } from "../../src/lib/codes";
import { TEST_ORIGIN, TEST_SECRET } from "../helpers/app";
import {
  closeEvent,
  codeOn,
  codePath,
  confirm,
  removeCheckin,
  removePerson,
  room,
  snapshot,
  started,
  startedFrom,
} from "./helpers";

const EVIL = `"><script>alert(1)</script>`;

describe("GET /e/:event/code", () => {
  it("shows a page that polls its fragment every 3 seconds", async () => {
    const { app, ana, event } = await room();
    const res = await app.request(`/e/${event.id}/code`, { as: ana.cookie });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`data-poll="/e/${event.id}/code/live" data-every="3"`);
    expect(html).toContain(event.title);
    expect(html).toContain('class="qr"');
  });

  it("the code on my page verifies as kind stamp, for me and for the event", async () => {
    const { app, ana, event } = await room();
    app.clock.now += 7;
    const path = await codePath(app, ana, event.id);
    const code = path.slice("/s/".length);
    const result = await verifyCode(TEST_SECRET, code, { kind: "stamp", now: app.clock.now, maxAgeSeconds: CODE_MAX_AGE_SECONDS });
    expect(result).toEqual({
      ok: true,
      kind: "stamp",
      eventId: event.id,
      personId: ana.person.id,
      iat: currentStep(app.clock.now),
    });
  });

  it("puts the same address under the QR as a plain link, with our own origin", async () => {
    const { app, ana, event } = await room();
    const html = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    const href = html.match(/<a href="([^"]+)">Or open this link<\/a>/)?.[1] ?? "";
    expect(href.startsWith(`${TEST_ORIGIN}/s/`)).toBe(true);
    expect(html).toContain("Ask them to scan this with their camera.");
    expect(html).not.toContain("<html");
  });

  it("changes the code with every step, and each person has their own", async () => {
    const { app, ana, bruno, event } = await room();
    const first = await codePath(app, ana, event.id);
    expect(await codePath(app, ana, event.id)).toBe(first);
    expect(await codePath(app, bruno, event.id)).not.toBe(first);
    app.clock.now += CODE_STEP_SECONDS;
    expect(await codePath(app, ana, event.id)).not.toBe(first);
  });

  it("writes nothing, as a page and as a fragment", async () => {
    const { app, ana, bruno, event } = await room();
    await started(app, ana, bruno, event.id);
    const before = await snapshot(app);
    for (const guest of [ana, bruno]) {
      await app.request(`/e/${event.id}/code`, { as: guest.cookie });
      await app.request(`/e/${event.id}/code/live`, { as: guest.cookie });
    }
    await app.request(`/e/${event.id}/code`);
    expect(await snapshot(app)).toBe(before);
  });

  it("gives no code without a session, and none to a person who never checked in", async () => {
    const { app, event } = await room();
    const stranger = await app.addPerson({ name: "Stranger" });
    for (const as of [undefined, stranger.cookie]) {
      for (const path of [`/e/${event.id}/code`, `/e/${event.id}/code/live`]) {
        const res = await app.request(path, { as });
        const html = await res.text();
        expect(res.status, path).toBe(403);
        expect(html, path).toContain("You are not checked in at this event.");
        expect(html, path).not.toContain("/s/");
        expect(html, path).not.toContain('class="qr"');
      }
    }
  });

  it("gives no code to a person the host removed, and the screen says so", async () => {
    const { app, ana, event } = await room();
    await removeCheckin(app, event.id, ana.person.id);
    const page = await app.request(`/e/${event.id}/code`, { as: ana.cookie });
    expect(page.status).toBe(403);
    expect(await page.text()).toContain("The host removed this account from this event.");
    // The fragment answers 200 so the script replaces the code that was on the screen.
    const live = await app.request(`/e/${event.id}/code/live`, { as: ana.cookie });
    const html = await live.text();
    expect(live.status).toBe(200);
    expect(html).toContain("The host removed this account from this event.");
    expect(html).not.toContain("/s/");
    expect(html).not.toContain('class="qr"');
  });

  it("gives no code once the event is closed, and none before it opens", async () => {
    const { app, host, ana, event } = await room();
    const later = await app.addEvent(host.person.id, { opensAt: app.clock.now + 3600 });
    await app.addCheckin(later.id, ana.person.id);
    await closeEvent(app, event.id);
    for (const [id, words] of [
      [event.id, "This event is closed."],
      [later.id, "This event has not opened yet."],
    ] as const) {
      const page = await app.request(`/e/${id}/code`, { as: ana.cookie });
      expect(page.status).toBe(409);
      expect(await page.text()).toContain(words);
      const live = await app.request(`/e/${id}/code/live`, { as: ana.cookie });
      const html = await live.text();
      expect(live.status).toBe(200);
      expect(html).toContain(words);
      expect(html).not.toContain("/s/");
    }
  });

  it("gives no code to an account under review", async () => {
    const { app, ana, event } = await room();
    await removePerson(app, ana.person.id);
    const page = await app.request(`/e/${event.id}/code`, { as: ana.cookie });
    expect(page.status).toBe(403);
    const html = await page.text();
    expect(html).toContain("under review");
    expect(html).not.toContain("/s/");
  });

  it("answers 404 for an event that does not exist", async () => {
    const { app, ana } = await room();
    expect((await app.request("/e/nosuchevent2/code", { as: ana.cookie })).status).toBe(404);
    expect((await app.request("/e/nosuchevent2/code/live", { as: ana.cookie })).status).toBe(404);
  });
});

describe("GET /e/:event/code/live, after someone scanned my code", () => {
  it("asks me to confirm: the name, the four characters, the line to read aloud and the two buttons", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    const html = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(html).toContain("Bruno");
    expect(codeOn(html)).toBe(await matchCode(TEST_SECRET, stamp.id));
    expect(html).toContain("Read it aloud. Both screens must show the same code.");
    expect(html).toContain(`<form method="post" action="/stamps/${stamp.id}/confirm">`);
    expect(html).toContain(`<form method="post" action="/stamps/${stamp.id}/reject">`);
    expect(html).toContain("This is not who I met");
    expect(html).not.toContain('class="qr"');
    // The whole page starts with the same view.
    const page = await (await app.request(`/e/${event.id}/code`, { as: ana.cookie })).text();
    expect(page).toContain(`action="/stamps/${stamp.id}/confirm"`);
  });

  it("the one who scanned keeps their own code: the question is for the one who showed", async () => {
    const { app, ana, bruno, event } = await room();
    await started(app, ana, bruno, event.id);
    const html = await (await app.request(`/e/${event.id}/code/live`, { as: bruno.cookie })).text();
    expect(html).toContain('class="qr"');
    expect(codeOn(html)).toBeNull();
  });

  it("says who I am waiting for once I confirmed, and shows my code again when the stamp is complete", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    const waiting = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(waiting).toContain("Waiting for Bruno.");
    expect(waiting).not.toContain('class="qr"');
    expect(waiting).not.toContain("/confirm");
    await confirm(app, bruno, stamp.id);
    const done = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(done).toContain('class="qr"');
    expect(done).not.toContain("Waiting for");
  });

  it("asks about the oldest scan first when two people scanned the same code", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const path = await codePath(app, ana, event.id);
    const first = await startedFrom(app, path, bruno);
    app.clock.now += 5;
    const second = await startedFrom(app, path, carla);
    const html = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(html).toContain(`/stamps/${first.id}/confirm`);
    await confirm(app, ana, first.id);
    const next = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(next).toContain(`/stamps/${second.id}/confirm`);
    expect(next).toContain("Carla");
  });

  it("goes back to my code when the stamp ran out of time", async () => {
    const { app, ana, bruno, event } = await room();
    await started(app, ana, bruno, event.id);
    app.clock.now += PENDING_STAMP_SECONDS + 1;
    const html = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(html).toContain('class="qr"');
    expect(codeOn(html)).toBeNull();
  });

  it("does not hold my screen for a person the host removed after the scan", async () => {
    const { app, ana, bruno, event } = await room();
    await started(app, ana, bruno, event.id);
    await removeCheckin(app, event.id, bruno.person.id);
    const html = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(html).toContain('class="qr"');
    expect(html).not.toContain("/confirm");
  });

  it("does not hold my screen for a person whose account was removed after the scan", async () => {
    const { app, ana, bruno, event } = await room();
    await started(app, ana, bruno, event.id);
    await removePerson(app, bruno.person.id);
    const html = await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text();
    expect(html).toContain('class="qr"');
    expect(html).not.toContain("/confirm");
    expect(html).not.toContain(bruno.person.name);
  });

  it("escapes the name of the person who scanned", async () => {
    const { app, ana, event } = await room();
    const mallory = await app.addPerson({ name: EVIL });
    await app.addCheckin(event.id, mallory.person.id);
    await started(app, ana, mallory, event.id);
    for (const path of [`/e/${event.id}/code`, `/e/${event.id}/code/live`]) {
      const html = await (await app.request(path, { as: ana.cookie })).text();
      expect(html).not.toContain("<script>alert(1)");
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    }
  });
});
