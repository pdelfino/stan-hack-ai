// The foundation through the real entry point: the two pages, the two assets, the refusals, the headers.
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_NAME, BADGE_MEANING, BADGE_NAME, CLAIM, TAGLINE } from "../../src/brand";
import { CODE_MAX_AGE_SECONDS, CODE_STEP_SECONDS } from "../../src/config";
import { CONTENT_SECURITY_POLICY } from "../../src/lib/http";
import { newSecret } from "../../src/lib/ids";
import { APP_CSS, APP_JS } from "../../src/ui/assets";
import { makeApp } from "../helpers/app";

afterEach(() => {
  vi.restoreAllMocks();
});

/** What the Content-Security-Policy would block: a style attribute, a <style> block, a script written into the page. */
function inlineCode(html: string): string[] {
  const found: string[] = [];
  if (/<style[\s>]/i.test(html)) found.push("<style>");
  if (/<[a-z][^>]*\sstyle\s*=/i.test(html)) found.push("style attribute");
  if (/<[a-z][^>]*\son[a-z]+\s*=/i.test(html)) found.push("event attribute");
  for (const script of html.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? []) {
    if (!/^<script\b[^>]*\ssrc="\/app\.js[^"]*"[^>]*><\/script>$/i.test(script)) found.push(script.slice(0, 60));
  }
  return found;
}

describe("GET /", () => {
  it("answers 200 with the app name and the tagline", async () => {
    const app = await makeApp();
    const res = await app.request("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await res.text();
    expect(html).toContain(`<h1>${APP_NAME}</h1>`);
    expect(html).toContain(TAGLINE);
  });

  it("says what the app is in three lines, with the names from src/brand.ts", async () => {
    const app = await makeApp();
    const html = await (await app.request("/")).text();
    expect(html).toContain("Followers can be bought. Faces can be generated. A meeting in a room cannot.");
    expect(html).toContain(`${APP_NAME} records one thing: that two people ${CLAIM}, at an event with a host.`);
    expect(html).toContain(`When two different people have confirmed you, you are ${BADGE_NAME}: ${BADGE_MEANING}.`);
  });

  it("has the two buttons: host an event, and my page", async () => {
    const app = await makeApp();
    const html = await (await app.request("/")).text();
    expect(html).toMatch(/<a class="btn" href="\/host">Host an event<\/a>/);
    expect(html).toMatch(/<a class="btn btn-quiet" href="\/me">My page<\/a>/);
  });

  it("explains how it works in four numbered lines, with the number from src/config.ts", async () => {
    const app = await makeApp();
    const html = await (await app.request("/")).text();
    const list = html.slice(html.indexOf("<ol>"), html.indexOf("</ol>"));
    expect(html).toContain("<h2>How it works</h2>");
    expect(list.match(/<li>/g)).toHaveLength(4);
    expect(list).toContain(`changes every ${CODE_STEP_SECONDS} seconds.`);
    expect(list).toContain("You both read four characters aloud and confirm.");
  });

  it("answers HEAD like GET", async () => {
    const app = await makeApp();
    expect((await app.request("/", { method: "HEAD" })).status).toBe(200);
  });
});

describe("GET /about", () => {
  it("answers 200 with the app name", async () => {
    const app = await makeApp();
    const res = await app.request("/about");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(APP_NAME);
  });

  it("has the four sections, and takes the 30 seconds from src/config.ts", async () => {
    const app = await makeApp();
    const html = await (await app.request("/about")).text();
    for (const heading of ["What a stamp says", "What it does not say", "What we keep", "Why the name"]) {
      expect(html).toContain(`<h2>${heading}</h2>`);
    }
    expect(html).toContain(`One scanned the other's code within ${CODE_MAX_AGE_SECONDS} seconds.`);
    expect(html).toContain("It does not say a person is honest or who they claim to be. It says they were met.");
    expect(html).toContain("No photo, no audio, no location, no contact list.");
    expect(html).toContain(`${APP_NAME} would not believe until he saw for himself.`);
  });

  it("says what we keep in seven paragraphs, in order, between the headings What we keep and Why the name", async () => {
    const app = await makeApp();
    const html = await (await app.request("/about")).text();
    const keep = html.slice(html.indexOf("<h2>What we keep</h2>"), html.indexOf("<h2>Why the name</h2>"));
    const paragraphs = [
      "A name, up to two links you give us, who came in at which event's door, and who confirmed whom there, with the times. For a host, the events they open: a title and a city.",
      "The sentence you write about a meeting, if you write one, and the note made from it. To draft that note, the sentence goes to a model at another company, with the two names, the event, the city and the date.",
      "Each time a friend link is opened or its button is pressed, with the time. Not by whom.",
      "A flag on an account, when a host puts it under review after the detector marked it.",
      "From the iPhone app: the random token a phone sends so the other phone can find it by radio, and how far apart the two phones measured each other.",
      "No photo, no audio, no location, no contact list. The key in your browser is kept only as a hash.",
      "Our host, Cloudflare, keeps logs of requests for a short time, as any web host does.",
    ];
    expect(keep.match(/<p[\s>]/gi)).toHaveLength(7);
    expect(keep.match(/<p>[^<]*<\/p>/g)).toEqual(paragraphs.map((p) => `<p>${p}</p>`));
  });

  it("says a distance can be false and an account lives in its linked browsers", async () => {
    const app = await makeApp();
    const html = await (await app.request("/about")).text();
    const notSay = html.slice(html.indexOf("<h2>What it does not say</h2>"), html.indexOf("<h2>What we keep</h2>"));
    expect(notSay).toContain("A distance next to a stamp is what the two phones reported. A changed app could report a false one.");
    expect(notSay).toContain("A stamp never depends on it.");
    expect(notSay).toContain("An account lives in the browsers it was linked on. Clear them all and the account is gone.");
    expect(html).not.toContain("An account is one browser");
  });

  it("never says proof (the other forbidden words are checked for both pages below)", async () => {
    const app = await makeApp();
    const text = (await (await app.request("/about")).text()).replace(/<[^>]+>/g, " ");
    expect(text).not.toMatch(/\bproof\b/i);
  });
});

describe("the words of the two pages", () => {
  it("never make a claim the product does not make, and use no long dash", async () => {
    const app = await makeApp();
    for (const path of ["/", "/about"]) {
      const html = await (await app.request(path)).text();
      const text = html.replace(/<[^>]+>/g, " ");
      expect(text, path).not.toMatch(/\b(verified|certified|trusted|human|real person)\b/i);
      expect(text, path).not.toMatch(/[—–]/);
    }
  });
});

describe("the frame of every page", () => {
  it("shows the navigation only to a signed-in person", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson({ name: "Ana" });
    const signedIn = await (await app.request("/", { as: cookie })).text();
    const stranger = await (await app.request("/")).text();
    const unknown = await (await app.request("/", { as: newSecret() })).text();
    expect(signedIn).toContain('<a href="/me/links">My links</a>');
    expect(stranger).not.toContain('href="/me/links"');
    expect(unknown).not.toContain('href="/me/links"');
  });

  it("has no inline style and no inline script on any page of the foundation", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson();
    for (const [path, as] of [["/", undefined], ["/about", undefined], ["/", cookie], ["/nothing/here", undefined]] as const) {
      const html = await (await app.request(path, { as })).text();
      expect(inlineCode(html), path).toEqual([]);
      expect(html, path).toMatch(/<link rel="stylesheet" href="\/app\.css[^"]*">/);
      expect(html, path).toMatch(/<script src="\/app\.js[^"]*" defer><\/script>/);
    }
  });

  it("the check for inline code can fail", () => {
    expect(inlineCode('<p style="color:red">x</p>')).toEqual(["style attribute"]);
    expect(inlineCode("<style>p{}</style>")).toEqual(["<style>"]);
    expect(inlineCode("<script>alert(1)</script>")).toHaveLength(1);
    expect(inlineCode('<button onclick="x()">x</button>')).toEqual(["event attribute"]);
    expect(inlineCode('<script src="https://other.example/x.js"></script>')).toHaveLength(1);
  });
});

describe("refusals", () => {
  it("an unknown path answers 404 with a whole page", async () => {
    const app = await makeApp();
    const res = await app.request("/nothing/here");
    expect(res.status).toBe(404);
    const html = await res.text();
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain(APP_NAME);
    expect(html).toContain("This page does not exist.");
  });

  it("a POST with a foreign Origin answers 403", async () => {
    const app = await makeApp();
    const res = await app.request("/host", { form: { name: "Ana" }, headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("sent from another site");
  });

  it("a POST with a foreign Origin changes nothing, even with a good session", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson({ name: "Ana" });
    const before = await app.db.all("SELECT id, name FROM people");
    const res = await app.request("/me", { as: cookie, form: { name: "Mallory" }, headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(await app.db.all("SELECT id, name FROM people")).toEqual(before);
  });

  it("a POST with no Origin and no Sec-Fetch-Site answers 403", async () => {
    const app = await makeApp();
    const res = await app.request("/host", { method: "POST" });
    expect(res.status).toBe(403);
  });

  it('a POST with "Origin: null" answers 403', async () => {
    const app = await makeApp();
    const res = await app.request("/host", { form: { name: "Ana" }, headers: { origin: "null" } });
    expect(res.status).toBe(403);
  });

  it("a POST from our own pages passes the gate", async () => {
    const app = await makeApp();
    const res = await app.request("/host", { form: { name: "Ana" } });
    expect(await res.text()).not.toContain("sent from another site");
  });

  it("a GET with a foreign Origin is served: only a request that changes state is checked", async () => {
    const app = await makeApp();
    const res = await app.request("/about", { headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(200);
  });

  it("a failure inside the app answers 500 with a plain page and no detail", async () => {
    const app = await makeApp();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    app.db.first = () => {
      throw new Error("secret detail of the failure");
    };
    const res = await app.request("/", { as: newSecret() });
    expect(res.status).toBe(500);
    const html = await res.text();
    expect(html).toContain("Something broke on our side. Try again.");
    expect(html).not.toContain("secret detail");
    expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
    expect(logged).toHaveBeenCalledTimes(1);
  });
});

describe("the headers of every response", () => {
  it("every response carries the Content-Security-Policy header", async () => {
    const app = await makeApp();
    const responses = [
      await app.request("/"),
      await app.request("/about"),
      await app.request("/app.css"),
      await app.request("/app.js"),
      await app.request("/nothing/here"),
      await app.request("/host", { form: {}, headers: { origin: "https://evil.example" } }),
    ];
    expect(responses.map((res) => res.status)).toEqual([200, 200, 200, 200, 404, 403]);
    for (const res of responses) {
      expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
      expect(res.headers.get("referrer-policy")).toBe("same-origin");
    }
  });

  it("the policy allows our own files and nothing written into a page", () => {
    expect(CONTENT_SECURITY_POLICY).toBe(
      "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    expect(CONTENT_SECURITY_POLICY).not.toContain("unsafe");
  });

  it("a page is never cached", async () => {
    const app = await makeApp();
    expect((await app.request("/")).headers.get("cache-control")).toBe("no-store");
    expect((await app.request("/nothing/here")).headers.get("cache-control")).toBe("no-store");
  });
});

describe("the two assets", () => {
  it("/app.css is served as a stylesheet", async () => {
    const app = await makeApp();
    const res = await app.request("/app.css");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/css; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(await res.text()).toBe(APP_CSS);
  });

  it("/app.js is served as a script", async () => {
    const app = await makeApp();
    const res = await app.request("/app.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(await res.text()).toBe(APP_JS);
  });

  it("the address a page links to, with its version, is served too", async () => {
    const app = await makeApp();
    const html = await (await app.request("/")).text();
    const css = html.match(/<link rel="stylesheet" href="([^"]+)">/)?.[1] ?? "";
    const js = html.match(/<script src="([^"]+)" defer>/)?.[1] ?? "";
    expect(css).toMatch(/^\/app\.css\?v=[a-z0-9]+$/);
    expect(js).toMatch(/^\/app\.js\?v=[a-z0-9]+$/);
    expect(await (await app.request(css)).text()).toBe(APP_CSS);
    expect(await (await app.request(js)).text()).toBe(APP_JS);
  });
});
