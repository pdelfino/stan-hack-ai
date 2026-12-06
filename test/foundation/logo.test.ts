// The logo as code: the mark, the icon of the tab, and the two pictures a phone and a messaging app ask for.
// The pictures go through the real entry point.
import { describe, expect, it } from "vitest";
import { matchRoute, routes } from "../../src/routes";
import * as assetRoutes from "../../src/routes/assets";
import { APP_CSS } from "../../src/ui/assets";
import { h } from "../../src/ui/html";
import {
  APPLE_TOUCH_ICON_PATH,
  appleTouchIconPng,
  brandMark,
  INK,
  MARK_T,
  markDrawing,
  OG_PICTURE_HEIGHT,
  OG_PICTURE_PATH,
  OG_PICTURE_WIDTH,
  ogPicturePng,
  PAPER,
  STAMP,
  TAB_ICON,
} from "../../src/ui/logo";
import { APPLE_TOUCH_ICON_BASE64, OG_PICTURE_BASE64 } from "../../src/ui/logo-pictures";
import { makeApp, type TestApp } from "../helpers/app";
import { brandFile } from "./logo-util";

describe("the mark", () => {
  it("is the drawing of docs/brand/thomas-mark.svg, and of the ink file in ink", () => {
    for (const [file, colour] of [
      ["thomas-mark.svg", STAMP],
      ["thomas-mark-ink.svg", INK],
    ] as const) {
      const picked = brandFile(file).toString("utf8");
      const drawing = markDrawing(colour).value;
      expect(picked, file).toContain(drawing);
      // The file is that drawing in a box of 100 by 100, and nothing else.
      expect(picked.replace(drawing, ""), file).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100"[^<>]*><\/svg>\s*$/);
    }
  });

  it("is two frames and a T made of one path, a little askew, and needs no font", () => {
    const drawing = markDrawing(STAMP).value;
    expect(drawing).toMatch(/^<g transform="rotate\(-6 50 50\)">.*<\/g>$/);
    expect(drawing.match(/<rect /g)).toHaveLength(2);
    expect(drawing.match(/<path /g)).toHaveLength(1);
    expect(drawing).toContain(`<path d="${MARK_T}"`);
    expect(MARK_T).toMatch(/^M[\d. ]+(?: [HVLQ][\d. ]+)+ Z$/);
    expect(drawing).not.toMatch(/<text|font|style/i);
  });

  it("is drawn in the one colour it is given", () => {
    const drawing = markDrawing("currentColor").value;
    expect(drawing.match(/stroke="currentColor"/g)).toHaveLength(2);
    expect(drawing.match(/fill="currentColor"/g)).toHaveLength(1);
    expect(drawing.match(/fill="none"/g)).toHaveLength(2);
    expect(drawing).not.toContain("#");
    expect(markDrawing(STAMP).value.match(/#[0-9a-f]{6}/g)).toEqual([STAMP, STAMP, STAMP]);
  });

  it("keeps a colour inside its attribute", () => {
    const drawing = markDrawing('"><script>alert(1)</script>').value;
    expect(drawing).not.toContain("<script>");
    expect(drawing.match(/</g)).toHaveLength(markDrawing(STAMP).value.match(/</g)?.length ?? 0);
  });

  it("has the paper, the ink and the stamp red of the stylesheet", () => {
    const inStylesheet = (name: string): string | undefined => APP_CSS.match(new RegExp(`\\n  --${name}: (#[0-9a-f]{6});`))?.[1];
    expect(PAPER).toBe(inStylesheet("paper"));
    expect(INK).toBe(inStylesheet("ink"));
    expect(STAMP).toBe(inStylesheet("stamp"));
    expect(new Set([PAPER, INK, STAMP]).size).toBe(3);
  });
});

describe("brandMark, the mark for the header", () => {
  it("is an svg of the class brand-mark around the drawing, in the colour of the text", () => {
    expect(brandMark().value).toBe(
      `<svg class="brand-mark" viewBox="0 0 100 100" aria-hidden="true" focusable="false">${markDrawing("currentColor")}</svg>`,
    );
    expect(brandMark().value.match(/currentColor/g)).toHaveLength(3);
  });

  it("is hidden from assistive technology and has no name of its own", () => {
    const mark = brandMark().value;
    expect(mark).toMatch(/^<svg [^>]*aria-hidden="true"[^>]*>/);
    expect(mark).toMatch(/^<svg [^>]*focusable="false"[^>]*>/);
    expect(mark).not.toMatch(/<title|<desc|aria-label|role=/);
  });

  it("names no colour, so it is never red on a page, and has no size or style of its own", () => {
    const mark = brandMark().value;
    expect(mark).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(mark.toLowerCase()).not.toContain(STAMP);
    expect(mark).not.toMatch(/<svg[^>]*\s(width|height|style)=/);
    expect(mark).not.toMatch(/\sstyle\s*=/i);
  });
});

describe("the icon of the tab", () => {
  const PREFIX = "data:image/svg+xml,";
  const drawn = decodeURIComponent(TAB_ICON.slice(PREFIX.length));

  it("is an address that holds the picture: the red mark, with its T, on a paper square with round corners", () => {
    expect(TAB_ICON.startsWith(PREFIX)).toBe(true);
    expect(drawn).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 64 64">/);
    expect(drawn).toContain(`<rect width="64" height="64" rx="12" fill="${PAPER}"/>`);
    expect(drawn).toContain(markDrawing(STAMP).value);
    expect(drawn).toContain(`d="${MARK_T}"`);
    expect(drawn).toContain(STAMP);
    expect(drawn.endsWith("</g></svg>")).toBe(true);
  });

  it("uses the paper and the stamp red and no other colour, and no font", () => {
    expect([...new Set(drawn.match(/#[0-9a-f]{3,8}\b/gi))].sort()).toEqual([STAMP, PAPER].sort());
    expect(drawn).not.toContain("currentColor");
    expect(drawn).not.toMatch(/<text|font|style/i);
  });

  it("shows the mark at about 86% of the square, in its middle", () => {
    const placed = drawn.match(/<g transform="translate\(([\d.]+) ([\d.]+)\) scale\(([\d.]+)\)"><g transform="rotate/);
    const [left, top, scale] = (placed?.slice(1) ?? []).map(Number) as [number, number, number];
    // The drawing is made for a box of 100.
    const side = scale * 100;
    expect(side / 64).toBeGreaterThan(0.84);
    expect(side / 64).toBeLessThan(0.88);
    expect(left).toBe(top);
    expect(left + side + left).toBeCloseTo(64, 6);
  });

  it("needs no escaping inside a quoted attribute", () => {
    expect(TAB_ICON).not.toMatch(/["'<>&\s]/);
    expect(h`${TAB_ICON}`.value).toBe(TAB_ICON);
  });
});

describe("the two pictures", () => {
  const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const PICTURES = [
    { path: "/apple-touch-icon.png", file: "apple-touch-icon.png", width: 180, height: 180 },
    { path: "/og.png", file: "og.png", width: 1200, height: 630 },
  ] as const;

  async function served(app: TestApp, path: string): Promise<Buffer> {
    const res = await app.request(path);
    expect(res.status, path).toBe(200);
    return Buffer.from(await res.arrayBuffer());
  }

  it("answer 200 as image/png, to be kept for a day", async () => {
    const app = await makeApp();
    for (const { path } of PICTURES) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type"), path).toBe("image/png");
      expect(res.headers.get("cache-control"), path).toBe("public, max-age=86400");
    }
  });

  it("are the files of docs/brand/, byte for byte, and start as a PNG does", async () => {
    const app = await makeApp();
    for (const { path, file } of PICTURES) {
      const body = await served(app, path);
      const picked = brandFile(file);
      expect(picked.length, file).toBeGreaterThan(1000);
      expect(body.length, path).toBe(picked.length);
      expect(body.equals(picked), path).toBe(true);
      expect([...body.subarray(0, 8)], path).toEqual(PNG_SIGNATURE);
    }
  });

  it("have the size a page says: 180 by 180 for the bookmark, 1200 by 630 for the preview of a link", async () => {
    const app = await makeApp();
    for (const { path, width, height } of PICTURES) {
      const body = await served(app, path);
      // A PNG starts with its signature, then the IHDR part: the width and the height, four bytes each.
      expect(body.subarray(12, 16).toString("latin1"), path).toBe("IHDR");
      expect([body.readUInt32BE(16), body.readUInt32BE(20)], path).toEqual([width, height]);
    }
    expect([OG_PICTURE_WIDTH, OG_PICTURE_HEIGHT]).toEqual([1200, 630]);
  });

  it("are the same bytes at every request", async () => {
    const app = await makeApp();
    for (const { path, file } of PICTURES) {
      const first = await served(app, path);
      const second = await served(app, path);
      expect(second.equals(first), path).toBe(true);
      expect(second.equals(brandFile(file)), path).toBe(true);
    }
  });

  it("are worked out from the stored text once, and the stored text is the file in base64 on one line", () => {
    expect(appleTouchIconPng()).toBe(appleTouchIconPng());
    expect(ogPicturePng()).toBe(ogPicturePng());
    expect(Buffer.from(appleTouchIconPng()).equals(brandFile("apple-touch-icon.png"))).toBe(true);
    expect(Buffer.from(ogPicturePng()).equals(brandFile("og.png"))).toBe(true);
    expect(APPLE_TOUCH_ICON_BASE64 === brandFile("apple-touch-icon.png").toString("base64")).toBe(true);
    expect(OG_PICTURE_BASE64 === brandFile("og.png").toString("base64")).toBe(true);
  });

  it("answer HEAD like GET", async () => {
    const app = await makeApp();
    for (const { path } of PICTURES) {
      const res = await app.request(path, { method: "HEAD" });
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type"), path).toBe("image/png");
      expect(res.headers.get("cache-control"), path).toBe("public, max-age=86400");
    }
  });

  it("leave with every other header /app.css leaves with", async () => {
    const app = await makeApp();
    const others = (res: Response): string[] =>
      [...res.headers]
        .filter(([name]) => !["content-type", "cache-control", "content-length"].includes(name))
        .map(([name, value]) => `${name}: ${value}`)
        .sort();
    const css = others(await app.request("/app.css"));
    expect(css.map((line) => line.split(":")[0])).toEqual([
      "content-security-policy",
      "permissions-policy",
      "referrer-policy",
      "x-content-type-options",
      "x-frame-options",
    ]);
    for (const { path } of PICTURES) expect(others(await app.request(path)), path).toEqual(css);
  });

  it("are routes of the table, next to the stylesheet and the script", () => {
    expect(APPLE_TOUCH_ICON_PATH).toBe("/apple-touch-icon.png");
    expect(OG_PICTURE_PATH).toBe("/og.png");
    expect(matchRoute("GET", APPLE_TOUCH_ICON_PATH)?.handler).toBe(assetRoutes.appleTouchIcon);
    expect(matchRoute("GET", OG_PICTURE_PATH)?.handler).toBe(assetRoutes.ogPicture);
    expect(matchRoute("POST", OG_PICTURE_PATH)).toBeNull();
    const patterns = routes.map(([, pattern]) => pattern);
    const css = patterns.indexOf("/app.css");
    expect(patterns.slice(css, css + 4)).toEqual(["/app.css", "/app.js", "/apple-touch-icon.png", "/og.png"]);
  });
});
