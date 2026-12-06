import { describe, expect, it } from "vitest";
import { d1Db, isUniqueViolation, PERSON_COLUMNS, personColumns } from "../../src/lib/db";
import type { D1Like, D1StatementLike } from "../../src/types";
import { makeApp } from "../helpers/app";

const INSERT_PERSON = "INSERT INTO people (id, key_hash, slug, name, created_at) VALUES (?, ?, ?, ?, ?)";

/** Runs a write that must fail and gives back what it threw. */
async function failureOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (err) {
    return err;
  }
  throw new Error("the write was expected to fail");
}

describe("batch on the test database", () => {
  it("is all or nothing: a failing statement leaves no row", async () => {
    const app = await makeApp();
    const failure = await failureOf(
      app.db.batch([
        { sql: INSERT_PERSON, params: ["idone", "hash-one", "slug-one", "One", 1] },
        { sql: INSERT_PERSON, params: ["idtwo", "hash-two", "slug-two", "Two", 1] },
        // The same slug as the first statement: this one fails.
        { sql: INSERT_PERSON, params: ["idthree", "hash-three", "slug-one", "Three", 1] },
      ]),
    );
    expect(isUniqueViolation(failure)).toBe(true);
    expect(await app.db.all("SELECT id FROM people")).toEqual([]);
  });

  it("keeps what was there before a batch that failed", async () => {
    const app = await makeApp();
    await app.db.run(INSERT_PERSON, "idzero", "hash-zero", "slug-zero", "Zero", 1);
    await failureOf(
      app.db.batch([
        { sql: "UPDATE people SET name = ? WHERE id = ?", params: ["Changed", "idzero"] },
        { sql: INSERT_PERSON, params: ["idone", "hash-one", "slug-zero", "One", 1] },
      ]),
    );
    expect(await app.db.all("SELECT id, name FROM people")).toEqual([{ id: "idzero", name: "Zero" }]);
  });

  it("writes every statement when none fails", async () => {
    const app = await makeApp();
    await app.db.batch([
      { sql: INSERT_PERSON, params: ["idone", "hash-one", "slug-one", "One", 1] },
      { sql: INSERT_PERSON, params: ["idtwo", "hash-two", "slug-two", "Two", 1] },
    ]);
    expect(await app.db.all("SELECT id FROM people ORDER BY id")).toEqual([{ id: "idone" }, { id: "idtwo" }]);
  });

  it("leaves the database usable after a failure", async () => {
    const app = await makeApp();
    await failureOf(app.db.batch([{ sql: "INSERT INTO no_such_table (x) VALUES (?)", params: [1] }]));
    await app.db.batch([{ sql: INSERT_PERSON, params: ["idone", "hash-one", "slug-one", "One", 1] }]);
    expect(await app.db.all("SELECT id FROM people")).toEqual([{ id: "idone" }]);
  });
});

describe("isUniqueViolation", () => {
  it("recognises a broken UNIQUE", async () => {
    const app = await makeApp();
    await app.db.run(INSERT_PERSON, "idone", "hash-one", "slug-one", "One", 1);
    const failure = await failureOf(app.db.run(INSERT_PERSON, "idtwo", "hash-two", "slug-one", "Two", 1));
    expect(isUniqueViolation(failure)).toBe(true);
  });

  it("recognises a repeated primary key (a second check-in at the same event)", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ root: true })).person;
    const event = await app.addEvent(host.id);
    const failure = await failureOf(app.addCheckin(event.id, host.id));
    expect(isUniqueViolation(failure)).toBe(true);
  });

  it("recognises it the way D1 says it, also when it is the cause of another error", () => {
    const d1 = new Error("D1_ERROR: UNIQUE constraint failed: people.slug: SQLITE_CONSTRAINT");
    expect(isUniqueViolation(d1)).toBe(true);
    expect(isUniqueViolation(new Error("the write failed", { cause: d1 }))).toBe(true);
    expect(isUniqueViolation("UNIQUE constraint failed: stamps.pair_key")).toBe(true);
  });

  it("is false for another broken rule", async () => {
    const app = await makeApp();
    const noSuchHost = await failureOf(
      app.db.run("INSERT INTO events (id, host_id, title, city, opens_at, closes_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", "ev", "nobody", "t", "c", 1, 2, 1),
    );
    const noName = await failureOf(app.db.run(INSERT_PERSON, "idone", "hash-one", "slug-one", null, 1));
    expect(String(noSuchHost)).toContain("FOREIGN KEY");
    expect(String(noName)).toContain("NOT NULL");
    expect(isUniqueViolation(noSuchHost)).toBe(false);
    expect(isUniqueViolation(noName)).toBe(false);
  });

  it("is false for anything that is not such an error", () => {
    for (const value of [null, undefined, 0, "", "some other failure", {}, new Error("boom"), { message: 42 }]) {
      expect(isUniqueViolation(value), String(value)).toBe(false);
    }
  });
});

describe("the columns of a person", () => {
  it("never include key_hash", () => {
    expect(PERSON_COLUMNS).not.toContain("key_hash");
    expect(personColumns("p")).not.toContain("key_hash");
  });

  it("are every other column of the people table", async () => {
    const app = await makeApp();
    const columns = await app.db.all<{ name: string }>("SELECT name FROM pragma_table_info('people')");
    const wanted = columns.map((column) => column.name).filter((name) => name !== "key_hash");
    expect(PERSON_COLUMNS.split(", ").sort()).toEqual(wanted.sort());
  });

  it("take a table alias for a join", async () => {
    const app = await makeApp();
    const { person } = await app.addPerson({ name: "Ana", root: true });
    const event = await app.addEvent(person.id);
    const host = await app.db.first(`SELECT ${personColumns("p")} FROM events e JOIN people p ON p.id = e.host_id WHERE e.id = ?`, event.id);
    expect(host).toEqual(person);
  });
});

/** A stand-in for Cloudflare D1 that records what it is asked. */
function fakeD1(answers: { results?: unknown[]; first?: unknown; changes?: number | undefined } = {}) {
  const log: Array<{ sql: string; bound: unknown[]; ran: string }> = [];
  const batches: Array<Array<{ sql: string; bound: unknown[] }>> = [];
  const statement = (sql: string, bound: unknown[]): D1StatementLike & { sql: string; bound: unknown[] } => ({
    sql,
    bound,
    bind: (...values: unknown[]) => statement(sql, values),
    all: async <T>() => {
      log.push({ sql, bound, ran: "all" });
      return { results: (answers.results ?? []) as T[] };
    },
    first: async <T>() => {
      log.push({ sql, bound, ran: "first" });
      return (answers.first ?? null) as T | null;
    },
    run: async () => {
      log.push({ sql, bound, ran: "run" });
      return { meta: "changes" in answers ? { changes: answers.changes } : {} };
    },
  });
  const d1: D1Like = {
    prepare: (sql) => statement(sql, []),
    batch: async (statements) => {
      batches.push((statements as unknown as Array<{ sql: string; bound: unknown[] }>).map(({ sql, bound }) => ({ sql, bound })));
      return [];
    },
  };
  return { d1, log, batches };
}

describe("d1Db", () => {
  it("all binds the parameters in order and returns the rows", async () => {
    const { d1, log } = fakeD1({ results: [{ id: "a" }, { id: "b" }] });
    const rows = await d1Db(d1).all("SELECT id FROM people WHERE name = ? AND is_root = ?", "Ana", 1);
    expect(rows).toEqual([{ id: "a" }, { id: "b" }]);
    expect(log).toEqual([{ sql: "SELECT id FROM people WHERE name = ? AND is_root = ?", bound: ["Ana", 1], ran: "all" }]);
  });

  it("first returns the row, or null when there is none", async () => {
    expect(await d1Db(fakeD1({ first: { id: "a" } }).d1).first("SELECT id FROM people WHERE id = ?", "a")).toEqual({ id: "a" });
    const { d1, log } = fakeD1();
    expect(await d1Db(d1).first("SELECT id FROM people WHERE id = ?", "zz")).toBeNull();
    expect(log).toEqual([{ sql: "SELECT id FROM people WHERE id = ?", bound: ["zz"], ran: "first" }]);
  });

  it("run returns the number of changed rows", async () => {
    const { d1, log } = fakeD1({ changes: 3 });
    expect(await d1Db(d1).run("UPDATE people SET name = ? WHERE id = ?", "Ana", null)).toEqual({ changes: 3 });
    expect(log).toEqual([{ sql: "UPDATE people SET name = ? WHERE id = ?", bound: ["Ana", null], ran: "run" }]);
  });

  it("run returns 0 when D1 gives no number", async () => {
    expect(await d1Db(fakeD1().d1).run("DELETE FROM flags")).toEqual({ changes: 0 });
    expect(await d1Db(fakeD1({ changes: undefined }).d1).run("DELETE FROM flags")).toEqual({ changes: 0 });
  });

  it("batch hands every statement to D1 in one call, in order, with its parameters", async () => {
    const { d1, batches, log } = fakeD1();
    await d1Db(d1).batch([
      { sql: "DELETE FROM flags", params: [] },
      { sql: "INSERT INTO flags (person_id, score, reason, run_at) VALUES (?, ?, ?, ?)", params: ["p", 0.1, "why", 5] },
    ]);
    expect(batches).toEqual([
      [
        { sql: "DELETE FROM flags", bound: [] },
        { sql: "INSERT INTO flags (person_id, score, reason, run_at) VALUES (?, ?, ?, ?)", bound: ["p", 0.1, "why", 5] },
      ],
    ]);
    expect(log).toEqual([]);
  });

  it("batch with nothing to do does not call D1", async () => {
    const { d1, batches } = fakeD1();
    await d1Db(d1).batch([]);
    expect(batches).toEqual([]);
  });

  it("batch fails when D1 fails, so the caller knows nothing was written", async () => {
    const { d1 } = fakeD1();
    d1.batch = async () => {
      throw new Error("D1_ERROR: UNIQUE constraint failed: stamps.pair_key: SQLITE_CONSTRAINT");
    };
    const failure = await failureOf(d1Db(d1).batch([{ sql: "DELETE FROM flags", params: [] }]));
    expect(isUniqueViolation(failure)).toBe(true);
  });
});
