// Reading the app's pages for make smoke: hidden fields, links and short texts, with entities decoded.

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

export function decode(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity] ?? entity);
}

/** The value of the input named name (the first one on the page), or null. */
export function inputValue(html: string, name: string): string | null {
  for (const tag of html.match(/<input\b[^>]*>/g) ?? []) {
    const attrs = new Map<string, string>();
    for (const [, key, value] of tag.matchAll(/([a-z-]+)="([^"]*)"/g)) attrs.set(key as string, decode(value as string));
    if (attrs.get("name") === name) return attrs.get("value") ?? null;
  }
  return null;
}

/** Every href on the page, decoded. */
export function hrefs(html: string): string[] {
  return [...html.matchAll(/href="([^"]*)"/g)].map((match) => decode(match[1] as string));
}

/** The first href whose path (relative to base) matches pattern, as a path with its query. */
export function findPath(html: string, base: URL, pattern: RegExp): string | null {
  for (const href of hrefs(html)) {
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      continue;
    }
    if (pattern.test(url.pathname)) return url.pathname + url.search;
  }
  return null;
}

/** The text inside the first element whose class attribute is exactly className, tags removed. */
export function textOf(html: string, className: string): string | null {
  const match = html.match(new RegExp(`class="${className}"[^>]*>(.*?)</`, "s"));
  return match ? decode((match[1] as string).replace(/<[^>]*>/g, "")).trim() : null;
}

/** Visible words of a page, short, for a FAIL line. */
export function glimpse(html: string, max = 120): string {
  const text = decode(html.replace(/<(script|style)\b.*?<\/\1>/gs, " ").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
}
