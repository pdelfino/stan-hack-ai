// The one way text reaches a page. Nothing typed by a person is ever concatenated into HTML by hand.

/** Text that is safe to put into a page as it is. Only h, raw and the helpers in src/ui make one. */
export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes & < > " ' for use in HTML text and in quoted attribute values. */
export function esc(text: string): string {
  return String(text).replace(/[&<>"']/g, (character) => ESCAPES[character] as string);
}

function render(value: unknown): string {
  if (value === null || value === undefined || value === false) return "";
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(render).join("");
  return esc(String(value));
}

/**
 * Tagged template for HTML: h`<p>${name}</p>`.
 * Every interpolated value is escaped with esc(), except: a SafeHtml (inserted as it is),
 * an array (each item handled by the same rules, joined with nothing), and null, undefined or false (nothing).
 * Numbers are written as they are.
 * Put a value only in text or inside a quoted attribute value: href="${url}", never href=${url}.
 */
export function h(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  let out = strings[0] ?? "";
  for (let i = 0; i < values.length; i++) {
    out += render(values[i]) + (strings[i + 1] ?? "");
  }
  return new SafeHtml(out);
}

/** Marks text written by us (never by a person) as safe. */
export function raw(text: string): SafeHtml {
  return new SafeHtml(text);
}
