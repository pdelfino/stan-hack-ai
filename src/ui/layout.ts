// The look of every page. Slices compose these helpers and never write their own CSS or JavaScript.
//
// WHAT A PAGE MAY USE. Read this block; you do not need the rest of the file.
//
// The Content-Security-Policy forbids a style attribute, a <style> block and an inline <script>.
// So every page is made of the helpers and the classes below, written with the h template (src/ui/html.ts).
//
// Helpers (each returns SafeHtml; each escapes the text it is given):
//   layout({ title, body, wide?, me?, origin? })   The whole document. Pass me: ctx.me to show the navigation. wide: the host's screen.
//                                           Pass origin: ctx.origin only on a page a stranger opens from a shared link:
//                                           a messaging app then shows the name, the title and the picture next to the link.
//   badge(state, detail?)                   "met": the stamp. "pending": a dashed mark that says "Not yet". "review": "Under review".
//                                           detail is one short line beside it ("1 of 2"). Only "met" writes BADGE_NAME.
//   poll(url, everySeconds, initial)        A region the browser refreshes from url (a fragment made with respondHtml).
//                                           It is not replaced while the fragment is the same, or while a field or button in it has the focus.
//   postButton(action, label, fields?, kind?)   A form with hidden fields and one button. kind: "primary" (default), "quiet", "danger".
//   linkButton(href, label, kind?)          A link that looks like a button. kind: "primary" (default), "quiet".
//   formPost(action, body, submitLabel, kind?)  A <form method="post"> around body (fields), with one submit button.
//   field(label, name, opts?)               A label with a text input. opts: value, placeholder, required, maxLength, type, hint,
//                                           and min, max (numbers), multiline (a textarea), autocomplete.
//                                           type "url" shows the phone's link keyboard and still accepts "instagram.com/ana".
//   hidden(name, value)                     A hidden input, for a ticket inside formPost.
//   qrBlock(qr, caption)                    A QR code (qrSvg from src/ui/qr.ts) on a white card, with one line under it.
//   countdownLine(now)                      Under a code that changes: "New code in N s", counted down each second by the script.
//   roomMap(nodes, edges)                   The map of a room as SVG: one dot per person, one line per pair. A root is drawn in red.
//                                           With one root, in the middle, a line between two others curves round it.
//   formatDate(seconds), formatTime(seconds)    "6 December 2026" and "19:42", Toronto time. Plain strings: put them in h.
//   An href or action must be a path of this app ("/e/abc") or an http(s) URL. Anything else becomes "#".
//   So does an address with a space, a tab or a line break in it: put typed text in a query with encodeURIComponent.
//   To send a page: respondHtml, errorPage, redirect and readForm, in src/lib/http.ts. To test one: makeApp() in test/helpers/app.ts.
//
// Classes:
//   .stack        Children one under the other with even space. Add "tight" for less space, "loose" for more.
//   .two-col      Two columns from 900px up, one under the other below: the QR on the left, the room on the right. For the host's screen.
//   .card         A bordered sheet with padding, for one group of things.
//   .list         A <ul> without bullets, a line between its items.
//   .row          One line: text on the left, a small button on the right. Use it on a <li> of .list or on a <div>.
//   .big          One short line in large serif type ("You are in.").
//   .muted        Secondary text, in the lighter ink.
//   .small        Smaller text. Often with .muted.
//   .code         The four characters two people read aloud: very large, monospace, widely spaced, centred.
//   .copy         A box whose whole text is selected with one tap, for a note or a link to copy.
//   .notice       A boxed line that tells the person something.
//   .error        A boxed line that says something went wrong. The only red besides the stamp, a danger button and the focus ring.
//   .map          An <svg> map of the room, if you draw one by hand instead of roomMap. Use a viewBox of about 480 by 300.
//   .map-edge     A <line> between two people who met, or a curved <path> that goes round someone in between.
//   .map-node     A <circle> for a person (r of about 7).
//   .map-root     Added to .map-node for a host: drawn in the stamp red.
//   .map-label    A <text> with a name (11 units tall).
//   Headings are plain <h1>, <h2>, <h3>. Text is plain <p>. Do not invent a class: one that is not listed here does nothing.
//
// A page, as an example:
//   const body = h`<div class="stack"><h1>${event.title}</h1><p class="muted">${formatDate(event.opens_at)}</p>
//     ${formPost("/c", h`${hidden("ticket", ticket)}${field("Your name", "name", { required: true, maxLength: NAME_MAX })}`, "Check in")}</div>`;
//   return respondHtml(layout({ title: event.title, body, me: ctx.me }));

import { APP_NAME, BADGE_NAME, CLAIM } from "../brand";
import { CODE_STEP_SECONDS } from "../config";
import { currentStep } from "../lib/codes";
import type { Person } from "../types";
import { APP_CSS_PATH, APP_JS_PATH } from "./assets";
import { h, raw, type SafeHtml } from "./html";
import { APPLE_TOUCH_ICON_PATH, brandMark, OG_PICTURE_HEIGHT, OG_PICTURE_PATH, OG_PICTURE_WIDTH, TAB_ICON } from "./logo";

export interface PageOptions {
  /** Shown in the tab as "<title> · <APP_NAME>". */
  title: string;
  body: SafeHtml;
  /** The host's screen uses the full width. Every other page is one narrow column made for a phone. */
  wide?: boolean;
  /** The signed-in person: adds the navigation (Me: /me, My links: /me/links). */
  me?: Person | null;
  /**
   * The site's public address, ctx.origin: "https://thomas.example.dev". A slash at its end is dropped.
   * Only for a page a stranger opens from a shared link. It adds what a messaging app reads to show the link:
   * the name of the app, the text of the tab, one sentence and the picture, by its whole address.
   * Left out, or not an http(s) address: the page has none of it.
   */
  origin?: string;
}

export type ButtonKind = "primary" | "quiet" | "danger";

export interface FieldOptions {
  value?: string;
  placeholder?: string;
  required?: boolean;
  maxLength?: number;
  /** "text" by default. "url" keeps a text input (so "instagram.com/ana" is accepted) with the phone's link keyboard. */
  type?: string;
  /** One line under the input. */
  hint?: string;
  /** For type "number". */
  min?: number;
  max?: number;
  /** A textarea of a few lines instead of an input. */
  multiline?: boolean;
  /** The autocomplete attribute, such as "name" or "off". */
  autocomplete?: string;
}

export interface MapNode {
  id: string;
  /** The person's name. Escaped here. */
  label: string;
  /** A host: drawn in the stamp red, and in the middle when there is exactly one. */
  root?: boolean;
}

/** The sentence under every page. The preview of a link says the same one. */
const ONE_CLAIM = `${APP_NAME} says one thing about a person: ${CLAIM}.`;

/**
 * A path of this app or an http(s) URL, as it is. Anything else (javascript:, data:, "//host") becomes "#".
 * So does an address with white space or a control character anywhere in it: a browser drops a tab or a
 * line break from an address before it reads it, so "/<tab>/host" would be read as "//host", another site.
 * A space that belongs in an address is written %20 or +.
 */
function safeUrl(url: string): string {
  // \s is every white space, with U+0020 and the line and paragraph separators. \p{Cc} is U+0000 to U+001F and U+007F to U+009F.
  if (/[\s\p{Cc}]/u.test(url)) return "#";
  if (/^\/(?![/\\])/.test(url) || /^https?:\/\//i.test(url)) return url;
  return "#";
}

function buttonClass(kind: ButtonKind | undefined): string {
  if (kind === "quiet") return "btn btn-quiet";
  if (kind === "danger") return "btn btn-danger";
  return "btn";
}

/**
 * What a messaging app reads to show a link someone sent: the name of the app, the text of the tab, one sentence
 * and the picture. The picture is named by its whole address, because the app that shows the link has no page
 * to read "/og.png" against. So there is nothing here unless origin is an http(s) address.
 * The slashes at the end of origin are dropped first: "https://thomas.example.dev/" is the same site, and its
 * picture is at "/og.png", not at "//og.png".
 * tabTitle is the text of <title>: the preview of a link never says more than the tab of its page does.
 */
function linkPreview(tabTitle: string, origin: string | undefined): SafeHtml | null {
  const site = origin?.replace(/\/+$/, "");
  if (site === undefined || !/^https?:\/\//i.test(site)) return null;
  return h`<meta property="og:site_name" content="${APP_NAME}">
<meta property="og:type" content="website">
<meta property="og:title" content="${tabTitle}">
<meta property="og:description" content="${ONE_CLAIM}">
<meta property="og:image" content="${site}${OG_PICTURE_PATH}">
<meta property="og:image:width" content="${OG_PICTURE_WIDTH}">
<meta property="og:image:height" content="${OG_PICTURE_HEIGHT}">
<meta name="twitter:card" content="summary_large_image">
`;
}

/**
 * The whole document: doctype, <html lang="en">, head (title, viewport, the icon of the tab and of a phone's
 * bookmark, /app.css, /app.js with defer, and with origin what a messaging app reads to show the link),
 * a header with the mark and the app name linking to /, the body, and a footer with the claim and a link to /about.
 * The mark is hidden from assistive technology, so the link in the header is named by the app name alone.
 */
export function layout(opts: PageOptions): SafeHtml {
  const nav = opts.me
    ? h`<nav class="nav" aria-label="Your pages"><a href="/me">Me</a><a href="/me/links">My links</a></nav>`
    : null;
  const tabTitle = `${opts.title} · ${APP_NAME}`;
  return h`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#f5f0e6">
<title>${tabTitle}</title>
${linkPreview(tabTitle, opts.origin)}<link rel="icon" href="${TAB_ICON}">
<link rel="apple-touch-icon" href="${APPLE_TOUCH_ICON_PATH}">
<link rel="stylesheet" href="${APP_CSS_PATH}">
<script src="${APP_JS_PATH}" defer></script>
</head>
<body${opts.wide ? raw(' class="wide"') : null}>
<header class="top"><div class="top-in"><a class="brand" href="/">${brandMark()}${APP_NAME}</a>${nav}</div></header>
<main class="page">${opts.body}</main>
<footer class="foot"><div class="foot-in"><p>${ONE_CLAIM} <a href="/about">What that says, and what it does not</a> · <a href="https://github.com/pdelfino/stan-hack-ai">Source code</a></p></div></footer>
</body>
</html>
`;
}

/**
 * The badge.
 *   "met"      the mark of BADGE_NAME, drawn like a rubber stamp.
 *   "pending"  a dashed outline with the progress given in detail, such as "1 of 2".
 *   "review"   a neutral mark that says the account is under review.
 * detail is one short line shown with the badge.
 * Only "met" writes BADGE_NAME: a page that shows "pending" or "review" does not contain the name of the badge.
 */
export function badge(state: "met" | "pending" | "review", detail?: string): SafeHtml {
  const mark = state === "met" ? BADGE_NAME : state === "pending" ? "Not yet" : "Under review";
  const kind = state === "met" ? "met" : state === "pending" ? "pending" : "review";
  return h`<div class="badge badge-${kind}"><span class="badge-mark">${mark}</span>${
    detail ? h`<span class="badge-detail">${detail}</span>` : null
  }</div>`;
}

/**
 * A region the browser refreshes on its own: every everySeconds it fetches url (which returns a fragment)
 * and replaces the content of the region. initial is what the server renders now.
 * A failed fetch leaves the old content in place.
 */
export function poll(url: string, everySeconds: number, initial: SafeHtml): SafeHtml {
  // No space around initial: the script compares what the region shows with the fragment it fetched.
  return h`<div data-poll="${safeUrl(url)}" data-every="${everySeconds}">${initial}</div>`;
}

/** A hidden input, for a value a form carries without showing it (a ticket). */
export function hidden(name: string, value: string): SafeHtml {
  return h`<input type="hidden" name="${name}" value="${value}">`;
}

/** A form with one button that posts to action, carrying hidden fields. */
export function postButton(
  action: string,
  label: string,
  fields?: Record<string, string>,
  kind?: ButtonKind,
): SafeHtml {
  const inputs = Object.entries(fields ?? {}).map(([name, value]) => hidden(name, value));
  return h`<form method="post" action="${safeUrl(action)}">${inputs}<button class="${buttonClass(kind)}" type="submit">${label}</button></form>`;
}

/** A link that looks like a button. */
export function linkButton(href: string, label: string, kind?: "primary" | "quiet"): SafeHtml {
  return h`<a class="${buttonClass(kind)}" href="${safeUrl(href)}">${label}</a>`;
}

/** A <form method="post"> around body (fields made with field and hidden), with one submit button under them. */
export function formPost(action: string, body: SafeHtml, submitLabel: string, kind?: ButtonKind): SafeHtml {
  return h`<form class="stack" method="post" action="${safeUrl(action)}">${body}<button class="${buttonClass(kind)}" type="submit">${submitLabel}</button></form>`;
}

/**
 * A label with a text input. The label wraps the input, so no id is needed and a form may appear twice on a page.
 * opts: value, placeholder, required, maxLength, type, hint, and min, max, multiline, autocomplete.
 */
export function field(label: string, name: string, opts: FieldOptions = {}): SafeHtml {
  const isLink = opts.type === "url";
  const shared = h`${opts.required ? raw(" required") : null}${
    opts.maxLength !== undefined ? h` maxlength="${opts.maxLength}"` : null
  }${opts.placeholder !== undefined ? h` placeholder="${opts.placeholder}"` : null}${
    opts.autocomplete !== undefined ? h` autocomplete="${opts.autocomplete}"` : null
  }`;
  const control = opts.multiline
    ? h`<textarea name="${name}" rows="3"${shared}>${opts.value ?? ""}</textarea>`
    : h`<input type="${isLink ? "text" : (opts.type ?? "text")}" name="${name}" value="${opts.value ?? ""}"${shared}${
        isLink ? raw(' inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false"') : null
      }${opts.min !== undefined ? h` min="${opts.min}"` : null}${opts.max !== undefined ? h` max="${opts.max}"` : null}>`;
  return h`<label class="field"><span class="field-label">${label}</span>${control}${
    opts.hint ? h`<span class="hint">${opts.hint}</span>` : null
  }</label>`;
}

/**
 * The line under a code that changes: "New code in 12 s", the seconds from now (ctx.now()) to the next step
 * boundary, when currentStep gives a new issue time. The script counts it down each second (data-countdown).
 */
export function countdownLine(now: number): SafeHtml {
  const left = currentStep(now) + CODE_STEP_SECONDS - now;
  return h`<p class="small muted" data-countdown="${left}">New code in ${left} s</p>`;
}

/** A QR code with one line under it. The QR is as wide as the column on a phone and large on the host's screen. */
export function qrBlock(qr: SafeHtml, caption: string): SafeHtml {
  return h`<figure class="qr-block"><div class="qr-card">${qr}</div><figcaption>${caption}</figcaption></figure>`;
}

const MAP_WIDTH = 480;
const MAP_HEIGHT = 300;
/** The ring the people stand on: this far from the middle to the side, and this far above and below. */
const MAP_RING_X = 130;
const MAP_RING_Y = 100;
const MAP_LABELS_UP_TO = 24;
/**
 * How near the middle a curved line may come, as a share of the ring: 0.4 is 40 units above or below the middle
 * and 52 to its side. The dot in the middle has a radius of 9.
 */
const MAP_CLEAR = 0.4;

/**
 * The map of a room as SVG: one dot per node, one line per edge. An edge that names an unknown id is left out.
 * People stand on a ring. A single root (the host) stands in the middle. Names are shown for up to 24 people;
 * beyond that the map shows only the dots (a name is still the dot's title).
 *
 * A line is straight, with one exception. When someone stands in the middle, a straight line between two people
 * on the ring can run through the middle dot, and then reads as "the host met both" when the two met each other.
 * So that line is a curve (a <path>) that bends away from the middle: a little for two neighbours, more the
 * nearer the straight line would pass, and never nearer to the middle than MAP_CLEAR. It stays inside the ring,
 * clear of the names. Two people exactly opposite each other have no side that is "away": their curve goes over
 * the middle, or to its left, the same on every draw and whichever of the two the pair names first.
 */
export function roomMap(nodes: MapNode[], edges: Array<[string, string]>): SafeHtml {
  const cx = MAP_WIDTH / 2;
  const cy = MAP_HEIGHT / 2;
  const roots = nodes.filter((node) => node.root);
  const middle = roots.length === 1 || nodes.length === 1 ? (roots[0] ?? nodes[0]) : undefined;
  const ring = nodes.filter((node) => node !== middle);
  const round = (value: number): number => Math.round(value * 10) / 10;
  /** The direction of a seat on the ring, seen from the middle. Seat 0 is at the top; half a seat is half-way between two. */
  const seatAngle = (seat: number): number => (2 * Math.PI * seat) / ring.length - Math.PI / 2;

  // seat is the place on the ring, counted from the top; the one in the middle has none (-1).
  const places = new Map<string, { x: number; y: number; dx: number; dy: number; seat: number }>();
  if (middle) places.set(middle.id, { x: cx, y: cy, dx: 0, dy: 1, seat: -1 });
  ring.forEach((node, index) => {
    const angle = seatAngle(index);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    places.set(node.id, { x: round(cx + MAP_RING_X * dx), y: round(cy + MAP_RING_Y * dy), dx, dy, seat: index });
  });

  const lines = edges.map(([from, to]) => {
    const a = places.get(from);
    const b = places.get(to);
    if (!a || !b || from === to) return null;
    if (!middle || a.seat < 0 || b.seat < 0) return h`<line class="map-edge" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;

    // Two people on the ring, with someone in the middle. The seats are taken lower first, so that the curve is
    // the same whichever of the two the pair names first.
    const low = Math.min(a.seat, b.seat);
    const steps = Math.max(a.seat, b.seat) - low;
    // The shorter way round the ring between the two either lies between their seats, or passes the top (seat 0).
    // Exactly opposite (twice the steps is the whole ring) both ways are as long: the way past the top is taken.
    const pastTheTop = 2 * steps >= ring.length;
    const halfApart = (Math.PI * (pastTheTop ? ring.length - steps : steps)) / ring.length;
    const away = seatAngle(low + steps / 2) + (pastTheTop ? Math.PI : 0);
    // On a ring of radius 1 the straight line passes the middle at the distance cos(halfApart). The curve passes at
    // that plus MAP_CLEAR * (1 - that) squared: MAP_CLEAR for two opposite people, hardly more than the straight
    // line for two neighbours. The control point of a quadratic curve lies twice as far out as the curve bends.
    const straight = Math.cos(halfApart);
    const reach = straight + 2 * MAP_CLEAR * (1 - straight) ** 2;
    const controlX = round(cx + MAP_RING_X * reach * Math.cos(away));
    const controlY = round(cy + MAP_RING_Y * reach * Math.sin(away));
    return h`<path class="map-edge" d="${`M ${a.x} ${a.y} Q ${controlX} ${controlY} ${b.x} ${b.y}`}"/>`;
  });

  const showLabels = nodes.length <= MAP_LABELS_UP_TO;
  const dots = nodes.map((node) => {
    const place = places.get(node.id);
    if (!place) return null;
    const name = node.label.length > 14 ? `${node.label.slice(0, 13)}…` : node.label;
    // A name sits outside the ring: to the side of a dot on the left or right, above or below one at the top or bottom.
    const side = Math.abs(place.dx) > 0.35;
    const anchor = !side ? "middle" : place.dx > 0 ? "start" : "end";
    const x = round(place.x + (side ? Math.sign(place.dx) * 12 : 0));
    const y = round(place.y + (side ? 4 : place.dy < 0 ? -13 : 21));
    return h`<circle class="${node.root ? "map-node map-root" : "map-node"}" cx="${place.x}" cy="${place.y}" r="${node.root ? 9 : 7}"><title>${node.label}</title></circle>${
      showLabels ? h`<text class="map-label" x="${x}" y="${y}" text-anchor="${anchor}">${name}</text>` : null
    }`;
  });

  return h`<svg class="map" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MAP_WIDTH} ${MAP_HEIGHT}" role="img" aria-label="The room: one dot for each person, one line for each pair who met">${lines}${dots}</svg>`;
}

const TORONTO = "America/Toronto";
const DATE_PARTS = new Intl.DateTimeFormat("en-US", { timeZone: TORONTO, day: "numeric", month: "long", year: "numeric" });
const TIME_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: TORONTO,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function partsOf(format: Intl.DateTimeFormat, seconds: number): Record<string, string> {
  const parts: Record<string, string> = {};
  for (const part of format.formatToParts(new Date(seconds * 1000))) parts[part.type] = part.value;
  return parts;
}

/** A date for people: "6 December 2026", in the time zone of Toronto (America/Toronto). */
export function formatDate(seconds: number): string {
  const parts = partsOf(DATE_PARTS, seconds);
  return `${parts.day} ${parts.month} ${parts.year}`;
}

/** A time of day for people: "19:42", Toronto time. */
export function formatTime(seconds: number): string {
  const parts = partsOf(TIME_PARTS, seconds);
  // Some engines write midnight as 24.
  const hour = parts.hour === "24" ? "00" : (parts.hour ?? "").padStart(2, "0");
  return `${hour}:${(parts.minute ?? "").padStart(2, "0")}`;
}
