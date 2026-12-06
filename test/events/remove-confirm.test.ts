// Removing a guest asks first. The room list moves as people arrive, so its Remove leads to a page that names
// the person, and only the button on that page removes them.
import { describe, expect, it } from "vitest";
import { HOST_SELF_LINE, removeQuestion } from "../../src/routes/host";
import { esc } from "../../src/ui/html";
import { makeApp } from "../helpers/app";
import { checkinRow, rowCounts } from "./util";

/** A host and three guests, checked in ten seconds apart. */
async function room() {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const event = await app.addEvent(host.person.id, { title: "Pasta night" });
  const guests = [];
  for (const name of ["Ana Souza", "Bob Lee", "Cy Chen"]) {
    app.clock.now += 10;
    const guest = await app.addPerson({ name });
    await app.addCheckin(event.id, guest.person.id);
    guests.push(guest);
  }
  const [ana, bob, cy] = guests;
  if (!ana || !bob || !cy) throw new Error("no guests");
  const confirmPath = (personId: string) => `/e/${event.id}/host/remove/${personId}`;
  return { app, host, event, ana, bob, cy, confirmPath };
}

describe("the room list's Remove", () => {
  it("is a link to the page that asks, one per guest, and no form that posts", async () => {
    const { app, host, event, ana, bob, cy, confirmPath } = await room();
    for (const path of [`/e/${event.id}/host/room`, `/e/${event.id}/host`]) {
      const html = await (await app.request(path, { as: host.cookie })).text();
      expect(html).not.toContain(`action="/e/${event.id}/host/remove"`);
      expect(html).not.toContain('name="person"');
      for (const guest of [ana, bob, cy]) expect(html).toContain(`href="${confirmPath(guest.person.id)}">Remove<`);
      expect(html).not.toContain(confirmPath(host.person.id));
    }
  });

  it("each row's link names the person of that row", async () => {
    const { app, host, event, ana, bob, cy, confirmPath } = await room();
    const html = await (await app.request(`/e/${event.id}/host/room`, { as: host.cookie })).text();
    for (const guest of [ana, bob, cy]) {
      const row = html.match(new RegExp(`<li class="row"><span>${guest.person.name} .*?</li>`))?.[0] ?? "";
      expect(row).toContain(confirmPath(guest.person.id));
    }
  });
});

describe("GET /e/:event/host/remove/:person", () => {
  it("names the right person and the event, with one button that posts that person's id, and a way back", async () => {
    const { app, host, event, bob, confirmPath } = await room();
    const res = await app.request(confirmPath(bob.person.id), { as: host.cookie });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(esc(removeQuestion("Bob Lee", "Pasta night")));
    expect(html).toContain(
      "Remove Bob Lee from Pasta night? Their stamps here stop counting, and the door will refuse them for this event.",
    );
    expect(html).not.toContain("Ana Souza");
    expect(html).not.toContain("Cy Chen");
    expect(html.match(/<form /g)).toHaveLength(1);
    expect(html).toContain(`action="/e/${event.id}/host/remove"`);
    expect(html).toContain(`<input type="hidden" name="person" value="${bob.person.id}">`);
    expect(html).toContain(`href="/e/${event.id}/host"`);
  });

  it("changes nothing", async () => {
    const { app, host, bob, confirmPath } = await room();
    const before = await rowCounts(app);
    for (let i = 0; i < 3; i++) {
      expect((await app.request(confirmPath(bob.person.id), { as: host.cookie })).status).toBe(200);
    }
    expect(await rowCounts(app)).toEqual(before);
    const rows = await app.db.all<{ removed_at: number | null }>("SELECT removed_at FROM checkins");
    expect(rows.every((row) => row.removed_at === null)).toBe(true);
  });

  it("is refused to anyone but the host of the event, as the host's screen is, and names no one", async () => {
    const { app, event, bob, ana, confirmPath } = await room();
    const otherHost = await app.addPerson({ root: true });
    const path = confirmPath(bob.person.id);
    const screen = `/e/${event.id}/host`;
    for (const as of [otherHost.cookie, ana.cookie, bob.cookie, undefined]) {
      const page = await app.request(path, { as });
      expect(page.status).toBe((await app.request(screen, { as })).status);
      expect(page.status).toBe(403);
      expect(await page.text()).not.toContain("Bob Lee");
    }
  });

  it("is refused to a host the operator removed", async () => {
    const { app, host, bob, confirmPath } = await room();
    await app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", app.clock.now, host.person.id);
    expect((await app.request(confirmPath(bob.person.id), { as: host.cookie })).status).toBe(403);
  });

  it("is 404 for an event that does not exist and for a person who did not check in here", async () => {
    const { app, host, bob, confirmPath } = await room();
    const stranger = await app.addPerson({ name: "Zed Stranger" });
    expect((await app.request(`/e/nosuchevent/host/remove/${bob.person.id}`, { as: host.cookie })).status).toBe(404);
    const res = await app.request(confirmPath(stranger.person.id), { as: host.cookie });
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("Zed Stranger");
    expect((await app.request(confirmPath("nosuchperson"), { as: host.cookie })).status).toBe(404);
  });

  it("does not offer the host to remove themselves", async () => {
    const { app, host, confirmPath } = await room();
    const res = await app.request(confirmPath(host.person.id), { as: host.cookie });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain(HOST_SELF_LINE);
    expect(html).not.toContain('name="person"');
  });

  it("says a person was already removed, with no button", async () => {
    const { app, host, event, bob, confirmPath } = await room();
    await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person: bob.person.id } });
    const res = await app.request(confirmPath(bob.person.id), { as: host.cookie });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Bob Lee was already removed from Pasta night.");
    expect(html).not.toContain("<form ");
  });

  it("escapes a name", async () => {
    const { app, host, event, confirmPath } = await room();
    const bad = await app.addPerson({ name: "<b>Bad</b>" });
    await app.addCheckin(event.id, bad.person.id);
    const html = await (await app.request(confirmPath(bad.person.id), { as: host.cookie })).text();
    expect(html).not.toContain("<b>Bad</b>");
    expect(html).toContain("&lt;b&gt;Bad&lt;/b&gt;");
  });
});

describe("the button on the page that asks", () => {
  it("removes that person only, after more people arrive, and leads back to the host's screen", async () => {
    const { app, host, event, ana, bob, cy, confirmPath } = await room();
    const html = await (await app.request(confirmPath(bob.person.id), { as: host.cookie })).text();
    const person = html.match(/name="person" value="([^"]+)"/)?.[1] ?? "";
    // Someone arrives while the host reads the question: the list moves, the page does not.
    app.clock.now += 5;
    const dee = await app.addPerson({ name: "Dee Park" });
    await app.addCheckin(event.id, dee.person.id);
    app.clock.now += 5;
    const res = await app.request(`/e/${event.id}/host/remove`, { as: host.cookie, form: { person } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/e/${event.id}/host`);
    expect((await checkinRow(app, event.id, bob.person.id))?.removed_at).toBe(app.clock.now);
    for (const other of [host, ana, cy, dee]) {
      expect((await checkinRow(app, event.id, other.person.id))?.removed_at).toBeNull();
    }
  });

  it("is refused from another site, and changes nothing", async () => {
    const { app, host, event, bob } = await room();
    const res = await app.request(`/e/${event.id}/host/remove`, {
      as: host.cookie,
      form: { person: bob.person.id },
      headers: { origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect((await checkinRow(app, event.id, bob.person.id))?.removed_at).toBeNull();
  });
});
