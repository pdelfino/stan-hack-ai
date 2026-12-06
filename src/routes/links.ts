// Slice: links. The link back from my own site, and the link for people I met.
// The check reads my page on the other site through src/domain/links.ts and keeps one boolean of it:
// nothing the other site answered ever reaches a page.
import { ALLOWED_LINK_HOSTS, LINK_MAX } from "../config";
import { findLinkBack, setLinkChecked, setMetLinkOf } from "../domain/links";
import { errorPage, readForm, redirect, respondHtml } from "../lib/http";
import { cleanLink } from "../lib/validate";
import type { Ctx, Handler, Person } from "../types";
import { h } from "../ui/html";
import { field, formatDate, formPost, layout, linkButton, postButton } from "../ui/layout";

const NOT_FOUND_WHY = "Some sites only show a page to people who are signed in. Then we cannot see your link.";
const SITES = ALLOWED_LINK_HOSTS.join(", ");
const NO_ACCOUNT = "There is no account in this browser. Check in at an event first.";

interface SiteOptions {
  /** The check failed (?checked=no). Shown only while link_checked_at is not set. */
  notFound?: boolean;
  /** The met-link form was refused: the sentence, and what was typed. */
  metError?: string;
  metTyped?: string;
  /** The check could not start. */
  checkError?: string;
}

/** The page "Your page on your site" for me. Any error makes it a 400. */
function renderSite(ctx: Ctx, me: Person, opts: SiteOptions = {}): Response {
  const address = `${ctx.origin}/p/${me.slug}`;

  let checked = null;
  if (me.link_checked_at !== null) {
    checked = h`<p class="notice">Link checked on ${formatDate(me.link_checked_at)}.</p>`;
  } else if (opts.notFound) {
    checked = h`<p class="notice">Not found yet. ${NOT_FOUND_WHY}</p>`;
  }

  const linkBack = me.public_url
    ? h`<p>Your link: <a href="${me.public_url}">${me.public_url}</a></p>
<p>The address of your page here:</p>
<p class="copy">${address}</p>
<p>Put this address on your page, then press Check.</p>
${opts.checkError ? h`<p class="error">${opts.checkError}</p>` : null}
${checked}
${postButton("/me/check-link", "Check")}`
    : h`<p>You have no public link yet. Add one on ${linkButton("/me", "your page", "quiet")}, then come back to check it.</p>
${opts.checkError ? h`<p class="error">${opts.checkError}</p>` : null}`;

  const metForm = formPost(
    "/me/met-link",
    field("Link for people I met", "link", {
      value: opts.metTyped ?? me.met_link ?? "",
      maxLength: LINK_MAX,
      type: "url",
      hint: `Only people who met you see this link, on your page. One of: ${SITES}. Leave it empty to remove it.`,
    }),
    "Save",
  );

  const body = h`<div class="stack loose">
<h1>Your page on your site</h1>
<section class="stack tight"><h2>The link back</h2>${linkBack}</section>
<section class="stack tight"><h2>The link for people I met</h2>
${opts.metError ? h`<p class="error">${opts.metError}</p>` : null}
${metForm}</section>
${linkButton("/me", "Back to my page", "quiet")}
</div>`;
  const status = opts.metError || opts.checkError ? 400 : 200;
  return respondHtml(layout({ title: "Your page on your site", body, me }), { status });
}

/**
 * GET /me/site    signed-in only (otherwise how to get an account)
 * "Your page on your site". Two parts.
 * 1. The link back. Shows my public link and the address of my page here (<origin>/p/<slug>) in a .copy box, with
 *    "Put this address on your page, then press Check." and a button that posts to /me/check-link.
 *    Says "Link checked on <date>" when link_checked_at is set, and "Not found yet." after a check that failed.
 *    With no public link: one sentence that says to add one on /me.
 * 2. The link for people I met. A form (field: link) that posts to /me/met-link, with my met_link as its value and
 *    the hint "Only people who met you see this link, on your page." An empty field clears it.
 */
export const sitePage: Handler = (_req, ctx) => {
  if (ctx.me === null) {
    const body = h`<div class="stack loose">
<h1>Your page on your site</h1>
<p>There is no account in this browser yet.</p>
<p>Go to an event and scan the code on the host's screen with your camera. That makes your account.</p>
${linkButton("/host", "Host an event", "quiet")}
</div>`;
    return respondHtml(layout({ title: "Your page on your site", body }));
  }
  return renderSite(ctx, ctx.me, { notFound: ctx.url.searchParams.get("checked") === "no" });
};

/**
 * POST /me/check-link
 * Fetches my public_url and looks for a link to my page (<origin>/p/<slug>). Found: link_checked_at = now. Not found: null.
 * The fetch is strict: https, an allowed host, 5 seconds, 512 KB, and no redirect to a host outside the allowed list.
 * Redirects to /me/site (with ?checked=no when not found).
 */
export const checkLinkBack: Handler = async (_req, ctx) => {
  const me = ctx.me;
  if (me === null) return errorPage(403, NO_ACCOUNT);
  if (me.public_url === null) {
    return renderSite(ctx, me, { checkError: "Add your link on your page first. There is nothing to check yet." });
  }
  const found = await findLinkBack(ctx.fetch, me.public_url, ctx.origin, me.slug);
  await setLinkChecked(ctx.db, me.id, me.public_url, found ? ctx.now() : null);
  return redirect(found ? "/me/site" : "/me/site?checked=no");
};

/**
 * POST /me/met-link    field: link
 * Sets or clears my link "for people I met" (cleanLink). Redirects to /me/site.
 * A link outside the allowed sites shows the page again (400) with what was typed and the list of sites.
 */
export const setMetLink: Handler = async (req, ctx) => {
  const me = ctx.me;
  if (me === null) return errorPage(403, NO_ACCOUNT);
  const form = await readForm(req);
  const typed = form.link ?? "";
  let link: string | null = null;
  if (typed !== "") {
    // A store link keeps its discount code: this link is shown to people I met and never checked for a link back.
    link = cleanLink(typed, { keepQuery: true });
    if (link === null) {
      return renderSite(ctx, me, {
        metError: `A link must start with https and be on one of these sites: ${SITES}.`,
        metTyped: typed,
      });
    }
  }
  await setMetLinkOf(ctx.db, me.id, link);
  return redirect("/me/site");
};
