// Slice: near. The two phones of a stamp swap tokens and send a distance; the stamp page may show one line.
import { describe, expect, it } from "vitest";
import { NEAR_MAX_CM, NEAR_WINDOW_SECONDS } from "../../src/config";
import type { Stamp } from "../../src/types";
import { makeApp, type TestApp } from "../helpers/app";

interface Guest {
  cookie: string;
  id: string;
}

interface Pair {
  app: TestApp;
  ana: Guest;
  bruno: Guest;
  stranger: Guest;
  stamp: Stamp;
}

/** Ana and Bruno at an open event with a stamp (complete unless pending is asked for); Carla is checked in too. */
async function pair(input: { pending?: boolean } = {}): Promise<Pair> {
  const app = await makeApp();
  const host = await app.addPerson({ name: "Hana Host", root: true });
  const ana = await app.addPerson({ name: "Ana" });
  const bruno = await app.addPerson({ name: "Bruno" });
  const carla = await app.addPerson({ name: "Carla" });
  const event = await app.addEvent(host.person.id);
  for (const p of [ana, bruno, carla]) await app.addCheckin(event.id, p.person.id);
  const stamp = await app.addStamp(event.id, ana.person.id, bruno.person.id, { completed: !input.pending });
  const g = (p: { cookie: string; person: { id: string } }): Guest => ({ cookie: p.cookie, id: p.person.id });
  return { app, ana: g(ana), bruno: g(bruno), stranger: g(carla), stamp };
}

const tokenPath = (s: Stamp): string => `/stamps/${s.id}/near/token`;
const distancePath = (s: Stamp): string => `/stamps/${s.id}/near/distance`;
const nearPath = (s: Stamp): string => `/stamps/${s.id}/near`;

function postToken(p: Pair, who: Guest | null, token: string): Promise<Response> {
  return p.app.request(tokenPath(p.stamp), { form: { token }, ...(who ? { as: who.cookie } : {}) });
}

function postCm(p: Pair, who: Guest | null, cm: string): Promise<Response> {
  return p.app.request(distancePath(p.stamp), { form: { cm }, ...(who ? { as: who.cookie } : {}) });
}

async function near(p: Pair, who: Guest): Promise<{ peer_token: string | null; mine_cm: number | null; peer_cm: number | null }> {
  const res = await p.app.request(nearPath(p.stamp), { as: who.cookie });
  expect(res.status).toBe(200);
  return res.json();
}

async function rows(app: TestApp): Promise<string> {
  return JSON.stringify(await app.db.all("SELECT * FROM stamp_near ORDER BY stamp_id, person_id"));
}

const LINE = /The two phones measured each other about [0-9]+\.[0-9] m apart\./;

describe("who may use the three routes", () => {
  it("gives a stranger 404 on all three and writes nothing", async () => {
    const p = await pair();
    expect((await postToken(p, p.stranger, "AAAA")).status).toBe(404);
    expect((await postCm(p, p.stranger, "40")).status).toBe(404);
    expect((await p.app.request(nearPath(p.stamp), { as: p.stranger.cookie })).status).toBe(404);
    expect(await rows(p.app)).toBe("[]");
  });

  it("gives a request with no session 404 on all three and writes nothing", async () => {
    const p = await pair();
    expect((await postToken(p, null, "AAAA")).status).toBe(404);
    expect((await postCm(p, null, "40")).status).toBe(404);
    expect((await p.app.request(nearPath(p.stamp))).status).toBe(404);
    expect(await rows(p.app)).toBe("[]");
  });

  it("gives 404 for a stamp that does not exist", async () => {
    const p = await pair();
    expect((await p.app.request("/stamps/nope/near/token", { as: p.ana.cookie, form: { token: "AAAA" } })).status).toBe(404);
    expect((await p.app.request("/stamps/nope/near/distance", { as: p.ana.cookie, form: { cm: "4" } })).status).toBe(404);
    expect((await p.app.request("/stamps/nope/near", { as: p.ana.cookie })).status).toBe(404);
  });

  it("lets both people of the stamp in", async () => {
    const p = await pair();
    for (const who of [p.ana, p.bruno]) {
      const res = await postToken(p, who, "QUJD");
      expect(res.status).toBe(204);
      expect(await res.text()).toBe("");
      expect((await postCm(p, who, "40")).status).toBe(204);
    }
  });

  it("refuses a post from another site, and writes nothing", async () => {
    const p = await pair();
    const headers = { origin: "https://evil.example" };
    const a = await p.app.request(tokenPath(p.stamp), { as: p.ana.cookie, form: { token: "AAAA" }, headers });
    const b = await p.app.request(distancePath(p.stamp), { as: p.ana.cookie, form: { cm: "40" }, headers });
    expect(a.status).toBe(403);
    expect(b.status).toBe(403);
    expect(await rows(p.app)).toBe("[]");
  });
});

describe("the token", () => {
  it("accepts every base64 character, and up to 4096 of them", async () => {
    const p = await pair();
    const all = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/==";
    expect((await postToken(p, p.ana, all)).status).toBe(204);
    expect((await near(p, p.bruno)).peer_token).toBe(all);
    expect((await postToken(p, p.ana, "A".repeat(4096))).status).toBe(204);
  });

  it.each([
    ["too long", "A".repeat(4097)],
    ["empty", ""],
    ["a space inside", "AB CD"],
    ["a dash", "AB-CD"],
    ["an underscore", "AB_CD"],
    ["angle brackets", "<b>"],
    ["a letter outside A-Z", "ABCDé"],
  ])("refuses a token %s with 400 and one sentence", async (_name, token) => {
    const p = await pair();
    const res = await postToken(p, p.ana, token);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("This token is not valid.");
    expect(await rows(p.app)).toBe("[]");
  });

  it("refuses a post with no token field", async () => {
    const p = await pair();
    const res = await p.app.request(tokenPath(p.stamp), { as: p.ana.cookie, form: {} });
    expect(res.status).toBe(400);
  });

  it("replaces my token with a second post", async () => {
    const p = await pair();
    await postToken(p, p.ana, "Rmlyc3Q=");
    await postToken(p, p.ana, "U2Vjb25k");
    expect((await near(p, p.bruno)).peer_token).toBe("U2Vjb25k");
  });

  it("gives me the other person's token, never mine", async () => {
    const p = await pair();
    expect((await near(p, p.ana)).peer_token).toBeNull();
    await postToken(p, p.ana, "QW5h");
    expect((await near(p, p.ana)).peer_token).toBeNull();
    expect((await near(p, p.bruno)).peer_token).toBe("QW5h");
    await postToken(p, p.bruno, "QnJ1bm8=");
    expect((await near(p, p.ana)).peer_token).toBe("QnJ1bm8=");
    expect((await near(p, p.bruno)).peer_token).toBe("QW5h");
  });

  it("keeps a token and a distance side by side", async () => {
    const p = await pair();
    await postCm(p, p.ana, "50");
    await postToken(p, p.ana, "QW5h");
    expect(await near(p, p.bruno)).toEqual({ peer_token: "QW5h", mine_cm: null, peer_cm: 50 });
  });
});

describe("the window", () => {
  it("accepts both posts at the last second of the window, and refuses both one second later", async () => {
    const p = await pair();
    p.app.clock.now = p.stamp.created_at + NEAR_WINDOW_SECONDS;
    expect((await postToken(p, p.ana, "QW5h")).status).toBe(204);
    expect((await postCm(p, p.ana, "40")).status).toBe(204);
    const before = await rows(p.app);
    p.app.clock.now += 1;
    const late = await postToken(p, p.ana, "QnJ1bm8=");
    expect(late.status).toBe(400);
    expect(await late.text()).toContain("The phones can only measure in the first 5 minutes of a stamp.");
    expect((await postCm(p, p.ana, "10")).status).toBe(400);
    expect(await rows(p.app)).toBe(before);
  });

  it("still answers the GET after the window", async () => {
    const p = await pair();
    await postCm(p, p.ana, "40");
    p.app.clock.now += NEAR_WINDOW_SECONDS + 3600;
    expect(await near(p, p.ana)).toEqual({ peer_token: null, mine_cm: 40, peer_cm: null });
  });
});

describe("the distance", () => {
  it.each([
    ["a decimal", "4.5"],
    ["a negative number", "-1"],
    ["over 10000", "10001"],
    ["a word", "near"],
    ["empty", ""],
    ["an exponent", "1e3"],
    ["a sign", "+4"],
    ["a space inside", "4 5"],
    ["far too many digits", "000000000040"],
  ])("refuses %s with 400 and one sentence", async (_name, cm) => {
    const p = await pair();
    const res = await postCm(p, p.ana, cm);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("The distance must be a whole number of centimetres from 0 to 10000.");
    expect(await rows(p.app)).toBe("[]");
  });

  it("accepts 0 and 10000", async () => {
    const p = await pair();
    expect((await postCm(p, p.ana, "10000")).status).toBe(204);
    expect((await postCm(p, p.ana, "0")).status).toBe(204);
    expect((await near(p, p.ana)).mine_cm).toBe(0);
  });

  it("keeps the smallest value I sent", async () => {
    const p = await pair();
    await postCm(p, p.ana, "80");
    await postCm(p, p.ana, "35");
    await postCm(p, p.ana, "120");
    expect(await near(p, p.ana)).toEqual({ peer_token: null, mine_cm: 35, peer_cm: null });
    expect((await near(p, p.bruno)).peer_cm).toBe(35);
  });

  it("keeps my distance when I send a token after it", async () => {
    const p = await pair();
    await postCm(p, p.ana, "60");
    await postToken(p, p.ana, "QW5h");
    expect((await near(p, p.ana)).mine_cm).toBe(60);
  });
});

describe("GET /stamps/:stamp/near", () => {
  it("answers JSON that is never stored by a cache", async () => {
    const p = await pair();
    const res = await p.app.request(nearPath(p.stamp), { as: p.ana.cookie });
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ peer_token: null, mine_cm: null, peer_cm: null });
  });

  it("changes nothing", async () => {
    const p = await pair();
    await postToken(p, p.ana, "QW5h");
    await postCm(p, p.bruno, "40");
    const before = await rows(p.app);
    await near(p, p.ana);
    await near(p, p.bruno);
    await p.app.request(nearPath(p.stamp), { as: p.stranger.cookie });
    expect(await rows(p.app)).toBe(before);
  });
});

describe("the line on the stamp page", () => {
  async function pageAndLive(p: Pair, who: Guest): Promise<string[]> {
    const page = await p.app.request(`/stamps/${p.stamp.id}`, { as: who.cookie });
    const live = await p.app.request(`/stamps/${p.stamp.id}/live`, { as: who.cookie });
    expect(page.status).toBe(200);
    expect(live.status).toBe(200);
    return [await page.text(), await live.text()];
  }

  it("shows the larger of the two distances in metres, to both people, on the page and the fragment", async () => {
    const p = await pair();
    await postCm(p, p.ana, "35");
    await postCm(p, p.bruno, "22");
    for (const who of [p.ana, p.bruno]) {
      for (const html of await pageAndLive(p, who)) {
        expect(html).toContain("The two phones measured each other about 0.4 m apart.");
      }
    }
  });

  it("shows it with both values at the limit", async () => {
    const p = await pair();
    await postCm(p, p.ana, String(NEAR_MAX_CM));
    await postCm(p, p.bruno, String(NEAR_MAX_CM));
    for (const html of await pageAndLive(p, p.ana)) {
      expect(html).toContain(`about ${(NEAR_MAX_CM / 100).toFixed(1)} m apart.`);
    }
  });

  it("shows it on a pending stamp too", async () => {
    const p = await pair({ pending: true });
    await postCm(p, p.ana, "100");
    await postCm(p, p.bruno, "150");
    for (const html of await pageAndLive(p, p.bruno)) expect(html).toContain("about 1.5 m apart.");
  });

  it.each([
    ["no one sent a distance", [] as [string, string][]],
    ["only one person sent one", [["ana", "40"]] as [string, string][]],
    ["one is over the limit", [["ana", "40"], ["bruno", String(NEAR_MAX_CM + 1)]] as [string, string][]],
    ["both are over the limit", [["ana", "900"], ["bruno", "1000"]] as [string, string][]],
  ])("shows nothing when %s", async (_name, sends) => {
    const p = await pair();
    for (const [who, cm] of sends) await postCm(p, who === "ana" ? p.ana : p.bruno, cm);
    for (const who of [p.ana, p.bruno]) {
      for (const html of await pageAndLive(p, who)) expect(html).not.toMatch(LINE);
    }
  });

  it("leaves the page byte for byte as it was when the phones sent only tokens or a far distance", async () => {
    const p = await pair();
    const [pageBefore, liveBefore] = await pageAndLive(p, p.ana);
    await postToken(p, p.ana, "QW5h");
    await postToken(p, p.bruno, "QnJ1bm8=");
    await postCm(p, p.ana, "40");
    await postCm(p, p.bruno, "5000");
    const [pageAfter, liveAfter] = await pageAndLive(p, p.ana);
    expect(pageAfter).toBe(pageBefore);
    expect(liveAfter).toBe(liveBefore);
  });

  it("never names the other person's token on the page", async () => {
    const p = await pair();
    await postToken(p, p.bruno, "U2VjcmV0VG9rZW4=");
    for (const html of await pageAndLive(p, p.ana)) expect(html).not.toContain("U2VjcmV0VG9rZW4=");
  });
});

describe("a stamp never depends on the distance", () => {
  it("a pending stamp with a token and a distance can still be rejected", async () => {
    const p = await pair({ pending: true });
    await postToken(p, p.ana, "QW5h");
    await postCm(p, p.ana, "40");
    const res = await p.app.request(`/stamps/${p.stamp.id}/reject`, { as: p.ana.cookie, form: {} });
    expect(res.status).toBe(303);
    expect(await rows(p.app)).toBe("[]");
  });

  it("a pending stamp with no distance can still be confirmed by both", async () => {
    const p = await pair({ pending: true });
    for (const who of [p.ana, p.bruno]) {
      expect((await p.app.request(`/stamps/${p.stamp.id}/confirm`, { as: who.cookie, form: {} })).status).toBe(303);
    }
    const row = await p.app.db.first<Stamp>("SELECT * FROM stamps WHERE id = ?", p.stamp.id);
    expect(row?.completed_at).not.toBeNull();
  });
});

describe("words", () => {
  it("the sentences of this slice use none of the forbidden words", async () => {
    const p = await pair();
    await postCm(p, p.ana, "40");
    await postCm(p, p.bruno, "40");
    const texts = [
      await (await postToken(p, p.ana, "")).text(),
      await (await postCm(p, p.ana, "x")).text(),
      await (await p.app.request(`/stamps/${p.stamp.id}/live`, { as: p.ana.cookie })).text(),
    ];
    p.app.clock.now += NEAR_WINDOW_SECONDS + 1;
    texts.push(await (await postCm(p, p.ana, "4")).text());
    for (const text of texts) {
      expect(text).not.toMatch(/verified|proof|human|real person|trusted|certified/i);
    }
  });
});
