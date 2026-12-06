// Rooms for the trust tests, built straight in the database.
import type { Db, EventRow, Person, SqlValue, Statement } from "../../src/types";
import type { TestApp } from "../helpers/app";

export interface Room {
  host: { person: Person; cookie: string };
  event: EventRow;
  honest: Person[];
  ring: Person[];
}

/**
 * A host and `honest` people checked in. The host stamps every honest person, and each honest person stamps the next
 * two around a circle. Then `ring` people who stamp only each other (every pair), hung from the room by `bridges`
 * stamps (0 leaves the ring with no path to a host).
 */
export async function buildRoom(
  app: TestApp,
  opts: { honest: number; ring: number; bridges?: number; ringName?: string },
): Promise<Room> {
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const event = await app.addEvent(host.person.id);
  const honest: Person[] = [];
  for (let i = 0; i < opts.honest; i++) {
    const { person } = await app.addPerson({ name: `Honest ${i + 1}` });
    await app.addCheckin(event.id, person.id);
    honest.push(person);
  }
  for (let i = 0; i < honest.length; i++) {
    await app.addStamp(event.id, host.person.id, honest[i]!.id);
    for (const k of [1, 2]) {
      const j = (i + k) % honest.length;
      if (j !== i && !(honest.length === 2 && k === 2)) await stampOnce(app, event.id, honest[i]!.id, honest[j]!.id);
    }
  }
  const ring: Person[] = [];
  for (let i = 0; i < opts.ring; i++) {
    const { person } = await app.addPerson({ name: `${opts.ringName ?? "Ring"} ${i + 1}` });
    await app.addCheckin(event.id, person.id);
    ring.push(person);
  }
  for (let i = 0; i < ring.length; i++) {
    for (let j = i + 1; j < ring.length; j++) await app.addStamp(event.id, ring[i]!.id, ring[j]!.id);
  }
  for (let b = 0; b < (opts.bridges ?? 1) && b < ring.length; b++) {
    await app.addStamp(event.id, ring[b]!.id, honest[b]!.id);
  }
  return { host, event, honest, ring };
}

const made = new Set<string>();

/** addStamp, skipped when the pair already has one at this event (the circle meets itself in a small room). */
async function stampOnce(app: TestApp, eventId: string, a: string, b: string): Promise<void> {
  const key = `${app.env.CODE_SECRET}:${eventId}:${a < b ? `${a}:${b}` : `${b}:${a}`}`;
  if (made.has(key)) return;
  made.add(key);
  await app.addStamp(eventId, a, b);
}

/** The ids in the flags table, sorted. */
export async function flaggedIds(app: TestApp): Promise<string[]> {
  const rows = await app.db.all<{ person_id: string }>("SELECT person_id FROM flags ORDER BY person_id");
  return rows.map((row) => row.person_id);
}

/** The number of rows in each table the app writes. */
export async function rowCounts(app: TestApp): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of ["people", "events", "checkins", "stamps", "referrals", "visits", "flags", "person_keys"]) {
    const row = await app.db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
    out[table] = row?.n ?? 0;
  }
  return out;
}

/** The <li> of the fragment that carries this name, or "" when there is none. */
export function itemOf(html: string, name: string): string {
  return html.split("<li").find((item) => item.includes(`>${name} <`)) ?? "";
}

/** Counts every statement sent to the database while it is installed. */
export function countQueries(app: TestApp): { count: () => number; reset: () => void; maxParams: () => number } {
  const inner: Db = app.deps.db;
  let n = 0;
  let most = 0;
  const seen = (params: SqlValue[]): void => {
    n += 1;
    most = Math.max(most, params.length);
  };
  app.deps.db = {
    all: (sql, ...params) => {
      seen(params);
      return inner.all(sql, ...params);
    },
    first: (sql, ...params) => {
      seen(params);
      return inner.first(sql, ...params);
    },
    run: (sql, ...params) => {
      seen(params);
      return inner.run(sql, ...params);
    },
    batch: (statements: Statement[]) => {
      for (const statement of statements) seen(statement.params);
      return inner.batch(statements);
    },
  };
  return {
    count: () => n,
    reset: () => {
      n = 0;
      most = 0;
    },
    maxParams: () => most,
  };
}
