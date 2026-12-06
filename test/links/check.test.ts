// POST /me/check-link, written as an attacker would: app.outbound.handler plays every other site.
// Whatever the other site does, the result is a quiet "Not found yet.", no request reaches a host outside
// ALLOWED_LINK_HOSTS, and nothing the other site sent reaches a page.
import { afterEach, describe, expect, it, vi } from "vitest";
import { getPerson } from "../../src/domain/read";
import {
  containsLinkTo,
  fetchableUrl,
  LINK_CHECK_MAX_BYTES,
  LINK_CHECK_MAX_REDIRECTS,
  LINK_CHECK_TIMEOUT_MS,
} from "../../src/domain/links";
import type { Person } from "../../src/types";
import { makeApp, TEST_ORIGIN, type TestApp } from "../helpers/app";

/** Text the other site sends. It must never appear on a page of ours. */
const MARKER = "OTHER-SITE-SAID-THIS";

interface Seen {
  url: string;
  init?: RequestInit;
}

async function setup(publicUrl = "https://stan.store/ana"): Promise<{
  app: TestApp;
  me: Person;
  cookie: string;
  seen: Seen[];
  mine: string;
}> {
  const app = await makeApp();
  const { person, cookie } = await app.addPerson({ name: "Ana", publicUrl });
  const seen: Seen[] = [];
  return { app, me: person, cookie, seen, mine: `${TEST_ORIGIN}/p/${person.slug}` };
}

function html(body: string, status = 200, type = "text/html; charset=utf-8"): Response {
  return new Response(body, { status, headers: { "content-type": type } });
}

function redirectTo(location: string, status = 302): Response {
  return new Response(MARKER, { status, headers: { location, "content-type": "text/html" } });
}

/** Posts the check and returns where it led and the page it led to. */
async function check(app: TestApp, cookie: string): Promise<{ location: string | null; page: string; status: number }> {
  const res = await app.request("/me/check-link", { as: cookie, form: {} });
  const location = res.headers.get("location");
  const page = location ? await (await app.request(location, { as: cookie })).text() : await res.text();
  return { location, page, status: res.status };
}

async function checkedAt(app: TestApp, id: string): Promise<number | null> {
  return (await getPerson(app.db, id))?.link_checked_at ?? null;
}

/** The hosts the app sent a request to. */
function hosts(seen: Seen[]): string[] {
  return seen.map((one) => new URL(one.url).hostname);
}

/** Waits, in real time, until the check has set its deadline on the fake clock. */
async function deadlineSet(): Promise<void> {
  for (let tries = 0; vi.getTimerCount() === 0; tries++) {
    if (tries > 1000) throw new Error("the check never set its deadline");
    await new Promise((resolve) => setImmediate(resolve));
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the link is found", () => {
  it("sets link_checked_at to now and /me/site says Link checked on", async () => {
    const { app, cookie, me, seen, mine } = await setup();
    app.outbound.handler = (url, init) => {
      seen.push({ url, init });
      return html(`<html><body><a href="${mine}">My page on Thomas</a></body></html>`);
    };
    const { location, page } = await check(app, cookie);
    expect(location).toBe("/me/site");
    expect(await checkedAt(app, me.id)).toBe(app.clock.now);
    expect(page).toContain("Link checked on");
    expect(seen.map((one) => one.url)).toEqual(["https://stan.store/ana"]);
  });

  it("finds it written with \\/ inside a script, and percent-encoded inside another address", async () => {
    const { app, cookie, me, mine } = await setup();
    const escaped = mine.replace(/\//g, "\\/");
    app.outbound.handler = () => html(`<script>window.__DATA__={"link":"${escaped}"}</script>`);
    await check(app, cookie);
    expect(await checkedAt(app, me.id)).toBe(app.clock.now);

    await app.db.run("UPDATE people SET link_checked_at = NULL WHERE id = ?", me.id);
    app.outbound.handler = () => html(`<a href="https://l.example/out?u=${encodeURIComponent(mine)}">x</a>`);
    await check(app, cookie);
    expect(await checkedAt(app, me.id)).toBe(app.clock.now);
  });

  it("does not take a longer slug for mine", async () => {
    const { app, cookie, me, mine } = await setup();
    app.outbound.handler = () => html(`<a href="${mine}x">someone else</a>`);
    await check(app, cookie);
    expect(await checkedAt(app, me.id)).toBeNull();
  });

  it("follows a redirect to an allowed host, and a relative one on the same host", async () => {
    const { app, cookie, me, seen, mine } = await setup();
    app.outbound.handler = (url) => {
      seen.push({ url });
      if (url === "https://stan.store/ana") return redirectTo("https://www.stan.store/ana");
      if (url === "https://www.stan.store/ana") return redirectTo("/ana/", 301);
      return html(`<a href="${mine}">me</a>`);
    };
    await check(app, cookie);
    expect(seen.map((one) => one.url)).toEqual([
      "https://stan.store/ana",
      "https://www.stan.store/ana",
      "https://www.stan.store/ana/",
    ]);
    expect(await checkedAt(app, me.id)).toBe(app.clock.now);
  });

  it("sends no cookie, no Origin and no Referer, and does not let fetch follow redirects on its own", async () => {
    const { app, cookie, seen, mine } = await setup();
    app.outbound.handler = (url, init) => {
      seen.push({ url, init });
      return html(`<a href="${mine}">me</a>`);
    };
    await check(app, cookie);
    expect(seen).toHaveLength(1);
    const init = seen[0].init ?? {};
    const headers = new Headers(init.headers);
    expect(headers.get("cookie")).toBeNull();
    expect(headers.get("origin")).toBeNull();
    expect(headers.get("referer")).toBeNull();
    expect(JSON.stringify([...headers])).not.toContain(cookie);
    expect(init.redirect).toBe("manual");
  });
});

describe("the link is not found: the quiet Not found yet", () => {
  it("clears link_checked_at and the page says Not found yet and why", async () => {
    const { app, cookie, me } = await setup();
    await app.db.run("UPDATE people SET link_checked_at = ? WHERE id = ?", app.clock.now - 100, me.id);
    app.outbound.handler = () => html(`<p>${MARKER}</p>`);
    const { location, page } = await check(app, cookie);
    expect(location).toBe("/me/site?checked=no");
    expect(await checkedAt(app, me.id)).toBeNull();
    expect(page).toContain("Not found yet.");
    expect(page).toContain("Some sites only show a page to people who are signed in.");
    expect(page).not.toContain("Link checked on");
    expect(page).not.toContain(MARKER);
  });

  const outside: Array<[string, string]> = [
    ["another host", "https://evil.example/ana"],
    ["a host that starts like an allowed one", "https://stan.store.evil.example/ana"],
    ["an allowed name in the path", "https://evil.example/stan.store"],
    ["an allowed name as the user", "https://stan.store@evil.example/ana"],
    ["a host with a trailing dot", "https://stan.store./ana"],
    ["a look-alike in upper case", "https://STAN.STORE.EVIL.EXAMPLE/ana"],
    ["a port", "https://stan.store:8443/ana"],
    ["an IP address", "https://127.0.0.1/ana"],
    ["an IPv6 address", "https://[::1]/ana"],
    ["localhost", "https://localhost/ana"],
    ["http", "http://stan.store/ana"],
    ["a scheme-relative address to another host", "//evil.example/ana"],
    ["a backslash", "/\\evil.example/ana"],
    ["a look-alike letter (Cyrillic a)", "https://stаn.store/ana"],
    ["javascript", "javascript:alert(1)"],
    ["no Location at all", ""],
  ];

  for (const [what, location] of outside) {
    it(`does not follow a redirect to ${what}`, async () => {
      const { app, cookie, me, seen, mine } = await setup();
      app.outbound.handler = (url) => {
        seen.push({ url });
        if (url === "https://stan.store/ana") return redirectTo(location);
        // Whatever is asked after the redirect would be found. It must never be asked.
        return html(`<a href="${mine}">${MARKER}</a>`);
      };
      const { page } = await check(app, cookie);
      expect(seen.map((one) => one.url)).toEqual(["https://stan.store/ana"]);
      expect(hosts(seen).every((host) => host === "stan.store")).toBe(true);
      expect(await checkedAt(app, me.id)).toBeNull();
      expect(page).toContain("Not found yet.");
      expect(page).not.toContain(MARKER);
      expect(page).not.toContain("evil.example");
    });
  }

  const storedOutside = [
    "http://stan.store/ana",
    "https://evil.example/ana",
    "https://stan.store:8443/ana",
    "https://stan.store./ana",
    "https://localhost/ana",
  ];
  for (const stored of storedOutside) {
    it(`never fetches a stored link outside the rules (${stored})`, async () => {
      // A link written into the table some other way than cleanLink still is not fetched.
      const { app, cookie, me, seen } = await setup(stored);
      app.outbound.handler = (url) => {
        seen.push({ url });
        return html("");
      };
      const { page } = await check(app, cookie);
      expect(seen).toEqual([]);
      expect(await checkedAt(app, me.id)).toBeNull();
      expect(page).toContain("Not found yet.");
    });
  }

  it(`follows at most ${LINK_CHECK_MAX_REDIRECTS} redirects`, async () => {
    const { app, cookie, me, seen, mine } = await setup();
    app.outbound.handler = (url) => {
      seen.push({ url });
      const step = Number(new URL(url).searchParams.get("n") ?? "0");
      if (step < LINK_CHECK_MAX_REDIRECTS + 1) return redirectTo(`https://stan.store/ana?n=${step + 1}`);
      return html(`<a href="${mine}">me</a>`);
    };
    const { page } = await check(app, cookie);
    expect(seen).toHaveLength(LINK_CHECK_MAX_REDIRECTS + 1);
    expect(await checkedAt(app, me.id)).toBeNull();
    expect(page).toContain("Not found yet.");
  });

  it("follows exactly the limit and finds the link at its end", async () => {
    const { app, cookie, me, seen, mine } = await setup();
    app.outbound.handler = (url) => {
      seen.push({ url });
      const step = Number(new URL(url).searchParams.get("n") ?? "0");
      if (step < LINK_CHECK_MAX_REDIRECTS) return redirectTo(`https://stan.store/ana?n=${step + 1}`);
      return html(`<a href="${mine}">me</a>`);
    };
    await check(app, cookie);
    expect(seen).toHaveLength(LINK_CHECK_MAX_REDIRECTS + 1);
    expect(await checkedAt(app, me.id)).toBe(app.clock.now);
  });

  it("stops a redirect loop", async () => {
    const { app, cookie, me, seen } = await setup();
    app.outbound.handler = (url) => {
      seen.push({ url });
      return redirectTo(url === "https://stan.store/ana" ? "https://stan.store/b" : "https://stan.store/ana");
    };
    const { page } = await check(app, cookie);
    expect(seen.length).toBeLessThanOrEqual(LINK_CHECK_MAX_REDIRECTS + 1);
    expect(await checkedAt(app, me.id)).toBeNull();
    expect(page).toContain("Not found yet.");
  });

  it("does not find a link placed after the first 512 KB", async () => {
    const { app, cookie, me, mine } = await setup();
    const padding = "a".repeat(LINK_CHECK_MAX_BYTES);
    app.outbound.handler = () => html(`${padding}<a href="${mine}">me</a>`);
    await check(app, cookie);
    expect(await checkedAt(app, me.id)).toBeNull();

    // The same link just inside the limit is found: the limit, not the size of the page, is what hides it.
    const inside = "a".repeat(LINK_CHECK_MAX_BYTES - mine.length - 20);
    app.outbound.handler = () => html(`${inside}<a href="${mine}">`);
    await check(app, cookie);
    expect(await checkedAt(app, me.id)).toBe(app.clock.now);
  });

  it("stops reading a body that never ends", async () => {
    const { app, cookie, me } = await setup();
    let pulls = 0;
    app.outbound.handler = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls += 1;
            controller.enqueue(new TextEncoder().encode("x".repeat(64 * 1024)));
          },
        }),
        { status: 200, headers: { "content-type": "text/html" } },
      );
    const { page } = await check(app, cookie);
    expect(await checkedAt(app, me.id)).toBeNull();
    expect(page).toContain("Not found yet.");
    // 512 KB is 8 chunks of 64 KB; the stream may have one or two more queued, never an endless number.
    expect(pulls).toBeLessThan(12);
  });

  it("gives Not found yet for a site that never answers, after 5 seconds of the clock and no real wait", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { app, cookie, me } = await setup();
    let aborted = false;
    app.outbound.handler = (_url, init) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
      });
      return new Promise<Response>(() => undefined);
    };
    const started = Date.now();
    const pending = app.request("/me/check-link", { as: cookie, form: {} });
    await deadlineSet();
    await vi.advanceTimersByTimeAsync(LINK_CHECK_TIMEOUT_MS - 1);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const res = await pending;
    expect(Date.now() - started).toBeLessThan(2000);
    expect(res.headers.get("location")).toBe("/me/site?checked=no");
    expect(aborted).toBe(true);
    expect(await checkedAt(app, me.id)).toBeNull();
  });

  it("gives Not found yet for a body that starts and then never ends, after the deadline", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { app, cookie, me, mine } = await setup();
    app.outbound.handler = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            // Even my link in the first part does not count: a page that never finishes is not read.
            controller.enqueue(new TextEncoder().encode(`<html><a href="${mine}">me</a>`));
          },
          pull() {
            return new Promise(() => undefined);
          },
        }),
        { status: 200, headers: { "content-type": "text/html" } },
      );
    const pending = app.request("/me/check-link", { as: cookie, form: {} });
    await deadlineSet();
    await vi.advanceTimersByTimeAsync(LINK_CHECK_TIMEOUT_MS);
    const res = await pending;
    expect(res.headers.get("location")).toBe("/me/site?checked=no");
    expect(await checkedAt(app, me.id)).toBeNull();
  });

  const notHtml: Array<[string, () => Response]> = [
    ["JSON", () => new Response("", { status: 200, headers: { "content-type": "application/json" } })],
    ["plain text", () => new Response("", { status: 200, headers: { "content-type": "text/plain" } })],
    ["no content type", () => new Response(new Uint8Array(0), { status: 200 })],
    ["a 404", () => html("", 404)],
    ["a 500", () => html("", 500)],
    ["a 403 behind a sign-in", () => html("", 403)],
  ];
  for (const [what, make] of notHtml) {
    it(`does not read an answer that is ${what}`, async () => {
      const { app, cookie, me, mine } = await setup();
      app.outbound.handler = () => {
        const shape = make();
        // The same answer, with my link in its body: it must still not count.
        return new Response(`<a href="${mine}">${MARKER}</a>`, { status: shape.status, headers: shape.headers });
      };
      const { page } = await check(app, cookie);
      expect(await checkedAt(app, me.id)).toBeNull();
      expect(page).toContain("Not found yet.");
      expect(page).not.toContain(MARKER);
    });
  }

  it("never throws: a fetch that fails gives Not found yet", async () => {
    const { app, cookie, me } = await setup();
    app.outbound.handler = () => {
      throw new TypeError(`network down ${MARKER}`);
    };
    const { status, page } = await check(app, cookie);
    expect(status).toBe(303);
    expect(await checkedAt(app, me.id)).toBeNull();
    expect(page).toContain("Not found yet.");
    expect(page).not.toContain(MARKER);
  });

  it("keeps the state a changed link gave, when the link changed during the check", async () => {
    const { app, cookie, me, mine } = await setup();
    app.outbound.handler = async () => {
      // The person saves another link on /me while the check runs.
      await app.db.run("UPDATE people SET public_url = ?, link_checked_at = NULL WHERE id = ?", "https://github.com/ana", me.id);
      return html(`<a href="${mine}">me</a>`);
    };
    await check(app, cookie);
    expect(await checkedAt(app, me.id)).toBeNull();
  });
});

describe("refusals", () => {
  it("a POST from another site is refused and nothing is fetched", async () => {
    const { app, cookie, seen } = await setup();
    app.outbound.handler = (url) => {
      seen.push({ url });
      return html("");
    };
    const res = await app.request("/me/check-link", { as: cookie, form: {}, headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(seen).toEqual([]);
  });

  it("no account: 403 and nothing is fetched", async () => {
    const { app, seen } = await setup();
    app.outbound.handler = (url) => {
      seen.push({ url });
      return html("");
    };
    const res = await app.request("/me/check-link", { form: {} });
    expect(res.status).toBe(403);
    expect(seen).toEqual([]);
  });

  it("no public link: 400, a sentence, and nothing is fetched", async () => {
    const { app, cookie, seen } = await setup();
    await app.db.run("UPDATE people SET public_url = NULL");
    app.outbound.handler = (url) => {
      seen.push({ url });
      return html("");
    };
    const res = await app.request("/me/check-link", { as: cookie, form: {} });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Add your link on your page first.");
    expect(seen).toEqual([]);
  });
});

describe("fetchableUrl and containsLinkTo", () => {
  it("accepts an allowed host and its subdomains over https, and nothing else", () => {
    expect(fetchableUrl("https://stan.store/ana")?.href).toBe("https://stan.store/ana");
    expect(fetchableUrl("https://www.instagram.com/ana")?.hostname).toBe("www.instagram.com");
    expect(fetchableUrl("https://stan.store:443/ana")?.href).toBe("https://stan.store/ana");
    // Upper case of an allowed host is that host: the parser writes it in lower case before the check.
    expect(fetchableUrl("https://STAN.STORE/ana")?.href).toBe("https://stan.store/ana");
    for (const bad of [
      "https://evilstan.store/",
      "https://stan.store.evil.example/",
      "https://stan.store./",
      "https://stan.store:444/",
      "https://u:p@stan.store/",
      "http://stan.store/",
      "https://0x7f000001/",
      "https://169.254.169.254/",
      "stan.store/ana",
      "https://stan.store/a b",
    ]) {
      expect(fetchableUrl(bad), bad).toBeNull();
    }
  });

  it("matches the address of my page on its own, in any case, and not inside another host", () => {
    expect(containsLinkTo('<a href="https://Thomas.Test/p/ana-k7qm">', TEST_ORIGIN, "ana-k7qm")).toBe(true);
    expect(containsLinkTo("thomas.test/p/ana-k7qm", TEST_ORIGIN, "ana-k7qm")).toBe(true);
    expect(containsLinkTo("https:\\u002F\\u002Fthomas.test\\u002Fp\\u002Fana-k7qm", TEST_ORIGIN, "ana-k7qm")).toBe(true);
    expect(containsLinkTo("https://thomas.test/p/ana-k7qm-2", TEST_ORIGIN, "ana-k7qm")).toBe(false);
    expect(containsLinkTo("https://notthomas.test/p/ana-k7qm", TEST_ORIGIN, "ana-k7qm")).toBe(false);
    expect(containsLinkTo("https://thomas.test/p/bruno-aaaa", TEST_ORIGIN, "ana-k7qm")).toBe(false);
  });
});
