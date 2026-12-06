// Small helpers for the events tests.
import { COOKIE_NAME } from "../../src/config";
import { TEST_ORIGIN, type TestApp } from "../helpers/app";

/** The number of rows of every table: a snapshot to prove a request wrote nothing. */
export async function rowCounts(app: TestApp): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of ["people", "events", "checkins", "stamps", "referrals", "visits", "flags", "person_keys", "spent_tickets"]) {
    const row = await app.db.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`);
    out[table] = row?.n ?? 0;
  }
  return out;
}

/** The code in the plain link under the host's QR ("Or open this link"). */
export function checkinCodeFrom(html: string): string {
  const escaped = TEST_ORIGIN.replace(/[.]/g, "\\.");
  const match = html.match(new RegExp(`href="${escaped}/c/([^"]+)">Or open this link<`));
  if (!match?.[1]) throw new Error("no check-in link in the page");
  return match[1];
}

/** The ticket a check-in form carries. */
export function ticketFrom(html: string): string {
  const match = html.match(/<input type="hidden" name="ticket" value="([^"]+)">/);
  if (!match?.[1]) throw new Error("no ticket in the page");
  return match[1];
}

/** A host with an open event, and the current check-in code read from the host's code fragment. */
export async function hostWithEvent(app: TestApp) {
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const event = await app.addEvent(host.person.id);
  const fragment = await (await app.request(`/e/${event.id}/host/code`, { as: host.cookie })).text();
  return { host, event, code: checkinCodeFrom(fragment) };
}

/**
 * One browser: it keeps the cookies the app sets (the session and the door cookie) and sends them back,
 * the way a phone does. Max-Age=0 deletes a cookie.
 */
export function browser(app: TestApp, sessionCookie?: string) {
  const jar = new Map<string, string>();
  if (sessionCookie !== undefined) jar.set(COOKIE_NAME, sessionCookie);
  async function send(path: string, form?: Record<string, string>): Promise<Response> {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const res = await app.request(path, { form, headers: cookie ? { cookie } : {} });
    for (const line of res.headers.getSetCookie()) {
      const [pair = "", ...attributes] = line.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at).trim();
      if (attributes.some((attribute) => attribute.trim() === "Max-Age=0")) jar.delete(name);
      else jar.set(name, pair.slice(at + 1).trim());
    }
    return res;
  }
  return {
    jar,
    get: (path: string) => send(path),
    post: (path: string, form: Record<string, string>) => send(path, form),
    /** Scans a check-in code and returns the ticket of the form. */
    async scan(code: string): Promise<string> {
      return ticketFrom(await (await send(`/c/${code}`)).text());
    },
  };
}

export async function checkinRow(app: TestApp, eventId: string, personId: string) {
  return app.db.first<{ created_at: number; removed_at: number | null }>(
    "SELECT created_at, removed_at FROM checkins WHERE event_id = ? AND person_id = ?",
    eventId,
    personId,
  );
}
