// The logo on a page: the mark in the header of every page, in ink; the icon of the tab and the picture for a
// phone's bookmark in the head; and what the logo does not bring, a web app to install.
import { describe, expect, it } from "vitest";
import { APP_NAME } from "../../src/brand";
import { routes } from "../../src/routes";
import { APP_CSS } from "../../src/ui/assets";
import { h } from "../../src/ui/html";
import { layout } from "../../src/ui/layout";
import { APPLE_TOUCH_ICON_PATH, brandMark, STAMP, TAB_ICON } from "../../src/ui/logo";
import { makeApp, TEST_ORIGIN } from "../helpers/app";
import { ANA, headOf, page, sharedLink } from "./logo-util";

/** The header of a page, from "<header" to "</header>". A page has one. */
function headerOf(html: string): string {
  const found = html.match(/<header[\s\S]*?<\/header>/g) ?? [];
  expect(found).toHaveLength(1);
  return found[0] as string;
}

/** The link to the start in the header: its opening tag, and what it holds. */
function brandLinkOf(html: string): { tag: string; inner: string } {
  const found = [...headerOf(html).matchAll(/(<a\b[^>]*\bclass="brand"[^>]*>)([\s\S]*?)<\/a>/g)];
  expect(found).toHaveLength(1);
  return { tag: found[0]?.[1] ?? "", inner: found[0]?.[2] ?? "" };
}

/**
 * The name assistive technology reads for a link: its text, without anything inside an element hidden from it
 * (aria-hidden="true").
 */
function accessibleName(inner: string): string {
  return inner.replace(/<([a-z]+)\b[^>]*\saria-hidden="true"[^>]*>[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, "");
}

/** A rule of the stylesheet that gives a colour: color, fill or stroke. */
const SETS_A_COLOUR = /(?:^|[\s;{])(?:color|fill|stroke)\s*:/;

/** Every rule of the stylesheet whose selector names this class, as "selector { declarations }". */
function rulesFor(className: string): string[] {
  const named = new RegExp(`\\.${className}(?![\\w-])`);
  return [...APP_CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((rule) => named.test(rule[1] as string))
    .map((rule) => `${(rule[1] as string).trim()} { ${(rule[2] as string).trim()} }`);
}

/** A stranger's two pages, a signed-in person's page, the host's wide screen and a refusal. */
async function pages(): Promise<Array<{ what: string; html: string }>> {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const event = await app.addEvent(host.person.id);
  const get = async (what: string, path: string, status: number, as?: string) => {
    const got = await page(app, path, as);
    expect(got.status, what).toBe(status);
    return { what, html: got.html };
  };
  const all = [
    await get("/ for a stranger", "/", 200),
    await get("/about for a stranger", "/about", 200),
    await get("/me, signed in", "/me", 200, host.cookie),
    await get("the host's wide screen", `/e/${event.id}/host`, 200, host.cookie),
    await get("a page that does not exist", "/nothing/here", 404),
  ];
  expect(all[2]?.html).toContain('<a href="/me/links">My links</a>');
  expect(all[3]?.html).toContain('<body class="wide">');
  return all;
}

describe("the header of a page", () => {
  it("holds the mark once, inside the link to the start, in front of the name", async () => {
    for (const { what, html } of await pages()) {
      const header = headerOf(html);
      expect(header, what).toContain(`<a class="brand" href="/">${brandMark()}${APP_NAME}</a>`);
      expect(header.match(/<svg\b/g), what).toHaveLength(1);
      const link = brandLinkOf(html);
      expect(link.tag, what).toBe('<a class="brand" href="/">');
      expect(link.inner.match(/<svg class="brand-mark"/g), what).toHaveLength(1);
      expect(link.inner.startsWith('<svg class="brand-mark" '), what).toBe(true);
      expect(html.match(/class="brand-mark"/g), what).toHaveLength(1);
    }
  });

  it("hides the mark from assistive technology, so the link is still named by the app name alone", async () => {
    for (const { what, html } of await pages()) {
      const link = brandLinkOf(html);
      expect(link.inner, what).toMatch(/^<svg [^>]*aria-hidden="true"[^>]*>/);
      expect(accessibleName(link.inner), what).toBe(APP_NAME);
      expect(link.tag, what).not.toMatch(/aria-label|title=/);
      expect(link.inner, what).not.toMatch(/<title|<desc|aria-label|role=/);
    }
  });

  it("the reading of a link's name can fail", () => {
    expect(accessibleName(`<svg aria-hidden="true"><title>Logo</title></svg>${APP_NAME}`)).toBe(APP_NAME);
    expect(accessibleName(`<svg><title>Logo</title></svg>${APP_NAME}`)).toBe(`Logo${APP_NAME}`);
    expect(accessibleName(`<svg aria-hidden="true"></svg> ${APP_NAME}`)).not.toBe(APP_NAME);
  });

  it("draws the mark in the colour of the text, and the stamp red is nowhere in the header", async () => {
    for (const { what, html } of await pages()) {
      const from = html.indexOf("<header");
      const to = html.indexOf("</header>");
      expect(from, what).toBeGreaterThan(0);
      expect(to, what).toBeGreaterThan(from);
      const header = html.slice(from, to);
      expect(header.toLowerCase(), what).not.toContain(STAMP);
      expect(header, what).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(header.match(/stroke="currentColor"/g), what).toHaveLength(2);
      expect(header.match(/fill="currentColor"/g), what).toHaveLength(1);
      expect(header, what).not.toMatch(/\sstyle\s*=/i);
    }
  });
});

describe("the stylesheet of the header", () => {
  it("puts the mark and the name on one line, centred, with the navigation", () => {
    expect(APP_CSS).toContain(
      "\n.top-in { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding-top: 1rem; padding-bottom: 1rem; }\n",
    );
    expect(APP_CSS).toContain(
      "\n.brand { display: inline-flex; align-items: center; gap: 0.5rem; font-family: var(--serif); font-size: 1.375rem; font-weight: 700; text-decoration: none; }\n",
    );
    expect(rulesFor("top-in").join("\n")).not.toContain("baseline");
  });

  it("gives the mark a size of its own that the name cannot squeeze", () => {
    expect(rulesFor("brand-mark")).toEqual([".brand-mark { width: 1.625rem; height: 1.625rem; flex: none; }"]);
  });

  it("gives the mark no colour: it takes the ink of the text, and the red stays with the badge", () => {
    const header = [...rulesFor("top"), ...rulesFor("top-in"), ...rulesFor("brand"), ...rulesFor("brand-mark")];
    expect(header.length).toBeGreaterThanOrEqual(5);
    for (const rule of header) {
      expect(rule).not.toMatch(/--stamp|#c0341d/i);
      expect(rule).not.toMatch(SETS_A_COLOUR);
    }
    // The colour the mark takes: the page is written in ink, and a link keeps the colour around it.
    expect(APP_CSS).toMatch(/\nbody \{[^}]*\n {2}color: var\(--ink\);/);
    expect(APP_CSS).toMatch(/\na \{ color: inherit;/);
  });

  it("the check for a colour can fail", () => {
    for (const rule of [".brand-mark { color: var(--ink); }", ".brand-mark { width: 1rem; fill: red; }", ".brand-mark {stroke:red}"]) {
      expect(rule).toMatch(SETS_A_COLOUR);
    }
    expect(".brand { text-decoration: none; }").not.toMatch(SETS_A_COLOUR);
    expect(rulesFor("btn-danger").join("\n")).toMatch(SETS_A_COLOUR);
  });
});

describe("the head of a page", () => {
  it("names the icon of the tab and the picture for a phone's bookmark, once each", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson({ name: "Ana" });
    const drawnByHand = [layout({ title: "x", body: h`` }).value, layout({ title: "x", body: h``, me: ANA, wide: true, origin: TEST_ORIGIN }).value];
    const served = [(await page(app, "/")).html, (await page(app, "/me", cookie)).html, (await page(app, "/nothing/here")).html];
    for (const html of [...drawnByHand, ...served]) {
      const head = headOf(html);
      expect(head).toContain(`<link rel="icon" href="${TAB_ICON}">`);
      expect(head).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
      expect(head.match(/<link rel="icon"/g)).toHaveLength(1);
      expect(head.match(/rel="apple-touch-icon"/g)).toHaveLength(1);
    }
    expect(APPLE_TOUCH_ICON_PATH).toBe("/apple-touch-icon.png");
  });

  it("the address of the bookmark picture in a page is served as a picture", async () => {
    const app = await makeApp();
    const href = headOf((await page(app, "/")).html).match(/<link rel="apple-touch-icon" href="([^"]+)">/)?.[1] ?? "";
    const res = await app.request(href);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
  });
});

describe("what the logo does not bring", () => {
  /** What would make a page a web app to install: a manifest, or a tag that says the page can run as one. */
  const INSTALLABLE = /rel="manifest"|manifest\.json|webmanifest|mobile-web-app-capable/i;

  // Thomas has no app to install. A person at the door only scans a code, and that code opens in the browser.
  it("no page carries a web app manifest or a 'web app capable' tag: a page added to a phone's home screen runs apart from the browser, and a code scanned with the camera opens in the browser, where that person would be a stranger", async () => {
    const { app, host, bo, event, slug } = await sharedLink();
    const served: Array<[path: string, as: string | undefined]> = [
      ["/", undefined],
      ["/about", undefined],
      ["/lab", undefined],
      [`/r/${slug}`, undefined],
      [`/p/${bo.person.slug}`, undefined],
      ["/me", undefined],
      ["/host", undefined],
      ["/nothing/here", undefined],
      ["/", host.cookie],
      ["/me", host.cookie],
      ["/me/links", host.cookie],
      ["/me/device", host.cookie],
      ["/host", host.cookie],
      [`/e/${event.id}`, host.cookie],
      [`/e/${event.id}/host`, host.cookie],
      [`/e/${event.id}/code`, host.cookie],
    ];
    for (const [path, as] of served) {
      const { html } = await page(app, path, as);
      expect(html, path).toMatch(/^<!doctype html>/);
      expect(html, path).not.toMatch(INSTALLABLE);
    }
    for (const html of [layout({ title: "x", body: h`` }).value, layout({ title: "x", body: h``, me: ANA, wide: true, origin: TEST_ORIGIN }).value]) {
      expect(html).not.toMatch(INSTALLABLE);
    }
    // And the app serves no manifest to a browser that asks for one by a usual name.
    expect(routes.map(([, pattern]) => pattern).filter((pattern) => /manifest/i.test(pattern))).toEqual([]);
    for (const path of ["/manifest.json", "/manifest.webmanifest", "/site.webmanifest"]) {
      expect((await app.request(path)).status, path).toBe(404);
    }
  });

  it("the check for a manifest can fail", () => {
    for (const tag of [
      '<link rel="manifest" href="/app.webmanifest">',
      '<meta name="apple-mobile-web-app-capable" content="yes">',
      '<meta name="mobile-web-app-capable" content="yes">',
    ]) {
      expect(tag).toMatch(INSTALLABLE);
    }
  });
});
