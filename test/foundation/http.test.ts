import { describe, expect, it, vi } from "vitest";
import { APP_NAME } from "../../src/brand";
import {
  CONTENT_SECURITY_POLICY,
  errorPage,
  isSameOrigin,
  readForm,
  redirect,
  respondHtml,
  withSecurityHeaders,
} from "../../src/lib/http";
import { h } from "../../src/ui/html";
import { brandMark } from "../../src/ui/logo";
import { makeApp, TEST_ORIGIN } from "../helpers/app";

function post(headers: Record<string, string>, body?: string): Request {
  return new Request(`${TEST_ORIGIN}/host`, { method: "POST", headers, body });
}

/**
 * A form post whose body arrives piece by piece, the way a body arrives from the network, with no Content-Length.
 * asked() is how many pieces the reader made the sender produce. ended() is true once the reader has taken the
 * body to its end. stopped() is true if the reader cut the body short instead.
 */
function postInPieces(pieces: Iterable<Uint8Array>): { req: Request; asked: () => number; ended: () => boolean; stopped: () => boolean } {
  const source = pieces[Symbol.iterator]();
  let asked = 0;
  let ended = false;
  let stopped = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = source.next();
      if (next.done) {
        ended = true;
        controller.close();
        return;
      }
      asked += 1;
      controller.enqueue(next.value);
    },
    cancel() {
      stopped = true;
    },
  });
  // Node asks for "duplex" when a body is a stream.
  const init: RequestInit & { duplex: "half" } = {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
    duplex: "half",
  };
  return { req: new Request(`${TEST_ORIGIN}/host`, init), asked: () => asked, ended: () => ended, stopped: () => stopped };
}

/** "note=" and then pieces of 16 KB: a form body that is too large, handed out one piece at a time. */
function* largeBody(pieces: number): Generator<Uint8Array> {
  yield new TextEncoder().encode("note=");
  for (let i = 0; i < pieces; i++) yield new Uint8Array(16 * 1024).fill(97);
}

const KB_64 = 64 * 1024;

describe("respondHtml", () => {
  it("is text/html in UTF-8, never cached, 200 unless told otherwise", async () => {
    const res = respondHtml(h`<p>${"hello"}</p>`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("<p>hello</p>");
  });

  it("takes a status and extra headers", () => {
    const res = respondHtml(h`<p>no</p>`, { status: 409, headers: { "x-extra": "1" } });
    expect(res.status).toBe(409);
    expect(res.headers.get("x-extra")).toBe("1");
  });

  it("does not let extra headers change the type or the caching", () => {
    const res = respondHtml(h`<p>x</p>`, { headers: { "content-type": "text/plain", "cache-control": "public, max-age=999" } });
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

describe("redirect", () => {
  it("is a 303 to the location, with no body", async () => {
    const res = redirect("/e/abc");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/e/abc");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.text()).toBe("");
  });

  it("sends the cookie when given one", () => {
    const res = redirect("/host", "thomas_key=abc; Path=/; HttpOnly");
    expect(res.headers.getSetCookie()).toEqual(["thomas_key=abc; Path=/; HttpOnly"]);
  });

  it("keeps its headers writable", () => {
    const res = redirect("/host");
    res.headers.set("x-later", "1");
    expect(res.headers.get("x-later")).toBe("1");
  });
});

describe("readForm", () => {
  const FORM = { "content-type": "application/x-www-form-urlencoded" };

  it("reads the fields of a form post and trims each value", async () => {
    const form = await readForm(post(FORM, "name=++Ana+Souza++&link=instagram.com%2Fana&note=a%26b%3Dc"));
    expect(form).toEqual({ name: "Ana Souza", link: "instagram.com/ana", note: "a&b=c" });
  });

  it("accepts the type with a charset", async () => {
    const form = await readForm(post({ "content-type": "application/x-www-form-urlencoded; charset=UTF-8" }, "name=Ana"));
    expect(form).toEqual({ name: "Ana" });
  });

  it("gives {} when there is no body", async () => {
    expect(await readForm(post(FORM))).toEqual({});
    expect(await readForm(new Request(`${TEST_ORIGIN}/host`))).toEqual({});
  });

  it("gives {} for another type", async () => {
    expect(await readForm(post({ "content-type": "application/json" }, '{"name":"Ana"}'))).toEqual({});
    expect(await readForm(post({ "content-type": "text/plain" }, "name=Ana"))).toEqual({});
    expect(await readForm(post({ "content-type": "multipart/form-data; boundary=x" }, "name=Ana"))).toEqual({});
  });

  it("keeps the last value of a field sent twice", async () => {
    expect(await readForm(post(FORM, "name=Ana&name=Bruno"))).toEqual({ name: "Bruno" });
  });

  it("gives an empty text for an empty field, and nothing for a field that was not sent", async () => {
    const form = await readForm(post(FORM, "name=&link=+++"));
    expect(form).toEqual({ name: "", link: "" });
    expect(form.note).toBeUndefined();
  });

  it("gives {} for a body far larger than any form of this app", async () => {
    expect(await readForm(post(FORM, `note=${"a".repeat(70_000)}`))).toEqual({});
  });

  it("cannot be used to change what every object inherits", async () => {
    const form = await readForm(post(FORM, "__proto__=x&name=Ana"));
    expect(form).toEqual({ name: "Ana" });
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(Object.getPrototypeOf(form)).toBe(Object.prototype);
  });

  it("reads a body over 64 KB with no Content-Length to its end, never cuts it short, and gives {}", async () => {
    // 16 MB in all: "note=" and 1000 pieces.
    const sent = postInPieces(largeBody(1000));
    expect(sent.req.headers.get("content-length")).toBeNull();
    expect(await readForm(sent.req)).toEqual({});
    // Under wrangler dev a body cut short (reader.cancel) made the next request fail. So every piece is taken.
    expect(sent.asked()).toBe(1001);
    expect(sent.ended()).toBe(true);
    expect(sent.stopped()).toBe(false);
    // And the reader is let go of: the body is finished and free.
    expect(sent.req.bodyUsed).toBe(true);
    expect(sent.req.body?.locked).toBe(false);
  });

  it("keeps nothing of a body past 64 KB: no piece after the limit is turned into text", async () => {
    const handedOut = new Set<unknown>();
    function* pieces(): Generator<Uint8Array> {
      for (const piece of largeBody(1000)) {
        handedOut.add(piece);
        yield piece;
      }
    }
    const decode = vi.spyOn(TextDecoder.prototype, "decode");
    try {
      expect(await readForm(postInPieces(pieces()).req)).toEqual({});
      expect(handedOut.size).toBe(1001);
      const turnedIntoText = decode.mock.calls.reduce((bytes, [piece]) => bytes + (handedOut.has(piece) ? (piece as Uint8Array).byteLength : 0), 0);
      // "note=" and the three pieces of 16 KB that came before the limit. The fourth passes it; that one and the 996 after it are only passed over.
      expect(turnedIntoText).toBe(5 + 3 * 16 * 1024);
      expect(turnedIntoText).toBeLessThanOrEqual(KB_64);
    } finally {
      decode.mockRestore();
    }
  });

  it("still answers the next form and the next page after a body that was too large", async () => {
    const app = await makeApp();
    const sent = postInPieces(largeBody(13));
    expect(await readForm(sent.req)).toEqual({});
    expect(sent.ended()).toBe(true);
    expect(await readForm(post(FORM, "name=++Ana+Souza++&link=instagram.com%2Fana"))).toEqual({ name: "Ana Souza", link: "instagram.com/ana" });
    expect(await readForm(postInPieces([new TextEncoder().encode("name=Ana")]).req)).toEqual({ name: "Ana" });
    expect((await app.request("/")).status).toBe(200);
  });

  it("gives {} for a body that breaks half-way, never half a form", async () => {
    function* pieces(): Generator<Uint8Array> {
      yield new TextEncoder().encode("name=Ana&note=");
      throw new Error("the connection broke");
    }
    const sent = postInPieces(pieces());
    expect(await readForm(sent.req)).toEqual({});
    expect(sent.asked()).toBe(1);
    expect(sent.req.body?.locked).toBe(false);
  });

  it("counts the limit in bytes, not in characters", async () => {
    // "é" is one character and two bytes: 40 005 characters, 80 005 bytes.
    const body = `note=${"é".repeat(40_000)}`;
    expect(body.length).toBeLessThan(KB_64);
    expect(new TextEncoder().encode(body).byteLength).toBeGreaterThan(KB_64);
    expect(await readForm(post(FORM, body))).toEqual({});
  });

  it("takes a body of exactly 64 KB and refuses one byte more", async () => {
    const fits = `note=${"a".repeat(KB_64 - 5)}`;
    expect((await readForm(post(FORM, fits))).note).toHaveLength(KB_64 - 5);
    expect(await readForm(post(FORM, `${fits}a`))).toEqual({});
    // The same in characters of three bytes: 21 844 of them and "n=" are 65 534 bytes, one more is 65 537.
    expect((await readForm(post(FORM, `n=${"€".repeat(21_844)}`))).n).toHaveLength(21_844);
    expect(await readForm(post(FORM, `n=${"€".repeat(21_845)}`))).toEqual({});
  });

  it("refuses a Content-Length over 64 KB without reading the body", async () => {
    const req = post({ ...FORM, "content-length": "70000" }, "name=Ana");
    expect(await readForm(req)).toEqual({});
    expect(req.bodyUsed).toBe(false);
  });

  it("does not trust a Content-Length that says the body is small", async () => {
    expect(await readForm(post({ ...FORM, "content-length": "8" }, `note=${"a".repeat(70_000)}`))).toEqual({});
  });

  it("reads a form that arrives in pieces, even when a piece ends in the middle of a character", async () => {
    const bytes = new TextEncoder().encode("name=++Zoé+Müller++&link=instagram.com%2Fzoe");
    // 0xC3 is the first of the two bytes of "é". The first piece ends between them, the second between the two bytes of "ü".
    const cut = bytes.indexOf(0xc3) + 1;
    const sent = postInPieces([bytes.slice(0, cut), bytes.slice(cut, cut + 4), bytes.slice(cut + 4)]);
    expect(await readForm(sent.req)).toEqual({ name: "Zoé Müller", link: "instagram.com/zoe" });
    expect(sent.asked()).toBe(3);
  });

  it("gives {} for a body that was already read", async () => {
    const req = post(FORM, "name=Ana");
    await req.text();
    expect(await readForm(req)).toEqual({});
  });
});

describe("errorPage", () => {
  it("is a whole page with the status and the sentence", async () => {
    const res = errorPage(404, "This page does not exist.");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await res.text();
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain(`<a class="brand" href="/">${brandMark()}${APP_NAME}</a>`);
    expect(html).toContain('<p class="error">This page does not exist.</p>');
  });

  it("shows no session: the navigation of a signed-in person is not there", async () => {
    expect(await errorPage(403, "No.").text()).not.toContain('href="/me/links"');
  });

  it("escapes the sentence", async () => {
    const html = await errorPage(400, "<script>alert(1)</script>").text();
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)");
  });

  it("gives a way back", async () => {
    expect(await errorPage(500, "Something broke on our side. Try again.").text()).toMatch(/<a class="btn btn-quiet" href="\/">[^<]+<\/a>/);
  });
});

describe("isSameOrigin", () => {
  it("is true when the Origin header equals our origin", () => {
    expect(isSameOrigin(post({ origin: TEST_ORIGIN }), TEST_ORIGIN)).toBe(true);
  });

  it("is false for a foreign Origin", () => {
    expect(isSameOrigin(post({ origin: "https://evil.example" }), TEST_ORIGIN)).toBe(false);
  });

  it("is false for an Origin that only looks like ours", () => {
    for (const origin of [
      `${TEST_ORIGIN}.evil.example`,
      `${TEST_ORIGIN}:8443`,
      TEST_ORIGIN.replace("https://", "http://"),
      TEST_ORIGIN.replace("https://", "https://www."),
      `${TEST_ORIGIN}/`,
      "",
    ]) {
      expect(isSameOrigin(post({ origin }), TEST_ORIGIN), origin).toBe(false);
    }
  });

  it('is false for "Origin: null", whatever else the request says', () => {
    expect(isSameOrigin(post({ origin: "null" }), TEST_ORIGIN)).toBe(false);
    expect(isSameOrigin(post({ origin: "null", "sec-fetch-site": "same-origin" }), TEST_ORIGIN)).toBe(false);
  });

  it("with no Origin header, is true only when Sec-Fetch-Site is same-origin", () => {
    expect(isSameOrigin(post({ "sec-fetch-site": "same-origin" }), TEST_ORIGIN)).toBe(true);
    for (const site of ["cross-site", "same-site", "none", "SAME-ORIGIN ", ""]) {
      expect(isSameOrigin(post({ "sec-fetch-site": site }), TEST_ORIGIN), site).toBe(false);
    }
  });

  it("is false with neither header", () => {
    expect(isSameOrigin(post({}), TEST_ORIGIN)).toBe(false);
  });

  it("a foreign Origin is not saved by Sec-Fetch-Site", () => {
    expect(isSameOrigin(post({ origin: "https://evil.example", "sec-fetch-site": "same-origin" }), TEST_ORIGIN)).toBe(false);
  });

  it("reads our own origin the way a browser writes it", () => {
    expect(isSameOrigin(post({ origin: "https://thomas.test" }), "https://Thomas.TEST")).toBe(true);
    expect(isSameOrigin(post({ origin: "https://thomas.test" }), "https://thomas.test:443")).toBe(true);
    expect(isSameOrigin(post({ origin: "http://localhost:8787" }), "http://localhost:8787")).toBe(true);
    expect(isSameOrigin(post({ origin: "http://localhost:8788" }), "http://localhost:8787")).toBe(false);
  });
});

describe("withSecurityHeaders", () => {
  it("sets the five headers", () => {
    const res = withSecurityHeaders(new Response("x"));
    expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
  });

  it("keeps the status, the body and the other headers", async () => {
    const res = withSecurityHeaders(respondHtml(h`<p>kept</p>`, { status: 410, headers: { "x-extra": "1" } }));
    expect(res.status).toBe(410);
    expect(await res.text()).toBe("<p>kept</p>");
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-extra")).toBe("1");
  });

  it("a redirect keeps its Location and its Set-Cookie", () => {
    const res = withSecurityHeaders(redirect("/e/abc", "thomas_key=abc; Path=/; HttpOnly"));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/e/abc");
    expect(res.headers.getSetCookie()).toEqual(["thomas_key=abc; Path=/; HttpOnly"]);
    expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
  });

  it("keeps two cookies as two cookies", () => {
    const first = new Response(null, { status: 303, headers: { location: "/x" } });
    first.headers.append("set-cookie", "a=1; Path=/");
    first.headers.append("set-cookie", "b=2; Path=/");
    expect(withSecurityHeaders(first).headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
  });

  it("works on a response whose headers cannot be written", async () => {
    const fixed = Response.redirect("https://stan.store/ana", 302);
    expect(() => fixed.headers.set("x", "y")).toThrow();
    const res = withSecurityHeaders(fixed);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://stan.store/ana");
    expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });

  it("does not let a response keep a weaker policy of its own", () => {
    const res = withSecurityHeaders(new Response("x", { headers: { "content-security-policy": "default-src *", "x-frame-options": "ALLOWALL" } }));
    expect(res.headers.get("content-security-policy")).toBe(CONTENT_SECURITY_POLICY);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });

  // Under "no-referrer" a browser sends "Origin: null" with every form post (the Fetch standard, "append a
  // request Origin header"), and isSameOrigin refuses it: no form of the app would work in a real browser.
  // "same-origin" sends no Referer to another site either, and keeps the Origin of our own forms.
  it("uses a referrer policy that keeps codes from other sites without breaking our own forms", () => {
    const policy = withSecurityHeaders(new Response("x")).headers.get("referrer-policy");
    expect(policy).not.toBe("no-referrer");
    expect(policy).toBe("same-origin");
    expect(isSameOrigin(post({ origin: "null" }), TEST_ORIGIN)).toBe(false);
  });
});
