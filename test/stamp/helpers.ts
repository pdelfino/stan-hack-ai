// What every test of the stamp slice starts from: a room, and the walk two people make through the pages.
import { COOKIE_NAME } from "../../src/config";
import type { EventRow, Person, Stamp } from "../../src/types";
import { makeApp, type TestApp } from "../helpers/app";

export interface Guest {
  person: Person;
  cookie: string;
}

export interface Room {
  app: TestApp;
  host: Guest;
  ana: Guest;
  bruno: Guest;
  carla: Guest;
  event: EventRow;
}

/** A host, an open event and three guests who are checked in. No stamp yet. */
export async function room(): Promise<Room> {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const ana = await app.addPerson({ name: "Ana" });
  const bruno = await app.addPerson({ name: "Bruno" });
  const carla = await app.addPerson({ name: "Carla" });
  const event = await app.addEvent(host.person.id, { title: "Supper club", city: "Toronto" });
  for (const guest of [ana, bruno, carla]) await app.addCheckin(event.id, guest.person.id);
  return { app, host, ana, bruno, carla, event };
}

/** One more person, checked in to the event. */
export async function guestAt(app: TestApp, eventId: string, name?: string): Promise<Guest> {
  const guest = await app.addPerson(name === undefined ? {} : { name });
  await app.addCheckin(eventId, guest.person.id);
  return guest;
}

/** Every row of every table, as text. Two snapshots are equal when nothing was written in between. */
export async function snapshot(app: TestApp): Promise<string> {
  const tables = await app.db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
  const rows: Record<string, unknown[]> = {};
  for (const { name } of tables) rows[name] = await app.db.all(`SELECT * FROM ${name} ORDER BY rowid`);
  return JSON.stringify(rows);
}

export function allStamps(app: TestApp): Promise<Stamp[]> {
  return app.db.all<Stamp>("SELECT * FROM stamps ORDER BY created_at, id");
}

export function stampRow(app: TestApp, id: string): Promise<Stamp | null> {
  return app.db.first<Stamp>("SELECT * FROM stamps WHERE id = ?", id);
}

/** The address under the QR on a person's code page, as a path: "/s/<code>". */
export async function codePath(app: TestApp, shower: Guest, eventId: string): Promise<string> {
  const res = await app.request(`/e/${eventId}/code/live`, { as: shower.cookie });
  const html = await res.text();
  const href = html.match(/<a href="([^"]+)">Or open this link<\/a>/)?.[1];
  if (res.status !== 200 || href === undefined) throw new Error(`no code on the page (${res.status}): ${html.slice(0, 200)}`);
  return new URL(href).pathname;
}

/** The address behind the check-in code on the host's screen, as a path: "/c/<code>". The real door. */
export async function doorPath(app: TestApp, host: Guest, eventId: string): Promise<string> {
  const res = await app.request(`/e/${eventId}/host/code`, { as: host.cookie });
  const html = await res.text();
  const href = html.match(/<a href="([^"]+\/c\/[^"]+)">/)?.[1];
  if (res.status !== 200 || href === undefined) throw new Error(`no check-in code on the host's screen (${res.status}): ${html.slice(0, 200)}`);
  return new URL(href).pathname;
}

/**
 * A phone scans the code on the host's screen, at the real door: the ticket of the form it lands on, and the
 * cookie the door ties that ticket to ("name=value").
 */
export async function doorScan(app: TestApp, host: Guest, eventId: string, scanner?: Guest): Promise<{ ticket: string; doorCookie: string }> {
  const res = await app.request(await doorPath(app, host, eventId), scanner ? { as: scanner.cookie } : {});
  const html = await res.text();
  const ticket = ticketIn(html);
  const doorCookie = res.headers
    .getSetCookie()
    .map((line) => line.split(";")[0]?.trim() ?? "")
    .find((pair) => pair !== "" && !pair.startsWith(`${COOKIE_NAME}=`));
  if (res.status !== 200 || ticket === null || doorCookie === undefined) {
    throw new Error(`the door gave no ticket (${res.status}): ${html.slice(0, 200)}`);
  }
  return { ticket, doorCookie };
}

/** The Cookie header of a browser: a person's session, if any, and any other cookies ("name=value"). */
export function cookieHeader(session: Guest | undefined, ...others: string[]): Record<string, string> {
  const pairs = [...(session ? [`${COOKIE_NAME}=${session.cookie}`] : []), ...others];
  return pairs.length > 0 ? { cookie: pairs.join("; ") } : {};
}

/** The ticket in the form of a scan page, or null when the page has none. */
export function ticketIn(html: string): string | null {
  return html.match(/<input type="hidden" name="ticket" value="([^"]+)">/)?.[1] ?? null;
}

/** A person opens a scanned address ("/s/<code>"): the ticket of the page they land on. */
export async function scanPath(app: TestApp, path: string, scanner: Guest): Promise<string> {
  const res = await app.request(path, { as: scanner.cookie });
  const html = await res.text();
  const ticket = ticketIn(html);
  if (res.status !== 200 || ticket === null) throw new Error(`the scan gave no ticket (${res.status}): ${html.slice(0, 200)}`);
  return ticket;
}

/** One person shows the code, the other scans it: the ticket of the page the scanner lands on. */
export async function scanFor(app: TestApp, shower: Guest, scanner: Guest, eventId: string): Promise<string> {
  return scanPath(app, await codePath(app, shower, eventId), scanner);
}

/** The whole start, as two people do it: one shows the code, the other scans it and presses the button. */
export async function start(app: TestApp, shower: Guest, scanner: Guest, eventId: string): Promise<Response> {
  const ticket = await scanFor(app, shower, scanner, eventId);
  return app.request("/s", { as: scanner.cookie, form: { ticket } });
}

/** The id of the stamp a response redirects to, or null. */
export function stampIdFrom(res: Response): string | null {
  if (res.status !== 303) return null;
  return res.headers.get("location")?.match(/^\/stamps\/([a-z2-7]+)$/)?.[1] ?? null;
}

async function stampOf(app: TestApp, res: Response): Promise<Stamp> {
  const id = stampIdFrom(res);
  const stamp = id === null ? null : await stampRow(app, id);
  if (stamp === null) throw new Error(`no stamp was started (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return stamp;
}

/** start(), then the row of the stamp the redirect points to. */
export async function started(app: TestApp, shower: Guest, scanner: Guest, eventId: string): Promise<Stamp> {
  return stampOf(app, await start(app, shower, scanner, eventId));
}

/** The same for an address read earlier: a second person who scanned the same code. */
export async function startedFrom(app: TestApp, path: string, scanner: Guest): Promise<Stamp> {
  const ticket = await scanPath(app, path, scanner);
  return stampOf(app, await app.request("/s", { as: scanner.cookie, form: { ticket } }));
}

export function confirm(app: TestApp, guest: Guest, stampId: string): Promise<Response> {
  return app.request(`/stamps/${stampId}/confirm`, { as: guest.cookie, form: {} });
}

export function reject(app: TestApp, guest: Guest, stampId: string): Promise<Response> {
  return app.request(`/stamps/${stampId}/reject`, { as: guest.cookie, form: {} });
}

/** The four characters a page shows in large type, or null. */
export function codeOn(html: string): string | null {
  return html.match(/<p class="code">([^<]*)<\/p>/)?.[1] ?? null;
}

/** The words of a page without its tags. */
export function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

/** What the host's remove button does to a check-in. */
export async function removeCheckin(app: TestApp, eventId: string, personId: string): Promise<void> {
  await app.db.run("UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?", app.clock.now, eventId, personId);
}

/** What the host's close button does to an event. */
export async function closeEvent(app: TestApp, eventId: string): Promise<void> {
  await app.db.run("UPDATE events SET closes_at = ? WHERE id = ?", app.clock.now, eventId);
}

/** What the operator does to an account after a review. */
export async function removePerson(app: TestApp, personId: string): Promise<void> {
  await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, personId);
}

/**
 * Runs action once, just before the first write whose statement matches: a single statement, or a batch
 * that holds one. For what happens between the moment a request checks a rule and the moment it writes.
 */
export function justBefore(app: TestApp, statement: RegExp, action: () => Promise<unknown>): void {
  const run = app.db.run.bind(app.db);
  const batch = app.db.batch.bind(app.db);
  let done = false;
  const first = async (matches: boolean): Promise<void> => {
    if (done || !matches) return;
    done = true;
    await action();
  };
  app.db.run = async (sql, ...params) => {
    await first(statement.test(sql));
    return run(sql, ...params);
  };
  app.db.batch = async (statements) => {
    await first(statements.some(({ sql }) => statement.test(sql)));
    return batch(statements);
  };
}

/** The nonces of the tickets that were used, oldest first. */
export async function spentTickets(app: TestApp): Promise<Array<{ nonce: string; spent_at: number }>> {
  return app.db.all<{ nonce: string; spent_at: number }>("SELECT nonce, spent_at FROM spent_tickets ORDER BY spent_at, nonce");
}

/** The signature of a ticket: its last part. */
export function signatureOf(ticket: string): string {
  return ticket.slice(ticket.lastIndexOf(".") + 1);
}

/**
 * Runs work and counts every query it sends to the database: all, first, run, and each statement of a batch.
 * The session lookup of a request is one of them.
 */
export async function countQueries<T>(app: TestApp, work: () => Promise<T>): Promise<{ result: T; queries: number }> {
  const db = app.db;
  const all = db.all.bind(db);
  const first = db.first.bind(db);
  const run = db.run.bind(db);
  const batch = db.batch.bind(db);
  let queries = 0;
  db.all = (sql, ...params) => {
    queries += 1;
    return all(sql, ...params);
  };
  db.first = (sql, ...params) => {
    queries += 1;
    return first(sql, ...params);
  };
  db.run = (sql, ...params) => {
    queries += 1;
    return run(sql, ...params);
  };
  db.batch = (statements) => {
    queries += statements.length;
    return batch(statements);
  };
  try {
    return { result: await work(), queries };
  } finally {
    db.all = all;
    db.first = first;
    db.run = run;
    db.batch = batch;
  }
}

export const WRITES_A_STAMP = /^\s*INSERT INTO stamps/;
export const CONFIRMS_A_STAMP = /^\s*UPDATE stamps/;
export const DELETES_A_STAMP = /^\s*DELETE FROM stamps/;
