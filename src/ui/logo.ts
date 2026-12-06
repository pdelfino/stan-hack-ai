// The logo, in one place. It is the app's own rubber stamp: a double frame, a little askew, around a serif T.
// It is drawn with paths only, so it needs no font and looks the same everywhere.
// The same drawing is in docs/brand/thomas-mark.svg, and the pictures with words were rendered from that file.
//
// Where it shows:
//   the header of every page    brandMark(), in the colour of the text around it, which is the ink.
//                               On a page the red belongs to the badge, a danger, an error and the focus ring.
//   the browser tab             TAB_ICON, the red stamp on a paper square. A tab is outside the page.
//   a bookmark on a phone       the picture at APPLE_TOUCH_ICON_PATH.
//   the preview of a link       the picture at OG_PICTURE_PATH, which layout names by its whole address.
//
// There is no web app manifest and no "web app capable" tag, on purpose. A page added to a phone's home screen
// runs apart from the browser, and a code scanned with the camera opens in the browser, where that person
// would be a stranger.

import { h, type SafeHtml } from "./html";
import { APPLE_TOUCH_ICON_BASE64, OG_PICTURE_BASE64 } from "./logo-pictures";

/** The colours of the app: --paper, --ink and --stamp in the stylesheet (src/ui/assets.ts). A test keeps them equal. */
export const PAPER = "#f5f0e6";
export const INK = "#1a1714";
export const STAMP = "#c0341d";

/** The serif T, in the box of 100 by 100 that the two frames are drawn in. */
export const MARK_T =
  "M26 27 H74 V43 H70.5 L68.5 36 H56 V62 Q56 67.5 65 68.5 V73 H35 V68.5 Q44 67.5 44 62 V36 H31.5 L29.5 43 H26 Z";

/**
 * The drawing in one colour, for a box of 100 by 100: the thick frame, the thin frame inside it and the T,
 * turned by 6 degrees like a stamp pressed by hand. colour is one of the colours above, or "currentColor".
 */
export function markDrawing(colour: string): SafeHtml {
  return h`<g transform="rotate(-6 50 50)"><rect x="11" y="11" width="78" height="78" rx="11" fill="none" stroke="${colour}" stroke-width="5.5"/><rect x="19" y="19" width="62" height="62" rx="5.5" fill="none" stroke="${colour}" stroke-width="1.8"/><path d="${MARK_T}" fill="${colour}" transform="translate(50 50) scale(0.86) translate(-50 -50)"/></g>`;
}

/**
 * The mark for the header of a page, in front of the name. It takes the colour of the text around it
 * (currentColor), so it is ink and never red. Its size comes from the class brand-mark of the stylesheet.
 * It is hidden from assistive technology: the link it sits in is named by the name of the app alone.
 */
export function brandMark(): SafeHtml {
  return h`<svg class="brand-mark" viewBox="0 0 100 100" aria-hidden="true" focusable="false">${markDrawing("currentColor")}</svg>`;
}

/**
 * The mark in the browser tab, as an address that holds the picture itself (the Content-Security-Policy allows
 * a picture from a data: address). A paper square of 64 with round corners, and the red stamp in its middle:
 * the drawing's box of 100 is scaled to 55.04, which is 86% of the square, and 4.48 is left on every side.
 */
export const TAB_ICON: string = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${PAPER}"/>` +
    `<g transform="translate(4.48 4.48) scale(0.5504)">${markDrawing(STAMP).value}</g></svg>`,
)}`;

/** Where a phone looks for the picture of a bookmark: the mark on paper, 180 by 180 pixels. */
export const APPLE_TOUCH_ICON_PATH = "/apple-touch-icon.png";

/** The picture a messaging app shows next to a link: the mark, the name and one line. */
export const OG_PICTURE_PATH = "/og.png";
/** The size of that picture in pixels. A page says it next to the address, so a preview has its shape before the picture comes. */
export const OG_PICTURE_WIDTH = 1200;
export const OG_PICTURE_HEIGHT = 630;

/**
 * The bytes of a picture kept as base64 text. They are worked out at the first request for the picture and
 * kept for the next ones, so starting the app costs nothing for a picture nobody has asked for.
 */
function picture(base64: string): () => Uint8Array<ArrayBuffer> {
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  return () => {
    if (bytes === undefined) {
      const binary = atob(base64);
      const decoded = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) decoded[i] = binary.charCodeAt(i);
      bytes = decoded;
    }
    return bytes;
  };
}

/** The bytes of docs/brand/apple-touch-icon.png, exactly. */
export const appleTouchIconPng = picture(APPLE_TOUCH_ICON_BASE64);

/** The bytes of docs/brand/og.png, exactly. */
export const ogPicturePng = picture(OG_PICTURE_BASE64);
