import { describe, expect, it } from "vitest";
import { matchRoute, routes } from "../src/routes";

describe("the route table", () => {
  it("has no two routes with the same method and shape", () => {
    const shapes = routes.map(([method, pattern]) => `${method} ${pattern.replace(/:[^/]+/g, ":x")}`);
    expect(new Set(shapes).size).toBe(shapes.length);
  });

  it("gives every route a handler", () => {
    for (const [method, pattern, handler] of routes) {
      expect(typeof handler, `${method} ${pattern}`).toBe("function");
    }
  });

  it("matches a path and reads its parameters", () => {
    const match = matchRoute("GET", "/e/abc123/host");
    expect(match?.params).toEqual({ event: "abc123" });
    expect(matchRoute("GET", "/stamps/s1/live")?.params).toEqual({ stamp: "s1" });
  });

  it("keeps methods apart", () => {
    expect(matchRoute("GET", "/events")).toBeNull();
    expect(matchRoute("POST", "/events")).not.toBeNull();
    expect(matchRoute("POST", "/p/someone")).toBeNull();
  });

  it("serves HEAD as GET and ignores a trailing slash", () => {
    expect(matchRoute("HEAD", "/about")).not.toBeNull();
    expect(matchRoute("GET", "/about/")).not.toBeNull();
  });

  it("returns null for a path nobody owns or a broken escape", () => {
    expect(matchRoute("GET", "/nothing/here")).toBeNull();
    expect(matchRoute("GET", "/p/%E0%A4%A")).toBeNull();
  });
});
