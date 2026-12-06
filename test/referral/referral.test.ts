// The referral slice through the real entry point: who may make a link, what it says, and where its offer goes.
import { describe, expect, it } from "vitest";
import { CLAIM } from "../../src/brand";
import { NOTE_MAX, STAMP_TTL_SECONDS } from "../../src/config";
import { templateNote } from "../../src/domain/note";
import { productClaimIn } from "../../src/domain/referrals";
import { formatDate } from "../../src/ui/layout";
import type { Referral } from "../../src/types";
import { makeApp, TEST_ORIGIN, type TestApp } from "../helpers/app";

const STORE = "https://stan.store/bo";

/** A host, Ana and Bo checked in at one event, and a counting stamp between Ana and Bo. */
async function room(opts: { completed?: boolean; boUrl?: string | null } = {}) {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const ana = await app.addPerson({ name: "Ana Souza" });
  const bo = await app.addPerson({ name: "Bo Chen", publicUrl: opts.boUrl === undefined ? STORE : opts.boUrl });
  const event = await app.addEvent(host.person.id, { title: "Bread Night", city: "Toronto" });
  await app.addCheckin(event.id, ana.person.id);
  await app.addCheckin(event.id, bo.person.id);
  const stamp = await app.addStamp(event.id, ana.person.id, bo.person.id, { completed: opts.completed });
  return { app, host, ana, bo, event, stamp };
}

function referrals(app: TestApp): Promise<Referral[]> {
  return app.db.all<Referral>("SELECT * FROM referrals ORDER BY created_at, id");
}

async function visits(app: TestApp, kind: string): Promise<number> {
  const row = await app.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM visits WHERE kind = ?", kind);
  return row?.n ?? 0;
}

/** Undoes the escaping of the h template inside a quoted attribute value. */
function unescapeAttr(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** The href of each of the three send links on a page, as the browser reads it. Each appears once. */
function sendLinks(html: string): { sms: string; whatsapp: string; email: string } {
  const one = (label: string): string => {
    const found = [...html.matchAll(new RegExp(`href="([^"]*)"[^>]*>${label}</a>`, "g"))];
    expect(found).toHaveLength(1);
    return unescapeAttr(found[0]?.[1] ?? "");
  };
  return { sms: one("Text"), whatsapp: one("WhatsApp"), email: one("Email") };
}

/** Checks the fixed prefix of an address, then decodes one of its parameters. */
function paramOf(address: string, prefix: string, name: string): string {
  expect(address.startsWith(prefix)).toBe(true);
  const parts = address.slice(prefix.length).split("&");
  const pair = parts.find((part) => part.startsWith(`${name}=`));
  if (pair === undefined) throw new Error(`no ${name} in ${address}`);
  return decodeURIComponent(pair.slice(name.length + 1));
}

/** Ana writes a link about Bo and returns it. */
async function anaWrites(r: Awaited<ReturnType<typeof room>>, note = "We talked about sourdough starters for an hour.") {
  const res = await r.app.request("/referrals", { as: r.ana.cookie, form: { stamp: r.stamp.id, note } });
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe("/me/links");
  const found = (await referrals(r.app)).find((x) => x.author_id === r.ana.person.id);
  if (!found) throw new Error("no referral written");
  return found;
}

describe("POST /referrals: who may make a link", () => {
  it("refuses a person outside the stamp with 403 and writes nothing", async () => {
    const r = await room();
    const carl = await r.app.addPerson({ name: "Carl" });
    await r.app.addCheckin(r.event.id, carl.person.id);
    const res = await r.app.request("/referrals", { as: carl.cookie, form: { stamp: r.stamp.id, note: "Lovely bread." } });
    expect(res.status).toBe(403);
    expect(await referrals(r.app)).toHaveLength(0);
  });

  it("refuses a request with no session with 403", async () => {
    const r = await room();
    const res = await r.app.request("/referrals", { form: { stamp: r.stamp.id, note: "Lovely bread." } });
    expect(res.status).toBe(403);
    expect(await referrals(r.app)).toHaveLength(0);
  });

  it("gives no link for a pending stamp", async () => {
    const r = await room({ completed: false });
    const res = await r.app.request("/referrals", { as: r.ana.cookie, form: { stamp: r.stamp.id, note: "Lovely bread." } });
    expect(res.status).toBe(409);
    expect(await referrals(r.app)).toHaveLength(0);
  });

  it("gives no link for an expired stamp", async () => {
    const r = await room();
    r.app.clock.now += STAMP_TTL_SECONDS + 1;
    const res = await r.app.request("/referrals", { as: r.ana.cookie, form: { stamp: r.stamp.id, note: "Lovely bread." } });
    expect(res.status).toBe(409);
    expect(await referrals(r.app)).toHaveLength(0);
  });

  it("gives no link once the host removed a check-in of the stamp", async () => {
    const r = await room();
    await r.app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", r.app.clock.now, r.bo.person.id);
    const res = await r.app.request("/referrals", { as: r.ana.cookie, form: { stamp: r.stamp.id, note: "Lovely bread." } });
    expect(res.status).toBe(409);
    expect(await referrals(r.app)).toHaveLength(0);
  });

  it("gives one link per stamp per author, and the other person can still make theirs", async () => {
    const r = await room();
    await anaWrites(r);
    const again = await r.app.request("/referrals", { as: r.ana.cookie, form: { stamp: r.stamp.id, note: "Again." } });
    expect(again.status).toBe(409);
    expect(await referrals(r.app)).toHaveLength(1);

    const bo = await r.app.request("/referrals", { as: r.bo.cookie, form: { stamp: r.stamp.id, note: "Ana knows her flour." } });
    expect(bo.status).toBe(303);
    const rows = await referrals(r.app);
    expect(rows).toHaveLength(2);
    const boRow = rows.find((x) => x.author_id === r.bo.person.id);
    expect(boRow?.subject_id).toBe(r.ana.person.id);
  });

  it("refuses a sentence longer than NOTE_MAX and shows the form again", async () => {
    const r = await room();
    const res = await r.app.request("/referrals", {
      as: r.ana.cookie,
      form: { stamp: r.stamp.id, note: "a".repeat(NOTE_MAX + 1) },
    });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain(`up to ${NOTE_MAX} characters`);
    expect(html).toContain('action="/referrals"');
    expect(await referrals(r.app)).toHaveLength(0);
  });
});

describe("POST /referrals: the supporter's words", () => {
  it("refuses a sentence that says verified, names the word, keeps what was typed and writes nothing", async () => {
    const r = await room();
    const note = "Bo is a verified baker.";
    const res = await r.app.request("/referrals", { as: r.ana.cookie, form: { stamp: r.stamp.id, note } });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("may not say &quot;verified&quot;");
    expect(html).toContain(note);
    expect(await referrals(r.app)).toHaveLength(0);
  });

  it("refuses verified spelled with a Cyrillic look-alike letter", async () => {
    const r = await room();
    const note = "Bo is a verifiеd baker."; // Cyrillic small ie in place of the second e
    const res = await r.app.request("/referrals", { as: r.ana.cookie, form: { stamp: r.stamp.id, note } });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("may not say &quot;verified&quot;");
    expect(await referrals(r.app)).toHaveLength(0);
  });

  it("refuses certified, official and guaranteed and their forms", () => {
    expect(productClaimIn("She is certified.")).toBe("certified");
    expect(productClaimIn("Officially the best.")).toBe("officially");
    expect(productClaimIn("A guarantee of taste.")).toBe("guarantee");
    expect(productClaimIn("Self-certified cook.")).toBe("selfcertified");
  });

  it("accepts the supporter's own praise", async () => {
    const r = await room();
    const note = "I trust her taste, the most authentic cook I know";
    expect(productClaimIn(note)).toBeNull();
    const row = await anaWrites(r, note);
    expect(row.note_raw).toBe(note);
  });
});

describe("POST /referrals: the note to forward", () => {
  it("uses the template with no key, and never calls the model", async () => {
    const r = await room();
    let calls = 0;
    r.app.outbound.handler = () => {
      calls += 1;
      return new Response("{}", { status: 500 });
    };
    const row = await anaWrites(r);
    expect(calls).toBe(0);
    expect(row.note_source).toBe("template");
    expect(row.forward_note).toContain("Bo Chen");
    expect(row.forward_note.endsWith(`${TEST_ORIGIN}/r/${row.slug}`)).toBe(true);
  });

  it("uses the model with a key and a good answer, and the stored note ends with the link", async () => {
    const r = await room();
    r.app.env.OPENROUTER_API_KEY = "not-a-real-key";
    const urls: string[] = [];
    r.app.outbound.handler = (url) => {
      urls.push(url);
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: "I met Bo Chen in person at Bread Night. We talked about sourdough starters." },
          },
        ],
      });
    };
    const row = await anaWrites(r);
    expect(urls).toHaveLength(1);
    expect(row.note_source).toBe("model");
    expect(row.forward_note).toContain("sourdough starters");
    expect(row.forward_note.endsWith(`${TEST_ORIGIN}/r/${row.slug}`)).toBe(true);
  });

  it("stores the template when the model's answer was cut, and logs one line that names nothing", async () => {
    const r = await room();
    const key = "not-a-real-key-stand-in";
    r.app.env.OPENROUTER_API_KEY = key;
    r.app.env.OPENROUTER_EFFORT = " Medium ";
    const sent: string[] = [];
    r.app.outbound.handler = (_url, init) => {
      sent.push(String(init?.body));
      return Response.json({
        choices: [{ finish_reason: "length", message: { content: "I met Bo Chen at Bread Night" } }],
        usage: { completion_tokens: 2000, completion_tokens_details: { reasoning_tokens: 1990 } },
      });
    };
    const logged: string[] = [];
    r.app.deps.log = (line) => logged.push(line);
    const sentence = "Bo showed me how to fold tortellini in ten seconds.";
    const row = await anaWrites(r, sentence);

    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]!).reasoning).toEqual({ effort: "medium", exclude: true });
    expect(row.note_source).toBe("template");
    expect(row.forward_note).toBe(
      templateNote({
        authorName: "Ana Souza",
        subjectName: "Bo Chen",
        eventTitle: "Bread Night",
        city: "Toronto",
        date: formatDate(r.stamp.completed_at ?? r.stamp.created_at),
        noteRaw: sentence,
        link: `${TEST_ORIGIN}/r/${row.slug}`,
      }),
    );
    expect(logged).toHaveLength(1);
    const line = logged[0]!;
    expect(line).toContain("why=cut");
    expect(line).toContain("finish=length");
    expect(line).toContain("effort=medium");
    for (const secret of [key, "Ana", "Souza", "Bo", "Chen", "Bread Night", "Toronto", sentence, "tortellini"]) {
      expect(line).not.toContain(secret);
    }
  });
});

describe("GET /r/:slug: the public page", () => {
  it("shows both names, the claim, the event and the sentence, and the offer to the stored link", async () => {
    const r = await room();
    const row = await anaWrites(r);
    const res = await r.app.request(`/r/${row.slug}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Ana Souza");
    expect(html).toContain("Bo Chen");
    expect(html).toContain(CLAIM);
    expect(html).toContain("Bread Night");
    expect(html).toContain("Toronto");
    expect(html).toContain("We talked about sourdough starters for an hour.");
    expect(html).toContain(`href="/r/${row.slug}/go"`);
    expect(html).toContain("See Bo Chen on stan.store");
  });

  it("offers the subject's page when there is no stored link", async () => {
    const r = await room({ boUrl: null });
    const row = await anaWrites(r);
    const html = await (await r.app.request(`/r/${row.slug}`)).text();
    expect(html).toContain("See Bo Chen&#39;s page");
  });

  it("escapes a <script> in the sentence", async () => {
    const r = await room();
    const row = await anaWrites(r, "<script>alert(1)</script> bakes well");
    const html = await (await r.app.request(`/r/${row.slug}`)).text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("writes one open visit for a stranger, and none for the author or the subject", async () => {
    const r = await room();
    const row = await anaWrites(r);
    await r.app.request(`/r/${row.slug}`, { as: r.ana.cookie });
    await r.app.request(`/r/${row.slug}`, { as: r.bo.cookie });
    expect(await visits(r.app, "open")).toBe(0);
    await r.app.request(`/r/${row.slug}`);
    expect(await visits(r.app, "open")).toBe(1);
    expect(await visits(r.app, "click_offer")).toBe(0);
  });

  it("shows no offer once the stamp was voided by a removed check-in", async () => {
    const r = await room();
    const row = await anaWrites(r);
    await r.app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", r.app.clock.now, r.ana.person.id);
    const html = await (await r.app.request(`/r/${row.slug}`)).text();
    expect(html).toContain("This meeting no longer counts.");
    expect(html).not.toContain(`/r/${row.slug}/go`);
  });

  it("shows no offer once the stamp expired, or a person was removed", async () => {
    const r = await room();
    const row = await anaWrites(r);
    r.app.clock.now += STAMP_TTL_SECONDS + 1;
    expect(await (await r.app.request(`/r/${row.slug}`)).text()).not.toContain(`/r/${row.slug}/go`);

    const s = await room();
    const other = await anaWrites(s);
    await s.app.db.run("UPDATE people SET removed_at = ? WHERE id = ?", s.app.clock.now, s.bo.person.id);
    const html = await (await s.app.request(`/r/${other.slug}`)).text();
    expect(html).toContain("This meeting no longer counts.");
    expect(html).not.toContain(`/r/${other.slug}/go`);
  });

  it("answers 404 for an unknown slug", async () => {
    const r = await room();
    expect((await r.app.request("/r/nothing-here")).status).toBe(404);
  });
});

/** Tags removed, the escaper's entities turned back, spaces collapsed. */
function textOf(html: string): string {
  return unescapeAttr(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .replace(/ \./g, ".")
    .trim();
}

/** The text of <main>. The footer, which always states the claim, is left out. */
function mainText(html: string): string {
  return textOf(html.slice(html.indexOf("<main"), html.indexOf("</main>")));
}

function h1Of(html: string): string {
  return textOf(html.match(/<h1>[\s\S]*?<\/h1>/)?.[0] ?? "");
}

function titleOf(html: string): string {
  return unescapeAttr(html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "");
}

describe("GET /r/:slug: the headline follows the stamp, and the review", () => {
  const claimed = `Ana Souza and Bo Chen ${CLAIM}.`;
  const wrote = "Ana Souza wrote about Bo Chen.";

  it("counting: states the claim in the headline and the title, and offers the button", async () => {
    const r = await room();
    const row = await anaWrites(r);
    const html = await (await r.app.request(`/r/${row.slug}`)).text();
    expect(h1Of(html)).toBe(claimed);
    expect(titleOf(html)).toContain("Ana Souza and Bo Chen");
    expect(html).toContain(`href="/r/${row.slug}/go"`);
    expect(html).not.toContain("badge-review");
    expect(mainText(html)).not.toContain("no longer counts");
  });

  it("removed at the door by the host: no claim in the headline or the title, and no offer", async () => {
    const r = await room();
    const row = await anaWrites(r);
    const res = await r.app.request(`/e/${r.event.id}/host/remove`, { as: r.host.cookie, form: { person: r.bo.person.id } });
    expect(res.status).toBeLessThan(400);
    const html = await (await r.app.request(`/r/${row.slug}`)).text();
    expect(h1Of(html)).toBe(wrote);
    expect(mainText(html)).not.toContain(CLAIM);
    expect(titleOf(html)).toContain("Ana Souza wrote about Bo Chen");
    expect(html).toContain('og:title" content="Ana Souza wrote about Bo Chen');
    expect(mainText(html)).toContain("This meeting no longer counts.");
    expect(html).not.toContain(`/r/${row.slug}/go`);
  });

  it("faded after its time: no claim in the headline or the title, and no offer", async () => {
    const r = await room();
    const row = await anaWrites(r);
    r.app.clock.now += STAMP_TTL_SECONDS + 1;
    const html = await (await r.app.request(`/r/${row.slug}`)).text();
    expect(h1Of(html)).toBe(wrote);
    expect(mainText(html)).not.toContain(CLAIM);
    expect(titleOf(html)).toContain("Ana Souza wrote about Bo Chen");
    expect(mainText(html)).toContain("This meeting no longer counts.");
    expect(html).not.toContain(`/r/${row.slug}/go`);
  });

  it("subject under review: the review mark of /p/, the sentence, no button, and the offer goes to the subject's page", async () => {
    const r = await room();
    const row = await anaWrites(r);
    await r.app.db.run(
      "INSERT INTO flags (person_id, score, reason, run_at) VALUES (?, ?, ?, ?)",
      r.bo.person.id,
      0.9,
      "test",
      r.app.clock.now,
    );
    const profile = await (await r.app.request(`/p/${r.bo.person.slug}`)).text();
    expect(profile).toContain("badge-review");
    const html = await (await r.app.request(`/r/${row.slug}`)).text();
    expect(html).toContain("badge-review");
    expect(mainText(html)).toContain("Under review");
    expect(mainText(html)).toContain("Bo Chen's account is under review.");
    expect(html).not.toContain(`/r/${row.slug}/go`);
    expect(html).not.toContain("See Bo Chen on stan.store");
    const go = await r.app.request(`/r/${row.slug}/go`);
    expect(go.headers.get("location")).toBe(`/p/${r.bo.person.slug}`);
    expect(await visits(r.app, "click_offer")).toBe(0);
  });

  it("a flag on the author alone changes nothing on the page", async () => {
    const r = await room();
    const row = await anaWrites(r);
    await r.app.db.run(
      "INSERT INTO flags (person_id, score, reason, run_at) VALUES (?, ?, ?, ?)",
      r.ana.person.id,
      0.9,
      "test",
      r.app.clock.now,
    );
    const html = await (await r.app.request(`/r/${row.slug}`)).text();
    expect(h1Of(html)).toBe(claimed);
    expect(html).not.toContain("badge-review");
    expect(html).toContain(`href="/r/${row.slug}/go"`);
  });
});

describe("GET /r/:slug/go: the offer", () => {
  it("writes one click_offer and redirects with 302 to the stored link", async () => {
    const r = await room();
    const row = await anaWrites(r);
    const res = await r.app.request(`/r/${row.slug}/go`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(STORE);
    expect(await visits(r.app, "click_offer")).toBe(1);
  });

  it("ignores ?to= and still redirects to the stored link", async () => {
    const r = await room();
    const row = await anaWrites(r);
    const res = await r.app.request(`/r/${row.slug}/go?to=https://evil.example`);
    expect(res.headers.get("location")).toBe(STORE);
  });

  it("goes to the subject's page when there is no stored link", async () => {
    const r = await room({ boUrl: null });
    const row = await anaWrites(r);
    const res = await r.app.request(`/r/${row.slug}/go`);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(`/p/${r.bo.person.slug}`);
  });

  it("writes no click for the author", async () => {
    const r = await room();
    const row = await anaWrites(r);
    await r.app.request(`/r/${row.slug}/go`, { as: r.ana.cookie });
    expect(await visits(r.app, "click_offer")).toBe(0);
  });

  it("writes no click when the subject follows the button", async () => {
    const r = await room();
    const row = await anaWrites(r);
    const res = await r.app.request(`/r/${row.slug}/go`, { as: r.bo.cookie });
    expect(res.headers.get("location")).toBe(STORE);
    expect(await visits(r.app, "click_offer")).toBe(0);
  });

  it("writes no visit for a HEAD request to the page or to the offer", async () => {
    const r = await room();
    const row = await anaWrites(r);
    expect((await r.app.request(`/r/${row.slug}`, { method: "HEAD" })).status).toBe(200);
    expect((await r.app.request(`/r/${row.slug}/go`, { method: "HEAD" })).status).toBe(302);
    expect(await visits(r.app, "open")).toBe(0);
    expect(await visits(r.app, "click_offer")).toBe(0);
  });

  it("never sends a friend to the stored link once the stamp no longer counts", async () => {
    const r = await room();
    const row = await anaWrites(r);
    await r.app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", r.app.clock.now, r.bo.person.id);
    const res = await r.app.request(`/r/${row.slug}/go`);
    expect(res.headers.get("location")).toBe(`/p/${r.bo.person.slug}`);
    expect(await visits(r.app, "click_offer")).toBe(0);
  });
});

describe("GET /me/links", () => {
  it("asks for a session", async () => {
    const r = await room();
    expect((await r.app.request("/me/links")).status).toBe(403);
  });

  it("shows the form for a counting stamp of mine with no link yet, and not after the link exists", async () => {
    const r = await room();
    const before = await (await r.app.request(`/me/links?stamp=${r.stamp.id}`, { as: r.ana.cookie })).text();
    expect(before).toContain("One sentence about meeting Bo Chen");
    expect(before).toContain(`value="${r.stamp.id}"`);

    const row = await anaWrites(r);
    const after = await (await r.app.request(`/me/links?stamp=${r.stamp.id}`, { as: r.ana.cookie })).text();
    expect(after).not.toContain("One sentence about meeting");
    expect(after).toContain("You already have a link for this meeting.");
    expect(after).toContain(`${TEST_ORIGIN}/r/${row.slug}`);
    expect(after).toContain('class="copy"');
    expect(after).toContain("opened 0 times, 0 clicks");
  });

  it("shows no form for a pending stamp or for someone else's stamp", async () => {
    const r = await room({ completed: false });
    const mine = await (await r.app.request(`/me/links?stamp=${r.stamp.id}`, { as: r.ana.cookie })).text();
    expect(mine).not.toContain("One sentence about meeting");
    const carl = await r.app.addPerson({ name: "Carl" });
    const theirs = await (await r.app.request(`/me/links?stamp=${r.stamp.id}`, { as: carl.cookie })).text();
    expect(theirs).not.toContain("One sentence about meeting");
  });

  it("shows what others wrote about me, with what it brought", async () => {
    const r = await room();
    const row = await anaWrites(r);
    await r.app.request(`/r/${row.slug}`);
    await r.app.request(`/r/${row.slug}/go`);
    const html = await (await r.app.request("/me/links", { as: r.bo.cookie })).text();
    expect(html).toContain("What others wrote about you");
    expect(html).toContain("Ana Souza</a> wrote:");
    expect(html).toContain("opened 1 time, 1 click");
  });

  it("lists, under From people you met, a link by someone I met about a third person, and not links by strangers", async () => {
    const r = await room();
    // Bo met Cleo too, and wrote about her.
    const cleo = await r.app.addPerson({ name: "Cleo Park" });
    await r.app.addCheckin(r.event.id, cleo.person.id);
    const boCleo = await r.app.addStamp(r.event.id, r.bo.person.id, cleo.person.id);
    const res = await r.app.request("/referrals", {
      as: r.bo.cookie,
      form: { stamp: boCleo.id, note: "Cleo runs the best pottery class in town." },
    });
    expect(res.status).toBe(303);
    // Dev, whom Ana never met, met Cleo and wrote about her.
    const dev = await r.app.addPerson({ name: "Dev Stranger" });
    await r.app.addCheckin(r.event.id, dev.person.id);
    const devCleo = await r.app.addStamp(r.event.id, dev.person.id, cleo.person.id);
    expect(
      (
        await r.app.request("/referrals", { as: dev.cookie, form: { stamp: devCleo.id, note: "Cleo glazes like nobody." } })
      ).status,
    ).toBe(303);

    const rows = await referrals(r.app);
    const byBo = rows.find((x) => x.author_id === r.bo.person.id);
    const byDev = rows.find((x) => x.author_id === dev.person.id);
    const html = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    const from = html.slice(html.indexOf("From people you met"));
    expect(from).toContain(`/r/${byBo?.slug}`);
    expect(from).toContain("Cleo runs the best pottery class in town.");
    expect(html).not.toContain(`/r/${byDev?.slug}`);
    expect(html).not.toContain("Dev Stranger");
  });

  it("leaves out of From people you met a person whose stamp with me no longer counts", async () => {
    const r = await room();
    const cleo = await r.app.addPerson({ name: "Cleo Park" });
    const other = await r.app.addEvent(r.host.person.id, { title: "Clay Night" });
    await r.app.addCheckin(other.id, r.bo.person.id);
    await r.app.addCheckin(other.id, cleo.person.id);
    const boCleo = await r.app.addStamp(other.id, r.bo.person.id, cleo.person.id);
    const note = "Cleo runs the best pottery class in town.";
    expect((await r.app.request("/referrals", { as: r.bo.cookie, form: { stamp: boCleo.id, note } })).status).toBe(303);

    const before = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    expect(before.slice(before.indexOf("From people you met"))).toContain(note);

    // The host removes Ana at Bread Night: her stamp with Bo no longer counts. Bo's link about Cleo still does.
    await r.app.db.run("UPDATE checkins SET removed_at = ? WHERE event_id = ? AND person_id = ?", r.app.clock.now, r.event.id, r.ana.person.id);
    const after = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    expect(after).not.toContain(note);
    expect(after).not.toContain("Cleo Park");
  });

  it("offers three ways to send my note, each carrying exactly the stored note", async () => {
    const r = await room();
    const row = await anaWrites(r);
    const html = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    const to = sendLinks(html);
    expect(paramOf(to.sms, "sms:?&", "body")).toBe(row.forward_note);
    expect(paramOf(to.whatsapp, "https://wa.me/?", "text")).toBe(row.forward_note);
    expect(paramOf(to.email, "mailto:?", "body")).toBe(row.forward_note);
    expect(html).toContain('<p class="small muted">Send it by</p><div class="row">');
    for (const label of ["Text", "WhatsApp", "Email"]) {
      expect(html).toMatch(new RegExp(`<a class="btn btn-quiet" href="[^"]*" rel="noopener noreferrer">${label}</a>`));
    }
  });

  it("keeps a hard sentence whole through the three addresses, and the page holds no raw <script>", async () => {
    const r = await room();
    const note = `Bo & me: #1 bread? 2+2 = 100% "yes" it's 🍞 <script>alert(1)</script>`;
    const written = await anaWrites(r, note);
    expect(written.note_raw).toBe(note);
    // cleanNote folds a typed line break into a space, but a note from the model may carry one: put it in the stored row.
    const forward = `${note}\nRead more: ${TEST_ORIGIN}/r/${written.slug}`;
    await r.app.db.run("UPDATE referrals SET forward_note = ? WHERE id = ?", forward, written.id);
    const row = { ...written, forward_note: forward };
    const html = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    expect(html).not.toContain("<script>");
    const to = sendLinks(html);
    expect(paramOf(to.sms, "sms:?&", "body")).toBe(row.forward_note);
    expect(paramOf(to.whatsapp, "https://wa.me/?", "text")).toBe(row.forward_note);
    expect(paramOf(to.email, "mailto:?", "body")).toBe(row.forward_note);
  });

  it("puts both names and the claim in the email's subject", async () => {
    const r = await room();
    await anaWrites(r);
    const html = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    const subject = paramOf(sendLinks(html).email, "mailto:?", "subject");
    expect(subject).toContain("Ana Souza");
    expect(subject).toContain("Bo Chen");
    expect(subject.replace(" Bo Chen", "")).toBe(`Ana Souza ${CLAIM}`);
  });

  it("makes the link an anchor to the friend's page that still shows its full address", async () => {
    const r = await room();
    const row = await anaWrites(r);
    const html = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    expect(html).toContain(`<p class="copy"><a href="/r/${row.slug}">${TEST_ORIGIN}/r/${row.slug}</a></p>`);
  });

  it("shows no way to send a link whose stamp was voided", async () => {
    const r = await room();
    const row = await anaWrites(r);
    await r.app.db.run("UPDATE checkins SET removed_at = ? WHERE person_id = ?", r.app.clock.now, r.bo.person.id);
    const html = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    expect(html).toContain(`${TEST_ORIGIN}/r/${row.slug}`);
    expect(html).toContain("This meeting no longer counts.");
    expect(html).not.toContain("sms:");
    expect(html).not.toContain("wa.me");
    expect(html).not.toContain("mailto:");
    expect(html).not.toContain("Send it by");
    expect(html).not.toContain(">Text</a>");
  });

  it("shows no way to send to a person with no links", async () => {
    const r = await room();
    const html = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    expect(html).toContain("No links yet.");
    expect(html).not.toContain("sms:");
    expect(html).not.toContain("wa.me");
    expect(html).not.toContain("mailto:");
  });

  it("does not list, under From people you met, a link about me", async () => {
    const r = await room();
    await r.app.request("/referrals", { as: r.bo.cookie, form: { stamp: r.stamp.id, note: "Ana knows her flour." } });
    const html = await (await r.app.request("/me/links", { as: r.ana.cookie })).text();
    const from = html.slice(html.indexOf("From people you met"));
    expect(from).not.toContain("Ana knows her flour.");
  });
});
