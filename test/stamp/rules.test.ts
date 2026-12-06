// The rules of src/domain/stamps.ts on their own, and the words of every page of the slice.
import { describe, expect, it } from "vitest";
import { BADGE_NAME } from "../../src/brand";
import { CODE_MAX_AGE_SECONDS, PENDING_STAMP_SECONDS, STAMP_TTL_SECONDS, TICKET_MAX_AGE_SECONDS } from "../../src/config";
import {
  checkStart,
  memberRefusal,
  readMember,
  readStampCode,
  readStampTicket,
  scanTicket,
  stampCode,
  stampState,
  stampTicket,
  startStamp,
} from "../../src/domain/stamps";
import { currentStep, signCode } from "../../src/lib/codes";
import type { Db, Stamp } from "../../src/types";
import { TEST_SECRET } from "../helpers/app";
import {
  closeEvent,
  codePath,
  confirm,
  removeCheckin,
  room,
  scanFor,
  started,
  textOf,
} from "./helpers";

const NOW = 1_800_000_000;
const EVENT = "eventabc2345";
const ANA = "anaanaanaana";
const BRUNO = "brunobrunobr";

function stamp(over: Partial<Stamp>): Stamp {
  return {
    id: "stampaaaaaaa",
    event_id: EVENT,
    a_id: ANA,
    b_id: BRUNO,
    pair_key: `${EVENT}:${ANA}:${BRUNO}`,
    created_at: NOW,
    a_ok_at: null,
    b_ok_at: null,
    completed_at: null,
    expires_at: null,
    ...over,
  };
}

describe("stampState", () => {
  it("is pending up to PENDING_STAMP_SECONDS and void from the second after", () => {
    expect(stampState(stamp({}), NOW)).toBe("pending");
    expect(stampState(stamp({ a_ok_at: NOW }), NOW + PENDING_STAMP_SECONDS)).toBe("pending");
    expect(stampState(stamp({ a_ok_at: NOW }), NOW + PENDING_STAMP_SECONDS + 1)).toBe("void");
  });

  it("is complete once both confirmed, however old it is", () => {
    const done = stamp({ a_ok_at: NOW, b_ok_at: NOW, completed_at: NOW, expires_at: NOW + STAMP_TTL_SECONDS });
    expect(stampState(done, NOW)).toBe("complete");
    expect(stampState(done, NOW + PENDING_STAMP_SECONDS + 1)).toBe("complete");
  });
});

describe("the code and the ticket of a stamp", () => {
  it("a code is issued at the current step and read back with the person who shows it", async () => {
    const code = await stampCode(TEST_SECRET, EVENT, ANA, NOW + 7);
    expect(code).toBe(await signCode(TEST_SECRET, { kind: "stamp", eventId: EVENT, personId: ANA, iat: currentStep(NOW + 7) }));
    expect(await readStampCode(TEST_SECRET, code, NOW + 7)).toEqual({ ok: true, eventId: EVENT, showerId: ANA, iat: currentStep(NOW + 7) });
    expect(await readStampCode(TEST_SECRET, code, currentStep(NOW + 7) + CODE_MAX_AGE_SECONDS + 1)).toEqual({ ok: false, reason: "expired" });
  });

  it("a ticket names the event and both people, and lives as long as a ticket may", async () => {
    const ticket = await stampTicket(TEST_SECRET, { eventId: EVENT, showerId: ANA, scannerId: BRUNO }, NOW);
    expect(await readStampTicket(TEST_SECRET, ticket, NOW + TICKET_MAX_AGE_SECONDS)).toEqual({
      ok: true,
      eventId: EVENT,
      showerId: ANA,
      scannerId: BRUNO,
      // What is spent when the ticket is used: its signature, the last of its five parts.
      nonce: ticket.split(".")[4],
    });
    expect(ticket.split(".")[4]).toMatch(/^[A-Za-z0-9_-]{22}$/);
    // Another second, another ticket: a second scan never gives a ticket that is already spent.
    const later = await stampTicket(TEST_SECRET, { eventId: EVENT, showerId: ANA, scannerId: BRUNO }, NOW + 1);
    expect(later.split(".")[4]).not.toBe(ticket.split(".")[4]);
    expect(await readStampTicket(TEST_SECRET, ticket, NOW + TICKET_MAX_AGE_SECONDS + 1)).toEqual({ ok: false, reason: "expired" });
    // The order matters: the same two people the other way round are another ticket.
    expect(ticket).not.toBe(await stampTicket(TEST_SECRET, { eventId: EVENT, showerId: BRUNO, scannerId: ANA }, NOW));
  });

  it("a code is not a ticket and a ticket is not a code", async () => {
    const code = await stampCode(TEST_SECRET, EVENT, ANA, NOW);
    const ticket = await stampTicket(TEST_SECRET, { eventId: EVENT, showerId: ANA, scannerId: BRUNO }, NOW);
    expect(await readStampTicket(TEST_SECRET, code, NOW)).toEqual({ ok: false, reason: "wrong_kind" });
    expect(await readStampCode(TEST_SECRET, ticket, NOW)).toEqual({ ok: false, reason: "wrong_kind" });
  });

  it("a ticket whose two people cannot be told apart is refused", async () => {
    await expect(stampTicket(TEST_SECRET, { eventId: EVENT, showerId: ANA, scannerId: "short" }, NOW)).rejects.toThrow(/same length/);
    const odd = await signCode(TEST_SECRET, { kind: "stamp_ticket", eventId: EVENT, personId: `${ANA}a`, iat: NOW });
    expect(await readStampTicket(TEST_SECRET, odd, NOW)).toEqual({ ok: false, reason: "malformed" });
    const nobody = await signCode(TEST_SECRET, { kind: "stamp_ticket", eventId: EVENT, personId: "", iat: NOW });
    expect(await readStampTicket(TEST_SECRET, nobody, NOW)).toEqual({ ok: false, reason: "malformed" });
  });

  it("the ticket of a scan is issued at the code's time, whenever the page is loaded, and never after now", async () => {
    const people = { eventId: EVENT, showerId: ANA, scannerId: BRUNO };
    const scanned = { eventId: EVENT, showerId: ANA, iat: NOW };
    const atTheCode = await stampTicket(TEST_SECRET, people, NOW);
    for (const now of [NOW, NOW + 1, NOW + 17, NOW + CODE_MAX_AGE_SECONDS]) {
      expect(await scanTicket(TEST_SECRET, scanned, BRUNO, now), `${now - NOW} s`).toBe(atTheCode);
    }
    // A code from a clock a little ahead: the ticket is issued now, not later.
    expect(await scanTicket(TEST_SECRET, { ...scanned, iat: NOW + 3 }, BRUNO, NOW)).toBe(atTheCode);
  });
});

describe("readMember", () => {
  it("counts the rows a person is part of on either side, in the last hour and in the last day", async () => {
    const { app, ana, bruno, carla, event } = await room();
    const t0 = app.clock.now;
    await app.addStamp(event.id, ana.person.id, bruno.person.id);
    app.clock.now += 10;
    await app.addStamp(event.id, carla.person.id, ana.person.id, { completed: false });
    const started = async (personId: string, now: number): Promise<Array<number | undefined>> => {
      const member = await readMember(app.db, event.id, personId, now);
      return [member?.startedLastHour, member?.startedLastDay];
    };
    expect(await started(ana.person.id, t0 + 10)).toEqual([2, 2]);
    // The hour is the last 3600 seconds, the day the last 86400: a row leaves a window that many seconds after it was created.
    expect(await started(ana.person.id, t0 + 3599)).toEqual([2, 2]);
    expect(await started(ana.person.id, t0 + 3600)).toEqual([1, 2]);
    expect(await started(ana.person.id, t0 + 3610)).toEqual([0, 2]);
    expect(await started(ana.person.id, t0 + 86399)).toEqual([0, 2]);
    expect(await started(ana.person.id, t0 + 86400)).toEqual([0, 1]);
    expect(await started(ana.person.id, t0 + 86410)).toEqual([0, 0]);
    expect(await started(bruno.person.id, t0 + 10)).toEqual([1, 1]);
    expect(await started(carla.person.id, t0 + 10)).toEqual([1, 1]);
  });

  it("tells an active check-in from a removed one and from none, at this event only", async () => {
    const { app, host, ana, bruno, event } = await room();
    const other = await app.addEvent(host.person.id, { title: "Other event" });
    const stranger = await app.addPerson({ name: "Stranger" });
    await app.addCheckin(other.id, stranger.person.id);
    await removeCheckin(app, event.id, bruno.person.id);
    const at = async (personId: string): Promise<unknown> => {
      const member = await readMember(app.db, event.id, personId, app.clock.now);
      return member === null ? null : [member.person.id, member.checkin, memberRefusal(member)?.rule ?? null];
    };
    expect(await at(ana.person.id)).toEqual([ana.person.id, "active", null]);
    expect(await at(bruno.person.id)).toEqual([bruno.person.id, "removed", "removed_from_event"]);
    expect(await at(stranger.person.id)).toEqual([stranger.person.id, "none", "not_checked_in"]);
    expect(await at("nosuchperson")).toBeNull();
    // A removed account is under review, whatever its check-in says.
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, ana.person.id);
    expect(await at(ana.person.id)).toEqual([ana.person.id, "active", "under_review"]);
  });
});

describe("checkStart", () => {
  it("reads only, and names the scanner's own broken rule before the other person's", async () => {
    const { app, ana, bruno, event } = await room();
    await removeCheckin(app, event.id, ana.person.id);
    await removeCheckin(app, event.id, bruno.person.id);
    const input = { eventId: event.id, showerId: ana.person.id, scannerId: bruno.person.id, now: app.clock.now };
    expect(await checkStart(app.db, input)).toEqual({ ok: false, refusal: { rule: "removed_from_event", personId: bruno.person.id } });
    await closeEvent(app, event.id);
    expect(await checkStart(app.db, input)).toEqual({ ok: false, refusal: { rule: "event_closed" } });
  });
});

describe("startStamp and a ticket that was used before", () => {
  const SPENT = "spentspentspentspent22";

  /** The rows of every table: equal before and after means nothing was written. */
  async function everyRow(db: Db): Promise<string> {
    const rows: unknown[] = [];
    for (const table of ["people", "events", "checkins", "stamps", "spent_tickets"]) {
      rows.push(await db.all(`SELECT * FROM ${table} ORDER BY rowid`));
    }
    return JSON.stringify(rows);
  }

  it("starts nothing, whatever row the pair has: none, a void one, a pending one", async () => {
    for (const row of ["none", "void", "pending"] as const) {
      const { app, ana, bruno, event } = await room();
      if (row !== "none") {
        await app.addStamp(event.id, ana.person.id, bruno.person.id, { completed: false });
        app.clock.now += row === "void" ? PENDING_STAMP_SECONDS + 1 : 5;
      }
      await app.db.run("INSERT INTO spent_tickets (nonce, spent_at) VALUES (?, ?)", SPENT, app.clock.now);
      const input = { eventId: event.id, showerId: ana.person.id, scannerId: bruno.person.id, now: app.clock.now };
      const before = await everyRow(app.db);
      expect(await startStamp(app.db, input, SPENT), row).toEqual({ ok: false, refusal: { rule: "ticket_spent" } });
      expect(await everyRow(app.db), row).toBe(before);
      // The same moment, a ticket that was not used: the stamp starts, or the pending one is carried on with.
      const fresh = await startStamp(app.db, input, "freshfreshfreshfresh22");
      expect(fresh.ok, row).toBe(true);
      expect(await app.db.all("SELECT nonce FROM spent_tickets ORDER BY nonce"), row).toEqual([
        { nonce: "freshfreshfreshfresh22" },
        { nonce: SPENT },
      ]);
    }
  });

  it("a pair that already has a complete stamp is told so, and the ticket is not spent", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.person.id, bruno.person.id);
    const input = { eventId: event.id, showerId: ana.person.id, scannerId: bruno.person.id, now: app.clock.now };
    const before = await everyRow(app.db);
    expect(await startStamp(app.db, input, SPENT)).toEqual({ ok: false, refusal: { rule: "already_stamped" } });
    expect(await everyRow(app.db)).toBe(before);
  });
});

describe("the words of every page of the slice", () => {
  /** What the Content-Security-Policy would block: a style attribute, a <style> block, a script written into the page. */
  function inlineCode(html: string): string[] {
    const found: string[] = [];
    if (/<style[\s>]/i.test(html)) found.push("<style>");
    if (/<[a-z][^>]*\sstyle\s*=/i.test(html)) found.push("style attribute");
    if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(html)) found.push("event attribute");
    for (const script of html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? []) {
      if (!/^<script\b[^>]*\ssrc="\/app\.js[^"]*"[^>]*><\/script>$/i.test(script)) found.push(script.slice(0, 60));
    }
    return found;
  }

  it("never make a claim the product does not make, use no long dash, and carry no style or script of their own", async () => {
    const { app, host, ana, bruno, carla, event } = await room();
    const pages: Array<[string, string]> = [];
    const keep = async (name: string, res: Response | Promise<Response>): Promise<void> => {
      pages.push([name, await (await res).text()]);
    };

    await keep("my code", app.request(`/e/${event.id}/code`, { as: ana.cookie }));
    await keep("my code, not checked in", app.request(`/e/${event.id}/code`));
    const path = await codePath(app, ana, event.id);
    await keep("scan", app.request(path, { as: bruno.cookie }));
    await keep("scan, own code", app.request(path, { as: ana.cookie }));
    await keep("scan, no session", app.request(path));
    await keep("scan, not a code", app.request("/s/nonsense", { as: bruno.cookie }));
    await keep("start, bad ticket", app.request("/s", { as: bruno.cookie, form: { ticket: "nonsense" } }));
    await keep("start, another account", app.request("/s", { as: carla.cookie, form: { ticket: await scanFor(app, ana, bruno, event.id) } }));
    const stamp = await started(app, ana, bruno, event.id);
    await keep("my code, asked to confirm", app.request(`/e/${event.id}/code`, { as: ana.cookie }));
    await keep("stamp, pending", app.request(`/stamps/${stamp.id}`, { as: bruno.cookie }));
    await keep("stamp, third person", app.request(`/stamps/${stamp.id}`, { as: carla.cookie }));
    await confirm(app, ana, stamp.id);
    await keep("my code, waiting", app.request(`/e/${event.id}/code`, { as: ana.cookie }));
    await confirm(app, bruno, stamp.id);
    await keep("stamp, complete", app.request(`/stamps/${stamp.id}`, { as: bruno.cookie }));
    await keep("stamp, cannot undo", app.request(`/stamps/${stamp.id}/reject`, { as: bruno.cookie, form: {} }));
    await keep("scan, already stamped", app.request(await codePath(app, ana, event.id), { as: bruno.cookie }));
    // Carla and the host: the door and the stamp are one confirmer, so Carla's badge is not there yet.
    const withHost = await started(app, host, carla, event.id);
    await confirm(app, host, withHost.id);
    await confirm(app, carla, withHost.id);
    await keep("stamp, complete, badge not yet", app.request(`/stamps/${withHost.id}`, { as: carla.cookie }));
    const second = await started(app, ana, carla, event.id);
    app.clock.now += PENDING_STAMP_SECONDS + 1;
    await keep("stamp, void", app.request(`/stamps/${second.id}`, { as: carla.cookie }));
    await keep("confirm, ran out", app.request(`/stamps/${second.id}/confirm`, { as: carla.cookie, form: {} }));
    await closeEvent(app, event.id);
    await keep("my code, closed", app.request(`/e/${event.id}/code`, { as: ana.cookie }));

    expect(pages.length).toBeGreaterThan(15);
    for (const [name, html] of pages) {
      const text = textOf(html);
      expect(text, name).not.toMatch(/\b(verified|certified|trusted|human|real person|official|guaranteed)\b/i);
      expect(text, name).not.toMatch(/[—–]/);
      expect(inlineCode(html), name).toEqual([]);
      expect(html, name).toMatch(/^<!doctype html>/);
    }
    // Only the page of a complete stamp, read by a person whose own state is "met", carries the name of the badge.
    expect(pages.map(([name]) => name)).toContain("stamp, complete, badge not yet");
    for (const [name, html] of pages) {
      expect(html.includes(BADGE_NAME), name).toBe(name === "stamp, complete");
    }
  });
});
