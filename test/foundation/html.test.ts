import { describe, expect, it } from "vitest";
import { esc, h, raw, SafeHtml } from "../../src/ui/html";

describe("esc", () => {
  it("escapes the five characters that can leave text or a quoted attribute", () => {
    expect(esc(`&<>"'`)).toBe("&amp;&lt;&gt;&quot;&#39;");
  });

  it("escapes an ampersand that is already part of an entity", () => {
    expect(esc("&lt;")).toBe("&amp;lt;");
  });

  it("leaves other text as it is", () => {
    expect(esc("Ana Souza, 42 · é 🙂")).toBe("Ana Souza, 42 · é 🙂");
  });
});

describe("h", () => {
  it("escapes <script> in text", () => {
    const name = "<script>alert(1)</script>";
    const html = h`<p>${name}</p>`.value;
    expect(html).toBe("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
    expect(html).not.toContain("<script");
  });

  it("escapes double and single quotes in an attribute value", () => {
    const value = `" onmouseover="alert(1)`;
    const html = h`<input value="${value}">`.value;
    expect(html).toBe("<input value=\"&quot; onmouseover=&quot;alert(1)\">");
    expect(h`<a title='${"it's"}'>x</a>`.value).toBe("<a title='it&#39;s'>x</a>");
  });

  it("escapes ampersands in text and in attribute values", () => {
    expect(h`<p>${"Tom & Jerry"}</p>`.value).toBe("<p>Tom &amp; Jerry</p>");
    expect(h`<a href="${"/x?a=1&b=2"}">x</a>`.value).toBe('<a href="/x?a=1&amp;b=2">x</a>');
  });

  it("inserts a SafeHtml as it is", () => {
    const inner = h`<b>${"bold"}</b>`;
    expect(h`<p>${inner}</p>`.value).toBe("<p><b>bold</b></p>");
    expect(h`<p>${raw("<i>ours</i>")}</p>`.value).toBe("<p><i>ours</i></p>");
  });

  it("does not escape twice when templates are nested", () => {
    const name = "A & B";
    expect(h`<ul>${h`<li>${name}</li>`}</ul>`.value).toBe("<ul><li>A &amp; B</li></ul>");
  });

  it("handles each item of an array by the same rules and joins them with nothing", () => {
    const items = ["<a>", h`<b>ok</b>`, null, 7, ["<i>", raw("<u>")]];
    expect(h`<p>${items}</p>`.value).toBe("<p>&lt;a&gt;<b>ok</b>7&lt;i&gt;<u></p>");
    expect(h`<ul>${["x", "y"].map((item) => h`<li>${item}</li>`)}</ul>`.value).toBe("<ul><li>x</li><li>y</li></ul>");
  });

  it("writes nothing for null, undefined and false", () => {
    expect(h`<p>${null}${undefined}${false}</p>`.value).toBe("<p></p>");
  });

  it("writes numbers as they are, zero included", () => {
    expect(h`<p>${0} ${15} ${-2.5}</p>`.value).toBe("<p>0 15 -2.5</p>");
  });

  it("escapes anything that only looks like safe HTML", () => {
    const fake = { value: "<script>alert(1)</script>", toString: () => "<script>alert(1)</script>" };
    expect(h`<p>${fake}</p>`.value).not.toContain("<script");
  });

  it("returns a SafeHtml, and a template with no value is returned whole", () => {
    const html = h`<p>plain</p>`;
    expect(html).toBeInstanceOf(SafeHtml);
    expect(html.value).toBe("<p>plain</p>");
    expect(String(html)).toBe("<p>plain</p>");
  });
});
