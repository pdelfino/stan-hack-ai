// The preview of a link: what a page tells a messaging app that shows its link (the name, the text of the tab,
// one sentence and the picture). Only the pages a stranger opens from a shared link have it.
import { describe, expect, it } from "vitest";
import { APP_NAME, CLAIM } from "../../src/brand";
import { matchRoute } from "../../src/routes";
import * as assetRoutes from "../../src/routes/assets";
import { h } from "../../src/ui/html";
import { layout } from "../../src/ui/layout";
import { OG_PICTURE_HEIGHT, OG_PICTURE_PATH, OG_PICTURE_WIDTH } from "../../src/ui/logo";
import { makeApp, TEST_ORIGIN } from "../helpers/app";
import { ANA, headOf, page, sharedLink, tabTitleOf, unescaped } from "./logo-util";

/**
 * What a page tells a messaging app that shows its link: every og: and twitter: tag of the head, by its name,
 * with its value as a browser reads it. Each may be there once, og: by "property" and twitter: by "name".
 */
function previewOf(html: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const tag of headOf(html).matchAll(/<meta (property|name)="((?:og|twitter):[^"]*)" content="([^"]*)">/g)) {
    const attribute = tag[1] as string;
    const key = tag[2] as string;
    expect(attribute, key).toBe(key.startsWith("og:") ? "property" : "name");
    expect(Object.keys(found), `${key} is there twice`).not.toContain(key);
    found[key] = unescaped(tag[3] as string);
  }
  return found;
}

/** The eight tags of a preview, for a page with this text in its tab, on a site at this address. */
function previewFor(tabTitle: string, origin: string): Record<string, string> {
  return {
    "og:site_name": APP_NAME,
    "og:type": "website",
    "og:title": tabTitle,
    "og:description": `${APP_NAME} says one thing about a person: ${CLAIM}.`,
    "og:image": `${origin}/og.png`,
    "og:image:width": "1200",
    "og:image:height": "630",
    "twitter:card": "summary_large_image",
  };
}

/** Nothing of a preview is in the page: no tag a messaging app would read, in any spelling, and no word of the picture. */
function expectNoPreview(html: string, what: string): void {
  expect(html, what).not.toMatch(/<meta\b[^>]*\b(?:og|twitter):/i);
  expect(html, what).not.toContain(OG_PICTURE_PATH);
  expect(previewOf(html), what).toEqual({});
}

describe("the preview of a link, in layout", () => {
  it("with the site's address, has the eight tags a messaging app reads", () => {
    const html = layout({ title: "Check in", body: h``, origin: TEST_ORIGIN }).value;
    expect(previewOf(html)).toEqual(previewFor(`Check in · ${APP_NAME}`, TEST_ORIGIN));
    expect(Object.keys(previewOf(html))).toHaveLength(8);
    expect(headOf(html).match(/<meta property="og:/g)).toHaveLength(7);
    expect(headOf(html).match(/<meta name="twitter:/g)).toHaveLength(1);
    expect(html.match(/og:|twitter:/g)).toHaveLength(8);
    expect([String(OG_PICTURE_WIDTH), String(OG_PICTURE_HEIGHT)]).toEqual([previewOf(html)["og:image:width"], previewOf(html)["og:image:height"]]);
  });

  it("names the picture by its whole address, at /og.png of the site", () => {
    for (const origin of [TEST_ORIGIN, "http://localhost:8787", "HTTPS://Thomas.Example.dev"]) {
      const image = previewOf(layout({ title: "x", body: h``, origin }).value)["og:image"] ?? "";
      expect(image).toBe(`${origin}/og.png`);
      expect(image).toMatch(/^https?:\/\//i);
      expect(new URL(image).pathname).toBe(OG_PICTURE_PATH);
      expect(matchRoute("GET", new URL(image).pathname)?.handler).toBe(assetRoutes.ogPicture);
    }
  });

  it("says in its title exactly the text of the tab", () => {
    for (const title of ["Check in", "Ana Souza and Bo Chen", `Zoé "the baker" O'Neil <3 & co`, "  spaced  ", ""]) {
      const html = layout({ title, body: h``, origin: TEST_ORIGIN }).value;
      expect(tabTitleOf(html)).toBe(`${title} · ${APP_NAME}`);
      expect(previewOf(html)["og:title"]).toBe(tabTitleOf(html));
    }
  });

  it("says in its one line the sentence of the footer, made of the names in src/brand.ts", () => {
    const html = layout({ title: "x", body: h``, origin: TEST_ORIGIN }).value;
    const line = previewOf(html)["og:description"] ?? "";
    expect(line).toBe(`${APP_NAME} says one thing about a person: ${CLAIM}.`);
    expect(html.slice(html.indexOf("<footer"))).toContain(`<p>${line} <a href="/about">`);
  });

  it("keeps the footer as it was: the one sentence and the link to /about", () => {
    for (const origin of [undefined, TEST_ORIGIN]) {
      expect(layout({ title: "x", body: h``, origin }).value).toContain(
        `<footer class="foot"><div class="foot-in"><p>${APP_NAME} says one thing about a person: ${CLAIM}. <a href="/about">What that says, and what it does not</a> · <a href="https://github.com/pdelfino/stan-hack-ai">Source code</a></p></div></footer>`,
      );
    }
  });

  it("without the site's address, has none of them", () => {
    for (const html of [
      layout({ title: "Check in", body: h`` }).value,
      layout({ title: "Check in", body: h``, origin: undefined }).value,
      layout({ title: "Check in", body: h``, me: ANA, wide: true }).value,
    ]) {
      expectNoPreview(html, "no origin");
    }
  });

  it("has none of them for an address that is not http or https: a picture needs a whole address", () => {
    for (const origin of ["", "/", "thomas.test", "//thomas.test", "ftp://thomas.test", "javascript:alert(1)", "data:text/html,x", " https://thomas.test", "https:/thomas.test"]) {
      expectNoPreview(layout({ title: "Check in", body: h``, origin }).value, JSON.stringify(origin));
    }
  });

  it("drops the slashes at the end of the site's address: the picture is at /og.png, never at //og.png", () => {
    const plain = layout({ title: "Check in", body: h``, origin: TEST_ORIGIN }).value;
    expect(previewOf(plain)["og:image"]).toBe(`${TEST_ORIGIN}/og.png`);
    for (const origin of [`${TEST_ORIGIN}/`, `${TEST_ORIGIN}//`, `${TEST_ORIGIN}////`]) {
      const html = layout({ title: "Check in", body: h``, origin }).value;
      expect(previewOf(html)["og:image"], origin).toBe(`${TEST_ORIGIN}/og.png`);
      expect(html, origin).not.toContain("//og.png");
      // The same page as for the address without a slash at its end.
      expect(html, origin).toBe(plain);
    }
    // Slashes inside an address are not at its end, and stay.
    expect(previewOf(layout({ title: "x", body: h``, origin: "http://localhost:8787/" }).value)["og:image"]).toBe("http://localhost:8787/og.png");
    // What is left of "https://" without its slashes is no address: no preview, not a picture at "https:/og.png".
    for (const origin of ["https://", "http://", "https:///", "HTTPS:////"]) {
      expectNoPreview(layout({ title: "Check in", body: h``, origin }).value, JSON.stringify(origin));
    }
  });

  it("changes nothing else in the page", () => {
    const withIt = layout({ title: "Check in", body: h`<p>body</p>`, me: ANA, origin: TEST_ORIGIN }).value;
    const without = layout({ title: "Check in", body: h`<p>body</p>`, me: ANA }).value;
    expect(withIt).not.toBe(without);
    expect(withIt.replace(/<meta (?:property|name)="(?:og|twitter):[^"]*" content="[^"]*">\n/g, "")).toBe(without);
  });

  it("keeps a title with a double quote or < in it inside its attribute", () => {
    const plain = layout({ title: "Check in", body: h``, origin: TEST_ORIGIN }).value;
    for (const title of [
      `Ana "the <b>baker</b>" & co`,
      `"><script>alert(1)</script><meta property="og:image" content="https://evil.example/x.png`,
      `x" onload="alert(1)`,
      `'><img src=x onerror=alert(1)>`,
      "</title><script>alert(1)</script>",
    ]) {
      const html = layout({ title, body: h``, origin: TEST_ORIGIN }).value;
      // Not one tag more than a plain title gives, and the eight tags hold what they should.
      expect(html.match(/</g), title).toHaveLength(plain.match(/</g)?.length ?? 0);
      expect(html.match(/>/g), title).toHaveLength(plain.match(/>/g)?.length ?? 0);
      expect(previewOf(html), title).toEqual(previewFor(`${title} · ${APP_NAME}`, TEST_ORIGIN));
      expect(html, title).not.toContain("<script>alert(1)");
      expect(html, title).not.toMatch(/<b>|<img/);
      expect(headOf(html).match(/<meta /g), title).toHaveLength(headOf(plain).match(/<meta /g)?.length ?? 0);
    }
    const quoted = layout({ title: `Ana "the <b>baker</b>"`, body: h``, origin: TEST_ORIGIN }).value;
    expect(quoted).toContain(`<meta property="og:title" content="Ana &quot;the &lt;b&gt;baker&lt;/b&gt;&quot; · ${APP_NAME}">`);
  });

  it("keeps the site's address inside its attribute too", () => {
    const origin = `https://thomas.test"><script>alert(1)</script>`;
    const html = layout({ title: "x", body: h``, origin }).value;
    expect(html).not.toContain("<script>alert(1)");
    expect(previewOf(html)["og:image"]).toBe(`${origin}/og.png`);
  });
});

describe("the preview of a link, on the pages a stranger opens from a shared link", () => {
  it("/, /about and /lab have it, with the picture at the site's own address", async () => {
    const app = await makeApp();
    for (const path of ["/", "/about", "/lab"]) {
      const { status, html } = await page(app, path);
      expect(status, path).toBe(200);
      expect(previewOf(html)["og:image"], path).toBe(`${TEST_ORIGIN}/og.png`);
      expect(previewOf(html), path).toEqual(previewFor(tabTitleOf(html), TEST_ORIGIN));
    }
  });

  it("the picture a page names is served by this app", async () => {
    const app = await makeApp();
    const image = previewOf((await page(app, "/")).html)["og:image"] ?? "";
    expect(image.startsWith(`${TEST_ORIGIN}/`)).toBe(true);
    const res = await app.request(image.slice(TEST_ORIGIN.length));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
  });

  it("is the same for a signed-in person as for a stranger", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson({ name: "Ana" });
    const stranger = previewOf((await page(app, "/")).html);
    expect(Object.keys(stranger)).toHaveLength(8);
    expect(previewOf((await page(app, "/", cookie)).html)).toEqual(stranger);
  });

  it("/r/:slug and /p/:slug have it", async () => {
    const { app, bo, slug } = await sharedLink();
    for (const path of [`/r/${slug}`, `/p/${bo.person.slug}`]) {
      const { status, html } = await page(app, path);
      expect(status, path).toBe(200);
      expect(previewOf(html)["og:image"], path).toBe(`${TEST_ORIGIN}/og.png`);
      expect(previewOf(html), path).toEqual(previewFor(tabTitleOf(html), TEST_ORIGIN));
    }
  });

  it("on /r/:slug and /p/:slug says what the tab says and nothing more", async () => {
    const { app, ana, bo, host, note, slug } = await sharedLink();
    const home = previewOf((await page(app, "/")).html);
    const link = (await page(app, `/r/${slug}`)).html;
    const person = (await page(app, `/p/${bo.person.slug}`)).html;

    expect(tabTitleOf(link)).toBe(`${ana.person.name} and ${bo.person.name} · ${APP_NAME}`);
    expect(tabTitleOf(person)).toBe(`${bo.person.name} · ${APP_NAME}`);
    for (const html of [link, person]) {
      const preview = previewOf(html);
      expect(preview["og:title"]).toBe(tabTitleOf(html));
      // Everything but the title is the same on every page of the app: nothing about this meeting or this person.
      expect({ ...preview, "og:title": "" }).toEqual({ ...home, "og:title": "" });
    }

    // The supporter's sentence, the event and the city are for the page, not for the preview.
    expect(link).toContain(note);
    for (const kept of [note, "Bread Night", "Toronto"]) expect(headOf(link), kept).not.toContain(kept);
    // A stranger never sees who met whom: the head of a person's page names nobody else.
    for (const other of [ana.person.name, host.person.name, "Bread Night"]) expect(headOf(person), other).not.toContain(other);
  });

  it("keeps a name with a double quote or < in it inside its attribute", async () => {
    const evil = `"><script>alert(1)</script>`;
    const { app, bo, slug } = await sharedLink({ ana: `Ana "A" <b>`, bo: evil });
    const plain = (await page(app, "/")).html;
    for (const path of [`/r/${slug}`, `/p/${bo.person.slug}`]) {
      const { status, html } = await page(app, path);
      expect(status, path).toBe(200);
      expect(html, path).not.toContain("<script>alert(1)");
      expect(html, path).not.toContain("<b>");
      expect(tabTitleOf(html), path).toContain(evil);
      expect(previewOf(html), path).toEqual(previewFor(tabTitleOf(html), TEST_ORIGIN));
      expect(headOf(html).match(/</g), path).toHaveLength(headOf(plain).match(/</g)?.length ?? 0);
    }
  });

  it("is not on a page behind a session, such as /me, nor on any other page of a signed-in person", async () => {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Hana Host", root: true });
    const event = await app.addEvent(host.person.id);
    for (const path of ["/me", "/me/links", "/me/site", "/me/device", "/host", `/e/${event.id}`, `/e/${event.id}/host`, `/e/${event.id}/code`]) {
      const { status, html } = await page(app, path, host.cookie);
      expect(status, path).toBe(200);
      expectNoPreview(html, path);
    }
  });

  it("is not on those pages without a session, nor on a refusal", async () => {
    const { app, slug } = await sharedLink();
    for (const [path, expected] of [
      ["/me", 200],
      ["/host", 200],
      ["/me/site", 200],
      ["/me/device", 200],
      ["/me/links", 403],
      ["/nothing/here", 404],
      ["/r/nothingnothing", 404],
      ["/p/nobody-abcd", 404],
      [`/r/${slug}/nothing`, 404],
    ] as const) {
      const { status, html } = await page(app, path);
      expect(status, path).toBe(expected);
      expectNoPreview(html, path);
    }
  });
});
