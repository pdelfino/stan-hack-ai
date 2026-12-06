// The rules of src/domain/stamps.ts on their own, and the words of every page of the slice.
import { describe, expect, it } from "vitest";
import { BADGE_NAME } from "../../src/brand";
import { CODE_MAX_AGE_SECONDS, PENDING_STAMP_SECONDS, STAMP_TTL_SECONDS, TICKET_MAX_AGE_SECONDS } from "../../src/config";
import {
  checkStart,
  readStampCode,
  readStampTicket,
  stampCode,
  stampState,
  stampTicket,
  startedSince,
} from "../../src/domain/stamps";
import { currentStep, signCode } from "../../src/lib/codes";
import type { Stamp } from "../../src/types";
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
    expect(await readStampCode(TEST_SECRET, code, NOW + 7)).toEqual({ ok: true, eventId: EVENT, showerId: ANA });
    expect(await readStampCode(TEST_SECRET, code, currentStep(NOW + 7) + CODE_MAX_AGE_SECONDS + 1)).toEqual({ ok: false, reason: "expired" });
  });

  it("a ticket names the event and both people, and lives as long as a ticket may", async () => {
    const ticket = await stampTicket(TEST_SECRET, { eventId: EVENT, showerId: ANA, scannerId: BRUNO }, NOW);
    expect(await readStampTicket(TEST_SECRET, ticket, NOW + TICKET_MAX_AGE_SECONDS)).toEqual({
      ok: true,
      eventId: EVENT,
      showerId: ANA,
      scannerId: BRUNO,
    });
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
});

describe("startedSince", () => {
  it("counts the rows a person is part of on either side, created after the given second", async () => {
    const { app, ana, bruno, carla, event } = await room();
    await app.addStamp(event.id, ana.person.id, bruno.person.id);
    app.clock.now += 10;
    await app.addStamp(event.id, carla.person.id, ana.person.id, { completed: false });
    expect(await startedSince(app.db, ana.person.id, app.clock.now - 11)).toBe(2);
    expect(await startedSince(app.db, ana.person.id, app.clock.now - 10)).toBe(1);
    expect(await startedSince(app.db, ana.person.id, app.clock.now)).toBe(0);
    expect(await startedSince(app.db, bruno.person.id, app.clock.now - 11)).toBe(1);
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
