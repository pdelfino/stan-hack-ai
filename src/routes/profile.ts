// CONTRACT STUB. Slice: profile.
// What the world sees about one person, and what a person sees about themselves.
// Never a bare count: a number of people appears only next to where the trust comes from.
// A stranger never sees the list of who met whom.
import type { Handler } from "../types";

const notBuilt: Handler = () => new Response("Not built yet.", { status: 501 });

/**
 * GET /p/:slug    public
 * Name, link (with "link checked" when link_checked_at is set), and the badge:
 * "met" at CONFIRMATIONS_FOR_MET different confirmers, "pending" below it ("1 of 2"), "review" when the person is in flags or removed.
 * Where the trust comes from, in this order of preference: for a signed-in viewer, "You met <name> on <date> at <event>"
 * or "<n> people you have met also met <name>" (with their names); for anyone, "<n> steps from a host" and the last
 * meeting (date, event, city).
 */
export const profilePage: Handler = notBuilt;

/**
 * GET /me
 * No session: how to get one (check in at an event, or /host). With one: my badge and what is missing for it,
 * my public page link, the form for name and link (posts to /me), the people I met (name, event, date, link to their page),
 * links to /me/links and to events I am checked in to that are still open.
 */
export const mePage: Handler = notBuilt;

/**
 * POST /me    fields: name, link
 * Updates my name and public link (cleanName, cleanLink). Changing the link clears link_checked_at. Redirects to /me.
 */
export const updateMe: Handler = notBuilt;
