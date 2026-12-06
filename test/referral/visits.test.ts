// Honest opens: a preview fetcher, a crawler or a prefetch gets the same page and the same redirect,
// but only a person's visit is counted as an "open" or a click.
import { describe, expect, it } from "vitest";
import { isPersonVisit, namesPreviewFetcher, PREVIEW_FETCHERS } from "../../src/lib/visit";
import type { Referral } from "../../src/types";
import { makeApp, TEST_ORIGIN, type TestApp } from "../helpers/app";

const STORE = "https://stan.store/bo";

const APPLE_MESSAGES =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CUBOT_PHONE =
  "Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";

const NAVIGATE = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none" };

/** Fetches that must get the page and the redirect, and must not be counted. */
const NOT_COUNTED: [string, Record<string, string>][] = [
  ["Apple Messages' link preview", { "user-agent": APPLE_MESSAGES }],
  ["WhatsApp's link preview", { "user-agent": "WhatsApp/2.23.20.0 A" }],
  ["Slackbot", { "user-agent": "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)" }],
  ["Slack's image proxy", { "user-agent": "Slack-ImgProxy (+https://api.slack.com/robots)" }],
  ["Discordbot", { "user-agent": "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)" }],
  ["TelegramBot", { "user-agent": "TelegramBot (like TwitterBot)" }],
  ["LinkedInBot", { "user-agent": "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)" }],
  ["Twitterbot", { "user-agent": "Twitterbot/1.0" }],
  ["facebookexternalhit", { "user-agent": "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)" }],
  ["Googlebot", { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" }],
  ["a general Examplebot/1.0", { "user-agent": "Examplebot/1.0" }],
  ["a preview fetcher that also claims a page visit", { "user-agent": APPLE_MESSAGES, ...NAVIGATE }],
  ["sec-fetch-dest: empty", { "user-agent": DESKTOP_CHROME, "sec-fetch-dest": "empty" }],
  ["sec-fetch-dest: image", { "user-agent": DESKTOP_CHROME, "sec-fetch-dest": "image" }],
  ["sec-fetch-mode: cors alone (Node's own fetch)", { "user-agent": "node", "sec-fetch-mode": "cors" }],
  ["sec-purpose: prefetch", { "user-agent": DESKTOP_CHROME, ...NAVIGATE, "sec-purpose": "prefetch" }],
  ["sec-purpose: prefetch;prerender", { "user-agent": DESKTOP_CHROME, ...NAVIGATE, "sec-purpose": "prefetch;prerender" }],
  ["purpose: prefetch", { "user-agent": DESKTOP_CHROME, purpose: "prefetch" }],
  ["x-purpose: preview", { "user-agent": IPHONE_SAFARI, "x-purpose": "preview" }],
  ["x-moz: prefetch", { "user-agent": "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0", "x-moz": "prefetch" }],
];

/** Fetches that are a person's visit and are counted. */
const COUNTED: [string, Record<string, string>][] = [
  ["Safari on an iPhone opening the link from another app", { "user-agent": IPHONE_SAFARI, ...NAVIGATE }],
  [
    "Chrome with sec-fetch-user",
    { "user-agent": DESKTOP_CHROME, "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "cross-site", "sec-fetch-user": "?1" },
  ],
  ["a client with none of these headers", {}],
  ["a phone browser whose model name is CUBOT", { "user-agent": CUBOT_PHONE, ...NAVIGATE }],
];

/** A host, Ana and Bo at one event, a counting stamp between Ana and Bo, and Ana's link about Bo. */
async function linked(): Promise<{ app: TestApp; ana: { cookie: string }; bo: { cookie: string }; slug: string }> {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const ana = await app.addPerson({ name: "Ana Souza" });
  const bo = await app.addPerson({ name: "Bo Chen", publicUrl: STORE });
  const event = await app.addEvent(host.person.id, { title: "Bread Night", city: "Toronto" });
  await app.addCheckin(event.id, ana.person.id);
  await app.addCheckin(event.id, bo.person.id);
  const stamp = await app.addStamp(event.id, ana.person.id, bo.person.id);
  const res = await app.request("/referrals", { as: ana.cookie, form: { stamp: stamp.id, note: "We talked about sourdough starters for an hour." } });
  expect(res.status).toBe(303);
  const row = await app.db.first<Referral>("SELECT * FROM referrals WHERE author_id = ?", ana.person.id);
  if (!row) throw new Error("no referral written");
  return { app, ana, bo, slug: row.slug };
}

async function visits(app: TestApp, kind: string): Promise<number> {
  const row = await app.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM visits WHERE kind = ?", kind);
  return row?.n ?? 0;
}

describe("GET /r/:slug: only a person's visit counts as an open", () => {
  it.each(NOT_COUNTED)("%s gets the same page and is not counted", async (_name, headers) => {
    const { app, slug } = await linked();
    const preview = await app.request(`/r/${slug}`, { headers });
    expect(preview.status).toBe(200);
    const previewBody = await preview.text();
    expect(await visits(app, "open")).toBe(0);

    const person = await app.request(`/r/${slug}`, { headers: { "user-agent": IPHONE_SAFARI, ...NAVIGATE } });
    expect(person.status).toBe(200);
    expect(previewBody).toBe(await person.text());
    expect(await visits(app, "open")).toBe(1);
  });

  it.each(COUNTED)("%s is counted", async (_name, headers) => {
    const { app, slug } = await linked();
    const res = await app.request(`/r/${slug}`, { headers });
    expect(res.status).toBe(200);
    expect(await visits(app, "open")).toBe(1);
  });
});

describe("GET /r/:slug/go: only a person's visit counts as a click", () => {
  it.each(NOT_COUNTED)("%s gets the same redirect and writes no click", async (_name, headers) => {
    const { app, slug } = await linked();
    const res = await app.request(`/r/${slug}/go`, { headers });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(STORE);
    expect(await visits(app, "click_offer")).toBe(0);
  });

  it.each(COUNTED)("%s writes one click", async (_name, headers) => {
    const { app, slug } = await linked();
    const res = await app.request(`/r/${slug}/go`, { headers });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(STORE);
    expect(await visits(app, "click_offer")).toBe(1);
  });

  it("still records nothing for the author, even from a browser's page visit", async () => {
    const { app, ana, slug } = await linked();
    await app.request(`/r/${slug}`, { as: ana.cookie, headers: { "user-agent": IPHONE_SAFARI, ...NAVIGATE } });
    await app.request(`/r/${slug}/go`, { as: ana.cookie, headers: { "user-agent": IPHONE_SAFARI, ...NAVIGATE } });
    expect(await visits(app, "open")).toBe(0);
    expect(await visits(app, "click_offer")).toBe(0);
  });
});

describe("the writer's page after preview fetches and one person's visit", () => {
  it('says "opened 1 time, 1 click"', async () => {
    const { app, bo, slug } = await linked();
    for (const ua of [APPLE_MESSAGES, "WhatsApp/2.23.20.0 A", "Googlebot/2.1"]) {
      await app.request(`/r/${slug}`, { headers: { "user-agent": ua } });
      await app.request(`/r/${slug}/go`, { headers: { "user-agent": ua } });
    }
    await app.request(`/r/${slug}`, { headers: { "user-agent": IPHONE_SAFARI, ...NAVIGATE } });
    await app.request(`/r/${slug}/go`, { headers: { "user-agent": IPHONE_SAFARI, ...NAVIGATE, "sec-fetch-site": "same-origin" } });
    const html = await (await app.request("/me/links", { as: bo.cookie })).text();
    expect(html).toContain("opened 1 time, 1 click");
  });
});

function req(headers: Record<string, string>): Request {
  return new Request(`${TEST_ORIGIN}/r/x`, { headers });
}

describe("isPersonVisit", () => {
  it("ignores case in names and in header values", () => {
    expect(isPersonVisit(req({ "user-agent": "WHATSAPP/2.0" }))).toBe(false);
    expect(isPersonVisit(req({ "user-agent": "googleBOT" }))).toBe(false);
    expect(isPersonVisit(req({ "sec-fetch-dest": "DOCUMENT", "sec-fetch-mode": "Navigate" }))).toBe(true);
    expect(isPersonVisit(req({ "sec-purpose": "PreFetch" }))).toBe(false);
  });

  it("reads a header given twice or with spaces", () => {
    const twice = new Headers();
    twice.append("sec-fetch-dest", "document");
    twice.append("sec-fetch-dest", "document");
    twice.append("sec-fetch-mode", " navigate ");
    expect(isPersonVisit(new Request(`${TEST_ORIGIN}/r/x`, { headers: twice }))).toBe(true);
    const mixed = new Headers();
    mixed.append("sec-fetch-dest", "document");
    mixed.append("sec-fetch-dest", "image");
    expect(isPersonVisit(new Request(`${TEST_ORIGIN}/r/x`, { headers: mixed }))).toBe(false);
    expect(isPersonVisit(req({ "sec-fetch-mode": "  cors  " }))).toBe(false);
  });

  it("counts bot inside a longer word, and a phone named CUBOT", () => {
    expect(isPersonVisit(req({ "user-agent": "Mozilla/5.0 robotics-lab-browser/3.0" }))).toBe(true);
    expect(isPersonVisit(req({ "user-agent": "Mozilla/5.0 (Linux; Android 12; Abbott) Chrome/120" }))).toBe(true);
    expect(isPersonVisit(req({ "user-agent": CUBOT_PHONE }))).toBe(true);
    expect(namesPreviewFetcher(CUBOT_PHONE)).toBe(false);
  });

  it("does not count the general words of the trade", () => {
    for (const ua of ["Examplebot/1.0", "some bot", "A Crawler 2.0", "my-spider", "x (Spider; +http://x)"]) {
      expect(isPersonVisit(req({ "user-agent": ua })), ua).toBe(false);
    }
  });

  it("does not count any listed name, wherever it sits in the user agent", () => {
    for (const name of PREVIEW_FETCHERS) {
      expect(isPersonVisit(req({ "user-agent": `Mozilla/5.0 (x) ${name.toUpperCase()} 1` })), name).toBe(false);
    }
  });

  it("lets a missing or empty user agent count unless the other rules say no", () => {
    expect(isPersonVisit(req({}))).toBe(true);
    expect(isPersonVisit(req({ "user-agent": "" }))).toBe(true);
    expect(isPersonVisit(req({ "user-agent": "", "sec-fetch-dest": "empty" }))).toBe(false);
    expect(isPersonVisit(req({ "user-agent": "", purpose: "prefetch" }))).toBe(false);
  });

  it("counts a prefetch header that says something else", () => {
    expect(isPersonVisit(req({ "sec-purpose": "", purpose: "none" }))).toBe(true);
  });
});
