// Everything a shop prints: window sticker, business card, folding counter card, a sheet of
// cards and a round sticker for the bags. Runs in the Worker, in Node and in the browser.
import type { FontLoader } from "./fonts";
import { FORMATS, type FormatId, type Paper } from "./formats";
import { buildScene, type PrintInput } from "./layout";
import { toPdf } from "./pdf";
import { toSvg } from "./svg";

export { UnprintableError, type FontLoader } from "./fonts";
export { FORMATS, PAPERS, type Format, type FormatId, type Paper } from "./formats";
export { missingLetters, signText, type PrintInput } from "./layout";

const titleOf = (input: PrintInput, format: FormatId) => `${input.name}, ${FORMATS[format].name.toLowerCase()}`;

/** `page` counts from 0. Trimmed and without marks unless `bleed` is set. `paper` matters to the sheet only. */
export async function renderSvg(
  input: PrintInput, format: FormatId, page: number, load: FontLoader, opts: { bleed?: boolean; paper?: Paper } = {},
): Promise<string> {
  const scene = await buildScene(input, format, page, load, opts.paper);
  return toSvg(scene, opts.bleed ?? false, titleOf(input, format) + (FORMATS[format].pages > 1 ? `, page ${page + 1}` : ""));
}

/** All pages with 3 mm bleed and crop marks. The sheet is the exception: it is exactly the paper, for a normal printer. */
export async function renderPdf(input: PrintInput, format: FormatId, load: FontLoader, opts: { paper?: Paper } = {}): Promise<Uint8Array> {
  const pages = Array.from({ length: FORMATS[format].pages }, (_, page) => buildScene(input, format, page, load, opts.paper));
  return toPdf(await Promise.all(pages), titleOf(input, format));
}
