// Shared by the tests of the logo: the mark and its pictures (logo.test.ts), what a page tells a messaging app
// that shows its link (preview.test.ts), and the header and the head of every page (header.test.ts).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect } from "vitest";
import type { Person } from "../../src/types";
import { makeApp, type TestApp } from "../helpers/app";

const BRAND_DIR = fileURLToPath(new URL("../../docs/brand/", import.meta.url));

/** A file of docs/brand/, where the logo the owner picked is kept. */
export function brandFile(name: string): Buffer {
  return readFileSync(`${BRAND_DIR}${name}`);
}

/** A signed-in person, for a page drawn by hand with layout. */
export const ANA: Person = {
  id: "anaanaanaana",
  slug: "ana-k7qm",
  name: "Ana",
  public_url: null,
  link_checked_at: null,
  met_link: null,
  is_root: 0,
  removed_at: null,
  created_at: 1,
};

/** Undoes the escaping of the h template: what a browser reads from a quoted attribute value or from <title>. */
export function unescaped(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** The head of a page, up to "</head>". */
export function headOf(html: string): string {
  const end = html.indexOf("</head>");
  expect(end).toBeGreaterThan(0);
  return html.slice(0, end);
}

/** The text of the tab: what is between <title> and </title>, as a browser reads it. */
export function tabTitleOf(html: string): string {
  const found = headOf(html).match(/<title>([^<]*)<\/title>/);
  if (!found) throw new Error("the page has no <title>");
  return unescaped(found[1] as string);
}

/** One page through the real entry point, as a stranger or as the person of this cookie. */
export async function page(app: TestApp, path: string, as?: string): Promise<{ status: number; html: string }> {
  const res = await app.request(path, as === undefined ? {} : { as });
  return { status: res.status, html: await res.text() };
}

/**
 * A host, Ana and Bo at one event, a counting stamp between Ana and Bo, and the link Ana wrote about Bo.
 * There is no key for the model, so the note comes from the template and nothing leaves the test.
 */
export async function sharedLink(names: { ana?: string; bo?: string } = {}) {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const ana = await app.addPerson({ name: names.ana ?? "Ana Souza" });
  const bo = await app.addPerson({ name: names.bo ?? "Bo Chen" });
  const event = await app.addEvent(host.person.id, { title: "Bread Night", city: "Toronto" });
  await app.addCheckin(event.id, ana.person.id);
  await app.addCheckin(event.id, bo.person.id);
  const stamp = await app.addStamp(event.id, ana.person.id, bo.person.id);
  const note = "We talked about sourdough starters for an hour.";
  const made = await app.request("/referrals", { as: ana.cookie, form: { stamp: stamp.id, note } });
  expect(made.status).toBe(303);
  const referral = await app.db.first<{ slug: string }>("SELECT slug FROM referrals WHERE author_id = ?", ana.person.id);
  if (referral === null) throw new Error("no link was written");
  return { app, host, ana, bo, event, note, slug: referral.slug };
}
