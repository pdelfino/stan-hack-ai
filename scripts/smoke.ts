// make smoke: one whole meeting over plain HTTP against a running app, then a cleanup of every row it made.
//   BASE_URL=http://127.0.0.1:8805 SMOKE_DB=local SMOKE_DIR=. npx tsx scripts/smoke.ts
// SMOKE_DB is the database the cleanup uses. Unset, it is local for BASE_URL on 127.0.0.1 or localhost and remote
// for any other host. The first line printed names it.
// Prints "ok   <step>" or "FAIL <step>: <what was seen>" per step. Exit 0 only when every step passed and
// the cleanup ran. Never prints a cookie, a ticket or a code: at most a length or the last 4 characters.
import { randomInt } from "node:crypto";
import { BADGE_NAME } from "../src/brand";
import { Browser, type Reply } from "./smoke/browser";
import { d1, list, lit, type Where } from "./smoke/d1";
import { findPath, glimpse, hrefs, inputValue, textOf } from "./smoke/html";

const SLUG = /^[a-z0-9-]+$/;
const ID = /^[a-z2-7]{12}$/;

class Seen extends Error {}

/** Throws with what was seen when ok is false. */
function need(ok: unknown, seen: string): asserts ok {
  if (!ok) throw new Seen(seen);
}

function said(reply: Reply): string {
  return `status ${reply.status}${reply.location ? ` to ${reply.location}` : ""}, "${glimpse(reply.body, 90)}"`;
}

/** The run's tag: n characters from a-z and 0-9, in every name this run makes. */
function randomTag(n: number): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < n; i++) out += chars[randomInt(chars.length)];
  return out;
}

/** Adds to the cleanup the people named exactly name (a name of this run); returns how many there are. */
function collectByName(name: string): number {
  need(/^Smoke [A-Za-z]+ [a-z0-9]{8}$/.test(name), "a name outside this run's pattern");
  const rows = d1(dir, where, `SELECT slug FROM people WHERE name = ${lit(name)}`)[0] ?? [];
  for (const row of rows) if (typeof row.slug === "string" && SLUG.test(row.slug)) made.slugs.add(row.slug);
  return rows.length;
}

function last4(value: string): string {
  return `...${value.slice(-4)} (${value.length} chars)`;
}

// ---------- settings ----------

const baseText = process.env.BASE_URL ?? "";
let base: URL;
try {
  base = new URL(baseText);
} catch {
  console.error("BASE_URL is required, for example BASE_URL=http://127.0.0.1:8805");
  process.exit(1);
}
// The database the operator's step and the cleanup use. SMOKE_DB when it is set. Otherwise the one that goes with
// BASE_URL: the local database for an app on this machine, the remote one for any other host. A run against the
// public link must never make its rows there and clean the local database.
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost"]);
const localApp = LOCAL_HOSTS.has(base.hostname);
const chosen = process.env.SMOKE_DB || undefined;
const where = (chosen ?? (localApp ? "local" : "remote")) as Where;
if (where !== "local" && where !== "remote") {
  console.error("SMOKE_DB is local or remote");
  process.exit(1);
}
const whereFrom = chosen === undefined ? `from the host of BASE_URL, ${base.hostname}` : "set by SMOKE_DB";
const dir = process.env.SMOKE_DIR ?? process.cwd();

// ---------- what this run made (the cleanup deletes only these) ----------

const made = { slugs: new Set<string>(), events: new Set<string>(), nonces: new Set<string>() };

const failed: string[] = [];

async function step(what: string, body: () => Promise<string | undefined>): Promise<boolean> {
  try {
    const extra = await body();
    console.log(`ok   ${what}${extra ? `: ${extra}` : ""}`);
    return true;
  } catch (err) {
    const seen = err instanceof Error ? err.message : String(err);
    console.log(`FAIL ${what}: ${seen}`);
    failed.push(what);
    return false;
  }
}

/** The slug of the signed-in person, read from /me. */
async function slugOf(person: Browser): Promise<string> {
  const me = await person.get("/me");
  need(me.status === 200, `/me for ${person.label}: ${said(me)}`);
  const path = findPath(me.body, base, /^\/p\/[a-z0-9-]+$/);
  need(path, `/me for ${person.label} shows no /p/ link`);
  const slug = path.slice(3);
  need(SLUG.test(slug), `a slug with unexpected characters for ${person.label}`);
  return slug;
}

/** The path that comes after a 303, or a failure with what came instead. */
function redirectedTo(reply: Reply, pattern: RegExp, what: string): string {
  need(reply.status === 303 && reply.location, `${what}: ${said(reply)}`);
  const path = new URL(reply.location, base).pathname;
  need(pattern.test(path), `${what}: went to ${path}`);
  return path;
}

// ---------- the people ----------

const tag = randomTag(8);
const hostName = `Smoke Host ${tag}`;
const anaName = `Smoke Ana ${tag}`;
const beaName = `Smoke Bea ${tag}`;
const strayName = `Smoke Stray ${tag}`;
/** Every name this run gives a person. The cleanup looks people up by these too. */
const RUN_NAMES = [hostName, anaName, beaName, strayName];
const host = new Browser(base, "the host");
const ana = new Browser(base, "Ana");
const bea = new Browser(base, "Bea");
const slugs = { host: "", ana: "", bea: "" };
let eventId = "";
let stampId = "";
let anaTicket = "";
let anaDoor: ReturnType<Browser["take"]>;
let referralSlug = "";
const note = `We met at the smoke table and talked about bread, run ${tag}.`;

async function checkIn(guest: Browser, name: string): Promise<string> {
  const fragment = await host.get(`/e/${eventId}/host/code`);
  need(fragment.status === 200, `the host's code fragment: ${said(fragment)}`);
  const door = findPath(fragment.body, base, /^\/c\/[^/]+$/);
  need(door, `no door link in the host's code fragment: "${glimpse(fragment.body)}"`);
  const landing = await guest.get(door);
  need(landing.status === 200, `the door link for ${guest.label}: ${said(landing)}`);
  need(guest.has("thomas_door"), `the door set no thomas_door cookie for ${guest.label}`);
  const ticket = inputValue(landing.body, "ticket");
  need(ticket, `no ticket in the door form for ${guest.label}`);
  if (guest === ana) {
    anaTicket = ticket;
    anaDoor = guest.take("thomas_door");
  }
  const door1 = guest.take("thomas_door");
  if (door1) made.nonces.add(door1.value);
  const sent = await guest.post("/c", { ticket, name });
  redirectedTo(sent, new RegExp(`^/e/${eventId}$`), `check-in of ${guest.label}`);
  need(guest.has("thomas_key"), `no thomas_key cookie after the check-in of ${guest.label}`);
  return `ticket ${last4(ticket)}`;
}

async function meeting(): Promise<void> {
  const ok1 = await step(`1. a host signs up as "${hostName}"`, async () => {
    const sent = await host.post("/host", { name: hostName });
    redirectedTo(sent, /^\/host$/, "POST /host");
    need(host.has("thomas_key"), "POST /host set no thomas_key cookie");
    slugs.host = await slugOf(host);
    made.slugs.add(slugs.host);
    return `slug ${slugs.host}`;
  });
  if (!ok1) return;

  const ok2 = await step("2. the operator approves the host (is_root = 1)", async () => {
    need(SLUG.test(slugs.host), "the host's slug has unexpected characters");
    d1(dir, where, `UPDATE people SET is_root = 1 WHERE slug = ${lit(slugs.host)} AND name = ${lit(hostName)}`);
    const rows = d1(dir, where, `SELECT is_root FROM people WHERE slug = ${lit(slugs.host)}`)[0] ?? [];
    need(rows.length === 1 && Number(rows[0]?.is_root) === 1, `${rows.length} people with that slug, is_root ${rows[0]?.is_root}`);
    const page = await host.get("/host");
    need(page.body.includes('action="/events"'), `/host shows no form to open an event: "${glimpse(page.body)}"`);
    return undefined;
  });
  if (!ok2) return;

  const ok3 = await step("3. the host opens an event and gets the host's screen", async () => {
    const sent = await host.post("/events", { title: `Smoke test ${tag}`, city: "Toronto", hours: "1" });
    const path = redirectedTo(sent, /^\/e\/[a-z2-7]{12}\/host$/, "POST /events");
    eventId = path.split("/")[2] as string;
    made.events.add(eventId);
    const screen = await host.get(path);
    need(screen.status === 200, `the host's screen: ${said(screen)}`);
    need(screen.body.includes(`/e/${eventId}/host/code`), "the host's screen does not poll its code");
    return `event ${eventId}`;
  });
  if (!ok3) return;

  const ok4 = await step("4. Ana and Bea read the door link, open it and check in", async () => {
    const a = await checkIn(ana, anaName);
    slugs.ana = await slugOf(ana);
    made.slugs.add(slugs.ana);
    const b = await checkIn(bea, beaName);
    slugs.bea = await slugOf(bea);
    made.slugs.add(slugs.bea);
    return `Ana ${slugs.ana} (${a}), Bea ${slugs.bea} (${b})`;
  });
  if (!ok4) return;

  await step("5. the same ticket posted again is refused and makes no second person", async () => {
    need(anaDoor, "no door cookie was kept from Ana's scan");
    const replay = new Browser(base, "a replay");
    replay.put("thomas_door", anaDoor);
    const again = await replay.post("/c", { ticket: anaTicket, name: anaName });
    need(again.status >= 400 && again.status < 500, `the replay: ${said(again)}`);
    need(!replay.has("thomas_key"), "the replay was given an account cookie");
    const named = collectByName(anaName);
    need(named === 1, `${named} people are named "${anaName}"`);
    return `status ${again.status}`;
  });

  const ok6 = await step("6. Ana shows her code, Bea scans it, both see the same four characters, both confirm", async () => {
    const page = await ana.get(`/e/${eventId}/code`);
    need(page.status === 200, `Ana's code page: ${said(page)}`);
    const scan = findPath(page.body, base, /^\/s\/[^/]+$/);
    need(scan, `no scan link on Ana's code page: "${glimpse(page.body)}"`);
    const landing = await bea.get(scan);
    need(landing.status === 200, `Bea opens the scan link: ${said(landing)}`);
    const ticket = inputValue(landing.body, "ticket");
    need(ticket, "no ticket on Bea's scan page");
    const started = await bea.post("/s", { ticket });
    const path = redirectedTo(started, /^\/stamps\/[a-z2-7]{12}$/, "POST /s");
    stampId = path.split("/")[2] as string;
    const pageBea = await bea.get(path);
    const pageAna = await ana.get(path);
    const codeBea = textOf(pageBea.body, "code");
    const codeAna = textOf(pageAna.body, "code");
    need(codeBea && /^[A-Z0-9]{4}$/.test(codeBea), `Bea's stamp page shows no four characters: ${said(pageBea)}`);
    need(codeAna === codeBea, `the two stamp pages differ (Ana's has ${codeAna?.length ?? 0} characters)`);
    for (const person of [ana, bea]) {
      const confirmed = await person.post(`/stamps/${stampId}/confirm`, {});
      redirectedTo(confirmed, new RegExp(`^/stamps/${stampId}$`), `${person.label} confirms`);
    }
    const done = await bea.get(path);
    need(!done.body.includes('class="code"'), `the stamp still shows a code after both confirmed: "${glimpse(done.body)}"`);
    return `stamp ${stampId}`;
  });
  if (!ok6) return;

  await step(`7. each guest's public page, with no cookie, shows ${BADGE_NAME}`, async () => {
    const stranger = new Browser(base, "a stranger");
    for (const [label, slug] of [
      ["Ana", slugs.ana],
      ["Bea", slugs.bea],
    ] as const) {
      const page = await stranger.get(`/p/${slug}`);
      need(page.status === 200, `${label}'s page: ${said(page)}`);
      need(textOf(page.body, "badge-mark") === BADGE_NAME, `${label}'s page shows "${textOf(page.body, "badge-mark")}"`);
    }
    const hostPage = await stranger.get(`/p/${slugs.host}`);
    const mark = textOf(hostPage.body, "badge-mark");
    const detail = textOf(hostPage.body, "badge-detail");
    return `the host's page shows "${mark ?? "no badge"}"${detail ? ` (${detail})` : ""}, status ${hostPage.status}`;
  });

  await step("8. the host's room lists both guests and the trust fragment answers 200", async () => {
    const room = await host.get(`/e/${eventId}/host/room`);
    need(room.status === 200, `the room: ${said(room)}`);
    need(room.body.includes(anaName) && room.body.includes(beaName), `the room shows "${glimpse(room.body)}"`);
    const trust = await host.get(`/e/${eventId}/host/trust`);
    need(trust.status === 200, `the trust fragment: ${said(trust)}`);
    return undefined;
  });

  await step("9. Bea writes one sentence about Ana and gets a link with three send links", async () => {
    const sent = await bea.post("/referrals", { stamp: stampId, note });
    redirectedTo(sent, /^\/me\/links$/, "POST /referrals");
    const links = await bea.get("/me/links");
    need(links.status === 200, `/me/links: ${said(links)}`);
    const path = findPath(links.body, base, /^\/r\/[^/]+$/);
    need(path, `no /r/ link on /me/links: "${glimpse(links.body)}"`);
    referralSlug = path.slice(3);
    const all = hrefs(links.body);
    const sends = [
      all.some((href) => href.startsWith("sms:")),
      all.some((href) => href.startsWith("https://wa.me/")),
      all.some((href) => href.startsWith("mailto:")),
    ];
    need(sends.every(Boolean), `send links found (text, WhatsApp, email): ${sends.join(", ")}`);
    const stranger = new Browser(base, "a stranger");
    const page = await stranger.get(path);
    need(page.status === 200, `${path} with no cookie: ${said(page)}`);
    need(page.body.includes(note), `${path} does not hold the sentence: "${glimpse(page.body)}"`);
    const go = await stranger.get(`${path}/go`);
    need(go.status === 302, `${path}/go: ${said(go)}`);
    const rows = d1(dir, where, `SELECT note_source FROM referrals WHERE slug = ${lit(referralSlug)}`)[0] ?? [];
    const source = String(rows[0]?.note_source ?? "none");
    if (process.env.SMOKE_EXPECT_MODEL === "1") {
      need(source === "model", `the note was written by: ${source}, and SMOKE_EXPECT_MODEL=1 wants model`);
    }
    return `link /r/${referralSlug}, /go to ${go.location}, the note was written by: ${source}`;
  });
}

async function always(): Promise<void> {
  await step("10. a POST with no Origin and one from another site are refused", async () => {
    for (const [label, origin] of [
      ["no Origin", null],
      ["another site", "https://smoke-elsewhere.example"],
    ] as const) {
      const stranger = new Browser(base, label);
      let sent: Reply;
      try {
        sent = await stranger.post("/host", { name: strayName }, origin);
      } finally {
        // A broken origin rule makes a person: it goes in the cleanup, found by this run's exact name.
        const stray = collectByName(strayName);
        need(stray === 0, `${label}: ${stray} people named "${strayName}" were made (they go in the cleanup)`);
      }
      need(sent.status >= 400 && sent.status < 500, `${label}: ${said(sent)}`);
      need(!stranger.has("thomas_key"), `${label} was given an account cookie`);
    }
    return undefined;
  });

  await step("11. /, /about, /lab, /app.css and /app.js answer 200", async () => {
    const stranger = new Browser(base, "a stranger");
    const bad: string[] = [];
    for (const path of ["/", "/about", "/lab", "/app.css", "/app.js"]) {
      const reply = await stranger.get(path);
      if (reply.status !== 200) bad.push(`${path} ${reply.status}`);
    }
    need(bad.length === 0, bad.join(", "));
    return undefined;
  });
}

// ---------- cleanup ----------

/** The tables in the order the foreign keys need, each with the rows of this run. P: people ids, E: event ids. */
function plan(P: string, E: string, N: string): [table: string, where: string][] {
  const stamps = `SELECT id FROM stamps WHERE event_id IN ${E} OR a_id IN ${P} OR b_id IN ${P}`;
  const referrals = `SELECT id FROM referrals WHERE author_id IN ${P} OR subject_id IN ${P} OR stamp_id IN (${stamps})`;
  return [
    ["visits", `referral_id IN (${referrals})`],
    ["referrals", `id IN (${referrals})`],
    ["stamps", `id IN (${stamps})`],
    ["checkins", `event_id IN ${E} OR person_id IN ${P}`],
    ["flags", `person_id IN ${P}`],
    ["person_keys", `person_id IN ${P}`],
    ["events", `id IN ${E} OR host_id IN ${P}`],
    ["people", `id IN ${P}`],
    ["spent_tickets", `nonce IN ${N}`],
  ];
}

function cleanup(): boolean {
  try {
    const slugsList = [...made.slugs].filter((slug) => SLUG.test(slug));
    // Every person this run makes is also found by the exact name it was given (each carries the run's tag): a
    // failure after the POST that made a person and before their slug was read leaves no row behind.
    const names = list(RUN_NAMES);
    const found = d1(dir, where, `SELECT id, slug, name FROM people WHERE slug IN ${list(slugsList)} OR name IN ${names}`)[0] ?? [];
    // Only people of this run: a slug we collected or a name of this run, and a name that starts with "Smoke ".
    const ids = found
      .filter((row) => typeof row.name === "string" && row.name.startsWith("Smoke ") && ID.test(String(row.id)))
      .map((row) => String(row.id));
    const events = [...made.events].filter((id) => ID.test(id));
    const nonces = [...made.nonces].filter((nonce) => /^[a-z2-7]{12}$/.test(nonce));
    const steps = plan(list(ids), list(events), list(nonces));
    const count = (): number[] =>
      d1(dir, where, steps.map(([table, cond]) => `SELECT COUNT(*) AS n FROM ${table} WHERE ${cond}`).join("; ")).map(
        (rows) => Number(rows[0]?.n ?? 0),
      );
    const before = count();
    d1(dir, where, steps.map(([table, cond]) => `DELETE FROM ${table} WHERE ${cond}`).join("; "));
    const after = count();
    const line = steps.map(([table], i) => `${table} ${(before[i] ?? 0) - (after[i] ?? 0)}`).join(", ");
    need(
      after.every((n) => n === 0),
      `rows left after the delete: ${steps.map(([t], i) => `${t} ${after[i]}`).join(", ")}`,
    );
    console.log(`ok   cleanup (${where}): ${line}`);
    return true;
  } catch (err) {
    console.log(`FAIL cleanup (${where}): ${err instanceof Error ? err.message : String(err)}`);
    failed.push("cleanup");
    return false;
  }
}

// ---------- run ----------

console.log(`make smoke against ${base.origin}, database ${where} (${whereFrom}), run ${tag}`);
if (localApp !== (where === "local")) {
  console.log(`note: the app is ${localApp ? "on this machine" : "not on this machine"} and the database is ${where}: check that they are the same app`);
}
try {
  await meeting();
  await always();
} catch (err) {
  console.log(`FAIL the run stopped: ${err instanceof Error ? err.message : String(err)}`);
  failed.push("the run");
}
const cleaned = cleanup();
if (failed.length === 0 && cleaned) {
  console.log("smoke: every step passed");
  process.exit(0);
}
console.log(`smoke: failed: ${failed.join("; ")}`);
process.exit(1);
