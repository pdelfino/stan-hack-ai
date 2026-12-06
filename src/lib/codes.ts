// The codes behind every QR. A code proves the server issued it a few seconds ago. It proves nothing else.
//
//   checkin         on the host's screen. Whoever scans it is at the door of that event.
//   stamp           on a person's phone. Whoever scans it is standing next to that person.
//   checkin_ticket  given after a good check-in scan, so the name form can be sent a little later.
//   stamp_ticket    given after a good stamp scan, for the same reason.
//   link            on a person's own screen. Whoever scans it may use that person's account on their device.
//   link_ticket     given after a good link scan, so the button can be pressed a little later.
//
// The format, five parts joined by ".":
//   <one letter for the kind>.<iat in base 36>.<eventId>.<personId or "-">.<first 16 bytes of the HMAC as base64url>
// An id has only a-z and 2-7 (src/lib/ids.ts), so "." never appears inside a part.
// A link code and its ticket are about a person and no event: their event part is "-" and they always name a person.
// Every other kind names an event: a code of one of those kinds with "-" as its event is refused.

import { CODE_FUTURE_SKEW_SECONDS, CODE_STEP_SECONDS, MATCH_CODE_ALPHABET, MATCH_CODE_LENGTH } from "../config";
import { base64Url } from "./ids";

export type CodeKind = "checkin" | "stamp" | "checkin_ticket" | "stamp_ticket" | "link" | "link_ticket";

export interface CodeClaims {
  kind: CodeKind;
  /** "" for a link code and its ticket, and only for those. */
  eventId: string;
  /** The person who shows the code. "" for a check-in code and its ticket. */
  personId: string;
  /** Issued at: seconds since 1970. */
  iat: number;
}

export type CodeRefusal = "malformed" | "bad_signature" | "wrong_kind" | "expired" | "from_the_future";

export type CodeResult = ({ ok: true } & CodeClaims) | { ok: false; reason: CodeRefusal };

const LETTER_OF: Record<CodeKind, string> = {
  checkin: "c",
  stamp: "s",
  checkin_ticket: "k",
  stamp_ticket: "t",
  link: "l",
  link_ticket: "m",
};
const KIND_OF = new Map<string, CodeKind>(
  (Object.keys(LETTER_OF) as CodeKind[]).map((kind): [string, CodeKind] => [LETTER_OF[kind], kind]),
);
/** The kinds that are about a person and no event. */
const WITHOUT_EVENT: ReadonlySet<CodeKind> = new Set<CodeKind>(["link", "link_ticket"]);

const ID = /^[a-z2-7]{1,32}$/;
/** Base 36 with no leading zero, at most 9 digits: every value is a safe integer. */
const IAT = /^(?:0|[1-9a-z][0-9a-z]{0,8})$/;
const MAX_IAT = 36 ** 9 - 1;
const SIGNATURE_BYTES = 16;
/** 16 bytes as base64url without padding. */
const SIGNATURE = /^[A-Za-z0-9_-]{22}$/;
const MAX_CODE_LENGTH = 120;

const encoder = new TextEncoder();
/** Imported keys, kept between requests. A finished key, never a promise: a promise belongs to the request that made it. */
const keys = new Map<string, CryptoKey>();

async function keyFor(secret: string): Promise<CryptoKey> {
  // The message never carries the secret.
  if (typeof secret !== "string" || secret === "") throw new Error("CODE_SECRET is not set");
  let key = keys.get(secret);
  if (!key) {
    key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
      "verify",
    ]);
    if (keys.size >= 8) keys.clear();
    keys.set(secret, key);
  }
  return key;
}

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const key = await keyFor(secret);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

/** The signature of the first four parts of a code. "code:" keeps it apart from every other use of the key. */
async function signatureOf(secret: string, payload: string): Promise<string> {
  const mac = await hmac(secret, `code:${payload}`);
  return base64Url(mac.subarray(0, SIGNATURE_BYTES));
}

/**
 * True when two short texts are equal, compared in constant time.
 * The signature in a code is a shortened HMAC, which crypto.subtle.verify cannot check directly.
 * So each text gets an HMAC of its own and crypto.subtle.verify compares those.
 */
async function sameText(secret: string, expected: string, given: string): Promise<boolean> {
  const key = await keyFor(secret);
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`same:${expected}`));
  return crypto.subtle.verify("HMAC", key, mac, encoder.encode(`same:${given}`));
}

const refuse = (reason: CodeRefusal): CodeResult => ({ ok: false, reason });

/**
 * A string that carries the claims and an HMAC-SHA256 over them, keyed with secret.
 * Only the characters A-Z a-z 0-9 . _ - (safe as one path segment of a URL), and short: it goes into a QR code.
 * The kinds must not be interchangeable: the kind is part of what is signed.
 * Rejects when the secret is empty, when iat is not whole seconds, or when an id is not made of a-z and 2-7.
 * A link code or its ticket: eventId must be "" and personId an id. Every other kind: eventId must be an id.
 */
export async function signCode(secret: string, claims: CodeClaims): Promise<string> {
  if (!Object.hasOwn(LETTER_OF, claims.kind)) throw new Error("signCode: unknown kind");
  if (!Number.isSafeInteger(claims.iat) || claims.iat < 0 || claims.iat > MAX_IAT) {
    throw new Error("signCode: iat must be whole seconds since 1970");
  }
  if (WITHOUT_EVENT.has(claims.kind)) {
    if (claims.eventId !== "") throw new Error('signCode: eventId must be "" for a link code');
    if (typeof claims.personId !== "string" || !ID.test(claims.personId)) {
      throw new Error("signCode: personId must be an id (a-z and 2-7) for a link code");
    }
    const linkPayload = `${LETTER_OF[claims.kind]}.${claims.iat.toString(36)}.-.${claims.personId}`;
    return `${linkPayload}.${await signatureOf(secret, linkPayload)}`;
  }
  if (typeof claims.eventId !== "string" || !ID.test(claims.eventId)) {
    throw new Error("signCode: eventId must be an id (a-z and 2-7)");
  }
  if (typeof claims.personId !== "string" || (claims.personId !== "" && !ID.test(claims.personId))) {
    throw new Error('signCode: personId must be an id (a-z and 2-7) or ""');
  }
  const payload = `${LETTER_OF[claims.kind]}.${claims.iat.toString(36)}.${claims.eventId}.${claims.personId || "-"}`;
  return `${payload}.${await signatureOf(secret, payload)}`;
}

/**
 * Checks, in this order: the shape ("malformed"), the signature in constant time with crypto.subtle.verify
 * ("bad_signature"), the kind ("wrong_kind"), then the age: "expired" when now - iat > maxAgeSeconds,
 * "from_the_future" when iat - now > CODE_FUTURE_SKEW_SECONDS.
 * Never throws on any input. A missing secret refuses every code ("bad_signature").
 */
export async function verifyCode(
  secret: string,
  code: string,
  expect: { kind: CodeKind; now: number; maxAgeSeconds: number },
): Promise<CodeResult> {
  try {
    if (typeof code !== "string" || code.length > MAX_CODE_LENGTH) return refuse("malformed");
    const parts = code.split(".");
    if (parts.length !== 5) return refuse("malformed");
    const [letter, iatText, eventText, personText, signature] = parts as [string, string, string, string, string];
    const kind = KIND_OF.get(letter);
    if (kind === undefined || !IAT.test(iatText) || !SIGNATURE.test(signature)) return refuse("malformed");
    // A link code and its ticket: no event, always a person. Every other kind: always an event.
    const withoutEvent = WITHOUT_EVENT.has(kind);
    const shaped = withoutEvent
      ? eventText === "-" && ID.test(personText)
      : ID.test(eventText) && (personText === "-" || ID.test(personText));
    if (!shaped) return refuse("malformed");
    const eventId = withoutEvent ? "" : eventText;
    const iat = Number.parseInt(iatText, 36);

    // The signature covers the exact characters that came before it.
    const payload = code.slice(0, code.length - signature.length - 1);
    let signed = false;
    try {
      signed = await sameText(secret, await signatureOf(secret, payload), signature);
    } catch {
      signed = false;
    }
    if (!signed) return refuse("bad_signature");

    if (kind !== expect.kind) return refuse("wrong_kind");

    // Written so that a clock that is not a number refuses the code instead of accepting it.
    const age = expect.now - iat;
    if (!(age <= expect.maxAgeSeconds)) return refuse("expired");
    if (!(age >= -CODE_FUTURE_SKEW_SECONDS)) return refuse("from_the_future");

    return { ok: true, kind, eventId, personId: personText === "-" ? "" : personText, iat };
  } catch {
    return refuse("malformed");
  }
}

/** The issue time a screen uses right now: now rounded down to a multiple of CODE_STEP_SECONDS. */
export function currentStep(now: number): number {
  return Math.floor(now / CODE_STEP_SECONDS) * CODE_STEP_SECONDS;
}

/**
 * The characters two people read aloud for one stamp: MATCH_CODE_LENGTH characters of MATCH_CODE_ALPHABET,
 * derived from HMAC-SHA256(secret, "match:" + stampId). The same stamp always gives the same code;
 * without the secret it cannot be guessed from the stamp id.
 */
export async function matchCode(secret: string, stampId: string): Promise<string> {
  const mac = await hmac(secret, `match:${stampId}`);
  let out = "";
  for (let i = 0; i < MATCH_CODE_LENGTH; i++) {
    // Two bytes for each character: 65536 is 2 more than a multiple of 31, a bias too small to matter.
    const high = mac[(2 * i) % mac.length] as number;
    const low = mac[(2 * i + 1) % mac.length] as number;
    out += MATCH_CODE_ALPHABET[((high << 8) | low) % MATCH_CODE_ALPHABET.length];
  }
  return out;
}
