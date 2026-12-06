// CONTRACT STUB. Slice: foundation.
// The codes behind every QR. A code proves the server issued it a few seconds ago. It proves nothing else.
//
//   checkin         on the host's screen. Whoever scans it is at the door of that event.
//   stamp           on a person's phone. Whoever scans it is standing next to that person.
//   checkin_ticket  given after a good check-in scan, so the name form can be sent a little later.
//   stamp_ticket    given after a good stamp scan, for the same reason.

export type CodeKind = "checkin" | "stamp" | "checkin_ticket" | "stamp_ticket";

export interface CodeClaims {
  kind: CodeKind;
  eventId: string;
  /** The person who shows the code. "" for a check-in code and its ticket. */
  personId: string;
  /** Issued at: seconds since 1970. */
  iat: number;
}

export type CodeRefusal = "malformed" | "bad_signature" | "wrong_kind" | "expired" | "from_the_future";

export type CodeResult = ({ ok: true } & CodeClaims) | { ok: false; reason: CodeRefusal };

/**
 * A string that carries the claims and an HMAC-SHA256 over them, keyed with secret.
 * Only the characters A-Z a-z 0-9 . _ - (safe as one path segment of a URL), and short: it goes into a QR code.
 * The four kinds must not be interchangeable: the kind is part of what is signed.
 */
export function signCode(_secret: string, _claims: CodeClaims): Promise<string> {
  throw new Error("not built yet: foundation slice");
}

/**
 * Checks, in this order: the shape ("malformed"), the signature in constant time with crypto.subtle.verify
 * ("bad_signature"), the kind ("wrong_kind"), then the age: "expired" when now - iat > maxAgeSeconds,
 * "from_the_future" when iat - now > CODE_FUTURE_SKEW_SECONDS.
 * Never throws on any input.
 */
export function verifyCode(
  _secret: string,
  _code: string,
  _expect: { kind: CodeKind; now: number; maxAgeSeconds: number },
): Promise<CodeResult> {
  throw new Error("not built yet: foundation slice");
}

/** The issue time a screen uses right now: now rounded down to a multiple of CODE_STEP_SECONDS. */
export function currentStep(_now: number): number {
  throw new Error("not built yet: foundation slice");
}

/**
 * The characters two people read aloud for one stamp: MATCH_CODE_LENGTH characters of MATCH_CODE_ALPHABET,
 * derived from HMAC-SHA256(secret, "match:" + stampId). The same stamp always gives the same code;
 * without the secret it cannot be guessed from the stamp id.
 */
export function matchCode(_secret: string, _stampId: string): Promise<string> {
  throw new Error("not built yet: foundation slice");
}
