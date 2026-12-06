// Small helpers for the devices tests.
import { createHmac } from "node:crypto";
import { COOKIE_NAME } from "../../src/config";
import { personFromRequest } from "../../src/lib/session";
import type { Person, SqlValue } from "../../src/types";
import { type RequestOptions, TEST_ORIGIN, type TestApp } from "../helpers/app";

/** Every row of every table: a snapshot to prove that a request wrote nothing at all, not even a changed value. */
export async function everyRow(app: TestApp): Promise<Record<string, string[]>> {
  const tables = await app.db.all<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const out: Record<string, string[]> = {};
  for (const { name } of tables) {
    const rows = await app.db.all<Record<string, SqlValue>>(`SELECT * FROM ${name}`);
    out[name] = rows.map((row) => JSON.stringify(row)).sort();
  }
  return out;
}

/** The link code in the plain link under the QR ("Or open this link"). */
export function linkCodeFrom(html: string): string {
  const escaped = TEST_ORIGIN.replace(/[.]/g, "\\.");
  const match = html.match(new RegExp(`href="${escaped}/link/([^"]+)">Or open this link<`));
  if (!match?.[1]) throw new Error("no link code in the page");
  return match[1];
}

/** The ticket the button carries. */
export function ticketFrom(html: string): string {
  const match = html.match(/<input type="hidden" name="ticket" value="([^"]+)">/);
  if (!match?.[1]) throw new Error("no ticket in the page");
  return match[1];
}

/** The code a signed-in device shows right now, read from its fragment. */
export async function shownCode(app: TestApp, cookie: string): Promise<string> {
  const res = await app.request("/me/device/live", { as: cookie });
  if (res.status !== 200) throw new Error(`the code fragment answered ${res.status}`);
  return linkCodeFrom(await res.text());
}

/** The ticket on the page another device lands on when it scans code. as: the cookie that device already holds. */
export async function scannedTicket(app: TestApp, code: string, as?: string): Promise<string> {
  const res = await app.request(`/link/${code}`, as === undefined ? {} : { as });
  if (res.status !== 200) throw new Error(`the link page answered ${res.status}`);
  return ticketFrom(await res.text());
}

/** The first device shows its code and another device scans it: the ticket behind the button. */
export async function ticketFor(app: TestApp, cookie: string, as?: string): Promise<string> {
  return scannedTicket(app, await shownCode(app, cookie), as);
}

/** Who the app takes a browser with this cookie for. */
export function personOf(app: TestApp, cookie: string): Promise<Person | null> {
  return personFromRequest(new Request(`${TEST_ORIGIN}/me`, { headers: { cookie: `${COOKIE_NAME}=${cookie}` } }), app.db);
}

/**
 * A code over any payload, signed the way src/lib/codes.ts signs one. For the shapes signCode refuses to make:
 * a test can then show that such a code is refused even when its signature is good.
 */
export function signRaw(secret: string, payload: string): string {
  const mac = createHmac("sha256", secret).update(`code:${payload}`).digest().subarray(0, 16);
  return `${payload}.${mac.toString("base64url")}`;
}

export interface Counted {
  res: Response;
  /** The SQL of every query the request ran, in order. A batch is one entry: its statements joined by ";". */
  queries: string[];
  /** The statements of each batch the request ran, in order. */
  batches: string[][];
}

/** Sends one request and records every query the app ran for it. */
export async function counted(app: TestApp, path: string, opts: RequestOptions = {}): Promise<Counted> {
  const db = app.db;
  const saved = { all: db.all, first: db.first, run: db.run, batch: db.batch };
  const all = db.all.bind(db);
  const first = db.first.bind(db);
  const run = db.run.bind(db);
  const batch = db.batch.bind(db);
  const queries: string[] = [];
  const batches: string[][] = [];
  db.all = <T>(sql: string, ...params: SqlValue[]) => {
    queries.push(sql);
    return all<T>(sql, ...params);
  };
  db.first = <T>(sql: string, ...params: SqlValue[]) => {
    queries.push(sql);
    return first<T>(sql, ...params);
  };
  db.run = (sql: string, ...params: SqlValue[]) => {
    queries.push(sql);
    return run(sql, ...params);
  };
  db.batch = (statements) => {
    queries.push(statements.map((statement) => statement.sql).join(";"));
    batches.push(statements.map((statement) => statement.sql));
    return batch(statements);
  };
  try {
    return { res: await app.request(path, opts), queries, batches };
  } finally {
    Object.assign(db, saved);
  }
}
