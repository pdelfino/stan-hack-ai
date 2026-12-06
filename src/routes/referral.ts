// CONTRACT STUB. Slice: referral.
// The supporter's link: how a person who met someone reaches their own friends.
// After a stamp, each side may write one sentence and gets one link per stamp.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /me/links
 * With ?stamp=<id> for a counting stamp of mine that has no link from me yet: the form (one sentence, NOTE_MAX).
 * Then my links: for each, the other person, the sentence, the note to forward in a box that is easy to copy,
 * the link <origin>/r/<slug>, and what it brought (opens, clicks).
 * Then, for links others made about me: who made it and what it brought. This is the tree of who brought whom.
 */
export const myLinks: Handler = notBuilt;

/**
 * POST /referrals    fields: stamp, note
 * Only a person of that stamp, and only while the stamp counts (listCountingStamps). One link per stamp per author.
 * Writes the note to forward with src/domain/note.ts (the model, then the filter; the template when there is no key
 * or the model fails). Redirects to /me/links.
 */
export const createReferral: Handler = notBuilt;

/**
 * GET /r/:slug    public
 * Who vouches and how: "<author> met <subject> in person", the event, the city, the date, the author's sentence,
 * then the offer: the subject's public link as a button that goes to /r/:slug/go. Without a public link: the subject's page.
 * If the stamp no longer counts, the page says so and shows no offer. Records one "open" visit.
 */
export const referralPage: Handler = notBuilt;

/**
 * GET /r/:slug/go
 * Records one "click_offer" visit and redirects (302) to the subject's public_url, or to /p/<slug> when there is none.
 * Only ever redirects to the stored link of that person.
 */
export const offerClick: Handler = notBuilt;
