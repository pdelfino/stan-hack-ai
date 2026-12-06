// CONTRACT STUB. Slice: foundation.
// An account is one browser. The cookie (COOKIE_NAME in src/config.ts) holds a random secret;
// the people table stores only its SHA-256. There is no password and no recovery this weekend.
import type { Ctx, Db, Person } from "../types";

/**
 * The person whose cookie this request carries, or null (no cookie, or no such key).
 * A removed person (removed_at set) is still returned: pages decide what to show.
 * The returned object never carries key_hash.
 */
export function personFromRequest(_req: Request, _db: Db): Promise<Person | null> {
  throw new Error("not built yet: foundation slice");
}

/**
 * Creates a person and the Set-Cookie value that signs this browser in as them.
 * name and publicUrl must already be clean (src/lib/validate.ts).
 * Cookie: HttpOnly; SameSite=Lax; Path=/; Max-Age=COOKIE_MAX_AGE_SECONDS; and Secure when origin is https.
 */
export function createPerson(
  _ctx: Pick<Ctx, "db" | "now" | "origin">,
  _input: { name: string; publicUrl: string | null },
): Promise<{ person: Person; setCookie: string }> {
  throw new Error("not built yet: foundation slice");
}
