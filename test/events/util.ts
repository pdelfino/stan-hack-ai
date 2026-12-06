// Small helpers for the events tests.
import { TEST_ORIGIN, type TestApp } from "../helpers/app";

/** The number of rows of every table: a snapshot to prove a request wrote nothing. */
export async function rowCounts(app: TestApp): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of ["people", "events", "checkins", "stamps", "referrals", "visits", "flags", "person_keys"]) {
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

export async function checkinRow(app: TestApp, eventId: string, personId: string) {
  return app.db.first<{ created_at: number; removed_at: number | null }>(
    "SELECT created_at, removed_at FROM checkins WHERE event_id = ? AND person_id = ?",
    eventId,
    personId,
  );
}
