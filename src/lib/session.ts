// An account is one browser. The cookie (COOKIE_NAME in src/config.ts) holds a random secret;
// the people table stores only its SHA-256. There is no password and no recovery this weekend.
import { COOKIE_MAX_AGE_SECONDS, COOKIE_NAME } from "../config";
import type { Ctx, Db, Person } from "../types";
import { isUniqueViolation, PERSON_COLUMNS } from "./db";
import { newId, newSecret, newSlug, sha256Hex } from "./ids";

/** What newSecret() makes, with room to spare. Anything else is not one of our cookies. */
const KEY_SHAPE = /^[A-Za-z0-9_-]{20,128}$/;

/** The secret in the session cookie of a request, or null when there is none or it is not one of ours. */
export function sessionKeyFromRequest(req: Request): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at === -1 || part.slice(0, at).trim() !== COOKIE_NAME) continue;
    const value = part.slice(at + 1).trim();
    if (KEY_SHAPE.test(value)) return value;
  }
  return null;
}

/** The Set-Cookie value that signs a browser in with this secret. Secure when origin is https. */
export function sessionCookie(secret: string, origin: string): string {
  const secure = origin.toLowerCase().startsWith("https://") ? "; Secure" : "";
  return `${COOKIE_NAME}=${secret}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; HttpOnly; SameSite=Lax${secure}`;
}

/**
 * The person whose cookie this request carries, or null (no cookie, or no such key).
 * A removed person (removed_at set) is still returned: pages decide what to show.
 * The returned object never carries key_hash.
 */
export async function personFromRequest(req: Request, db: Db): Promise<Person | null> {
  const key = sessionKeyFromRequest(req);
  if (key === null) return null;
  return db.first<Person>(`SELECT ${PERSON_COLUMNS} FROM people WHERE key_hash = ?`, await sha256Hex(key));
}

/**
 * Creates a person and the Set-Cookie value that signs this browser in as them.
 * name and publicUrl must already be clean (src/lib/validate.ts).
 * Cookie: HttpOnly; SameSite=Lax; Path=/; Max-Age=COOKIE_MAX_AGE_SECONDS; and Secure when origin is https.
 */
export async function createPerson(
  ctx: Pick<Ctx, "db" | "now" | "origin">,
  input: { name: string; publicUrl: string | null },
): Promise<{ person: Person; setCookie: string }> {
  const secret = newSecret();
  const keyHash = await sha256Hex(secret);
  const createdAt = ctx.now();
  for (let attempt = 1; ; attempt++) {
    const id = newId();
    try {
      await ctx.db.run(
        "INSERT INTO people (id, key_hash, slug, name, public_url, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        id,
        keyHash,
        newSlug(input.name),
        input.name,
        input.publicUrl,
        createdAt,
      );
    } catch (err) {
      // A slug that is already taken: try another one. Anything else is a real failure.
      if (isUniqueViolation(err) && attempt < 5) continue;
      throw err;
    }
    const person = await ctx.db.first<Person>(`SELECT ${PERSON_COLUMNS} FROM people WHERE id = ?`, id);
    if (person === null) throw new Error("createPerson: the new row is missing");
    return { person, setCookie: sessionCookie(secret, ctx.origin) };
  }
}
