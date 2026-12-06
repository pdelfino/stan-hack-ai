import qrcode from "qrcode-generator";
import { SafeHtml } from "./html";

/** The white margin a scanner needs around a QR code, in modules. */
const QUIET_ZONE = 4;

/**
 * An inline SVG QR code for text: black modules on white, a quiet zone of 4 modules, error correction M,
 * a viewBox so CSS decides the size, and role="img" with an aria-label.
 * Built with the qrcode-generator package (type number 0: the smallest version that fits).
 */
export function qrSvg(text: string): SafeHtml {
  const qr = qrcode(0, "M");
  // The package writes one byte for each character, so the text goes in as its UTF-8 bytes.
  let bytes = "";
  for (const byte of new TextEncoder().encode(text)) bytes += String.fromCharCode(byte);
  qr.addData(bytes, "Byte");
  qr.make();

  const count = qr.getModuleCount();
  const size = count + 2 * QUIET_ZONE;
  // One closed rectangle for each run of dark modules in a row.
  let path = "";
  for (let row = 0; row < count; row++) {
    let col = 0;
    while (col < count) {
      if (!qr.isDark(row, col)) {
        col++;
        continue;
      }
      let end = col;
      while (end < count && qr.isDark(row, end)) end++;
      path += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h${end - col}v1h-${end - col}z`;
      col = end;
    }
  }
  // Only numbers and path letters are written here: nothing from text reaches the markup.
  return new SafeHtml(
    `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR code" shape-rendering="crispEdges">` +
      `<rect width="${size}" height="${size}" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`,
  );
}
