// One person's browser for make smoke: a cookie jar and fetch that never follows a redirect by itself.
// Cookie values never leave this file except in the Cookie header of a request to BASE_URL.

interface Cookie {
  value: string;
  path: string;
}

/** True when a cookie with this Path is sent for this request path (RFC 6265, 5.1.4). */
function pathMatches(cookiePath: string, requestPath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith("/") || requestPath[cookiePath.length] === "/";
}

export interface Reply {
  status: number;
  location: string | null;
  body: string;
  /** Names of the cookies this response set (values are kept in the jar only). */
  setNames: string[];
}

export class Browser {
  private readonly jar = new Map<string, Cookie>();

  constructor(
    readonly base: URL,
    readonly label: string,
  ) {}

  has(name: string): boolean {
    return this.jar.has(name);
  }

  /** A copy of one cookie, to replay it from another browser (the spent-ticket check). Never printed. */
  take(name: string): Cookie | undefined {
    const found = this.jar.get(name);
    return found ? { ...found } : undefined;
  }

  put(name: string, cookie: Cookie): void {
    this.jar.set(name, { ...cookie });
  }

  private store(header: string): string {
    const [pair = "", ...attrs] = header.split(";");
    const at = pair.indexOf("=");
    const name = pair.slice(0, at).trim();
    const value = pair.slice(at + 1).trim();
    let path = "/";
    let gone = value === "";
    for (const attr of attrs) {
      const [key = "", val = ""] = attr.split("=").map((part) => part.trim());
      if (key.toLowerCase() === "path" && val.startsWith("/")) path = val;
      if (key.toLowerCase() === "max-age" && Number(val) <= 0) gone = true;
    }
    if (gone) this.jar.delete(name);
    else this.jar.set(name, { value, path });
    return name;
  }

  private cookieHeader(path: string): string | null {
    const parts: string[] = [];
    for (const [name, cookie] of this.jar) if (pathMatches(cookie.path, path)) parts.push(`${name}=${cookie.value}`);
    return parts.length ? parts.join("; ") : null;
  }

  private async send(method: string, path: string, headers: Headers, body?: string): Promise<Reply> {
    const url = new URL(path, this.base);
    const cookie = this.cookieHeader(url.pathname);
    if (cookie) headers.set("cookie", cookie);
    const res = await fetch(url, { method, headers, body, redirect: "manual" });
    const setNames = res.headers.getSetCookie().map((header) => this.store(header));
    return { status: res.status, location: res.headers.get("location"), body: await res.text(), setNames };
  }

  get(path: string): Promise<Reply> {
    return this.send("GET", path, new Headers());
  }

  /** A form post. origin: the Origin header to send; null sends none. Default: BASE_URL's origin. */
  post(path: string, fields: Record<string, string>, origin: string | null = this.base.origin): Promise<Reply> {
    const headers = new Headers({ "content-type": "application/x-www-form-urlencoded" });
    if (origin !== null) headers.set("origin", origin);
    return this.send("POST", path, headers, new URLSearchParams(fields).toString());
  }
}
