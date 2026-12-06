// Slice: devices.
// One account on two devices: a host runs the room on a laptop and meets people with a phone.
// Both must be the same account, or the host would count as two people.
// A link code is shown only to the signed-in person, changes like every other code, and is refused after CODE_MAX_AGE_SECONDS.
// Whoever scans it within that time can use the account. The page says so.
//
// What each step may do:
//   GET /me/device, GET /me/device/live   show my code. They write nothing.
//   GET /link/:code                       reads the code and gives a button with a ticket. It writes nothing.
//   POST /link                            the only step that writes: one row of person_keys and one of spent_tickets,
//                                         both or neither. It never touches people, so the first device keeps working.
import { CODE_MAX_AGE_SECONDS, TICKET_MAX_AGE_SECONDS } from "../config";
import { getPerson } from "../domain/read";
import { currentStep, signCode, verifyCode } from "../lib/codes";
import { isUniqueViolation } from "../lib/db";
import { errorPage, readForm, redirect, respondHtml } from "../lib/http";
import { addKey } from "../lib/session";
import type { Ctx, Handler, Person, Statement } from "../types";
import { h, type SafeHtml } from "../ui/html";
import { layout, linkButton, poll, postButton, qrBlock } from "../ui/layout";
import { qrSvg } from "../ui/qr";

export const DEVICE_TITLE = "Use this account on another device";
export const WHAT_IT_DOES = "Scan this code with the camera of your other device, and that device will use this account too.";
export const THE_RISK = `Show this code only to your own device: whoever scans it within ${CODE_MAX_AGE_SECONDS} seconds can use your account.`;
export const SCAN_LINE = "Scan with the camera of your other device";
export const NO_ACCOUNT_LINE = "There is no account in this browser yet.";
export const HOW_TO_GET_ONE = "Go to an event and scan the code on the host's screen with your camera. That makes your account.";
export const ACCOUNT_ELSEWHERE = "If your account is on another device, open this page there. Then scan the code it shows with this device.";
export const REMOVED_LINE = "This account is under review and cannot be used on another device.";
export const OLD_CODE_LINE = "This code is too old. Show it again.";
export const OLD_TICKET_LINE = "This page is too old. Show the code again.";
export const SAME_ACCOUNT_LINE = "This device already uses this account.";
export const OWN_ACCOUNT_LINE = "Do this only if this account is your own.";
export const USE_BUTTON = "Use this account";
/** The button on a device that already holds another account. It is drawn as a danger button: the device loses that account. */
export const SWITCH_BUTTON = "Switch to this account";

/** The question the other device is asked. */
export function useAccountLine(name: string): string {
  return `Use ${name}'s account on this device?`;
}

/** Said when the other device already holds another account. */
export function stopUsingLine(otherName: string): string {
  return `This device will stop using ${otherName}'s account.`;
}

export const DEVICE_POLL_SECONDS = 3;

/** My code for the current step, as a QR and as a link. A removed person gets no code. */
async function codeFragment(ctx: Ctx, me: Person): Promise<SafeHtml> {
  if (me.removed_at !== null) return h`<p class="notice">${REMOVED_LINE}</p>`;
  const code = await signCode(ctx.env.CODE_SECRET, {
    kind: "link",
    eventId: "",
    personId: me.id,
    iat: currentStep(ctx.now()),
  });
  const url = `${ctx.origin}/link/${code}`;
  return h`<div class="stack tight">${qrBlock(qrSvg(url), SCAN_LINE)}<p class="small muted"><a href="${url}">Or open this link</a></p></div>`;
}

/**
 * GET /me/device
 * Signed-in only (otherwise how to get an account). Explains in two sentences what this does and the risk,
 * then the region that polls /me/device/live every 3 seconds. Writes nothing.
 */
export const devicePage: Handler = async (_req, ctx) => {
  const me = ctx.me;
  if (me === null) {
    const body = h`<div class="stack loose">
<h1>${DEVICE_TITLE}</h1>
<p>${NO_ACCOUNT_LINE}</p>
<p>${HOW_TO_GET_ONE}</p>
<p>${ACCOUNT_ELSEWHERE}</p>
${linkButton("/host", "Host an event", "quiet")}
</div>`;
    return respondHtml(layout({ title: DEVICE_TITLE, body }));
  }
  if (me.removed_at !== null) return errorPage(403, REMOVED_LINE);
  const body = h`<div class="stack loose">
<h1>${DEVICE_TITLE}</h1>
<div class="stack tight"><p>${WHAT_IT_DOES}</p><p class="notice">${THE_RISK}</p></div>
${poll("/me/device/live", DEVICE_POLL_SECONDS, await codeFragment(ctx, me))}
${linkButton("/me", "Back to my page", "quiet")}
</div>`;
  return respondHtml(layout({ title: DEVICE_TITLE, body, me }));
};

/**
 * GET /me/device/live    fragment, signed-in only
 * The QR of <origin>/link/<code>, where code is a "link" code for me, issued at currentStep(now),
 * and the same address as a link under it. Writes nothing.
 * A person removed while the page is open gets one sentence in place of the code.
 */
export const deviceFragment: Handler = async (_req, ctx) => {
  if (ctx.me === null) return errorPage(403, NO_ACCOUNT_LINE);
  return respondHtml(await codeFragment(ctx, ctx.me));
};

/**
 * GET /link/:code
 * The page the other device lands on. Never changes state.
 * A fresh "link" code: "Use <name>'s account on this device?" and one button that carries a "link_ticket".
 * The ticket is the same for every scan of that code, so one code links one device.
 * If this device already has another account, one sentence says it will be replaced on this device.
 * The same account already on this device: says so, with no button.
 * An old or broken code: says to show the code again. A removed person: no button.
 */
export const linkLanding: Handler = async (_req, ctx, params) => {
  const now = ctx.now();
  const claims = await verifyCode(ctx.env.CODE_SECRET, params.code ?? "", {
    kind: "link",
    now,
    maxAgeSeconds: CODE_MAX_AGE_SECONDS,
  });
  if (!claims.ok) return errorPage(400, OLD_CODE_LINE);
  const person = await getPerson(ctx.db, claims.personId);
  if (person === null) return errorPage(400, OLD_CODE_LINE);
  if (person.removed_at !== null) return errorPage(403, REMOVED_LINE);

  const me = ctx.me;
  if (me !== null && me.id === person.id) {
    const body = h`<div class="stack"><h1>${person.name}</h1><p class="notice">${SAME_ACCOUNT_LINE}</p>${linkButton("/me", "My page")}</div>`;
    return respondHtml(layout({ title: DEVICE_TITLE, body, me }));
  }

  // The ticket carries the time of the code, not the time of the scan. So every scan of one code gives the same
  // ticket, a ticket is good for one use, and one code therefore links one device: a second person who saw the
  // same code gets nothing once the first has pressed the button. The button works until the code is
  // TICKET_MAX_AGE_SECONDS old, which is never longer than a ticket may live.
  const ticket = await signCode(ctx.env.CODE_SECRET, {
    kind: "link_ticket",
    eventId: "",
    personId: person.id,
    iat: claims.iat,
  });
  // Someone may show this code in place of a stamp code, to a person in a hurry. So the page names the account,
  // says what this device loses, and the button that takes an account away is not the usual one.
  const button =
    me === null ? postButton("/link", USE_BUTTON, { ticket }) : postButton("/link", SWITCH_BUTTON, { ticket }, "danger");
  const body = h`<div class="stack loose">
<h1>${useAccountLine(person.name)}</h1>
<p>${OWN_ACCOUNT_LINE}</p>
${me !== null ? h`<p class="notice">${stopUsingLine(me.name)}</p>` : null}
${button}
</div>`;
  return respondHtml(layout({ title: DEVICE_TITLE, body, me }));
};

/**
 * POST /link    field: ticket
 * Verifies the ticket (TICKET_MAX_AGE_SECONDS), refuses a removed person, makes a new secret for that person,
 * stores its SHA-256 in person_keys, sets the cookie and redirects to /me. The first device keeps working.
 * A ticket is good for one use: its signature is written to spent_tickets in the same batch as the key,
 * so the same ticket posted again fails on the primary key and writes nothing.
 * A device that already holds this account gets no second key, and its ticket stays unused.
 */
export const linkSubmit: Handler = async (req, ctx) => {
  const now = ctx.now();
  const form = await readForm(req);
  const ticket = form.ticket ?? "";
  const claims = await verifyCode(ctx.env.CODE_SECRET, ticket, {
    kind: "link_ticket",
    now,
    maxAgeSeconds: TICKET_MAX_AGE_SECONDS,
  });
  if (!claims.ok) return errorPage(400, OLD_TICKET_LINE);
  // The person comes from the signed ticket and from nowhere else: no field of the form names an account.
  const person = await getPerson(ctx.db, claims.personId);
  if (person === null) return errorPage(400, OLD_TICKET_LINE);
  if (person.removed_at !== null) return errorPage(403, REMOVED_LINE);
  if (ctx.me !== null && ctx.me.id === person.id) return redirect("/me");

  // The signature is the last part of the ticket, and exactly one text passes verifyCode for a ticket.
  // The time is read through the person's row: if the person was removed or deleted since the check above,
  // it is NULL, spent_at refuses NULL, and the batch writes nothing. So a removed person never gets a key.
  const spend: Statement = {
    sql: "INSERT INTO spent_tickets (nonce, spent_at) VALUES (?, (SELECT ? FROM people WHERE id = ? AND removed_at IS NULL))",
    params: [ticket.slice(ticket.lastIndexOf(".") + 1), now, person.id],
  };
  let setCookie: string;
  try {
    setCookie = await addKey(ctx, person.id, [spend]);
  } catch (err) {
    if (isUniqueViolation(err)) return errorPage(400, OLD_TICKET_LINE);
    const still = await getPerson(ctx.db, person.id);
    if (still === null) return errorPage(400, OLD_TICKET_LINE);
    if (still.removed_at !== null) return errorPage(403, REMOVED_LINE);
    throw err;
  }
  return redirect("/me", setCookie);
};
