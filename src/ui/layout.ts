// CONTRACT STUB. Slice: foundation.
// The look of every page. Slices compose these helpers and never write their own CSS or JavaScript.
import type { Person } from "../types";
import type { SafeHtml } from "./html";

export interface PageOptions {
  /** Shown in the tab as "<title> · <APP_NAME>". */
  title: string;
  body: SafeHtml;
  /** The host's screen uses the full width. Every other page is one narrow column made for a phone. */
  wide?: boolean;
  /** The signed-in person: adds the navigation (Me: /me, My links: /me/links). */
  me?: Person | null;
}

/**
 * The whole document: doctype, <html lang="en">, head (title, viewport, /app.css, /app.js with defer),
 * a header with the app name linking to /, the body, and a footer with the claim and a link to /about.
 */
export function layout(_opts: PageOptions): SafeHtml {
  throw new Error("not built yet: foundation slice");
}

/**
 * The badge.
 *   "met"      the mark of BADGE_NAME, drawn like a rubber stamp.
 *   "pending"  a dashed outline with the progress given in detail, such as "1 of 2".
 *   "review"   a neutral mark that says the account is under review.
 * detail is one short line shown with the badge.
 */
export function badge(_state: "met" | "pending" | "review", _detail?: string): SafeHtml {
  throw new Error("not built yet: foundation slice");
}

/**
 * A region the browser refreshes on its own: every everySeconds it fetches url (which returns a fragment)
 * and replaces the content of the region. initial is what the server renders now.
 * A failed fetch leaves the old content in place.
 */
export function poll(_url: string, _everySeconds: number, _initial: SafeHtml): SafeHtml {
  throw new Error("not built yet: foundation slice");
}

/** A form with one button that posts to action, carrying hidden fields. */
export function postButton(
  _action: string,
  _label: string,
  _fields?: Record<string, string>,
  _kind?: "primary" | "quiet" | "danger",
): SafeHtml {
  throw new Error("not built yet: foundation slice");
}

/** A link that looks like a button. */
export function linkButton(_href: string, _label: string, _kind?: "primary" | "quiet"): SafeHtml {
  throw new Error("not built yet: foundation slice");
}

/** A QR code with one line under it. The QR is as wide as the column on a phone and large on the host's screen. */
export function qrBlock(_qr: SafeHtml, _caption: string): SafeHtml {
  throw new Error("not built yet: foundation slice");
}

/** A date for people: "6 December 2026", in the time zone of Toronto (America/Toronto). */
export function formatDate(_seconds: number): string {
  throw new Error("not built yet: foundation slice");
}

/** A time of day for people: "19:42", Toronto time. */
export function formatTime(_seconds: number): string {
  throw new Error("not built yet: foundation slice");
}
