import { describe, expect, it, vi } from "vitest";
import { COOKIE_MAX_AGE_SECONDS, COOKIE_NAME } from "../../src/config";
import { ID_ALPHABET, newSecret, sha256Hex } from "../../src/lib/ids";
import { createPerson, personFromRequest, sessionKeyFromRequest } from "../../src/lib/session";
import { makeApp, TEST_ORIGIN, type TestApp } from "../helpers/app";

function ctxOf(app: TestApp, origin = TEST_ORIGIN) {
  return { db: app.db, now: () => app.clock.now, origin };
}

function requestWith(cookieHeader: string | null): Request {
  return new Request(`${TEST_ORIGIN}/me`, cookieHeader === null ? {} : { headers: { cookie: cookieHeader } });
}

/** The cookie pair of a Set-Cookie value: "name=value". */
function pairOf(setCookie: string): string {
  return setCookie.split(";")[0] as string;
}

/** The random bytes that give the last four characters of a slug. */
function suffixBytes(slug: string): number[] {
  return [...slug.slice(-4)].map((character) => ID_ALPHABET.indexOf(character));
}

describe("createPerson and personFromRequest", () => {
  it("createPerson then personFromRequest gives the same person", async () => {
    const app = await makeApp();
    const { person, setCookie } = await createPerson(ctxOf(app), { name: "Ana Souza", publicUrl: "https://stan.store/ana" });
    const found = await personFromRequest(requestWith(pairOf(setCookie)), app.db);
    expect(found).toEqual(person);
    expect(found).toMatchObject({
      name: "Ana Souza",
      public_url: "https://stan.store/ana",
      is_root: 0,
      removed_at: null,
      link_checked_at: null,
      met_link: null,
      created_at: app.clock.now,
    });
    expect(found?.slug).toMatch(/^ana-souza-[a-z2-7]{4}$/);
  });

  it("a new person is not a host", async () => {
    const app = await makeApp();
    const { person } = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    expect(person.is_root).toBe(0);
    expect(person.public_url).toBeNull();
  });

  it("an unknown cookie gives null", async () => {
    const app = await makeApp();
    await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    expect(await personFromRequest(requestWith(`${COOKIE_NAME}=${newSecret()}`), app.db)).toBeNull();
  });

  it("no cookie gives null", async () => {
    const app = await makeApp();
    await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    expect(await personFromRequest(requestWith(null), app.db)).toBeNull();
    expect(await personFromRequest(requestWith("theme=dark; other=1"), app.db)).toBeNull();
  });

  it("a cookie that is not one of ours gives null without asking the database", async () => {
    const app = await makeApp();
    app.db.first = () => {
      throw new Error("the database was asked");
    };
    for (const value of ["", "short", "has spaces in it and is long enough", `${"x".repeat(500)}`, "<script>alert(1)</script>xxxx"]) {
      expect(await personFromRequest(requestWith(`${COOKIE_NAME}=${value}`), app.db), value.slice(0, 20)).toBeNull();
    }
  });

  it("finds our cookie among others", async () => {
    const app = await makeApp();
    const { person, setCookie } = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    const header = `theme=dark; ${pairOf(setCookie)}; ${COOKIE_NAME}_other=abc`;
    expect(await personFromRequest(requestWith(header), app.db)).toEqual(person);
  });

  it("the returned person has no key_hash", async () => {
    const app = await makeApp();
    const { person, setCookie } = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    const found = await personFromRequest(requestWith(pairOf(setCookie)), app.db);
    expect(person).not.toHaveProperty("key_hash");
    expect(found).not.toHaveProperty("key_hash");
    expect(Object.keys(found ?? {}).sort()).toEqual(
      ["created_at", "id", "is_root", "link_checked_at", "met_link", "name", "public_url", "removed_at", "slug"].sort(),
    );
  });

  it("the database holds only the SHA-256 of the secret, never the secret", async () => {
    const app = await makeApp();
    const { person, setCookie } = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    const secret = pairOf(setCookie).slice(COOKIE_NAME.length + 1);
    const row = await app.db.first<{ key_hash: string }>("SELECT key_hash FROM people WHERE id = ?", person.id);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(row?.key_hash).toBe(await sha256Hex(secret));
    expect(row?.key_hash).not.toContain(secret);
  });

  it("a removed person is still returned: pages decide what to show", async () => {
    const app = await makeApp();
    const { person, setCookie } = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, person.id);
    const found = await personFromRequest(requestWith(pairOf(setCookie)), app.db);
    expect(found?.id).toBe(person.id);
    expect(found?.removed_at).toBe(app.clock.now);
  });

  it("two people with the same name are two accounts with two slugs", async () => {
    const app = await makeApp();
    const first = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    const second = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    expect(second.person.id).not.toBe(first.person.id);
    expect(second.person.slug).not.toBe(first.person.slug);
    expect(pairOf(second.setCookie)).not.toBe(pairOf(first.setCookie));
    expect((await personFromRequest(requestWith(pairOf(second.setCookie)), app.db))?.id).toBe(second.person.id);
  });

  it("a slug that is already taken is tried again with another one", async () => {
    const app = await makeApp();
    const first = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    const takenSuffix = suffixBytes(first.person.slug);
    let forced = 0;
    const real = crypto.getRandomValues.bind(crypto);
    const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation(((array: Uint8Array<ArrayBuffer>) => {
      // The slug asks for 4 random bytes: the first time, hand it the suffix that is taken.
      if (array.length === 4 && forced === 0) {
        forced += 1;
        array.set(takenSuffix);
        return array;
      }
      return real(array);
    }) as typeof crypto.getRandomValues);
    try {
      const second = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
      expect(forced).toBe(1);
      expect(second.person.slug).not.toBe(first.person.slug);
      expect(await app.db.all("SELECT id FROM people")).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }
  });

  it("gives up after a few tries instead of looping for ever", async () => {
    const app = await makeApp();
    const first = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    const takenSuffix = suffixBytes(first.person.slug);
    let tries = 0;
    const real = crypto.getRandomValues.bind(crypto);
    const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation(((array: Uint8Array<ArrayBuffer>) => {
      if (array.length !== 4) return real(array);
      tries += 1;
      array.set(takenSuffix);
      return array;
    }) as typeof crypto.getRandomValues);
    try {
      await expect(createPerson(ctxOf(app), { name: "Ana", publicUrl: null })).rejects.toThrow(/UNIQUE constraint failed/);
      expect(tries).toBe(5);
      expect(await app.db.all("SELECT id FROM people")).toHaveLength(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("a failure that is not a taken slug is not swallowed, and not tried again", async () => {
    const app = await makeApp();
    const run = app.db.run.bind(app.db);
    let writes = 0;
    app.db.run = (sql, ...params) => {
      writes += 1;
      return run(sql, ...params);
    };
    await expect(createPerson(ctxOf(app), { name: null as unknown as string, publicUrl: null })).rejects.toThrow(/NOT NULL/);
    expect(writes).toBe(1);
    expect(await app.db.all("SELECT id FROM people")).toEqual([]);
  });
});

describe("the session cookie", () => {
  it("is HttpOnly, SameSite=Lax, for the whole site and for a year", async () => {
    const app = await makeApp();
    const { setCookie } = await createPerson(ctxOf(app), { name: "Ana", publicUrl: null });
    const attributes = setCookie.split(";").map((part) => part.trim());
    expect(attributes[0]).toMatch(new RegExp(`^${COOKIE_NAME}=[A-Za-z0-9_-]{43}$`));
    expect(attributes).toContain("HttpOnly");
    expect(attributes).toContain("SameSite=Lax");
    expect(attributes).toContain("Path=/");
    expect(attributes).toContain(`Max-Age=${COOKIE_MAX_AGE_SECONDS}`);
  });

  it("is Secure for an https origin", async () => {
    const app = await makeApp();
    const { setCookie } = await createPerson(ctxOf(app, "https://thomas.example.dev"), { name: "Ana", publicUrl: null });
    expect(setCookie.split(";").map((part) => part.trim())).toContain("Secure");
  });

  it("is not Secure for a plain http origin, so the laptop can run it", async () => {
    const app = await makeApp();
    const { setCookie } = await createPerson(ctxOf(app, "http://localhost:8787"), { name: "Ana", publicUrl: null });
    expect(setCookie).not.toMatch(/secure/i);
  });

  it("is read back from a request by name", () => {
    const secret = newSecret();
    expect(sessionKeyFromRequest(requestWith(`a=1; ${COOKIE_NAME}=${secret}`))).toBe(secret);
    expect(sessionKeyFromRequest(requestWith(`x${COOKIE_NAME}=${secret}`))).toBeNull();
    expect(sessionKeyFromRequest(requestWith(null))).toBeNull();
  });
});
