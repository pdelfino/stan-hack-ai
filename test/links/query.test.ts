// A link with a query must not earn "link checked" for a page the person does not control.
// Some sites write the query of the address they were asked for back into the page: a search box, a canonical link,
// a sign-in link with return_to, the address inside a script's JSON. So "github.com/famous?q=<our page>" would show
// our address on the profile of "famous". The stored link keeps no query, and the check fetches no query.
import { describe, expect, it } from "vitest";
import { APP_NAME } from "../../src/brand";
import { findLinkBack } from "../../src/domain/links";
import { getPerson } from "../../src/domain/read";
import { makeApp, TEST_ORIGIN, type TestApp } from "../helpers/app";

type Echo = "search box" | "canonical link" | "return_to" | "script JSON";

/** What a careful site does before it writes text into HTML. It leaves "/", "." and "-" alone. */
function escaped(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * The profile of "famous", whose owner wrote no link to us. The only way our address can show on it is the site
 * writing the request's own address, or its query, back into the page.
 */
function famousPage(echo: Echo, address: string): Response {
  const url = new URL(address);
  const q = url.searchParams.get("q") ?? "";
  let head = "";
  let body = "<h1>famous</h1><p>A page that belongs to somebody else.</p>";
  if (echo === "search box") body += `<form><input name="q" value="${escaped(q)}"></form><p>0 results for ${escaped(q)}</p>`;
  if (echo === "canonical link") head += `<link rel="canonical" href="${escaped(url.href)}">`;
  if (echo === "return_to") body += `<a href="/login?return_to=${encodeURIComponent(url.href)}">Sign in</a>`;
  if (echo === "script JSON") head += `<script type="application/json">${JSON.stringify({ url: url.href }).replace(/\//g, "\\/")}</script>`;
  return new Response(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

const ECHOES: Echo[] = ["search box", "canonical link", "return_to", "script JSON"];

/** The address of my page here, without its scheme, as it would be pasted into a query. */
function ourPage(slug: string): string {
  return `${new URL(TEST_ORIGIN).host}/p/${slug}`;
}

async function storedLink(app: TestApp, id: string): Promise<string | null> {
  return (await getPerson(app.db, id))?.public_url ?? null;
}

describe("a link that carries our address in its query", () => {
  it.each(ECHOES)("is stored without the query, and a site that echoes it (%s) gives no link checked", async (echo) => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson({ name: "Mallory" });
    const requested: string[] = [];
    app.outbound.handler = (url) => {
      requested.push(url);
      return famousPage(echo, url);
    };

    const typed = `https://github.com/famous?tab=repositories&q=${ourPage(person.slug)}`;
    const save = await app.request("/me", { as: cookie, form: { name: "Mallory", link: typed } });
    expect(save.status).toBe(303);
    expect(await storedLink(app, person.id)).toBe("https://github.com/famous");

    const check = await app.request("/me/check-link", { as: cookie, form: {} });
    expect(check.headers.get("location")).toBe("/me/site?checked=no");
    expect(requested).toEqual(["https://github.com/famous"]);
    expect((await getPerson(app.db, person.id))?.link_checked_at).toBeNull();

    const page = await (await app.request(`/p/${person.slug}`)).text();
    expect(page).toContain('href="https://github.com/famous"');
    expect(page).not.toContain("link checked");
  });

  it("a fragment is dropped too", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson({ name: "Mallory" });
    await app.request("/me", { as: cookie, form: { name: "Mallory", link: `https://linktr.ee/famous#${ourPage(person.slug)}` } });
    expect(await storedLink(app, person.id)).toBe("https://linktr.ee/famous");
  });

  it("an honest link is stored as typed, and its check still finds a real link back", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson({ name: "Ana" });
    const requested: string[] = [];
    app.outbound.handler = (url) => {
      requested.push(url);
      return new Response(`<html><body><a href="${TEST_ORIGIN}/p/${person.slug}">me</a></body></html>`, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    };
    await app.request("/me", { as: cookie, form: { name: "Ana", link: "https://instagram.com/ana" } });
    expect(await storedLink(app, person.id)).toBe("https://instagram.com/ana");

    const check = await app.request("/me/check-link", { as: cookie, form: {} });
    expect(check.headers.get("location")).toBe("/me/site");
    expect(requested).toEqual(["https://instagram.com/ana"]);
    const page = await (await app.request(`/p/${person.slug}`)).text();
    expect(page).toContain("link checked");
  });

  it("a link stored with a query before this rule is checked without it", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson({ name: "Mallory" });
    const old = `https://github.com/famous?q=${ourPage(person.slug)}#x`;
    await app.db.run("UPDATE people SET public_url = ? WHERE id = ?", old, person.id);
    const requested: string[] = [];
    app.outbound.handler = (url) => {
      requested.push(url);
      return famousPage("search box", url);
    };

    const check = await app.request("/me/check-link", { as: cookie, form: {} });
    expect(check.headers.get("location")).toBe("/me/site?checked=no");
    expect(requested).toEqual(["https://github.com/famous"]);
    expect((await getPerson(app.db, person.id))?.link_checked_at).toBeNull();
  });
});

describe("the link for people I met keeps its query", () => {
  it("a met link with ?code=FRIENDS#x is stored with it, the public link with the same query without it", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson({ name: "Ana" });
    const store = "https://stan.store/ana/offer?code=FRIENDS#x";

    const met = await app.request("/me/met-link", { as: cookie, form: { link: store } });
    expect(met.headers.get("location")).toBe("/me/site");
    const save = await app.request("/me", { as: cookie, form: { name: "Ana", link: store } });
    expect(save.status).toBe(303);

    const stored = await getPerson(app.db, person.id);
    expect(stored?.met_link).toBe(store);
    expect(stored?.public_url).toBe("https://stan.store/ana/offer");
  });

  it("every other rule of a link still holds for the met link", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson({ name: "Ana" });
    for (const link of ["http://stan.store/ana?code=FRIENDS", "https://evil.io/?code=FRIENDS", "https://stan.store:8443/a?code=1"]) {
      const res = await app.request("/me/met-link", { as: cookie, form: { link } });
      expect(res.status, link).toBe(400);
    }
    expect((await getPerson(app.db, person.id))?.met_link).toBeNull();
  });
});

describe("the request of the link check", () => {
  it("names the app from src/brand.ts in its user agent", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson({ name: "Ana", publicUrl: "https://stan.store/ana" });
    const agents: Array<string | null> = [];
    app.outbound.handler = (_url, init) => {
      agents.push(new Headers(init?.headers).get("user-agent"));
      return new Response("<p>nothing</p>", { status: 200, headers: { "content-type": "text/html" } });
    };
    await app.request("/me/check-link", { as: cookie, form: {} });
    expect(agents).toEqual([`${APP_NAME} link check`]);
  });

  it("findLinkBack drops the query of the address it is given, and keeps the path", async () => {
    const requested: string[] = [];
    const found = await findLinkBack(
      async (url) => {
        requested.push(url);
        return famousPage("search box", url);
      },
      `https://github.com/famous/repos?q=${ourPage("ana-k7qm")}`,
      TEST_ORIGIN,
      "ana-k7qm",
    );
    expect(found).toBe(false);
    expect(requested).toEqual(["https://github.com/famous/repos"]);
  });
});
