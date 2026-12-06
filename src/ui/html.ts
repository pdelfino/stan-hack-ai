// CONTRACT STUB. Slice: foundation.
// The one way text reaches a page. Nothing typed by a person is ever concatenated into HTML by hand.

/** Text that is safe to put into a page as it is. Only h, raw and the helpers in src/ui make one. */
export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

/** Escapes & < > " ' for use in HTML text and in quoted attribute values. */
export function esc(_text: string): string {
  throw new Error("not built yet: foundation slice");
}

/**
 * Tagged template for HTML: h`<p>${name}</p>`.
 * Every interpolated value is escaped with esc(), except: a SafeHtml (inserted as it is),
 * an array (each item handled by the same rules, joined with nothing), and null, undefined or false (nothing).
 * Numbers are written as they are.
 */
export function h(_strings: TemplateStringsArray, ..._values: unknown[]): SafeHtml {
  throw new Error("not built yet: foundation slice");
}

/** Marks text written by us (never by a person) as safe. */
export function raw(_text: string): SafeHtml {
  throw new Error("not built yet: foundation slice");
}
