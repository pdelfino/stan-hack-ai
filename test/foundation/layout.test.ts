import qrcode from "qrcode-generator";
import { describe, expect, it } from "vitest";
import { APP_NAME, BADGE_NAME, CLAIM } from "../../src/brand";
import type { Person } from "../../src/types";
import { APP_CSS, APP_CSS_PATH, APP_JS_PATH } from "../../src/ui/assets";
import { h, raw, SafeHtml } from "../../src/ui/html";
import {
  badge,
  field,
  formatDate,
  formatTime,
  formPost,
  hidden,
  layout,
  linkButton,
  poll,
  postButton,
  qrBlock,
  roomMap,
} from "../../src/ui/layout";
import { brandMark } from "../../src/ui/logo";
import { qrSvg } from "../../src/ui/qr";

const ANA: Person = {
  id: "anaanaanaana",
  slug: "ana-k7qm",
  name: "Ana",
  public_url: null,
  link_checked_at: null,
  met_link: null,
  is_root: 0,
  removed_at: null,
  created_at: 1,
};

const EVIL = `"><script>alert(1)</script>`;

/** Each starts with one slash, like a path of this app. A browser drops the tab or the line break and reads "//evil.com". */
const HIDDEN_SLASHES = ["/\t/evil.com", "/\n/evil.com", "/\r/evil.com", "/\r\n/evil.com", "/\t\n\r/evil.com", "/\t\\evil.com"];

/** Every class name written in a piece of HTML. */
function classesIn(html: string): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(/class="([^"]*)"/g)) {
    for (const name of (match[1] as string).split(/\s+/).filter(Boolean)) found.add(name);
  }
  return [...found];
}

describe("layout", () => {
  it("is a whole document in English", () => {
    const html = layout({ title: "Check in", body: h`<p>body</p>` }).value;
    expect(html).toMatch(/^<!doctype html>\n<html lang="en">/);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(html.trimEnd()).toMatch(/<\/html>$/);
  });

  it("shows the title in the tab with the app name", () => {
    expect(layout({ title: "Check in", body: h`` }).value).toContain(`<title>Check in · ${APP_NAME}</title>`);
  });

  it("escapes the title", () => {
    const html = layout({ title: "</title><script>alert(1)</script>", body: h`` }).value;
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&lt;/title&gt;");
  });

  it("links the one stylesheet and the one script, deferred", () => {
    const html = layout({ title: "x", body: h`` }).value;
    expect(html).toContain(`<link rel="stylesheet" href="${APP_CSS_PATH}">`);
    expect(html).toContain(`<script src="${APP_JS_PATH}" defer></script>`);
    expect(APP_CSS_PATH.startsWith("/app.css")).toBe(true);
    expect(APP_JS_PATH.startsWith("/app.js")).toBe(true);
  });

  it("has a header with the mark and the app name linking to the start", () => {
    expect(layout({ title: "x", body: h`` }).value).toContain(`<a class="brand" href="/">${brandMark()}${APP_NAME}</a>`);
  });

  it("has a footer with the claim and a link to /about", () => {
    const html = layout({ title: "x", body: h`` }).value;
    const footer = html.slice(html.indexOf("<footer"));
    expect(footer).toContain(CLAIM);
    expect(footer).toContain('<a href="/about">');
  });

  it("puts the body in as it is", () => {
    expect(layout({ title: "x", body: h`<p id="mine">${"a & b"}</p>` }).value).toContain('<main class="page"><p id="mine">a &amp; b</p></main>');
  });

  it("adds the navigation for a signed-in person, and not without one", () => {
    const signedIn = layout({ title: "x", body: h``, me: ANA }).value;
    expect(signedIn).toContain('<a href="/me">Me</a>');
    expect(signedIn).toContain('<a href="/me/links">My links</a>');
    for (const me of [null, undefined]) {
      const stranger = layout({ title: "x", body: h``, me }).value;
      expect(stranger).not.toContain("<nav");
      expect(stranger).not.toContain('href="/me/links"');
    }
  });

  it("is narrow unless the page asks for the full width", () => {
    expect(layout({ title: "x", body: h`` }).value).toContain("<body>");
    expect(layout({ title: "x", body: h``, wide: true }).value).toContain('<body class="wide">');
  });

  it("never writes the name of the badge: a page says it only through badge", () => {
    for (const me of [null, ANA]) {
      expect(layout({ title: "x", body: h``, me }).value).not.toContain(BADGE_NAME);
    }
  });
});

describe("badge", () => {
  it("met is the name of the badge, drawn as the stamp", () => {
    expect(badge("met").value).toBe(`<div class="badge badge-met"><span class="badge-mark">${BADGE_NAME}</span></div>`);
  });

  it("pending and review do not write the name of the badge", () => {
    expect(badge("pending", "1 of 2").value).not.toContain(BADGE_NAME);
    expect(badge("review").value).not.toContain(BADGE_NAME);
  });

  it("pending shows its progress and review says the account is under review", () => {
    const pending = badge("pending", "1 of 2").value;
    expect(pending).toContain('class="badge badge-pending"');
    expect(pending).toContain('<span class="badge-detail">1 of 2</span>');
    const review = badge("review").value;
    expect(review).toContain('class="badge badge-review"');
    expect(review).toContain("Under review");
  });

  it("escapes the detail", () => {
    expect(badge("met", EVIL).value).not.toContain("<script>");
  });
});

describe("poll", () => {
  it("is a region with its url, its interval and what the server renders now", () => {
    expect(poll("/e/abc/host/room", 3, h`<p>${"Ana"}</p>`).value).toBe('<div data-poll="/e/abc/host/room" data-every="3"><p>Ana</p></div>');
  });

  it("escapes the url", () => {
    expect(poll(`/e/${EVIL}`, 3, h``).value).not.toContain("<script>");
  });

  it("only fetches from this app", () => {
    expect(poll("javascript:alert(1)", 3, h``).value).toContain('data-poll="#"');
  });

  it("does not fetch from an address a browser would read as another site", () => {
    for (const url of HIDDEN_SLASHES) expect(poll(url, 3, h``).value, JSON.stringify(url)).toBe('<div data-poll="#" data-every="3"></div>');
  });
});

describe("postButton", () => {
  it("is a form that posts to the action with one button", () => {
    expect(postButton("/e/abc/host/close", "Close the event").value).toBe(
      '<form method="post" action="/e/abc/host/close"><button class="btn" type="submit">Close the event</button></form>',
    );
  });

  it("carries its hidden fields", () => {
    const html = postButton("/e/abc/host/remove", "Remove", { person: "p1", why: `a "b"` }, "danger").value;
    expect(html).toContain('<input type="hidden" name="person" value="p1">');
    expect(html).toContain('<input type="hidden" name="why" value="a &quot;b&quot;">');
    expect(html).toContain('<button class="btn btn-danger" type="submit">Remove</button>');
  });

  it("has a quiet kind", () => {
    expect(postButton("/x", "Not now", {}, "quiet").value).toContain('class="btn btn-quiet"');
  });

  it("escapes the label, the action and the fields", () => {
    const html = postButton(`/x${EVIL}`, EVIL, { [EVIL]: EVIL }).value;
    expect(html).not.toContain("<script>");
  });

  it("does not post to an address a browser would read as another site", () => {
    for (const action of HIDDEN_SLASHES) {
      expect(postButton(action, "x").value, JSON.stringify(action)).toBe('<form method="post" action="#"><button class="btn" type="submit">x</button></form>');
    }
  });
});

describe("linkButton", () => {
  it("is a link that looks like a button", () => {
    expect(linkButton("/host", "Host an event").value).toBe('<a class="btn" href="/host">Host an event</a>');
    expect(linkButton("/me", "My page", "quiet").value).toBe('<a class="btn btn-quiet" href="/me">My page</a>');
  });

  it("goes to a path of this app or to an http(s) address", () => {
    expect(linkButton("https://stan.store/ana", "x").value).toContain('href="https://stan.store/ana"');
    expect(linkButton("http://localhost:8787/r/abc", "x").value).toContain('href="http://localhost:8787/r/abc"');
    expect(linkButton("/r/abc/go?x=1&y=2", "x").value).toContain('href="/r/abc/go?x=1&amp;y=2"');
  });

  it("goes nowhere for anything else", () => {
    for (const href of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,x", "//evil.example/x", "/\\evil.example", "evil.example", ""]) {
      expect(linkButton(href, "x").value, href).toBe('<a class="btn" href="#">x</a>');
    }
  });

  it("goes nowhere when a tab or a line break hides a second slash", () => {
    // A browser takes tabs and line breaks out of an address before it reads it: each of these is "//evil.com" to it.
    for (const href of HIDDEN_SLASHES) expect(linkButton(href, "x").value, JSON.stringify(href)).toBe('<a class="btn" href="#">x</a>');
  });

  it("goes nowhere for an address with white space or a control character anywhere", () => {
    const marks = ["\t", "\n", "\r", "\v", "\f", " ", "\0", "\u0001", "\u001b", "\u001f", "\u007f", "\u0080", "\u0085", "\u009f", " ", " ", " "];
    for (const mark of marks) {
      const name = `U+${(mark.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`;
      for (const href of [`/${mark}/evil.com`, `/r/abc${mark}`, `/r/a${mark}bc?x=1`, `${mark}/r/abc`, `https://stan.store/a${mark}na`, `https://stan.store/ana${mark}`]) {
        expect(linkButton(href, "x").value, `${name} in ${JSON.stringify(href)}`).toBe('<a class="btn" href="#">x</a>');
      }
    }
  });

  it("still goes to an ordinary path or https address, with its spaces written %20 or +", () => {
    const fine = [
      "/",
      "/me",
      "/r/abc234defg5",
      "/e/abc/host/room?since=1765000000#top",
      "/r/abc?note=two%20words+more%09x",
      "/p/zoé-müller",
      "https://stan.store/ana",
      "https://www.instagram.com/ana.souza/?hl=en",
      "HTTPS://stan.store/ana",
    ];
    for (const href of fine) expect(linkButton(href, "x").value, href).toBe(`<a class="btn" href="${href}">x</a>`);
  });

  it("escapes the label", () => {
    expect(linkButton("/x", EVIL).value).not.toContain("<script>");
  });
});

describe("formPost, field and hidden", () => {
  it("formPost is a post form around its fields with one submit button", () => {
    const html = formPost("/c", h`<p>fields</p>`, "Check in").value;
    expect(html).toBe('<form class="stack" method="post" action="/c"><p>fields</p><button class="btn" type="submit">Check in</button></form>');
    expect(html.match(/<button/g)).toHaveLength(1);
  });

  it("formPost takes a kind for its button", () => {
    expect(formPost("/x", h``, "Delete", "danger").value).toContain('<button class="btn btn-danger" type="submit">Delete</button>');
  });

  it("formPost does not post to an address a browser would read as another site", () => {
    for (const action of [...HIDDEN_SLASHES, "//evil.com", "javascript:alert(1)"]) {
      expect(formPost(action, h``, "x").value, JSON.stringify(action)).toBe('<form class="stack" method="post" action="#"><button class="btn" type="submit">x</button></form>');
    }
  });

  it("field is a label around a text input", () => {
    expect(field("Your name", "name").value).toBe(
      '<label class="field"><span class="field-label">Your name</span><input type="text" name="name" value=""></label>',
    );
  });

  it("field takes a value, a placeholder, a limit, a hint and can be required", () => {
    const html = field("Your name", "name", { value: "Ana", placeholder: "As people call you", required: true, maxLength: 60, hint: "Shown to people you meet." }).value;
    expect(html).toContain('value="Ana"');
    expect(html).toContain(' placeholder="As people call you"');
    expect(html).toContain(" required");
    expect(html).toContain(' maxlength="60"');
    expect(html).toContain('<span class="hint">Shown to people you meet.</span>');
  });

  it("field escapes what a person typed before", () => {
    const html = field(EVIL, "name", { value: EVIL, placeholder: EVIL, hint: EVIL }).value;
    expect(html).not.toContain("<script>");
    expect(html).toContain('value="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
  });

  it("field for a link accepts instagram.com/ana: a text input with the keyboard for links", () => {
    const html = field("Your link", "link", { type: "url" }).value;
    expect(html).toContain('<input type="text" name="link"');
    expect(html).toContain('inputmode="url"');
    expect(html).not.toContain('type="url"');
  });

  it("field for a number takes its bounds", () => {
    const html = field("Hours", "hours", { type: "number", value: "3", min: 1, max: 12 }).value;
    expect(html).toContain('<input type="number" name="hours" value="3" min="1" max="12">');
  });

  it("field can be a textarea, with its text escaped", () => {
    const html = field("One sentence", "note", { multiline: true, value: "</textarea><script>alert(1)</script>", maxLength: 280 }).value;
    expect(html).toContain('<textarea name="note" rows="3" maxlength="280">&lt;/textarea&gt;');
    expect(html).not.toContain("<script>");
  });

  it("hidden carries a value without showing it", () => {
    expect(hidden("ticket", `a"b`).value).toBe('<input type="hidden" name="ticket" value="a&quot;b">');
  });
});

describe("qrBlock and qrSvg", () => {
  it("qrBlock puts the code on a card with one line under it", () => {
    const html = qrBlock(raw("<svg></svg>"), "Scan to check in & meet").value;
    expect(html).toBe('<figure class="qr-block"><div class="qr-card"><svg></svg></div><figcaption>Scan to check in &amp; meet</figcaption></figure>');
  });

  it("qrSvg is an inline SVG with a viewBox, a role and a label, and no fixed size", () => {
    const svg = qrSvg("https://thomas.test/c/abc").value;
    expect(svg).toMatch(/^<svg class="qr" xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+) \1" role="img" aria-label="[^"]+"/);
    expect(svg).not.toMatch(/<svg[^>]*\s(width|height|style)=/);
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('fill="#000000"');
  });

  it("qrSvg draws exactly the modules of the code, inside a quiet zone of 4", () => {
    const text = "https://thomas.test/c/c.trmvog.abcdefgh2345.-.AAAAAAAAAAAAAAAAAAAAAA";
    const svg = qrSvg(text).value;
    const expected = qrcode(0, "M");
    expected.addData(text, "Byte");
    expected.make();
    const count = expected.getModuleCount();
    expect(svg).toContain(`viewBox="0 0 ${count + 8} ${count + 8}"`);

    const drawn = new Set<string>();
    const path = svg.match(/<path d="([^"]+)"/)?.[1] ?? "";
    for (const run of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
      const [x, y, length, back] = run.slice(1).map(Number) as [number, number, number, number];
      expect(back).toBe(length);
      for (let i = 0; i < length; i++) drawn.add(`${y - 4},${x - 4 + i}`);
    }
    expect(path.replace(/M\d+ \d+h\d+v1h-\d+z/g, "")).toBe("");

    const dark = new Set<string>();
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) if (expected.isDark(row, col)) dark.add(`${row},${col}`);
    }
    expect(dark.size).toBeGreaterThan(100);
    expect([...drawn].sort()).toEqual([...dark].sort());
  });

  it("qrSvg picks the smallest code that fits and grows with the text", () => {
    const size = (text: string) => Number(qrSvg(text).value.match(/viewBox="0 0 (\d+)/)?.[1]);
    expect(size("a")).toBe(21 + 8);
    expect(size("a".repeat(120))).toBeGreaterThan(size("a".repeat(40)));
  });

  it("qrSvg never writes the text into the page", () => {
    const svg = qrSvg(`https://thomas.test/${EVIL}`).value;
    expect(svg).not.toContain("script");
    expect(svg).not.toContain("thomas.test");
  });

  it("qrSvg reads text as UTF-8", () => {
    /** The dark modules of the code for these bytes (one character, one byte), as "row,col". */
    const darkModules = (data: string): string[] => {
      const code = qrcode(0, "M");
      code.addData(data, "Byte");
      code.make();
      const dark: string[] = [];
      for (let row = 0; row < code.getModuleCount(); row++) {
        for (let col = 0; col < code.getModuleCount(); col++) if (code.isDark(row, col)) dark.push(`${row},${col}`);
      }
      return dark.sort();
    };
    const drawnModules = (svg: string): string[] => {
      const drawn: string[] = [];
      const path = svg.match(/<path d="([^"]+)"/)?.[1] ?? "";
      for (const run of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
        const [x, y, length] = run.slice(1).map(Number) as [number, number, number];
        for (let i = 0; i < length; i++) drawn.push(`${y - 4},${x - 4 + i}`);
      }
      return drawn.sort();
    };
    const text = "café 🙂 São Paulo";
    let utf8 = "";
    for (const byte of new TextEncoder().encode(text)) utf8 += String.fromCharCode(byte);
    expect(drawnModules(qrSvg(text).value)).toEqual(darkModules(utf8));
    // The same text taken one character for one byte is another code: the test can tell the two apart.
    expect(darkModules(text)).not.toEqual(darkModules(utf8));
    expect(qrSvg(text)).toBeInstanceOf(SafeHtml);
  });
});

describe("roomMap", () => {
  const nodes = [
    { id: "h", label: "Host", root: true },
    { id: "a", label: "Ana" },
    { id: "b", label: "Bruno" },
    { id: "c", label: "Carla" },
  ];

  it("draws one dot for each person and one line for each pair", () => {
    const svg = roomMap(nodes, [["h", "a"], ["a", "b"]]).value;
    expect(svg).toMatch(/^<svg class="map" xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 480 300" role="img" aria-label="[^"]+">/);
    expect(svg.match(/<circle /g)).toHaveLength(4);
    // The host to Ana is a straight line. Ana to Bruno, with the host in the middle, is a curve.
    expect(svg.match(/class="map-edge"/g)).toHaveLength(2);
    expect(svg.match(/<line class="map-edge" /g)).toHaveLength(1);
    expect(svg.match(/<path class="map-edge" /g)).toHaveLength(1);
  });

  it("draws the host as a root, in the middle", () => {
    const svg = roomMap(nodes, []).value;
    expect(svg.match(/class="map-node map-root"/g)).toHaveLength(1);
    expect(svg).toContain('<circle class="map-node map-root" cx="240" cy="150" r="9"><title>Host</title></circle>');
  });

  it("gives every person a different place", () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ id: `p${index}`, label: `Person ${index}` }));
    const svg = roomMap(many, []).value;
    const places = [...svg.matchAll(/<circle class="map-node" cx="([\d.]+)" cy="([\d.]+)"/g)].map((match) => `${match[1]},${match[2]}`);
    expect(places).toHaveLength(12);
    expect(new Set(places).size).toBe(12);
  });

  it("joins the two dots of a pair", () => {
    const svg = roomMap([{ id: "a", label: "Ana" }, { id: "b", label: "Bruno" }], [["a", "b"]]).value;
    const dots = [...svg.matchAll(/<circle class="map-node" cx="([\d.]+)" cy="([\d.]+)"/g)].map((match) => [match[1], match[2]]);
    const line = svg.match(/<line class="map-edge" x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"\/>/);
    expect(dots).toHaveLength(2);
    expect(line?.slice(1)).toEqual([...(dots[0] as string[]), ...(dots[1] as string[])]);
  });

  it("leaves out a line to someone who is not on the map, and a line from a person to themselves", () => {
    const svg = roomMap(nodes, [["a", "zz"], ["a", "a"], ["zz", "yy"]]).value;
    expect(svg).not.toContain("<line");
  });

  it("escapes names", () => {
    const svg = roomMap([{ id: "a", label: "<script>alert(1)</script>" }], []).value;
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
  });

  it("shows names for a small room and only dots for a large one", () => {
    const people = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `p${index}`, label: `Person ${index}` }));
    expect(roomMap(people(24), []).value.match(/<text class="map-label"/g)).toHaveLength(24);
    const large = roomMap(people(25), []).value;
    expect(large).not.toContain("<text");
    expect(large.match(/<title>/g)).toHaveLength(25);
  });

  it("draws an empty room without failing", () => {
    expect(roomMap([], []).value).toMatch(/^<svg class="map"[^>]*><\/svg>$/);
  });

  // The middle of the map, the radius of the host's dot there, and the ring the others stand on (see roomMap).
  const MIDDLE = { x: 240, y: 150 };
  const HOST_RADIUS = 9;
  const RING = { x: 130, y: 100 };
  const HOST = { id: "h", label: "Host", root: true };
  const guests = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `p${index}`, label: `Person ${index}` }));
  const fromMiddle = (x: number, y: number) => Math.hypot(x - MIDDLE.x, y - MIDDLE.y);

  /**
   * Every curved line of a map, measured. The curve is walked in 400 steps.
   *   from, to, control    its two ends and its control point
   *   controlFromMiddle    how far the control point is from the middle
   *   straightFromMiddle   how far from the middle the half-way point of a straight line between the ends would be
   *   nearest              how near the curve comes to the middle
   *   farthestOut          how far out it goes: 1 is on the ring
   *   bend                 how far the curve's half-way point is off the straight line: above 0 on the side away from the middle
   */
  function curves(svg: string) {
    const number = "(-?\\d+(?:\\.\\d+)?)";
    const shape = new RegExp(`<path class="map-edge" d="M ${number} ${number} Q ${number} ${number} ${number} ${number}"/>`, "g");
    return [...svg.matchAll(shape)].map((match) => {
      const [x1, y1, qx, qy, x2, y2] = match.slice(1).map(Number);
      let nearest = Number.POSITIVE_INFINITY;
      let farthestOut = 0;
      for (let step = 0; step <= 400; step++) {
        const t = step / 400;
        const x = (1 - t) ** 2 * x1 + 2 * t * (1 - t) * qx + t ** 2 * x2;
        const y = (1 - t) ** 2 * y1 + 2 * t * (1 - t) * qy + t ** 2 * y2;
        nearest = Math.min(nearest, fromMiddle(x, y));
        farthestOut = Math.max(farthestOut, Math.hypot((x - MIDDLE.x) / RING.x, (y - MIDDLE.y) / RING.y));
      }
      // Which side of the straight line a point is on, and how far from it.
      const length = Math.hypot(x2 - x1, y2 - y1);
      const side = (x: number, y: number) => ((x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)) / length;
      const halfWay = side(0.25 * x1 + 0.5 * qx + 0.25 * x2, 0.25 * y1 + 0.5 * qy + 0.25 * y2);
      const middleSide = side(MIDDLE.x, MIDDLE.y);
      const bend = Math.abs(middleSide) < 0.5 ? Math.abs(halfWay) : -Math.sign(middleSide) * halfWay;
      return {
        from: [x1, y1],
        to: [x2, y2],
        control: [qx, qy],
        controlFromMiddle: fromMiddle(qx, qy),
        straightFromMiddle: fromMiddle((x1 + x2) / 2, (y1 + y2) / 2),
        nearest,
        farthestOut,
        bend,
      };
    });
  }

  it("with a host and two others, draws the line between the two as a curve that stays clear of the host", () => {
    // The two stand opposite each other, at the top and at the bottom: a straight line would run through the host.
    const svg = roomMap([HOST, { id: "a", label: "Ana" }, { id: "b", label: "Bruno" }], [["a", "b"]]).value;
    expect(svg).not.toContain("<line");
    expect(svg.match(/class="map-edge"/g)).toHaveLength(1);
    const drawn = curves(svg);
    expect(drawn).toHaveLength(1);
    expect(drawn[0].from).toEqual([240, 50]);
    expect(drawn[0].to).toEqual([240, 250]);
    expect(drawn[0].straightFromMiddle).toBe(0);
    // The control point is far from the host's dot, and so is every point of the curve.
    expect(drawn[0].controlFromMiddle).toBeGreaterThan(HOST_RADIUS + 60);
    expect(drawn[0].nearest).toBeGreaterThan(HOST_RADIUS + 30);
    expect(svg).toContain('<path class="map-edge" d="M 240 50 Q 136 150 240 250"/>');
  });

  it("with a host and six others, keeps a line between neighbours and a line between opposite people clear of the host", () => {
    const svg = roomMap(
      [HOST, ...guests(6)],
      [
        ["p0", "p1"],
        ["p0", "p3"],
        ["p1", "p4"],
        ["p2", "p5"],
        ["p0", "p2"],
        ["p5", "p0"],
      ],
    ).value;
    expect(svg).not.toContain("<line");
    const drawn = curves(svg);
    expect(drawn).toHaveLength(6);
    for (const curve of drawn) {
      expect(curve.controlFromMiddle, `control point of ${JSON.stringify(curve)}`).toBeGreaterThan(HOST_RADIUS + 50);
      expect(curve.nearest, `nearest point of ${JSON.stringify(curve)}`).toBeGreaterThan(HOST_RADIUS + 30);
    }
    // The three lines between opposite people would each run through the middle if they were straight.
    expect(drawn.filter((curve) => curve.straightFromMiddle < 0.2)).toHaveLength(3);
  });

  it("bends a curve away from the middle, and more the nearer the straight line would pass", () => {
    const drawn = curves(
      roomMap(
        [HOST, ...guests(6)],
        [
          ["p0", "p1"],
          ["p0", "p2"],
          ["p0", "p3"],
        ],
      ).value,
    );
    const [neighbours, oneBetween, opposite] = drawn.map((curve) => curve.bend);
    // Two neighbours get a line that is nearly straight, and still on the far side of the straight line.
    expect(neighbours).toBeGreaterThan(0.3);
    expect(neighbours).toBeLessThan(2);
    expect(oneBetween).toBeGreaterThan(neighbours + 5);
    expect(opposite).toBeGreaterThan(oneBetween + 5);
  });

  it("bends every curve to the side away from the middle, never toward it", () => {
    // Up to seven people. In a fuller ring two neighbours get a bend smaller than the one decimal a place is written to.
    for (const count of [3, 4, 5, 6, 7]) {
      const pairs: Array<[string, string]> = [];
      for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) pairs.push([`p${i}`, `p${j}`]);
      const drawn = curves(roomMap([HOST, ...guests(count)], pairs).value);
      expect(drawn).toHaveLength(pairs.length);
      for (const curve of drawn) expect(curve.bend, `${count} people, ${JSON.stringify(curve)}`).toBeGreaterThan(0.2);
    }
  });

  it("never lets a curve near the middle or outside the ring, whatever the size of the room", () => {
    for (let count = 2; count <= 25; count++) {
      const people = guests(count);
      const pairs: Array<[string, string]> = [];
      for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) pairs.push([`p${i}`, `p${j}`]);
      const drawn = curves(roomMap([HOST, ...people], pairs).value);
      expect(drawn, `${count} people`).toHaveLength(pairs.length);
      for (const curve of drawn) {
        // 40 units is the least the curve keeps from the middle; places are written to one decimal.
        expect(curve.nearest, `${count} people, ${JSON.stringify(curve)}`).toBeGreaterThanOrEqual(39.8);
        // Names are outside the ring: a curve that stays inside never runs over one.
        expect(curve.farthestOut, `${count} people, ${JSON.stringify(curve)}`).toBeLessThanOrEqual(1.002);
      }
    }
  });

  it("keeps a line from the host to a person straight", () => {
    const three = [HOST, { id: "a", label: "Ana" }, { id: "b", label: "Bruno" }];
    expect(roomMap(three, [["h", "a"]]).value).toContain('<line class="map-edge" x1="240" y1="150" x2="240" y2="50"/>');
    expect(roomMap(three, [["b", "h"]]).value).toContain('<line class="map-edge" x1="240" y1="250" x2="240" y2="150"/>');
    const both = roomMap(three, [["h", "a"], ["h", "b"]]).value;
    expect(both.match(/<line class="map-edge" /g)).toHaveLength(2);
    expect(both).not.toContain("<path");
  });

  it("draws the same map for the same room, every time", () => {
    const draw = () =>
      roomMap(
        [{ id: "h", label: "Host", root: true }, ...guests(6)],
        [
          ["h", "p0"],
          ["p0", "p3"],
          ["p1", "p2"],
          ["p4", "p1"],
        ],
      ).value;
    expect(draw()).toBe(draw());
  });

  it("bends to the same side whichever of the two a pair names first", () => {
    for (const count of [2, 3, 4, 6, 7]) {
      const people = [HOST, ...guests(count)];
      for (let other = 1; other < count; other++) {
        const [there] = curves(roomMap(people, [["p0", `p${other}`]]).value);
        const [back] = curves(roomMap(people, [[`p${other}`, "p0"]]).value);
        expect(back.control, `${count} people, p0 and p${other}`).toEqual(there.control);
        expect(back.from).toEqual(there.to);
        expect(back.to).toEqual(there.from);
      }
    }
  });

  it("takes a line between two opposite people over the middle or to its left, never under it where the host's name is", () => {
    for (const count of [2, 4, 6, 8, 12, 24]) {
      const people = [HOST, ...guests(count)];
      for (let seat = 0; seat < count / 2; seat++) {
        const [curve] = curves(roomMap(people, [[`p${seat}`, `p${seat + count / 2}`]]).value);
        const [x, y] = curve.control;
        expect(y < MIDDLE.y || (y === MIDDLE.y && x < MIDDLE.x), `${count} people, seat ${seat}: control point ${x},${y}`).toBe(true);
      }
    }
  });

  it("keeps every line straight when no one stands in the middle", () => {
    const twoHosts = [{ id: "h1", label: "Host", root: true }, { id: "h2", label: "Other host", root: true }, ...guests(4)];
    const pairs: Array<[string, string]> = [
      ["p0", "p2"],
      ["p1", "p3"],
      ["h1", "p0"],
      ["h1", "h2"],
    ];
    const hosted = roomMap(twoHosts, pairs).value;
    expect(hosted.match(/<line class="map-edge" /g)).toHaveLength(4);
    expect(hosted).not.toContain("<path");
    const noHost = roomMap(guests(4), [
      ["p0", "p2"],
      ["p1", "p3"],
    ]).value;
    expect(noHost.match(/<line class="map-edge" /g)).toHaveLength(2);
    expect(noHost).not.toContain("<path");
  });

  it("leaves out a curve to someone who is not on the map, and a curve from a person to themselves", () => {
    const svg = roomMap(nodes, [["a", "zz"], ["a", "a"], ["zz", "b"]]).value;
    expect(svg).not.toContain("<path");
    expect(svg).not.toContain("map-edge");
  });

  it("writes a curve with no style attribute and nothing but numbers in its shape", () => {
    const svg = roomMap([HOST, ...guests(5)], [["p0", "p2"], ["p1", "p4"]]).value;
    expect(svg).not.toContain("style=");
    for (const shape of svg.matchAll(/<path [^>]*>/g)) {
      expect(shape[0]).toMatch(/^<path class="map-edge" d="M -?[\d.]+ -?[\d.]+ Q -?[\d.]+ -?[\d.]+ -?[\d.]+ -?[\d.]+"\/>$/);
    }
    expect(svg.match(/<path /g)).toHaveLength(2);
  });
});

describe("formatDate and formatTime", () => {
  // 2026-12-06 00:30 UTC is the evening of 5 December in Toronto (UTC-5 in winter).
  const WINTER_EVENING = Date.UTC(2026, 11, 6, 0, 30) / 1000;
  // 2026-07-01 03:59 UTC is still 30 June in Toronto (UTC-4 in summer).
  const SUMMER_NIGHT = Date.UTC(2026, 6, 1, 3, 59) / 1000;
  const TORONTO_MIDNIGHT = Date.UTC(2026, 11, 6, 5, 0) / 1000;

  it("writes a date with the month name, in Toronto time", () => {
    expect(formatDate(WINTER_EVENING)).toBe("5 December 2026");
    expect(formatDate(SUMMER_NIGHT)).toBe("30 June 2026");
    expect(formatDate(TORONTO_MIDNIGHT)).toBe("6 December 2026");
  });

  it("writes a time of day on a 24 hour clock, in Toronto time", () => {
    expect(formatTime(WINTER_EVENING)).toBe("19:30");
    expect(formatTime(SUMMER_NIGHT)).toBe("23:59");
    expect(formatTime(Date.UTC(2026, 11, 6, 14, 5) / 1000)).toBe("09:05");
  });

  it("writes midnight as 00:00", () => {
    expect(formatTime(TORONTO_MIDNIGHT)).toBe("00:00");
  });
});

describe("the stylesheet", () => {
  const ALL_HELPERS = [
    layout({ title: "x", body: h``, me: ANA, wide: true }),
    badge("met", "d"),
    badge("pending", "d"),
    badge("review", "d"),
    poll("/x", 3, h``),
    postButton("/x", "x", { a: "b" }, "danger"),
    linkButton("/x", "x", "quiet"),
    formPost("/x", field("l", "n", { hint: "h", multiline: true }), "x"),
    field("l", "n", { hint: "h" }),
    qrBlock(qrSvg("x"), "c"),
    roomMap([{ id: "a", label: "A", root: true }, { id: "b", label: "B" }], [["a", "b"]]),
  ]
    .map((html) => html.value)
    .join("");

  it("has a rule for every class the helpers write", () => {
    const written = classesIn(ALL_HELPERS);
    expect(written.length).toBeGreaterThan(20);
    for (const name of written) {
      expect(APP_CSS, `.${name}`).toMatch(new RegExp(`\\.${name}(?![\\w-])`));
    }
  });

  it("has a rule for every class the layout file promises to the pages", () => {
    for (const name of ["stack", "tight", "loose", "two-col", "card", "list", "row", "big", "muted", "small", "code", "copy", "notice", "error", "map", "map-edge", "map-node", "map-root", "map-label"]) {
      expect(APP_CSS, `.${name}`).toMatch(new RegExp(`\\.${name}(?![\\w-])`));
    }
  });

  it("uses the five colours and white, and no other", () => {
    const colours = new Set((APP_CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).map((colour) => colour.toLowerCase()));
    expect([...colours].sort()).toEqual(["#1a1714", "#6b6258", "#c0341d", "#d9d0c1", "#f5f0e6", "#ffffff"]);
    expect(APP_CSS).not.toMatch(/\b(?:hsl|rgb)\(/);
    expect(APP_CSS.match(/rgba\([^)]*\)/g)).toEqual(["rgba(255, 255, 255, 0.5)"]);
  });

  it("loads nothing from anywhere: no web font, no import, no image", () => {
    expect(APP_CSS).not.toMatch(/@import|@font-face|url\(/i);
  });

  it("sets headings in the serif stack and the rest in the system stack", () => {
    expect(APP_CSS).toContain('--serif: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;');
    expect(APP_CSS).toMatch(/h1, h2, h3 \{[^}]*font-family: var\(--serif\)/);
    expect(APP_CSS).toMatch(/body \{[^}]*font-family: var\(--sans\)/);
  });

  it("keeps a phone column of 30rem and two columns from 900px", () => {
    expect(APP_CSS).toMatch(/\.page \{[^}]*max-width: 30rem/);
    expect(APP_CSS).toMatch(/@media \(min-width: 900px\) \{\s*\.two-col \{ grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  });

  it("makes a button full width, 56px tall, with a radius of 10px and a visible focus ring", () => {
    expect(APP_CSS).toMatch(/\.btn \{[^}]*width: 100%;[^}]*min-height: 56px;[^}]*border-radius: 10px;/);
    expect(APP_CSS).toMatch(/:focus-visible \{ outline: 3px solid var\(--stamp\)/);
  });

  it("draws the met badge as a stamp: red, double border of 3px, turned by -4 degrees", () => {
    expect(APP_CSS).toMatch(/\.badge-met \.badge-mark \{[^}]*border: 3px double var\(--stamp\);[^}]*color: var\(--stamp\);[^}]*transform: rotate\(-4deg\);/);
    expect(APP_CSS).toMatch(/\.badge-pending \.badge-mark \{ border-style: dashed; \}/);
    expect(APP_CSS).toMatch(/\.badge-mark \{[^}]*font-family: var\(--serif\);[^}]*text-transform: uppercase;/);
  });

  it("lets the QR be as tall as 60vh on the host's screen", () => {
    expect(APP_CSS).toMatch(/\.wide \.qr \{ max-height: 60vh; \}/);
    expect(APP_CSS).toMatch(/\.qr-card \{[^}]*background: #ffffff;/);
  });
});
