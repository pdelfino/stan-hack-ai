// The profile pages through the real entry point: /p/:slug, /me and POST /me.
import { describe, expect, it } from "vitest";
import { BADGE_MEANING, BADGE_NAME, CLAIM } from "../../src/brand";
import { ALLOWED_LINK_HOSTS, CONFIRMATIONS_FOR_MET } from "../../src/config";
import { getPerson } from "../../src/domain/read";
import type { EventRow, Person } from "../../src/types";
import { formatDate } from "../../src/ui/layout";
import { makeApp, type TestApp } from "../helpers/app";

/** What a person reads: tags removed, entities of the escaper turned back, spaces collapsed. */
function visibleText(html: string): string {
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  return main
    .replace(/<[^>]*>/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([.,:])/g, "$1")
    .trim();
}

async function room(): Promise<{
  app: TestApp;
  host: Person;
  ana: Person;
  bruno: Person;
  event: EventRow;
  cookies: Record<string, string>;
}> {
  const app = await makeApp();
  const h = await app.addPerson({ name: "Helena", root: true });
  const a = await app.addPerson({ name: "Ana" });
  const b = await app.addPerson({ name: "Bruno" });
  const event = await app.addEvent(h.person.id, { title: "Supper Club", city: "Toronto" });
  await app.addCheckin(event.id, a.person.id);
  await app.addCheckin(event.id, b.person.id);
  return {
    app,
    host: h.person,
    ana: a.person,
    bruno: b.person,
    event,
    cookies: { host: h.cookie, ana: a.cookie, bruno: b.cookie },
  };
}

async function page(app: TestApp, path: string, as?: string): Promise<{ status: number; html: string }> {
  const res = await app.request(path, as ? { as } : {});
  return { status: res.status, html: await res.text() };
}

describe("GET /p/:slug, the badge", () => {
  it("says pending 1 of 2 with one confirmer, and does not say the badge name", async () => {
    const { app, ana } = await room();
    const { status, html } = await page(app, `/p/${ana.slug}`);
    expect(status).toBe(200);
    expect(html).toContain("badge-pending");
    expect(html).toContain(`1 of ${CONFIRMATIONS_FOR_MET}`);
    expect(html).not.toContain(BADGE_NAME);
  });

  it(`says ${BADGE_NAME} at two different confirmers`, async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    const { html } = await page(app, `/p/${ana.slug}`);
    expect(html).toContain("badge-met");
    expect(html).toContain(BADGE_NAME);
    expect(html).toContain(BADGE_MEANING);
  });

  it("the door plus a stamp with the same host is still 1 of 2", async () => {
    const { app, host, ana, event } = await room();
    await app.addStamp(event.id, host.id, ana.id);
    const { html } = await page(app, `/p/${ana.slug}`);
    expect(html).toContain("badge-pending");
    expect(html).toContain(`1 of ${CONFIRMATIONS_FOR_MET}`);
  });

  it("a flagged person and a removed person show review", async () => {
    const { app, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.db.run("INSERT INTO flags (person_id, score, reason, run_at) VALUES (?, 0, 'test', ?)", ana.id, app.clock.now);
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, bruno.id);
    for (const person of [ana, bruno]) {
      const { html } = await page(app, `/p/${person.slug}`);
      expect(html).toContain("badge-review");
      expect(html).not.toContain(BADGE_NAME);
    }
  });

  it("answers 404 for an unknown slug", async () => {
    const { app } = await room();
    expect((await page(app, "/p/nobody-here")).status).toBe(404);
  });
});

describe("GET /p/:slug, where the trust comes from", () => {
  it("shows steps from a host and the last meeting to anyone", async () => {
    const { app, host, ana, event } = await room();
    await app.addStamp(event.id, host.id, ana.id);
    const text = visibleText((await page(app, `/p/${ana.slug}`)).html);
    expect(text).toContain("1 step from a host, through stamps.");
    expect(text).toContain(`Last ${CLAIM}: ${formatDate(app.clock.now)}, ${event.title}, ${event.city}.`);
  });

  it("says nothing about steps when no stamp links the person to a host", async () => {
    const { app, ana } = await room();
    const text = visibleText((await page(app, `/p/${ana.slug}`)).html);
    expect(text).not.toContain("No path");
    expect(text).not.toMatch(/steps? from a host/);
  });

  it("tells a viewer who met the person when and where", async () => {
    const { app, ana, bruno, event, cookies } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    const text = visibleText((await page(app, `/p/${ana.slug}`, cookies.bruno)).html);
    expect(text).toContain(`You met ${ana.name} on ${formatDate(app.clock.now)} at ${event.title}.`);
  });

  it("a stranger sees no name of a confirmer", async () => {
    const { app, host, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.addStamp(event.id, ana.id, host.id);
    const stranger = await app.addPerson({ name: "Zora" });
    for (const as of [undefined, stranger.cookie]) {
      const text = visibleText((await page(app, `/p/${ana.slug}`, as)).html);
      expect(text).toContain(ana.name);
      expect(text).not.toContain(bruno.name);
      expect(text).not.toContain(host.name);
    }
  });

  it("a viewer with a mutual confirmer sees that name and the sentence about introductions", async () => {
    const { app, ana, bruno, event, cookies } = await room();
    const carla = (await app.addPerson({ name: "Carla" })).person;
    await app.addCheckin(event.id, carla.id);
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.addStamp(event.id, bruno.id, carla.id);
    const res = await page(app, `/p/${carla.slug}`, cookies.ana);
    const text = visibleText(res.html);
    expect(text).toContain(`1 person you have met also met ${carla.name}: ${bruno.name}. Ask one of them to introduce you.`);
    expect(res.html).toContain(`href="/p/${bruno.slug}"`);
  });

  it("never shows a count of people without a trust line: three confirmers seen by a stranger", async () => {
    const app = await makeApp();
    const host = (await app.addPerson({ name: "Helena", root: true })).person;
    const ana = (await app.addPerson({ name: "Ana" })).person;
    const event = await app.addEvent(host.id, { title: "Supper Club", city: "Toronto" });
    await app.addCheckin(event.id, ana.id);
    // Three confirmers: the host at the door, Bruno and Carla. Bruno also met the host, so Ana is two steps away.
    for (const name of ["Bruno", "Carla"]) {
      const other = (await app.addPerson({ name })).person;
      await app.addCheckin(event.id, other.id);
      await app.addStamp(event.id, ana.id, other.id);
      if (name === "Bruno") await app.addStamp(event.id, host.id, other.id);
    }
    const text = visibleText((await page(app, `/p/${ana.slug}`)).html);
    expect(text).toContain(BADGE_NAME);
    // The two lines that may carry a number: the steps from a host and the date of the last meeting.
    const lastLine = `Last ${CLAIM}: ${formatDate(app.clock.now)}, ${event.title}, ${event.city}.`;
    expect(text).toContain(lastLine);
    expect(text).toContain("2 steps from a host, through stamps.");
    const rest = text.replace(lastLine, "").replace("2 steps from a host, through stamps.", "").replace(BADGE_MEANING, "");
    expect(rest).not.toMatch(/\d/);
    expect(rest).not.toMatch(/\b(one|two|three|four)\b/i);
  });

  it("shows the link for people who met them only to a viewer with a counting stamp", async () => {
    const { app, ana, bruno, event, cookies } = await room();
    await app.db.run("UPDATE people SET met_link = ? WHERE id = ?", "https://stan.store/ana/met", ana.id);
    await app.addStamp(event.id, ana.id, bruno.id);
    const met = (await page(app, `/p/${ana.slug}`, cookies.bruno)).html;
    expect(visibleText(met)).toContain(`For people who met ${ana.name}: stan.store`);
    expect(met).toContain('href="https://stan.store/ana/met"');

    const stranger = await app.addPerson({ name: "Zora" });
    for (const as of [undefined, stranger.cookie, cookies.host]) {
      const html = (await page(app, `/p/${ana.slug}`, as)).html;
      expect(html).not.toContain("stan.store/ana/met");
      expect(html).not.toContain("For people who met");
    }
  });

  it("shows the link with its host name, and link checked when it was", async () => {
    const { app, ana } = await room();
    await app.db.run(
      "UPDATE people SET public_url = ?, link_checked_at = ? WHERE id = ?",
      "https://www.instagram.com/ana",
      app.clock.now,
      ana.id,
    );
    const html = (await page(app, `/p/${ana.slug}`)).html;
    expect(html).toContain('<a href="https://www.instagram.com/ana">instagram.com</a>');
    expect(html).toContain("link checked");
  });

  it("shows a signed-in viewer what people they met wrote about this person, and a stranger nothing of it", async () => {
    const { app, ana, bruno, event, cookies } = await room();
    const carla = (await app.addPerson({ name: "Carla" })).person;
    await app.addCheckin(event.id, carla.id);
    await app.addStamp(event.id, ana.id, bruno.id);
    const stamp = await app.addStamp(event.id, bruno.id, carla.id);
    await app.db.run(
      `INSERT INTO referrals (id, stamp_id, author_id, subject_id, slug, note_raw, forward_note, note_source, created_at)
       VALUES ('r1', ?, ?, ?, 'ref-slug', 'She bakes the best bread in town.', 'x', 'template', ?)`,
      stamp.id,
      bruno.id,
      carla.id,
      app.clock.now,
    );
    const res = await page(app, `/p/${carla.slug}`, cookies.ana);
    expect(visibleText(res.html)).toContain(`${bruno.name}, whom you met, wrote: She bakes the best bread in town.`);
    expect(res.html).toContain('href="/r/ref-slug"');
    expect(await page(app, `/p/${carla.slug}`).then((p) => p.html)).not.toContain("best bread");
  });

  it("escapes a script in a name", async () => {
    const { app, ana } = await room();
    await app.db.run("UPDATE people SET name = ? WHERE id = ?", "<script>alert(1)</script>", ana.id);
    const html = (await page(app, `/p/${ana.slug}`)).html;
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("GET /p/:slug, the door and the stamps to a host", () => {
  const door = (name: string): string => `A host checked ${name} in at the door.`;

  it("a guest with the door and a stamp with another guest has the badge, the door sentence and no No path", async () => {
    const { app, host, ana, bruno, event, cookies } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    const stranger = await app.addPerson({ name: "Zora" });
    for (const as of [undefined, stranger.cookie, cookies.bruno, cookies.ana]) {
      const { html } = await page(app, `/p/${ana.slug}`, as);
      const text = visibleText(html);
      expect(html).toContain("badge-met");
      expect(text.split(door(ana.name)).length).toBe(2);
      expect(text).not.toContain("No path");
      expect(text).not.toMatch(/steps? from a host/);
      if (as !== cookies.ana) expect(text).not.toContain(host.name);
    }
  });

  it("the same guest after a stamp with the host is 1 step from a host, through stamps", async () => {
    const { app, host, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.addStamp(event.id, ana.id, host.id);
    const text = visibleText((await page(app, `/p/${ana.slug}`)).html);
    expect(text).toContain("1 step from a host, through stamps.");
    expect(text).not.toContain("No path");
  });

  it("keeps the door sentence after the guest stamps with the same host, and the count stays 1 of 2", async () => {
    const { app, host, ana, event } = await room();
    const before = visibleText((await page(app, `/p/${ana.slug}`)).html);
    expect(before).toContain(door(ana.name));
    expect(before).toContain(`1 of ${CONFIRMATIONS_FOR_MET}`);
    app.clock.now += 60;
    await app.addStamp(event.id, ana.id, host.id);
    const { html } = await page(app, `/p/${ana.slug}`);
    const after = visibleText(html);
    expect(after.split(door(ana.name)).length).toBe(2);
    expect(html).toContain("badge-pending");
    expect(after).toContain(`1 of ${CONFIRMATIONS_FOR_MET}`);
    expect(after).toContain("1 step from a host, through stamps.");
    expect(after).not.toContain(host.name);
  });

  it("two steps say steps, plural", async () => {
    const { app, host, ana, bruno, event } = await room();
    await app.addStamp(event.id, ana.id, bruno.id);
    await app.addStamp(event.id, bruno.id, host.id);
    expect(visibleText((await page(app, `/p/${ana.slug}`)).html)).toContain("2 steps from a host, through stamps.");
  });

  it("a guest whose check-in the host removed has no door sentence", async () => {
    const { app, ana, event } = await room();
    await app.db.run(
      "UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?",
      app.clock.now,
      event.id,
      ana.id,
    );
    expect(visibleText((await page(app, `/p/${ana.slug}`)).html)).not.toContain("at the door");
  });

  it("a guest whose door was the door of a host the operator removed has no door sentence", async () => {
    const { app, host, ana } = await room();
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, host.id);
    expect(visibleText((await page(app, `/p/${ana.slug}`)).html)).not.toContain("at the door");
  });

  it("a host the operator removed is no longer where trust starts, and a chain through that host is no chain", async () => {
    const { app, host, ana, event, cookies } = await room();
    await app.addStamp(event.id, ana.id, host.id);
    expect(visibleText((await page(app, `/p/${host.slug}`)).html)).toContain("A host: trust starts here.");
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, host.id);
    for (const as of [undefined, cookies.ana]) {
      expect(visibleText((await page(app, `/p/${host.slug}`, as)).html)).not.toContain("trust starts here");
      expect(visibleText((await page(app, `/p/${ana.slug}`, as)).html)).not.toMatch(/steps? from a host/);
    }
    expect(visibleText((await page(app, "/me", cookies.ana)).html)).toContain(
      "No chain of stamps links you to a host yet.",
    );
  });

  it("a host's page is unchanged: trust starts here, no door sentence, no steps through stamps", async () => {
    const { app, host, ana, event, cookies } = await room();
    await app.addStamp(event.id, ana.id, host.id);
    for (const as of [undefined, cookies.ana, cookies.host]) {
      const text = visibleText((await page(app, `/p/${host.slug}`, as)).html);
      expect(text).toContain("A host: trust starts here.");
      expect(text).not.toContain("at the door");
      expect(text).not.toContain("through stamps");
    }
  });

  it("escapes a script in the name inside the door sentence", async () => {
    const { app, ana } = await room();
    await app.db.run("UPDATE people SET name = ? WHERE id = ?", "<script>alert(1)</script>", ana.id);
    const html = (await page(app, `/p/${ana.slug}`)).html;
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("A host checked &lt;script&gt;alert(1)&lt;/script&gt; in at the door.");
  });
});

describe("GET /me", () => {
  const noChain =
    "No chain of stamps links you to a host yet. Stamp with the host, or with someone the host has stamped with.";

  it("says what to do only when I am not a host and no chain of stamps links me to a host", async () => {
    const { app, host, ana, bruno, event, cookies } = await room();
    expect(visibleText((await page(app, "/me", cookies.ana)).html)).toContain(noChain);
    await app.addStamp(event.id, ana.id, bruno.id);
    expect(visibleText((await page(app, "/me", cookies.ana)).html)).toContain(noChain);
    expect(visibleText((await page(app, "/me", cookies.host)).html)).not.toContain(noChain);
    await app.addStamp(event.id, bruno.id, host.id);
    expect(visibleText((await page(app, "/me", cookies.ana)).html)).not.toContain(noChain);
    expect(visibleText((await page(app, "/me", cookies.bruno)).html)).not.toContain(noChain);
  });

  it("without a session says how to get one", async () => {
    const { app } = await room();
    const { status, html } = await page(app, "/me");
    expect(status).toBe(200);
    expect(visibleText(html)).toContain("scan the code on the host's screen");
    expect(html).toContain('href="/host"');
  });

  it("shows my badge, what is missing, my public page, the people I met and the links to other pages", async () => {
    const { app, host, ana, bruno, event, cookies } = await room();
    let text = visibleText((await page(app, "/me", cookies.ana)).html);
    expect(text).toContain("One more person has to confirm you.");

    const stamp = await app.addStamp(event.id, ana.id, bruno.id);
    const { html } = await page(app, "/me", cookies.ana);
    text = visibleText(html);
    expect(html).toContain(BADGE_NAME);
    expect(text).toContain(`https://thomas.test/p/${ana.slug}`);
    expect(html).toContain(`href="/p/${bruno.slug}"`);
    expect(html).toContain(`href="/me/links?stamp=${stamp.id}"`);
    expect(text).toContain(event.title);
    expect(html).toContain(`href="/e/${event.id}"`);
    for (const path of ["/me/links", "/me/site", "/me/device"]) expect(html).toContain(`href="${path}"`);
    expect(html).toContain('action="/me"');
    // The host was only at the door: not a person I met.
    expect(html).not.toContain(`href="/p/${host.slug}"`);
  });

  it("does not list an event the host removed me from, and still lists it for the others", async () => {
    const { app, ana, event, cookies } = await room();
    expect((await page(app, "/me", cookies.ana)).html).toContain(`href="/e/${event.id}"`);
    const res = await app.request(`/e/${event.id}/host/remove`, { as: cookies.host, form: { person: ana.id } });
    expect(res.status).toBe(303);
    expect((await page(app, "/me", cookies.ana)).html).not.toContain(`href="/e/${event.id}"`);
    expect((await page(app, "/me", cookies.bruno)).html).toContain(`href="/e/${event.id}"`);
  });

  it("does not list an event that has closed", async () => {
    const { app, event, cookies } = await room();
    app.clock.now = event.closes_at;
    expect((await page(app, "/me", cookies.ana)).html).not.toContain(`href="/e/${event.id}"`);
  });
});

describe("POST /me", () => {
  it("updates the name and the link, and redirects to /me", async () => {
    const { app, ana, cookies } = await room();
    const res = await app.request("/me", { as: cookies.ana, form: { name: "Ana Lima", link: "stan.store/ana" } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/me");
    const after = await getPerson(app.db, ana.id);
    expect(after?.name).toBe("Ana Lima");
    expect(after?.public_url).toBe("https://stan.store/ana");
  });

  it("refuses a link outside the allowed sites and writes nothing", async () => {
    const { app, ana, cookies } = await room();
    const res = await app.request("/me", { as: cookies.ana, form: { name: "Ana Lima", link: "https://evil.example/x" } });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain(ALLOWED_LINK_HOSTS[0]);
    expect(html).toContain("evil.example/x");
    const after = await getPerson(app.db, ana.id);
    expect(after?.name).toBe(ana.name);
    expect(after?.public_url).toBeNull();
  });

  it("refuses an empty name", async () => {
    const { app, ana, cookies } = await room();
    const res = await app.request("/me", { as: cookies.ana, form: { name: "  ", link: "" } });
    expect(res.status).toBe(400);
    expect((await getPerson(app.db, ana.id))?.name).toBe(ana.name);
  });

  it("clears link_checked_at when the link changes, and keeps it when only the name changes", async () => {
    const { app, ana, cookies } = await room();
    await app.db.run(
      "UPDATE people SET public_url = ?, link_checked_at = ? WHERE id = ?",
      "https://stan.store/ana",
      app.clock.now,
      ana.id,
    );
    await app.request("/me", { as: cookies.ana, form: { name: "Ana B", link: "https://stan.store/ana" } });
    expect((await getPerson(app.db, ana.id))?.link_checked_at).toBe(app.clock.now);
    await app.request("/me", { as: cookies.ana, form: { name: "Ana B", link: "https://stan.store/ana2" } });
    const after = await getPerson(app.db, ana.id);
    expect(after?.public_url).toBe("https://stan.store/ana2");
    expect(after?.link_checked_at).toBeNull();
  });

  it("an empty link clears it", async () => {
    const { app, ana, cookies } = await room();
    await app.db.run("UPDATE people SET public_url = ? WHERE id = ?", "https://stan.store/ana", ana.id);
    await app.request("/me", { as: cookies.ana, form: { name: "Ana", link: "" } });
    expect((await getPerson(app.db, ana.id))?.public_url).toBeNull();
  });

  it("without a session is refused", async () => {
    const { app } = await room();
    const res = await app.request("/me", { form: { name: "Someone", link: "" } });
    expect(res.status).toBe(403);
  });

  it("escapes a script in a name on /me", async () => {
    const { app, cookies } = await room();
    await app.request("/me", { as: cookies.ana, form: { name: "<script>alert(1)</script>", link: "" } });
    const html = (await page(app, "/me", cookies.ana)).html;
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});
