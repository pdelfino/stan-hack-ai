import { describe, expect, it } from "vitest";
import {
  CODE_FUTURE_SKEW_SECONDS,
  CODE_MAX_AGE_SECONDS,
  CODE_STEP_SECONDS,
  MATCH_CODE_ALPHABET,
  MATCH_CODE_LENGTH,
  TICKET_MAX_AGE_SECONDS,
} from "../../src/config";
import { type CodeClaims, type CodeKind, currentStep, matchCode, signCode, verifyCode } from "../../src/lib/codes";
import { newId } from "../../src/lib/ids";
import { TEST_SECRET } from "../helpers/app";

const OTHER_SECRET = `${TEST_SECRET}-of-another-server`;
const NOW = 1_800_000_000;
const EVENT = "eventabc2345";
const PERSON = "personxyz672";
const KINDS: CodeKind[] = ["checkin", "stamp", "checkin_ticket", "stamp_ticket"];

function claims(kind: CodeKind, iat = NOW): CodeClaims {
  return { kind, eventId: EVENT, personId: kind.startsWith("stamp") ? PERSON : "", iat };
}

function fresh(kind: CodeKind, now = NOW) {
  return { kind, now, maxAgeSeconds: CODE_MAX_AGE_SECONDS };
}

describe("signCode and verifyCode", () => {
  it.each(KINDS)("a fresh %s code verifies and returns its claims", async (kind) => {
    const code = await signCode(TEST_SECRET, claims(kind));
    expect(await verifyCode(TEST_SECRET, code, fresh(kind))).toEqual({ ok: true, ...claims(kind) });
  });

  it("a code has only characters that are safe in one path segment, and is short", async () => {
    for (const kind of KINDS) {
      const code = await signCode(TEST_SECRET, claims(kind));
      expect(code).toMatch(/^[A-Za-z0-9._-]+$/);
      expect(code.length).toBeLessThanOrEqual(64);
      expect(encodeURIComponent(code)).toBe(code);
    }
  });

  it("a code is still good at exactly the limit", async () => {
    const code = await signCode(TEST_SECRET, claims("stamp"));
    const result = await verifyCode(TEST_SECRET, code, fresh("stamp", NOW + CODE_MAX_AGE_SECONDS));
    expect(result.ok).toBe(true);
  });

  it("a code one second past the limit is expired", async () => {
    const code = await signCode(TEST_SECRET, claims("stamp"));
    const result = await verifyCode(TEST_SECRET, code, fresh("stamp", NOW + CODE_MAX_AGE_SECONDS + 1));
    expect(result).toEqual({ ok: false, reason: "expired" });
  });

  it("the limit is the one the caller asks for: a ticket lives longer than a code", async () => {
    const ticket = await signCode(TEST_SECRET, claims("checkin_ticket"));
    const later = NOW + TICKET_MAX_AGE_SECONDS;
    expect((await verifyCode(TEST_SECRET, ticket, { kind: "checkin_ticket", now: later, maxAgeSeconds: TICKET_MAX_AGE_SECONDS })).ok).toBe(true);
    expect(await verifyCode(TEST_SECRET, ticket, { kind: "checkin_ticket", now: later + 1, maxAgeSeconds: TICKET_MAX_AGE_SECONDS })).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("one changed character, anywhere in the code, is refused", async () => {
    for (const kind of KINDS) {
      const code = await signCode(TEST_SECRET, claims(kind));
      for (let at = 0; at < code.length; at++) {
        for (const other of ["a", "b", "7", "A", "-", ".", "_"]) {
          if (other === code[at]) continue;
          const changed = code.slice(0, at) + other + code.slice(at + 1);
          const result = await verifyCode(TEST_SECRET, changed, fresh(kind));
          expect(result.ok, `${kind}: position ${at} changed to "${other}"`).toBe(false);
          if (!result.ok) expect(["bad_signature", "malformed"]).toContain(result.reason);
        }
      }
    }
  });

  it("a character added or dropped at the end is refused", async () => {
    const code = await signCode(TEST_SECRET, claims("checkin"));
    for (const changed of [`${code}A`, code.slice(0, -1), `${code}.`, ` ${code}`, `${code}\n`]) {
      const result = await verifyCode(TEST_SECRET, changed, fresh("checkin"));
      expect(result.ok, JSON.stringify(changed)).toBe(false);
    }
  });

  it("a code of another kind is wrong_kind", async () => {
    for (const signed of KINDS) {
      for (const wanted of KINDS) {
        if (signed === wanted) continue;
        const code = await signCode(TEST_SECRET, claims(signed));
        expect(await verifyCode(TEST_SECRET, code, fresh(wanted)), `${signed} shown as ${wanted}`).toEqual({
          ok: false,
          reason: "wrong_kind",
        });
      }
    }
  });

  it("the kind is signed: relabelling a stamp code as a check-in code breaks the signature", async () => {
    const stamp = await signCode(TEST_SECRET, claims("stamp"));
    const checkin = await signCode(TEST_SECRET, claims("checkin"));
    const relabelled = checkin[0] + stamp.slice(1);
    expect(relabelled).not.toBe(stamp);
    expect(await verifyCode(TEST_SECRET, relabelled, fresh("checkin"))).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("the person is signed: a code cannot be moved to another person or another event", async () => {
    const code = await signCode(TEST_SECRET, claims("stamp"));
    const parts = code.split(".");
    const otherPerson = [parts[0], parts[1], parts[2], "someoneelse22", parts[4]].join(".");
    const otherEvent = [parts[0], parts[1], "anotherevent2", parts[3], parts[4]].join(".");
    expect(await verifyCode(TEST_SECRET, otherPerson, fresh("stamp"))).toEqual({ ok: false, reason: "bad_signature" });
    expect(await verifyCode(TEST_SECRET, otherEvent, fresh("stamp"))).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("the time is signed: an old code cannot be given a new time", async () => {
    const old = await signCode(TEST_SECRET, claims("stamp", NOW - 3600));
    const parts = old.split(".");
    const renewed = [parts[0], NOW.toString(36), parts[2], parts[3], parts[4]].join(".");
    expect(await verifyCode(TEST_SECRET, renewed, fresh("stamp"))).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("a code from the future is refused", async () => {
    const code = await signCode(TEST_SECRET, claims("checkin", NOW + CODE_FUTURE_SKEW_SECONDS + 1));
    expect(await verifyCode(TEST_SECRET, code, fresh("checkin"))).toEqual({ ok: false, reason: "from_the_future" });
  });

  it("a code inside the allowed clock skew is accepted", async () => {
    const code = await signCode(TEST_SECRET, claims("checkin", NOW + CODE_FUTURE_SKEW_SECONDS));
    expect((await verifyCode(TEST_SECRET, code, fresh("checkin"))).ok).toBe(true);
  });

  it("a code signed with another secret is refused", async () => {
    const code = await signCode(OTHER_SECRET, claims("stamp"));
    expect(await verifyCode(TEST_SECRET, code, fresh("stamp"))).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("the checks run in order: signature before kind, kind before age", async () => {
    const oldStamp = await signCode(TEST_SECRET, claims("stamp", NOW - 3600));
    expect(await verifyCode(OTHER_SECRET, oldStamp, fresh("checkin"))).toEqual({ ok: false, reason: "bad_signature" });
    expect(await verifyCode(TEST_SECRET, oldStamp, fresh("checkin"))).toEqual({ ok: false, reason: "wrong_kind" });
    expect(await verifyCode(TEST_SECRET, oldStamp, fresh("stamp"))).toEqual({ ok: false, reason: "expired" });
  });

  it("garbage never throws and is never accepted", async () => {
    const good = await signCode(TEST_SECRET, claims("checkin"));
    const garbage: unknown[] = [
      "",
      ".",
      "....",
      ".....",
      "a.b.c.d.e",
      "c.zzzz.event.-.short",
      "not a code at all",
      "c.1.a.-.%%%%%%%%%%%%%%%%%%%%%%",
      `${good}.${good}`,
      "x".repeat(5000),
      "🙂.🙂.🙂.🙂.🙂",
      "__proto__.constructor.toString.-.AAAAAAAAAAAAAAAAAAAAAA",
      undefined,
      null,
      42,
      {},
      ["c", "1"],
    ];
    for (const input of garbage) {
      const result = await verifyCode(TEST_SECRET, input as string, fresh("checkin"));
      expect(result, JSON.stringify(input)?.slice(0, 40)).toEqual({ ok: false, reason: "malformed" });
    }
  });

  it("an id with any character outside a-z and 2-7 is malformed", async () => {
    const good = await signCode(TEST_SECRET, claims("stamp"));
    const [kind, iat, , , signature] = good.split(".");
    for (const id of ["EVENT", "event1", "event_a", "event-a", "", "événement", "a".repeat(33)]) {
      const asEvent = [kind, iat, id, PERSON, signature].join(".");
      const asPerson = [kind, iat, EVENT, id === "" ? "" : id, signature].join(".");
      expect(await verifyCode(TEST_SECRET, asEvent, fresh("stamp")), `event "${id}"`).toEqual({ ok: false, reason: "malformed" });
      expect(await verifyCode(TEST_SECRET, asPerson, fresh("stamp")), `person "${id}"`).toEqual({ ok: false, reason: "malformed" });
    }
  });

  it("signCode refuses claims that would not come back the same", async () => {
    await expect(signCode(TEST_SECRET, { ...claims("stamp"), eventId: "a.b" })).rejects.toThrow(/eventId/);
    await expect(signCode(TEST_SECRET, { ...claims("stamp"), eventId: "" })).rejects.toThrow(/eventId/);
    await expect(signCode(TEST_SECRET, { ...claims("stamp"), personId: "Ana" })).rejects.toThrow(/personId/);
    await expect(signCode(TEST_SECRET, { ...claims("stamp"), iat: 1.5 })).rejects.toThrow(/iat/);
    await expect(signCode(TEST_SECRET, { ...claims("stamp"), iat: -1 })).rejects.toThrow(/iat/);
    await expect(signCode(TEST_SECRET, { ...claims("stamp"), kind: "host" as CodeKind })).rejects.toThrow(/kind/);
  });

  it("an empty secret signs nothing and accepts nothing", async () => {
    await expect(signCode("", claims("checkin"))).rejects.toThrow("CODE_SECRET is not set");
    const code = await signCode(TEST_SECRET, claims("checkin"));
    expect(await verifyCode("", code, fresh("checkin"))).toEqual({ ok: false, reason: "bad_signature" });
    expect(await verifyCode(undefined as unknown as string, code, fresh("checkin"))).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("a clock that is not a number refuses the code", async () => {
    const code = await signCode(TEST_SECRET, claims("checkin"));
    expect((await verifyCode(TEST_SECRET, code, { kind: "checkin", now: Number.NaN, maxAgeSeconds: CODE_MAX_AGE_SECONDS })).ok).toBe(false);
    expect((await verifyCode(TEST_SECRET, code, { kind: "checkin", now: NOW, maxAgeSeconds: Number.NaN })).ok).toBe(false);
    expect((await verifyCode(TEST_SECRET, code, { kind: "checkin", now: undefined as unknown as number, maxAgeSeconds: 30 })).ok).toBe(false);
  });

  it("works with ids as newId makes them", async () => {
    const eventId = newId();
    const personId = newId();
    const code = await signCode(TEST_SECRET, { kind: "stamp", eventId, personId, iat: NOW });
    expect(await verifyCode(TEST_SECRET, code, fresh("stamp"))).toEqual({ ok: true, kind: "stamp", eventId, personId, iat: NOW });
  });
});

describe("currentStep", () => {
  it("rounds down to a multiple of the step", () => {
    expect(NOW % CODE_STEP_SECONDS).toBe(0);
    expect(currentStep(NOW)).toBe(NOW);
    expect(currentStep(NOW + 1)).toBe(NOW);
    expect(currentStep(NOW + CODE_STEP_SECONDS - 1)).toBe(NOW);
    expect(currentStep(NOW + CODE_STEP_SECONDS)).toBe(NOW + CODE_STEP_SECONDS);
  });

  it("gives a code that is good for the whole step it is shown in", async () => {
    const shownAt = NOW + CODE_STEP_SECONDS - 1;
    const code = await signCode(TEST_SECRET, claims("checkin", currentStep(shownAt)));
    expect((await verifyCode(TEST_SECRET, code, fresh("checkin", shownAt))).ok).toBe(true);
  });
});

describe("matchCode", () => {
  it("is the same for the same stamp, every time", async () => {
    const first = await matchCode(TEST_SECRET, "stampabcdefg");
    expect(await matchCode(TEST_SECRET, "stampabcdefg")).toBe(first);
    expect(await matchCode(TEST_SECRET, "stampabcdefg")).toBe(first);
  });

  it("differs for another stamp", async () => {
    expect(await matchCode(TEST_SECRET, "stampabcdefg")).not.toBe(await matchCode(TEST_SECRET, "stampabcdefh"));
    const many = new Set<string>();
    for (let i = 0; i < 40; i++) many.add(await matchCode(TEST_SECRET, `stamp${i.toString(32)}`));
    expect(many.size).toBeGreaterThan(35);
  });

  it("differs for another secret", async () => {
    const ours: string[] = [];
    const theirs: string[] = [];
    for (const id of ["stampabcdefg", "stampabcdefh", "stampabcdefi"]) {
      ours.push(await matchCode(TEST_SECRET, id));
      theirs.push(await matchCode(OTHER_SECRET, id));
    }
    expect(theirs).not.toEqual(ours);
    expect(theirs[0]).not.toBe(ours[0]);
  });

  it("uses only the allowed alphabet, at the set length", async () => {
    const allowed = new RegExp(`^[${MATCH_CODE_ALPHABET}]{${MATCH_CODE_LENGTH}}$`);
    for (let i = 0; i < 200; i++) {
      expect(await matchCode(TEST_SECRET, newId())).toMatch(allowed);
    }
  });

  it("needs the secret", async () => {
    await expect(matchCode("", "stampabcdefg")).rejects.toThrow("CODE_SECRET is not set");
  });
});
