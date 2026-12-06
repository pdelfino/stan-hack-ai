import { describe, expect, it } from "vitest";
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
import { TEST_ORIGIN } from "../helpers/app";

function post(headers: Record<string, string>, body?: string): Request {
  return new Request(`${TEST_ORIGIN}/host`, { method: "POST", headers, body });
}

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
});

describe("errorPage", () => {
  it("is a whole page with the status and the sentence", async () => {
    const res = errorPage(404, "This page does not exist.");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await res.text();
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain(`<a class="brand" href="/">${APP_NAME}</a>`);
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
