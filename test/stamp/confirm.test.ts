// The stamp itself: its page, the two confirmations and the way to say no.
// A stamp is complete only when both of its people confirmed, while the rules that let it start still hold.
import { describe, expect, it } from "vitest";
import { BADGE_NAME, CLAIM } from "../../src/brand";
import { CODE_STEP_SECONDS, MATCH_CODE_ALPHABET, MATCH_CODE_LENGTH, PENDING_STAMP_SECONDS, STAMP_TTL_SECONDS } from "../../src/config";
import { getCountingStamp, listCountingStamps, pairKey } from "../../src/domain/read";
import { matchCode } from "../../src/lib/codes";
import type { Stamp } from "../../src/types";
import type { TestApp } from "../helpers/app";
import { TEST_SECRET } from "../helpers/app";
import { formatDate } from "../../src/ui/layout";
import {
  allStamps,
  CONFIRMS_A_STAMP,
  closeEvent,
  codeOn,
  confirm,
  DELETES_A_STAMP,
  type Guest,
  justBefore,
  reject,
  removeCheckin,
  removePerson,
  room,
  snapshot,
  stampRow,
  started,
} from "./helpers";

const EVIL = `"><script>alert(1)</script>`;

async function pageOf(app: TestApp, guest: Guest, stampId: string): Promise<string> {
  const res = await app.request(`/stamps/${stampId}`, { as: guest.cookie });
  expect(res.status).toBe(200);
  return res.text();
}

async function liveOf(app: TestApp, guest: Guest, stampId: string): Promise<string> {
  const res = await app.request(`/stamps/${stampId}/live`, { as: guest.cookie });
  expect(res.status).toBe(200);
  return res.text();
}

describe("the four characters", () => {
  it("both people see the same four characters, on the page and in the fragment", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    const expected = await matchCode(TEST_SECRET, stamp.id);
    expect(expected).toMatch(new RegExp(`^[${MATCH_CODE_ALPHABET}]{${MATCH_CODE_LENGTH}}$`));
    for (const guest of [ana, bruno]) {
      expect(codeOn(await pageOf(app, guest, stamp.id))).toBe(expected);
      expect(codeOn(await liveOf(app, guest, stamp.id))).toBe(expected);
    }
    // The one who showed the code reads the same characters on the code page.
    expect(codeOn(await (await app.request(`/e/${event.id}/code/live`, { as: ana.cookie })).text())).toBe(expected);
  });

  it("another stamp shows other characters", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const ids = ["stampaaaaaaa", "stampbbbbbbb"];
    const pairs = [bruno, carla];
    for (let i = 0; i < ids.length; i++) {
      const other = pairs[i] as Guest;
      await app.db.run(
        "INSERT INTO stamps (id, event_id, a_id, b_id, pair_key, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        ids[i] as string,
        event.id,
        ana.person.id,
        other.person.id,
        pairKey(event.id, ana.person.id, other.person.id),
        app.clock.now,
      );
    }
    const first = codeOn(await pageOf(app, bruno, "stampaaaaaaa"));
    const second = codeOn(await pageOf(app, carla, "stampbbbbbbb"));
    expect(first).toBe(await matchCode(TEST_SECRET, "stampaaaaaaa"));
    expect(second).toBe(await matchCode(TEST_SECRET, "stampbbbbbbb"));
    expect(second).not.toBe(first);
  });
});

describe("GET /stamps/:stamp while it is pending", () => {
  it("polls its fragment every 3 seconds and asks to read the code aloud", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    const html = await pageOf(app, bruno, stamp.id);
    expect(html).toContain(`data-poll="/stamps/${stamp.id}/live" data-every="3"`);
    expect(html).toContain("Read it aloud. Both screens must show the same code.");
    expect(html).toContain("Ana");
    expect(html).toContain(`<form method="post" action="/stamps/${stamp.id}/confirm">`);
    expect(html).toContain(`<form method="post" action="/stamps/${stamp.id}/reject">`);
    expect(html).not.toContain(BADGE_NAME);
    expect(html).not.toContain("/me/links?stamp=");
  });

  it("says who has confirmed, and takes my button away once I have", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    expect(await liveOf(app, bruno, stamp.id)).toContain("You have not confirmed yet. Waiting for Ana.");
    await confirm(app, bruno, stamp.id);
    const mine = await liveOf(app, bruno, stamp.id);
    expect(mine).toContain("You confirmed. Waiting for Ana.");
    expect(mine).not.toContain(`/stamps/${stamp.id}/confirm`);
    const hers = await liveOf(app, ana, stamp.id);
    expect(hers).toContain("You have not confirmed yet. Bruno confirmed.");
    expect(hers).toContain(`/stamps/${stamp.id}/confirm`);
  });

  it("writes nothing, whoever asks", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    const before = await snapshot(app);
    for (const as of [ana.cookie, bruno.cookie, carla.cookie, undefined]) {
      await app.request(`/stamps/${stamp.id}`, { as });
      await app.request(`/stamps/${stamp.id}/live`, { as });
    }
    expect(await snapshot(app)).toBe(before);
  });

  it("escapes the other person's name", async () => {
    const { app, ana, event } = await room();
    const mallory = await app.addPerson({ name: EVIL });
    await app.addCheckin(event.id, mallory.person.id);
    const stamp = await started(app, mallory, ana, event.id);
    for (const html of [await pageOf(app, ana, stamp.id), await liveOf(app, ana, stamp.id)]) {
      expect(html).not.toContain("<script>alert(1)");
      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    }
    await confirm(app, ana, stamp.id);
    await confirm(app, mallory, stamp.id);
    const done = await pageOf(app, ana, stamp.id);
    expect(done).not.toContain("<script>alert(1)");
    expect(done).toContain(BADGE_NAME);
  });
});

describe("POST /stamps/:stamp/confirm", () => {
  it("one confirmation leaves the stamp pending, and it does not count", async () => {
    for (const who of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      const stamp = await started(app, ana, bruno, event.id);
      app.clock.now += 4;
      const res = await confirm(app, who === "ana" ? ana : bruno, stamp.id);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`/stamps/${stamp.id}`);
      expect(await stampRow(app, stamp.id)).toEqual({
        ...stamp,
        a_ok_at: who === "ana" ? app.clock.now : null,
        b_ok_at: who === "bruno" ? app.clock.now : null,
      });
      expect(await listCountingStamps(app.db, ana.person.id, app.clock.now)).toEqual([]);
      expect(await pageOf(app, ana, stamp.id)).not.toContain(BADGE_NAME);
    }
  });

  it("two confirmations complete it, with expires_at = completed_at + STAMP_TTL_SECONDS", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    app.clock.now += 4;
    const first = app.clock.now;
    await confirm(app, bruno, stamp.id);
    app.clock.now += 9;
    const second = app.clock.now;
    expect((await confirm(app, ana, stamp.id)).status).toBe(303);
    const done = await stampRow(app, stamp.id);
    expect(done).toEqual({ ...stamp, a_ok_at: second, b_ok_at: first, completed_at: second, expires_at: second + STAMP_TTL_SECONDS });
    expect(await listCountingStamps(app.db, ana.person.id, app.clock.now)).toEqual([done]);
    expect(await listCountingStamps(app.db, bruno.person.id, app.clock.now)).toEqual([done]);
  });

  it("confirming twice is the same as confirming once", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    const once = await stampRow(app, stamp.id);
    app.clock.now += 30;
    expect((await confirm(app, ana, stamp.id)).status).toBe(303);
    expect(await stampRow(app, stamp.id)).toEqual(once);
    expect(once?.completed_at).toBeNull();
  });

  it("a complete stamp is never written again", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    await confirm(app, bruno, stamp.id);
    const done = await stampRow(app, stamp.id);
    // A moment later, while a pending stamp of that age could still be confirmed, and long after.
    for (const later of [30, 3600]) {
      app.clock.now += later;
      for (const guest of [ana, bruno]) {
        expect((await confirm(app, guest, stamp.id)).status).toBe(303);
        expect(await stampRow(app, stamp.id)).toEqual(done);
      }
    }
  });

  it("a pending stamp older than PENDING_STAMP_SECONDS cannot be confirmed", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    const half = await stampRow(app, stamp.id);
    app.clock.now += PENDING_STAMP_SECONDS + 1;
    for (const guest of [bruno, ana]) {
      const res = await confirm(app, guest, stamp.id);
      expect(res.status).toBe(409);
      expect(await res.text()).toContain("This stamp ran out of time.");
    }
    expect(await stampRow(app, stamp.id)).toEqual(half);
    const html = await pageOf(app, bruno, stamp.id);
    expect(html).toContain("This stamp ran out of time.");
    expect(html).toContain(`${PENDING_STAMP_SECONDS / 60} minutes`);
    expect(html).not.toContain(`/stamps/${stamp.id}/confirm`);
    expect(codeOn(html)).toBeNull();
  });

  it("a pending stamp can still be confirmed at exactly PENDING_STAMP_SECONDS", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    app.clock.now += PENDING_STAMP_SECONDS;
    await confirm(app, ana, stamp.id);
    await confirm(app, bruno, stamp.id);
    expect((await stampRow(app, stamp.id))?.completed_at).toBe(app.clock.now);
  });

  it("a form sent from another site confirms nothing and deletes nothing", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    const before = await snapshot(app);
    for (const action of ["confirm", "reject"]) {
      const res = await app.request(`/stamps/${stamp.id}/${action}`, { as: ana.cookie, form: {}, headers: { origin: "https://evil.example" } });
      expect(res.status).toBe(403);
    }
    expect(await snapshot(app)).toBe(before);
  });
});

describe("a third person", () => {
  it("gets 404 on every address of a stamp, learns nothing and changes nothing", async () => {
    const { app, host, ana, bruno, carla, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    const match = await matchCode(TEST_SECRET, stamp.id);
    const stranger = await app.addPerson({ name: "Stranger" });
    const before = await snapshot(app);
    // Carla is checked in at the same event. The host runs it. Neither is one of the two.
    for (const as of [carla.cookie, host.cookie, stranger.cookie, undefined]) {
      const responses = [
        await app.request(`/stamps/${stamp.id}`, { as }),
        await app.request(`/stamps/${stamp.id}/live`, { as }),
        await app.request(`/stamps/${stamp.id}/confirm`, { as, form: {} }),
        await app.request(`/stamps/${stamp.id}/reject`, { as, form: {} }),
      ];
      for (const res of responses) {
        const html = await res.text();
        expect(res.status).toBe(404);
        expect(html).not.toContain(match);
        expect(html).not.toContain("Ana");
        expect(html).not.toContain("Bruno");
      }
    }
    expect(await snapshot(app)).toBe(before);
  });

  it("cannot finish a stamp that one of the two has confirmed", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    expect((await confirm(app, carla, stamp.id)).status).toBe(404);
    expect((await confirm(app, ana, stamp.id)).status).toBe(303);
    expect((await stampRow(app, stamp.id))?.completed_at).toBeNull();
  });

  it("gets the same 404 for a stamp that does not exist", async () => {
    const { app, ana } = await room();
    expect((await app.request("/stamps/nosuchstamp2", { as: ana.cookie })).status).toBe(404);
    expect((await app.request("/stamps/nosuchstamp2/live", { as: ana.cookie })).status).toBe(404);
    expect((await confirm(app, ana, "nosuchstamp2")).status).toBe(404);
    expect((await reject(app, ana, "nosuchstamp2")).status).toBe(404);
  });
});

describe("two requests arriving together", () => {
  it("two confirmations sent together complete the stamp once", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    app.clock.now += 5;
    const [first, second] = await Promise.all([confirm(app, ana, stamp.id), confirm(app, bruno, stamp.id)]);
    expect([first.status, second.status]).toEqual([303, 303]);
    expect(await allStamps(app)).toEqual([
      { ...stamp, a_ok_at: app.clock.now, b_ok_at: app.clock.now, completed_at: app.clock.now, expires_at: app.clock.now + STAMP_TTL_SECONDS },
    ]);
  });

  it("a confirmation that lands between the other one's check and its write still completes the stamp", async () => {
    for (const [slow, fast] of [
      ["ana", "bruno"],
      ["bruno", "ana"],
    ] as const) {
      const { app, ana, bruno, event } = await room();
      const guests = { ana, bruno };
      const stamp = await started(app, ana, bruno, event.id);
      // The slow request has read the stamp, with no confirmation on it, when the fast one runs from start to end.
      justBefore(app, CONFIRMS_A_STAMP, () => confirm(app, guests[fast], stamp.id));
      expect((await confirm(app, guests[slow], stamp.id)).status).toBe(303);
      const done = await stampRow(app, stamp.id);
      expect(done?.a_ok_at, slow).toBe(app.clock.now);
      expect(done?.b_ok_at, slow).toBe(app.clock.now);
      expect(done?.completed_at, slow).toBe(app.clock.now);
      expect(done?.expires_at, slow).toBe(app.clock.now + STAMP_TTL_SECONDS);
    }
  });

  it("a no that lands just before the last confirmation: the stamp is gone and nothing is confirmed", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    justBefore(app, CONFIRMS_A_STAMP, () => reject(app, ana, stamp.id));
    expect((await confirm(app, bruno, stamp.id)).status).toBe(404);
    expect(await allStamps(app)).toEqual([]);
  });

  it("the last confirmation that lands just before a no: the stamp is complete and stays", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    justBefore(app, DELETES_A_STAMP, () => confirm(app, bruno, stamp.id));
    const res = await reject(app, ana, stamp.id);
    expect(res.status).toBe(409);
    const rows = await allStamps(app);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.completed_at).toBe(app.clock.now);
  });
});

describe("a person removed between the scan and the confirmation", () => {
  it("the host removes one of the two: neither confirmation is taken", async () => {
    for (const removed of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      const guests = { ana, bruno };
      const stamp = await started(app, ana, bruno, event.id);
      await removeCheckin(app, event.id, guests[removed].person.id);
      for (const guest of [ana, bruno]) {
        const res = await confirm(app, guest, stamp.id);
        const html = await res.text();
        expect(res.status, removed).toBe(403);
        expect(html).toContain(
          guest === guests[removed] ? "The host removed this account from this event." : "The other person is not checked in at this event.",
        );
      }
      expect(await stampRow(app, stamp.id), removed).toEqual(stamp);
      // The page says why, and offers no button that would fail.
      const html = await pageOf(app, removed === "ana" ? bruno : ana, stamp.id);
      expect(html).toContain("The other person is not checked in at this event.");
      expect(html).not.toContain(`/stamps/${stamp.id}/confirm`);
    }
  });

  it("the host removes a person after the first confirmation: the second one does not complete the stamp", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, bruno, stamp.id);
    const half = await stampRow(app, stamp.id);
    await removeCheckin(app, event.id, bruno.person.id);
    expect((await confirm(app, ana, stamp.id)).status).toBe(403);
    expect(await stampRow(app, stamp.id)).toEqual(half);
    expect(half?.completed_at).toBeNull();
    expect(await getCountingStamp(app.db, stamp.id, app.clock.now)).toBeNull();
  });

  it("an account put under review cannot confirm and cannot be confirmed", async () => {
    for (const removed of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      const stamp = await started(app, ana, bruno, event.id);
      await removePerson(app, (removed === "ana" ? ana : bruno).person.id);
      for (const guest of [ana, bruno]) {
        const res = await confirm(app, guest, stamp.id);
        expect(res.status, removed).toBe(403);
        expect(await res.text()).toContain("under review");
      }
      expect(await stampRow(app, stamp.id), removed).toEqual(stamp);
    }
  });

  it("the host removes a person after the check and before the write: nothing is written", async () => {
    for (const removed of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      const stamp = await started(app, ana, bruno, event.id);
      await confirm(app, bruno, stamp.id);
      const half = await stampRow(app, stamp.id);
      justBefore(app, CONFIRMS_A_STAMP, () => removeCheckin(app, event.id, (removed === "ana" ? ana : bruno).person.id));
      expect((await confirm(app, ana, stamp.id)).status, removed).toBe(403);
      expect(await stampRow(app, stamp.id), removed).toEqual(half);
    }
  });

  it("an account goes under review after the check and before the write: nothing is written", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, bruno, stamp.id);
    const half = await stampRow(app, stamp.id);
    justBefore(app, CONFIRMS_A_STAMP, () => removePerson(app, bruno.person.id));
    expect((await confirm(app, ana, stamp.id)).status).toBe(403);
    expect(await stampRow(app, stamp.id)).toEqual(half);
  });
});

describe("an event that closes between the scan and the confirmation", () => {
  it("the host closes the event: no confirmation is taken, and the page says why", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await closeEvent(app, event.id);
    for (const guest of [ana, bruno]) {
      const res = await confirm(app, guest, stamp.id);
      expect(res.status).toBe(409);
      expect(await res.text()).toContain("This event is closed.");
    }
    expect(await stampRow(app, stamp.id)).toEqual(stamp);
    const html = await pageOf(app, bruno, stamp.id);
    expect(html).toContain("This event is closed.");
    expect(html).not.toContain(`/stamps/${stamp.id}/confirm`);
  });

  it("the host closes the event after the first confirmation: the stamp is never complete", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    const half = await stampRow(app, stamp.id);
    await closeEvent(app, event.id);
    expect((await confirm(app, bruno, stamp.id)).status).toBe(409);
    expect(await stampRow(app, stamp.id)).toEqual(half);
    expect(await listCountingStamps(app.db, bruno.person.id, app.clock.now)).toEqual([]);
  });

  it("the event reaches its last second: a stamp started in time cannot be confirmed after it", async () => {
    const { app, host, ana, bruno } = await room();
    const short = await app.addEvent(host.person.id, { closesAt: app.clock.now + 60 });
    await app.addCheckin(short.id, ana.person.id);
    await app.addCheckin(short.id, bruno.person.id);
    const stamp = await started(app, ana, bruno, short.id);
    app.clock.now += 59;
    expect((await confirm(app, ana, stamp.id)).status).toBe(303);
    app.clock.now += 1;
    expect((await confirm(app, bruno, stamp.id)).status).toBe(409);
    expect((await stampRow(app, stamp.id))?.completed_at).toBeNull();
  });

  it("the event closes after the check and before the write: nothing is written", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, bruno, stamp.id);
    const half = await stampRow(app, stamp.id);
    justBefore(app, CONFIRMS_A_STAMP, () => closeEvent(app, event.id));
    expect((await confirm(app, ana, stamp.id)).status).toBe(409);
    expect(await stampRow(app, stamp.id)).toEqual(half);
  });
});

describe("POST /stamps/:stamp/reject", () => {
  it("deletes a pending stamp, for either of its two people, and goes back to the event", async () => {
    for (const who of ["ana", "bruno"] as const) {
      const { app, ana, bruno, event } = await room();
      const stamp = await started(app, ana, bruno, event.id);
      await confirm(app, bruno, stamp.id);
      const res = await reject(app, who === "ana" ? ana : bruno, stamp.id);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`/e/${event.id}`);
      expect(await allStamps(app)).toEqual([]);
      // Nothing is left of it: the two can start again, with a scan of the next code on the screen.
      app.clock.now += CODE_STEP_SECONDS;
      expect((await started(app, ana, bruno, event.id)).id).not.toBe(stamp.id);
    }
  });

  it("cannot delete a complete stamp", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    await confirm(app, bruno, stamp.id);
    const done = await stampRow(app, stamp.id);
    for (const guest of [ana, bruno]) {
      const res = await reject(app, guest, stamp.id);
      expect(res.status).toBe(409);
      expect(await res.text()).toContain("It cannot be undone.");
    }
    expect(await allStamps(app)).toEqual([done]);
    expect(await getCountingStamp(app.db, stamp.id, app.clock.now)).toEqual(done);
  });
});

describe("the badge on a finished stamp is the viewer's own", () => {
  const NOT_YET = '<span class="badge-mark">Not yet</span><span class="badge-detail">1 of 2</span>';
  const WHAT_IS_MISSING = "One more person has to confirm you. The host at the door and a stamp with the same host count as one.";

  /** Two people stamp each other through the pages, and both confirm. */
  async function finished(app: TestApp, shower: Guest, scanner: Guest, eventId: string): Promise<Stamp> {
    const stamp = await started(app, shower, scanner, eventId);
    expect((await confirm(app, shower, stamp.id)).status).toBe(303);
    expect((await confirm(app, scanner, stamp.id)).status).toBe(303);
    return stamp;
  }

  it("guest and guest, both checked in by the host: each sees the badge, and their own page shows it", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await finished(app, ana, bruno, event.id);
    for (const guest of [ana, bruno]) {
      for (const html of [await pageOf(app, guest, stamp.id), await liveOf(app, guest, stamp.id)]) {
        expect(html).toContain(`Ana and Bruno ${CLAIM}.`);
        expect(html).toContain(`<span class="badge-mark">${BADGE_NAME}</span>`);
        expect(html).toContain(`Your page now shows it. <a href="/p/${guest.person.slug}">See your page</a>`);
        expect(html).not.toContain("Not yet");
      }
      // The line is true: the public page of each carries the badge.
      expect(await (await app.request(`/p/${guest.person.slug}`)).text()).toContain(BADGE_NAME);
    }
  });

  it("guest and host: the door and the stamp are one confirmer, so both read Not yet and neither the name of the badge", async () => {
    const { app, host, ana, event } = await room();
    const stamp = await finished(app, host, ana, event.id);
    for (const viewer of [ana, host]) {
      for (const html of [await pageOf(app, viewer, stamp.id), await liveOf(app, viewer, stamp.id)]) {
        // The meeting is said. The badge is not: one stamp is one confirmation.
        expect(html).toContain(`Hana Host and Ana ${CLAIM}.`);
        expect(html).not.toContain(BADGE_NAME);
        expect(html).toContain(NOT_YET);
        expect(html).toContain(WHAT_IS_MISSING);
        expect(html).toContain(`/me/links?stamp=${stamp.id}`);
      }
      // The same as the person's own page says.
      expect(await (await app.request(`/p/${viewer.person.slug}`)).text()).not.toContain(BADGE_NAME);
    }
  });

  it("a host's own view: Not yet after one stamp, the badge once a second person confirmed them", async () => {
    const { app, host, ana, bruno, event } = await room();
    const first = await finished(app, host, ana, event.id);
    expect(await pageOf(app, host, first.id)).toContain(NOT_YET);
    const second = await finished(app, bruno, host, event.id);
    for (const stamp of [first, second]) {
      const html = await pageOf(app, host, stamp.id);
      expect(html).toContain(`<span class="badge-mark">${BADGE_NAME}</span>`);
      expect(html).toContain("Your page now shows it.");
      expect(html).not.toContain("Not yet");
    }
    // The host's badge is the host's. Ana and Bruno still have one confirmer each: that same host.
    for (const [guest, stamp] of [
      [ana, first],
      [bruno, second],
    ] as const) {
      const html = await pageOf(app, guest, stamp.id);
      expect(html).not.toContain(BADGE_NAME);
      expect(html).toContain(NOT_YET);
    }
  });

  it("a person who has the badge sees it next to a person who has not, and the other way round", async () => {
    const { app, host, ana, bruno, event } = await room();
    await finished(app, ana, bruno, event.id);
    // Ana: the host at the door and Bruno. The host: only Ana.
    const withHost = await finished(app, ana, host, event.id);
    expect(await pageOf(app, ana, withHost.id)).toContain(`<span class="badge-mark">${BADGE_NAME}</span>`);
    const hosts = await pageOf(app, host, withHost.id);
    expect(hosts).toContain(`Ana and Hana Host ${CLAIM}.`);
    expect(hosts).not.toContain(BADGE_NAME);
    expect(hosts).toContain(NOT_YET);
  });

  it("an account under review sees the review mark, and never the name of the badge", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await finished(app, ana, bruno, event.id);
    await app.db.run("INSERT INTO flags (person_id, score, reason, run_at) VALUES (?, ?, ?, ?)", ana.person.id, 0.9, "test", app.clock.now);
    for (const html of [await pageOf(app, ana, stamp.id), await liveOf(app, ana, stamp.id)]) {
      expect(html).toContain(`Ana and Bruno ${CLAIM}.`);
      expect(html).toContain('<span class="badge-mark">Under review</span>');
      expect(html).not.toContain(BADGE_NAME);
      expect(html).not.toContain("Not yet");
    }
    // Bruno's state is his own.
    expect(await pageOf(app, bruno, stamp.id)).toContain(`<span class="badge-mark">${BADGE_NAME}</span>`);
  });
});

describe("GET /stamps/:stamp once it is complete", () => {
  it("shows both names, the event, the city, the date, the badge and the link to tell a friend", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    await confirm(app, bruno, stamp.id);
    for (const [guest, other] of [
      [ana, "Bruno"],
      [bruno, "Ana"],
    ] as const) {
      for (const html of [await pageOf(app, guest, stamp.id), await liveOf(app, guest, stamp.id)]) {
        expect(html).toContain(`Ana and Bruno ${CLAIM}.`);
        expect(html).toContain(`${event.title}, ${event.city}, ${formatDate(app.clock.now)}`);
        expect(html).toContain(BADGE_NAME);
        expect(html).toContain(`<a class="btn" href="/me/links?stamp=${stamp.id}">Tell a friend about ${other}</a>`);
        expect(html).not.toContain(`/stamps/${stamp.id}/confirm`);
        expect(html).not.toContain(`/stamps/${stamp.id}/reject`);
      }
    }
  });

  it("shows no badge and no link once the stamp no longer counts", async () => {
    const { app, ana, bruno, event } = await room();
    const stamp = await started(app, ana, bruno, event.id);
    await confirm(app, ana, stamp.id);
    await confirm(app, bruno, stamp.id);
    expect(await pageOf(app, ana, stamp.id)).toContain(BADGE_NAME);

    app.clock.now += STAMP_TTL_SECONDS;
    const expired = await pageOf(app, ana, stamp.id);
    expect(expired).toContain("This meeting no longer counts.");
    expect(expired).not.toContain(BADGE_NAME);
    expect(expired).not.toContain("/me/links?stamp=");
    app.clock.now -= STAMP_TTL_SECONDS;

    await removeCheckin(app, event.id, bruno.person.id);
    for (const guest of [ana, bruno]) {
      const html = await pageOf(app, guest, stamp.id);
      expect(html).toContain("This meeting no longer counts.");
      expect(html).not.toContain(BADGE_NAME);
      expect(html).not.toContain("/me/links?stamp=");
    }
  });
});
