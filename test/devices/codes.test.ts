// The two kinds of code of a second device: "link" on the first device's screen, "link_ticket" behind the button.
// They name a person and no event. No kind may pass for another.
import { describe, expect, it } from "vitest";
import { CODE_FUTURE_SKEW_SECONDS, CODE_MAX_AGE_SECONDS, TICKET_MAX_AGE_SECONDS } from "../../src/config";
import { type CodeClaims, type CodeKind, signCode, verifyCode } from "../../src/lib/codes";
import { newId } from "../../src/lib/ids";
import { TEST_SECRET } from "../helpers/app";
import { signRaw } from "./util";

const OTHER_SECRET = `${TEST_SECRET}-of-another-server`;
const NOW = 1_800_000_000;
const EVENT = "eventabc2345";
const PERSON = "personxyz672";
const OLD_KINDS: CodeKind[] = ["checkin", "stamp", "checkin_ticket", "stamp_ticket"];
const LINK_KINDS: CodeKind[] = ["link", "link_ticket"];
const ALL_KINDS: CodeKind[] = [...OLD_KINDS, ...LINK_KINDS];

function claims(kind: CodeKind, iat = NOW): CodeClaims {
  if (kind === "link" || kind === "link_ticket") return { kind, eventId: "", personId: PERSON, iat };
  return { kind, eventId: EVENT, personId: kind.startsWith("stamp") ? PERSON : "", iat };
}

function fresh(kind: CodeKind, now = NOW) {
  return { kind, now, maxAgeSeconds: CODE_MAX_AGE_SECONDS };
}

describe("a link code and its ticket", () => {
  it.each(LINK_KINDS)("a fresh %s verifies and returns a person and no event", async (kind) => {
    const code = await signCode(TEST_SECRET, claims(kind));
    expect(await verifyCode(TEST_SECRET, code, fresh(kind))).toEqual({ ok: true, kind, eventId: "", personId: PERSON, iat: NOW });
  });

  it.each(LINK_KINDS)('the event part of a %s is "-", and the code is short and safe in one path segment', async (kind) => {
    const code = await signCode(TEST_SECRET, claims(kind));
    const parts = code.split(".");
    expect(parts).toHaveLength(5);
    expect(parts[2]).toBe("-");
    expect(parts[3]).toBe(PERSON);
    expect(code).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(code.length).toBeLessThanOrEqual(64);
    expect(encodeURIComponent(code)).toBe(code);
  });

  it("every kind has a letter of its own, and the four older kinds keep theirs", async () => {
    const letters: Record<string, string> = {};
    for (const kind of ALL_KINDS) letters[kind] = (await signCode(TEST_SECRET, claims(kind)))[0] as string;
    expect(new Set(Object.values(letters)).size).toBe(ALL_KINDS.length);
    expect(letters).toMatchObject({ checkin: "c", stamp: "s", checkin_ticket: "k", stamp_ticket: "t" });
  });

  it("a link code 31 seconds old is refused, and one at exactly the limit is still good", async () => {
    expect(CODE_MAX_AGE_SECONDS).toBe(30);
    const code = await signCode(TEST_SECRET, claims("link"));
    expect((await verifyCode(TEST_SECRET, code, fresh("link", NOW + CODE_MAX_AGE_SECONDS))).ok).toBe(true);
    expect(await verifyCode(TEST_SECRET, code, fresh("link", NOW + CODE_MAX_AGE_SECONDS + 1))).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("a link ticket lives as long as a ticket and not one second longer", async () => {
    const ticket = await signCode(TEST_SECRET, claims("link_ticket"));
    const asTicket = (now: number) => ({ kind: "link_ticket" as const, now, maxAgeSeconds: TICKET_MAX_AGE_SECONDS });
    expect((await verifyCode(TEST_SECRET, ticket, asTicket(NOW + TICKET_MAX_AGE_SECONDS))).ok).toBe(true);
    expect(await verifyCode(TEST_SECRET, ticket, asTicket(NOW + TICKET_MAX_AGE_SECONDS + 1))).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("a link code from the future is refused", async () => {
    const inside = await signCode(TEST_SECRET, claims("link", NOW + CODE_FUTURE_SKEW_SECONDS));
    const beyond = await signCode(TEST_SECRET, claims("link", NOW + CODE_FUTURE_SKEW_SECONDS + 1));
    expect((await verifyCode(TEST_SECRET, inside, fresh("link"))).ok).toBe(true);
    expect(await verifyCode(TEST_SECRET, beyond, fresh("link"))).toEqual({ ok: false, reason: "from_the_future" });
  });

  it("a link code signed with another secret is refused", async () => {
    for (const kind of LINK_KINDS) {
      const code = await signCode(OTHER_SECRET, claims(kind));
      expect(await verifyCode(TEST_SECRET, code, fresh(kind))).toEqual({ ok: false, reason: "bad_signature" });
    }
  });

  it("one changed character, anywhere in the code, is refused", async () => {
    for (const kind of LINK_KINDS) {
      const code = await signCode(TEST_SECRET, claims(kind));
      for (let at = 0; at < code.length; at++) {
        for (const other of ["a", "b", "7", "A", "-", ".", "_", "c", "s", "k", "t", "l", "m"]) {
          if (other === code[at]) continue;
          const changed = code.slice(0, at) + other + code.slice(at + 1);
          for (const wanted of ALL_KINDS) {
            const result = await verifyCode(TEST_SECRET, changed, fresh(wanted));
            expect(result.ok, `${kind} read as ${wanted}: position ${at} changed to "${other}"`).toBe(false);
          }
        }
      }
    }
  });

  it("a signature has one spelling: no other last character passes, so a ticket has one signature to spend", async () => {
    // 22 characters hold 132 bits and the signature has 128: the last character has 4 spare bits.
    const spellings = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"];
    for (const kind of LINK_KINDS) {
      const code = await signCode(TEST_SECRET, claims(kind));
      let accepted = 0;
      for (const character of spellings) {
        const result = await verifyCode(TEST_SECRET, code.slice(0, -1) + character, fresh(kind));
        if (result.ok) accepted += 1;
        else expect(result.reason).toBe("bad_signature");
      }
      expect(accepted).toBe(1);
    }
  });

  it("works with ids as newId makes them", async () => {
    const personId = newId();
    const code = await signCode(TEST_SECRET, { kind: "link", eventId: "", personId, iat: NOW });
    expect(await verifyCode(TEST_SECRET, code, fresh("link"))).toEqual({ ok: true, kind: "link", eventId: "", personId, iat: NOW });
  });
});

describe("no kind passes for another", () => {
  it("a code of one kind is wrong_kind when read as any other, for all thirty pairs", async () => {
    let pairs = 0;
    for (const signed of ALL_KINDS) {
      const code = await signCode(TEST_SECRET, claims(signed));
      for (const wanted of ALL_KINDS) {
        if (signed === wanted) continue;
        pairs += 1;
        // The widest window a caller ever asks for: the refusal does not come from the age.
        const result = await verifyCode(TEST_SECRET, code, { kind: wanted, now: NOW, maxAgeSeconds: TICKET_MAX_AGE_SECONDS });
        expect(result, `${signed} shown as ${wanted}`).toEqual({ ok: false, reason: "wrong_kind" });
      }
    }
    expect(pairs).toBe(30);
  });

  it("a link code is refused as a stamp code, as a check-in code and as each ticket, and the reverse", async () => {
    const link = await signCode(TEST_SECRET, claims("link"));
    for (const wanted of [...OLD_KINDS, "link_ticket"] as CodeKind[]) {
      expect((await verifyCode(TEST_SECRET, link, fresh(wanted))).ok, `link as ${wanted}`).toBe(false);
    }
    for (const signed of [...OLD_KINDS, "link_ticket"] as CodeKind[]) {
      const code = await signCode(TEST_SECRET, claims(signed));
      expect((await verifyCode(TEST_SECRET, code, fresh("link"))).ok, `${signed} as link`).toBe(false);
    }
  });

  it("the kind is signed: a code with the letter of another kind in front is refused under every kind", async () => {
    const letterOf: Record<string, string> = {};
    for (const kind of ALL_KINDS) letterOf[kind] = (await signCode(TEST_SECRET, claims(kind)))[0] as string;
    for (const signed of ALL_KINDS) {
      const code = await signCode(TEST_SECRET, claims(signed));
      for (const pretend of ALL_KINDS) {
        if (pretend === signed) continue;
        const relabelled = letterOf[pretend] + code.slice(1);
        for (const wanted of ALL_KINDS) {
          const result = await verifyCode(TEST_SECRET, relabelled, {
            kind: wanted,
            now: NOW,
            maxAgeSeconds: TICKET_MAX_AGE_SECONDS,
          });
          expect(result.ok, `${signed} relabelled as ${pretend}, read as ${wanted}`).toBe(false);
          if (!result.ok) expect(["bad_signature", "malformed"]).toContain(result.reason);
        }
      }
    }
  });

  it("a link code turned into its own ticket by changing the letter has a bad signature", async () => {
    const code = await signCode(TEST_SECRET, claims("link"));
    const ticket = await signCode(TEST_SECRET, claims("link_ticket"));
    const relabelled = ticket[0] + code.slice(1);
    expect(relabelled).not.toBe(ticket);
    expect(await verifyCode(TEST_SECRET, relabelled, fresh("link_ticket"))).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("the person is signed: a link code or ticket cannot be moved to another person", async () => {
    for (const kind of LINK_KINDS) {
      const code = await signCode(TEST_SECRET, claims(kind));
      const parts = code.split(".");
      const moved = [parts[0], parts[1], parts[2], "someoneelse22", parts[4]].join(".");
      expect(await verifyCode(TEST_SECRET, moved, fresh(kind))).toEqual({ ok: false, reason: "bad_signature" });
    }
  });

  it("the time is signed: an old link code cannot be given a new time", async () => {
    const old = await signCode(TEST_SECRET, claims("link", NOW - 3600));
    const parts = old.split(".");
    const renewed = [parts[0], NOW.toString(36), parts[2], parts[3], parts[4]].join(".");
    expect(await verifyCode(TEST_SECRET, old, fresh("link"))).toEqual({ ok: false, reason: "expired" });
    expect(await verifyCode(TEST_SECRET, renewed, fresh("link"))).toEqual({ ok: false, reason: "bad_signature" });
  });
});

describe("the shape of each kind holds even under a good signature", () => {
  const iat = NOW.toString(36);

  it("the helper signs exactly as signCode does", async () => {
    for (const kind of ALL_KINDS) {
      const code = await signCode(TEST_SECRET, claims(kind));
      expect(signRaw(TEST_SECRET, code.slice(0, code.lastIndexOf(".")))).toBe(code);
    }
  });

  it("a link code or ticket with an event in it is refused", async () => {
    for (const kind of LINK_KINDS) {
      const letter = (await signCode(TEST_SECRET, claims(kind)))[0];
      const forged = signRaw(TEST_SECRET, `${letter}.${iat}.${EVENT}.${PERSON}`);
      for (const wanted of ALL_KINDS) {
        expect(await verifyCode(TEST_SECRET, forged, fresh(wanted)), `${kind} as ${wanted}`).toEqual({
          ok: false,
          reason: "malformed",
        });
      }
    }
  });

  it("a link code or ticket without a person is refused", async () => {
    for (const kind of LINK_KINDS) {
      const letter = (await signCode(TEST_SECRET, claims(kind)))[0];
      for (const payload of [`${letter}.${iat}.-.-`, `${letter}.${iat}.${EVENT}.-`, `${letter}.${iat}.-.`]) {
        const forged = signRaw(TEST_SECRET, payload);
        expect(await verifyCode(TEST_SECRET, forged, fresh(kind)), payload).toEqual({ ok: false, reason: "malformed" });
      }
    }
  });

  it("the four older kinds still refuse a code without an event", async () => {
    for (const kind of OLD_KINDS) {
      const letter = (await signCode(TEST_SECRET, claims(kind)))[0];
      for (const payload of [`${letter}.${iat}.-.${PERSON}`, `${letter}.${iat}.-.-`]) {
        const forged = signRaw(TEST_SECRET, payload);
        for (const wanted of ALL_KINDS) {
          expect(await verifyCode(TEST_SECRET, forged, fresh(wanted)), `${payload} as ${wanted}`).toEqual({
            ok: false,
            reason: "malformed",
          });
        }
      }
    }
  });

  it("signCode makes no link code with an event or without a person, and no older code without an event", async () => {
    for (const kind of LINK_KINDS) {
      await expect(signCode(TEST_SECRET, { ...claims(kind), eventId: EVENT })).rejects.toThrow(/eventId/);
      await expect(signCode(TEST_SECRET, { ...claims(kind), personId: "" })).rejects.toThrow(/personId/);
      await expect(signCode(TEST_SECRET, { ...claims(kind), personId: "Ana" })).rejects.toThrow(/personId/);
      await expect(signCode(TEST_SECRET, { ...claims(kind), personId: "a.b" })).rejects.toThrow(/personId/);
      await expect(signCode(TEST_SECRET, { ...claims(kind), personId: undefined as unknown as string })).rejects.toThrow(/personId/);
      await expect(signCode(TEST_SECRET, { ...claims(kind), eventId: undefined as unknown as string })).rejects.toThrow(/eventId/);
      await expect(signCode(TEST_SECRET, { ...claims(kind), iat: 1.5 })).rejects.toThrow(/iat/);
      await expect(signCode("", claims(kind))).rejects.toThrow("CODE_SECRET is not set");
    }
    for (const kind of OLD_KINDS) {
      await expect(signCode(TEST_SECRET, { ...claims(kind), eventId: "" })).rejects.toThrow(/eventId/);
      await expect(signCode(TEST_SECRET, { ...claims(kind), eventId: "-" })).rejects.toThrow(/eventId/);
    }
  });
});
