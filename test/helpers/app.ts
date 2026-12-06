// Every test of a page goes through the real entry point (handle in src/index.ts) with this helper.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import initSqlJs, { type Database } from "sql.js";
import { COOKIE_NAME, EVENT_DEFAULT_HOURS, STAMP_TTL_SECONDS } from "../../src/config";
import { pairKey } from "../../src/domain/read";
import { handle } from "../../src/index";
import { PERSON_COLUMNS } from "../../src/lib/db";
import { newId, newSecret, newSlug, sha256Hex } from "../../src/lib/ids";
import type { Db, Deps, Env, EventRow, Person, SqlValue, Stamp, Statement } from "../../src/types";

export const TEST_ORIGIN = "https://thomas.test";
export const TEST_SECRET = "test-secret-not-used-anywhere-else";

export interface RequestOptions {
  /** A cookie value returned by addPerson: sends the request as that person. */
  as?: string;
  /** Sends a POST with these form fields and an Origin header equal to TEST_ORIGIN. A POST with no field: form: {}. */
  form?: Record<string, string>;
  method?: string;
  /** Extra headers. Set here, they win (for example a foreign Origin to test the refusal). */
  headers?: Record<string, string>;
}

export interface TestApp {
  /** A fresh in-memory SQLite database (sql.js) with every file of migrations/ applied in name order and foreign keys on. */
  db: Db;
  env: Env;
  /**
   * What request() hands to handle(): env, db, the clock as now(), fetch through outbound.handler, waitUntil.
   * For a test of a function that takes these instead of a request.
   */
  deps: Deps;
  /** The clock, in seconds. Tests move it: app.clock.now += 60. Starts at 1_800_000_000. */
  clock: { now: number };
  /** Answers the app's outbound requests. The default throws, so a test that reaches the network fails loudly. */
  outbound: { handler: (url: string, init?: RequestInit) => Response | Promise<Response> };
  /** Sends one request through handle(). path starts with "/". Redirects are returned, not followed. */
  request(path: string, opts?: RequestOptions): Promise<Response>;
  /** Inserts a person and returns the cookie value that signs in as them. */
  addPerson(input?: { name?: string; root?: boolean; publicUrl?: string | null }): Promise<{ person: Person; cookie: string }>;
  /** Inserts an event open from clock.now for three hours (or the given times), hosted by hostId, and checks the host in. */
  addEvent(hostId: string, input?: { title?: string; city?: string; opensAt?: number; closesAt?: number }): Promise<EventRow>;
  /** Inserts an active check-in at clock.now. */
  addCheckin(eventId: string, personId: string): Promise<void>;
  /** Inserts a stamp between two people at clock.now: completed with its expiry by default, or pending with completed: false. */
  addStamp(eventId: string, aId: string, bId: string, input?: { completed?: boolean }): Promise<Stamp>;
}

const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations/", import.meta.url));

/** The SQLite engine is loaded once for a test file. Each app gets its own database. */
let engine: ReturnType<typeof initSqlJs> | undefined;
let migrations: string[] | undefined;

function readMigrations(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(`${MIGRATIONS_DIR}/${name}`, "utf8"));
}

/** D1 refuses these, so the test database refuses them too: a slice that needs all or nothing uses db.batch(). */
const TRANSACTION_WORDS = /^\s*(BEGIN|COMMIT|END|ROLLBACK|SAVEPOINT|RELEASE)\b/i;
/** D1 binds at most this many values in one statement. */
const D1_MAX_PARAMS = 100;

function check(sql: string, params: SqlValue[]): void {
  if (TRANSACTION_WORDS.test(sql)) throw new Error("D1 has no BEGIN, COMMIT or SAVEPOINT: use db.batch()");
  if (params.length > D1_MAX_PARAMS) throw new Error(`D1 binds at most ${D1_MAX_PARAMS} values in one statement`);
}

/** The Db interface over a sql.js database. It behaves like the D1 adapter in src/lib/db.ts. */
function sqlJsDb(database: Database): Db {
  const rows = <T>(sql: string, params: SqlValue[], limit: number): T[] => {
    check(sql, params);
    const statement = database.prepare(sql);
    try {
      statement.bind(params);
      const found: T[] = [];
      while (found.length < limit && statement.step()) found.push(statement.getAsObject() as T);
      return found;
    } finally {
      statement.free();
    }
  };
  return {
    async all<T>(sql: string, ...params: SqlValue[]): Promise<T[]> {
      return rows<T>(sql, params, Number.POSITIVE_INFINITY);
    },
    async first<T>(sql: string, ...params: SqlValue[]): Promise<T | null> {
      return rows<T>(sql, params, 1)[0] ?? null;
    },
    async run(sql: string, ...params: SqlValue[]): Promise<{ changes: number }> {
      check(sql, params);
      database.run(sql, params);
      return { changes: database.getRowsModified() };
    },
    async batch(statements: Statement[]): Promise<void> {
      for (const statement of statements) check(statement.sql, statement.params);
      database.exec("BEGIN");
      try {
        for (const statement of statements) database.run(statement.sql, statement.params);
        database.exec("COMMIT");
      } catch (err) {
        database.exec("ROLLBACK");
        throw err;
      }
    },
  };
}

/** A new app with an empty database. Call it in each test: tests share nothing. */
export async function makeApp(): Promise<TestApp> {
  engine ??= initSqlJs();
  migrations ??= readMigrations();
  const SQL = await engine;
  const database = new SQL.Database();
  for (const sql of migrations) database.exec(sql);
  database.exec("PRAGMA foreign_keys = ON");

  const db = sqlJsDb(database);
  const clock = { now: 1_800_000_000 };
  const outbound: TestApp["outbound"] = {
    handler: (url) => {
      throw new Error(`a test reached the network (${new URL(url).host}): set app.outbound.handler`);
    },
  };
  const unused = (): never => {
    throw new Error("tests reach the database through deps.db, not env.DB");
  };
  const env: Env = { DB: { prepare: unused, batch: unused }, CODE_SECRET: TEST_SECRET, APP_ORIGIN: TEST_ORIGIN };

  // Work handed to waitUntil is finished before request() returns, so a test sees its effect.
  const background: Promise<unknown>[] = [];
  const deps: Deps = {
    env,
    db,
    now: () => clock.now,
    fetch: async (input, init) =>
      outbound.handler(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, init),
    waitUntil: (work) => {
      background.push(Promise.resolve(work).catch(() => undefined));
    },
  };

  let people = 0;

  return {
    db,
    env,
    deps,
    clock,
    outbound,

    async request(path, opts = {}) {
      const headers = new Headers();
      let method = opts.method ?? "GET";
      let body: string | undefined;
      if (opts.as !== undefined) headers.set("cookie", `${COOKIE_NAME}=${opts.as}`);
      if (opts.form !== undefined) {
        method = opts.method ?? "POST";
        body = new URLSearchParams(opts.form).toString();
        headers.set("content-type", "application/x-www-form-urlencoded");
        headers.set("origin", TEST_ORIGIN);
      }
      for (const [name, value] of Object.entries(opts.headers ?? {})) headers.set(name, value);
      const res = await handle(new Request(TEST_ORIGIN + path, { method, headers, body, redirect: "manual" }), deps);
      await Promise.all(background.splice(0));
      return res;
    },

    async addPerson(input = {}) {
      people += 1;
      const name = input.name ?? `Person ${people}`;
      const id = newId();
      const cookie = newSecret();
      await db.run(
        "INSERT INTO people (id, key_hash, slug, name, public_url, is_root, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        id,
        await sha256Hex(cookie),
        newSlug(name),
        name,
        input.publicUrl ?? null,
        input.root ? 1 : 0,
        clock.now,
      );
      const person = await db.first<Person>(`SELECT ${PERSON_COLUMNS} FROM people WHERE id = ?`, id);
      if (person === null) throw new Error("addPerson: the new row is missing");
      return { person, cookie };
    },

    async addEvent(hostId, input = {}) {
      const opensAt = input.opensAt ?? clock.now;
      const event: EventRow = {
        id: newId(),
        host_id: hostId,
        title: input.title ?? "Test event",
        city: input.city ?? "Toronto",
        opens_at: opensAt,
        closes_at: input.closesAt ?? opensAt + EVENT_DEFAULT_HOURS * 3600,
        created_at: clock.now,
      };
      await db.batch([
        {
          sql: "INSERT INTO events (id, host_id, title, city, opens_at, closes_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          params: [event.id, event.host_id, event.title, event.city, event.opens_at, event.closes_at, event.created_at],
        },
        {
          sql: "INSERT INTO checkins (event_id, person_id, created_at) VALUES (?, ?, ?)",
          params: [event.id, hostId, clock.now],
        },
      ]);
      return event;
    },

    async addCheckin(eventId, personId) {
      await db.run("INSERT INTO checkins (event_id, person_id, created_at) VALUES (?, ?, ?)", eventId, personId, clock.now);
    },

    async addStamp(eventId, aId, bId, input = {}) {
      const done = input.completed !== false ? clock.now : null;
      const stamp: Stamp = {
        id: newId(),
        event_id: eventId,
        a_id: aId,
        b_id: bId,
        pair_key: pairKey(eventId, aId, bId),
        created_at: clock.now,
        a_ok_at: done,
        b_ok_at: done,
        completed_at: done,
        expires_at: done === null ? null : done + STAMP_TTL_SECONDS,
      };
      await db.run(
        "INSERT INTO stamps (id, event_id, a_id, b_id, pair_key, created_at, a_ok_at, b_ok_at, completed_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        stamp.id,
        stamp.event_id,
        stamp.a_id,
        stamp.b_id,
        stamp.pair_key,
        stamp.created_at,
        stamp.a_ok_at,
        stamp.b_ok_at,
        stamp.completed_at,
        stamp.expires_at,
      );
      return stamp;
    },
  };
}

/** The value of the session cookie a response sets, or null. */
export function cookieFrom(res: Response): string | null {
  for (const line of res.headers.getSetCookie()) {
    const pair = line.split(";")[0].trim();
    if (pair.startsWith(`${COOKIE_NAME}=`)) return pair.slice(COOKIE_NAME.length + 1);
  }
  return null;
}
