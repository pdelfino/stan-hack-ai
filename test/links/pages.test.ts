// GET /me/site and POST /me/met-link, and where the link for people I met shows.
import { describe, expect, it } from "vitest";
import { ALLOWED_LINK_HOSTS, STAMP_TTL_SECONDS } from "../../src/config";
import { getPerson } from "../../src/domain/read";
import type { SqlValue } from "../../src/types";
import { formatDate } from "../../src/ui/layout";
import { makeApp, TEST_ORIGIN, type TestApp } from "../helpers/app";

/** Counts every statement the app sends to the database from now on, and the largest number of bound values. */
function countQueries(app: TestApp): { count: number; maxParams: number } {
  const seen = { count: 0, maxParams: 0 };
  const db = app.db as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const name of ["all", "first", "run"]) {
    const original = db[name].bind(app.db);
    db[name] = (sql: unknown, ...params: unknown[]) => {
      seen.count += 1;
      seen.maxParams = Math.max(seen.maxParams, params.length);
      return original(sql, ...params);
    };
  }
  const batch = app.db.batch.bind(app.db);
  app.db.batch = (statements) => {
    seen.count += statements.length;
    for (const one of statements) seen.maxParams = Math.max(seen.maxParams, (one.params as SqlValue[]).length);
    return batch(statements);
  };
  return seen;
}

describe("GET /me/site", () => {
  it("with no account, says how to get one and shows no form", async () => {
    const app = await makeApp();
    const res = await app.request("/me/site");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("There is no account in this browser yet.");
    expect(html).not.toContain('action="/me/met-link"');
  });

  it("shows my link, the address of my page here in a copy box, and the Check button", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson({ name: "Ana", publicUrl: "https://stan.store/ana" });
    const html = await (await app.request("/me/site", { as: cookie })).text();
    expect(html).toContain("https://stan.store/ana");
    expect(html).toContain(`<p class="copy">${TEST_ORIGIN}/p/${person.slug}</p>`);
    expect(html).toContain("Put this address on your page, then press Check.");
    expect(html).toContain('action="/me/check-link"');
    expect(html).not.toContain("Link checked on");
    expect(html).not.toContain("Not found yet.");
  });

  it("says Link checked on with the date when link_checked_at is set", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson({ publicUrl: "https://stan.store/ana" });
    await app.db.run("UPDATE people SET link_checked_at = ? WHERE id = ?", app.clock.now, person.id);
    const html = await (await app.request("/me/site?checked=no", { as: cookie })).text();
    expect(html).toContain(`Link checked on ${formatDate(app.clock.now)}`);
    // A stale ?checked=no in the address does not contradict the date.
    expect(html).not.toContain("Not found yet.");
  });

  it("with no public link, says to add one on /me and offers no Check button", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson();
    const html = await (await app.request("/me/site", { as: cookie })).text();
    expect(html).toContain("You have no public link yet.");
    expect(html).toContain('href="/me"');
    expect(html).not.toContain('action="/me/check-link"');
  });

  it("escapes what a person typed", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson({ name: "<script>alert(1)</script>" });
    const html = await (await app.request("/me/site", { as: cookie })).text();
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("runs the same small number of queries whatever the person has", async () => {
    const app = await makeApp();
    const plain = await app.addPerson();
    const full = await app.addPerson({ publicUrl: "https://stan.store/ana" });
    await app.db.run(
      "UPDATE people SET met_link = ?, link_checked_at = ? WHERE id = ?",
      "https://github.com/ana",
      app.clock.now,
      full.person.id,
    );
    // Many stamps and events around the person change nothing for this page.
    const host = await app.addPerson({ root: true });
    for (let i = 0; i < 5; i++) {
      const event = await app.addEvent(host.person.id);
      const other = await app.addPerson();
      await app.addCheckin(event.id, full.person.id);
      await app.addCheckin(event.id, other.person.id);
      await app.addStamp(event.id, full.person.id, other.person.id);
    }
    const counted = countQueries(app);
    await app.request("/me/site", { as: plain.cookie });
    const forPlain = counted.count;
    await app.request("/me/site", { as: full.cookie });
    const forFull = counted.count - forPlain;
    expect(forPlain).toBe(forFull);
    expect(forFull).toBeLessThanOrEqual(12);
  });
});

describe("POST /me/met-link", () => {
  it("sets the link through cleanLink and redirects to /me/site", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson();
    const res = await app.request("/me/met-link", { as: cookie, form: { link: "github.com/ana" } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/me/site");
    expect((await getPerson(app.db, person.id))?.met_link).toBe("https://github.com/ana");
    const html = await (await app.request("/me/site", { as: cookie })).text();
    expect(html).toContain('value="https://github.com/ana"');
    expect(html).toContain("Only people who met you see this link, on your page.");
  });

  it("clears the link with an empty field", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson();
    await app.request("/me/met-link", { as: cookie, form: { link: "https://stan.store/ana/offer" } });
    await app.request("/me/met-link", { as: cookie, form: { link: "  " } });
    expect((await getPerson(app.db, person.id))?.met_link).toBeNull();
  });

  const refused = [
    "https://evil.example/ana",
    "https://stan.store.evil.example/ana",
    "http://stan.store/ana",
    "https://stan.store@evil.example/",
    "https://stan.store:8443/ana",
    "javascript:alert(1)",
  ];
  for (const link of refused) {
    it(`refuses ${link} with 400, keeps what was typed, names the sites and writes nothing`, async () => {
      const app = await makeApp();
      const { person, cookie } = await app.addPerson();
      await app.request("/me/met-link", { as: cookie, form: { link: "https://github.com/ana" } });
      const res = await app.request("/me/met-link", { as: cookie, form: { link } });
      expect(res.status).toBe(400);
      const html = await res.text();
      expect(html).toContain(ALLOWED_LINK_HOSTS.join(", "));
      // What was typed is in the field again, escaped.
      expect(html).toContain(`value="${link.replace(/&/g, "&amp;")}"`);
      expect((await getPerson(app.db, person.id))?.met_link).toBe("https://github.com/ana");
    });
  }

  it("refuses a post from another site, and a post with no account", async () => {
    const app = await makeApp();
    const { person, cookie } = await app.addPerson();
    const foreign = await app.request("/me/met-link", {
      as: cookie,
      form: { link: "https://github.com/ana" },
      headers: { origin: "https://evil.example" },
    });
    expect(foreign.status).toBe(403);
    const anonymous = await app.request("/me/met-link", { form: { link: "https://github.com/ana" } });
    expect(anonymous.status).toBe(403);
    expect((await getPerson(app.db, person.id))?.met_link).toBeNull();
  });

  it("uses at most 12 queries, every value bound", async () => {
    const app = await makeApp();
    const { cookie } = await app.addPerson();
    const counted = countQueries(app);
    await app.request("/me/met-link", { as: cookie, form: { link: "https://github.com/ana" } });
    expect(counted.count).toBeLessThanOrEqual(12);
    await app.request("/me/met-link", { as: cookie, form: { link: "https://evil.example/" } });
    expect(counted.count).toBeLessThanOrEqual(24);
    expect(counted.maxParams).toBeLessThanOrEqual(100);
  });
});

describe("where the link for people I met shows", () => {
  async function room(): Promise<{ app: TestApp; anaSlug: string; cookies: Record<string, string>; ids: Record<string, string> }> {
    const app = await makeApp();
    const host = await app.addPerson({ name: "Helena", root: true });
    const ana = await app.addPerson({ name: "Ana" });
    const bruno = await app.addPerson({ name: "Bruno" });
    const carla = await app.addPerson({ name: "Carla" });
    const event = await app.addEvent(host.person.id);
    for (const one of [ana, bruno, carla]) await app.addCheckin(event.id, one.person.id);
    await app.request("/me/met-link", { as: ana.cookie, form: { link: "https://stan.store/ana/for-people-i-met" } });
    return {
      app,
      anaSlug: ana.person.slug,
      cookies: { ana: ana.cookie, bruno: bruno.cookie, carla: carla.cookie },
      ids: { event: event.id, ana: ana.person.id, bruno: bruno.person.id, carla: carla.person.id },
    };
  }

  it("shows only to a viewer with a counting stamp with that person", async () => {
    const { app, anaSlug, cookies, ids } = await room();
    await app.addStamp(ids.event, ids.ana, ids.bruno);

    const seenByBruno = await (await app.request(`/p/${anaSlug}`, { as: cookies.bruno })).text();
    expect(seenByBruno).toContain("https://stan.store/ana/for-people-i-met");

    const seenByCarla = await (await app.request(`/p/${anaSlug}`, { as: cookies.carla })).text();
    expect(seenByCarla).not.toContain("for-people-i-met");
    const seenByStranger = await (await app.request(`/p/${anaSlug}`)).text();
    expect(seenByStranger).not.toContain("for-people-i-met");
  });

  it("does not show after a pending stamp, nor after the stamp expired", async () => {
    const { app, anaSlug, cookies, ids } = await room();
    await app.addStamp(ids.event, ids.ana, ids.carla, { completed: false });
    expect(await (await app.request(`/p/${anaSlug}`, { as: cookies.carla })).text()).not.toContain("for-people-i-met");

    await app.addStamp(ids.event, ids.ana, ids.bruno);
    expect(await (await app.request(`/p/${anaSlug}`, { as: cookies.bruno })).text()).toContain("for-people-i-met");
    app.clock.now += STAMP_TTL_SECONDS + 24 * 3600;
    expect(await (await app.request(`/p/${anaSlug}`, { as: cookies.bruno })).text()).not.toContain("for-people-i-met");
  });
});
