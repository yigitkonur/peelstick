import { readFile } from "node:fs/promises";
import jsQR from "jsqr";
import { PDFDocument } from "pdf-lib";
import { describe, expect, test } from "vitest";
import { FACES } from "../app/domain/sign";
import type { SignFace, SignPalette } from "../app/domain/types";
import { loadFonts, runs, type FontKey } from "../app/print/fonts";
import { FORMATS, PAPERS, UnprintableError, renderPdf, renderSvg, type FormatId, type Paper, type PrintInput } from "../app/print/index";
import { buildScene } from "../app/print/layout";
import { bounds, transform, type Box, type Cmd, type Matrix, type Node, type Role, type Scene } from "../app/print/scene";

const load = async (file: string): Promise<ArrayBuffer> => {
  const b = await readFile(new URL(`../public/fonts/${file}.ttf`, import.meta.url));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

const LONG = "The Old Harbor Fish Market and Smokehouse of Port Example";
const day = [{ open: 600, close: 1320 }];
const shop = (name: string, face: SignFace, slug: string, palette: SignPalette = "yellow-red"): PrintInput => ({
  name,
  sign: { face, palette, line: "Smoked, fried and by the pound" },
  phone: "(212) 555-0142",
  hours: [day, day, day, day, day, [{ open: 660, close: 1560 }], []],
  address: "1204 East Example Boulevard, Unit 3B, Port Example, WA",
  url: `https://peelstick.endpoints.lol/${slug}`,
  demo: true,
});
const faces = Object.keys(FACES) as SignFace[];
const formats = Object.keys(FORMATS) as FormatId[];
const pages = formats.flatMap((format) => Array.from({ length: FORMATS[format].pages }, (_, page) => ({ format, page })));
const SLUGS = ["lola", "fern-street-flowers", "the-old-harbor-fish-market-and-smokehous"];

/** Every path with this role, in the coordinates of the page. */
function find(scene: Scene, role: Role): Cmd[][] {
  const out: Cmd[][] = [];
  const walk = (nodes: Node[], outer: Matrix[]) => {
    for (const node of nodes) {
      if (node.kind === "group") walk(node.children, node.matrix ? [node.matrix, ...outer] : outer);
      else if (node.kind === "path" && node.role === role) out.push(outer.reduce((cmds, m) => transform(cmds, m), node.cmds));
    }
  };
  walk(scene.nodes, []);
  return out;
}

/** Paints the rectangles of one code on white, 4 pixels a module with the quiet zone, and reads it back. */
function decode(cmds: Cmd[], module: number): string | undefined {
  const b = bounds(cmds);
  const scale = 4 / module;
  const size = Math.round((b.w + 8 * module) * scale);
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let i = 0; i < cmds.length; i += 5) {
    const r = bounds(cmds.slice(i, i + 5));
    const [x0, y0, x1, y1] = [r.x - b.x, r.y - b.y, r.x - b.x + r.w, r.y - b.y + r.h].map((v) => Math.round((v + 4 * module) * scale)) as [number, number, number, number];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) pixels.set([0x16, 0x20, 0x2e], (y * size + x) * 4);
  }
  return jsQR(pixels, size, size)?.data;
}

/** The finder pattern is 7 modules wide and its top bar is one merged rectangle. */
const moduleOf = (cmds: Cmd[]) => Math.max(bounds(cmds.slice(0, 5)).w, bounds(cmds.slice(0, 5)).h) / 7;

const inside = (a: Box, b: Box, slack = 0.01) =>
  a.x >= b.x - slack && a.y >= b.y - slack && a.x + a.w <= b.x + b.w + slack && a.y + a.h <= b.y + b.h + slack;

describe.each(pages)("$format page $page", ({ format, page }) => {
  test("renders for all four faces, screen and bleed", async () => {
    for (const face of faces) {
      const svg = await renderSvg(shop("Crème & Co", face, "creme-and-co"), format, page, load);
      expect(svg).toContain(`viewBox="0 0 ${FORMATS[format].widthMm} ${FORMATS[format].heightMm}"`);
      expect(svg).not.toMatch(/NaN|undefined|Infinity|<text/);
      expect(await renderSvg(shop("Crème & Co", face, "x"), format, page, load, { bleed: true })).toContain(format === "sheet" ? 'viewBox="0 0' : 'viewBox="-3 -3');
    }
  });

  test("the name stays on the sign, short and long", async () => {
    for (const face of faces) {
      for (const name of ["Lola", LONG, "Zażółć Café", "ÅNGSTRÖM ÇAĞ"]) {
        const scene = await buildScene(shop(name, face, "lola"), format, page, load);
        const found = find(scene, "name");
        if (!scene.sign) {
          expect(found).toHaveLength(0);
          continue;
        }
        expect(found.length).toBeGreaterThan(0);
        // On the counter card and on the sheet the sign stands in its own group; there the shapes are read before placing.
        const own = scene.nodes.find((n) => n.kind === "group");
        const local = own?.kind === "group" ? find({ ...scene, nodes: own.children }, "name") : found;
        for (const cmds of local) {
          const b = bounds(cmds);
          expect(inside(b, { x: scene.sign.x + 2, y: scene.sign.y + 2, w: scene.sign.w - 4, h: scene.sign.h - 4 }), `${name} ${face} ${JSON.stringify(b)}`).toBe(true);
          if (scene.round) for (const c of cmds) if (c[0] === "M" || c[0] === "L") expect(Math.hypot(c[1] - 35, c[2] - 35)).toBeLessThan(33);
        }
      }
    }
  });

  test("nothing readable leaves the page", async () => {
    for (const slug of SLUGS) {
      const scene = await buildScene(shop(LONG, "box", slug), format, page, load);
      for (const cmds of find(scene, "text")) {
        const b = bounds(cmds);
        expect(inside(b, { x: 2, y: 2, w: scene.widthMm - 4, h: scene.heightMm - 4 })).toBe(true);
        if (scene.round) for (const c of cmds) if (c[0] !== "Z") expect(Math.hypot(c[1] - 35, c[2] - 35)).toBeLessThan(33.5);
      }
    }
  });

  test("no text runs into the white of the code", async () => {
    for (const slug of SLUGS) {
      for (const demo of [true, false]) {
        const scene = await buildScene({ ...shop("Lola", "cut", slug), demo }, format, page, load);
        const group = scene.nodes.find((n) => n.kind === "group");
        const nodes = group?.kind === "group" ? group.children : scene.nodes;
        for (const panel of nodes) {
          if (panel.kind !== "rect" || panel.role !== "qr-panel") continue;
          for (const cmds of find({ ...scene, nodes }, "text")) {
            for (const c of cmds) {
              if (c[0] === "M" || c[0] === "L") expect(c[1] > panel.x && c[1] < panel.x + panel.w && c[2] > panel.y && c[2] < panel.y + panel.h).toBe(false);
            }
          }
        }
      }
    }
  });

  test("the code gives back the exact address, with modules of at least 0.4 mm", async () => {
    for (const slug of SLUGS) {
      const input = shop("Lola", "box", slug);
      const codes = find(await buildScene(input, format, page, load), "qr");
      expect(codes).toHaveLength(FORMATS[format].pages === 2 ? (format === "sheet" ? (page === 0 ? 10 : 0) : page) : format === "counter" ? 2 : 1);
      for (const cmds of codes) {
        const module = moduleOf(cmds);
        expect(module).toBeGreaterThanOrEqual(0.4);
        expect(decode(cmds, module)).toBe(input.url);
        if (format === "window") expect(bounds(cmds).w).toBeGreaterThanOrEqual(60);
      }
    }
  });
});

test.each(formats)("%s as PDF: pages, trim and bleed", async (format) => {
  const bytes = await renderPdf(shop("Crème & Co", "box", "creme-and-co"), format, load);
  expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe("%PDF");
  const doc = await PDFDocument.load(bytes);
  const { widthMm, heightMm, pages } = FORMATS[format];
  expect(doc.getPageCount()).toBe(pages);
  const bleed = format === "sheet" ? 0 : 6;
  for (const page of doc.getPages()) {
    expect(page.getTrimBox().width).toBeCloseTo((widthMm * 72) / 25.4, 3);
    expect(page.getTrimBox().height).toBeCloseTo((heightMm * 72) / 25.4, 3);
    expect(page.getBleedBox().width).toBeCloseTo(((widthMm + bleed) * 72) / 25.4, 3);
  }
});

test("the sheet fills A4 and Letter with the same ten cards, clear of the edge where printers do not print", async () => {
  for (const paper of Object.keys(PAPERS) as Paper[]) {
    const { widthMm, heightMm } = PAPERS[paper];
    const doc = await PDFDocument.load(await renderPdf(shop("Lola", "cut", "lola"), "sheet", load, { paper }));
    expect(doc.getPage(0).getWidth()).toBeCloseTo((widthMm * 72) / 25.4, 3);
    expect(doc.getPage(0).getHeight()).toBeCloseTo((heightMm * 72) / 25.4, 3);
    for (const page of [0, 1]) {
      const scene = await buildScene(shop("Lola", "cut", "lola"), "sheet", page, load, paper);
      const cards = scene.nodes.filter((n) => n.kind === "group");
      expect(cards).toHaveLength(10);
      const ink = scene.nodes.map((n) => (n.kind === "group" ? n.clip! : n.kind === "path" ? bounds(n.cmds) : n.kind === "rect" ? n : { x: 0, y: 0, w: 0, h: 0 }));
      for (const b of ink) expect(inside(b, { x: 5, y: 5, w: widthMm - 10, h: heightMm - 10 }), `${paper} ${JSON.stringify(b)}`).toBe(true);
    }
  }
});

describe("letters", () => {
  const FACE_KEYS: FontKey[] = ["box", "cut", "brush", "round", "text", "text-bold"];
  const LATIN = Array.from({ length: 0x180 - 0xc0 }, (_, i) => String.fromCodePoint(0xc0 + i)).filter((c) => /\p{L}/u.test(c) && c === c.normalize("NFC"));

  test("every Latin letter up to U+017F and the common currency signs are drawn, never an empty box", async () => {
    const fonts = await loadFonts(load, FACE_KEYS);
    const text = [...LATIN, ..."ȘșȚț0123456789€£¥₺₹₩₫&'’-–/.,"].join("");
    for (const key of FACE_KEYS) {
      const parts = runs(fonts, key, text);
      for (const run of parts) for (const char of run.text) expect(fonts[run.font]!.charToGlyphIndex(char), `${char} in ${run.font}`).toBeGreaterThan(0);
      expect(parts.map((r) => r.text).join("")).toBe(text);
    }
    expect(runs(fonts, "brush", "5 ₺")).toEqual([{ font: "brush", text: "5 " }, { font: "text-bold", text: "₺" }]);
    expect(runs(fonts, "text", "45 ₪, 90 ₴").map((r) => r.text).join("")).toBe("45 ILS, 90 UAH");
  });

  test.each(["Καφέ Αθήνα", "Пекарня", "さくら花店", "Phở Hà Nội"])("%s is refused with the letters named, instead of printed with holes", async (name) => {
    const error = await renderSvg(shop(name, "brush", "lola"), "window", 0, load).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnprintableError);
    expect((error as UnprintableError).letters.length).toBeGreaterThan(0);
    await expect(renderPdf(shop(name, "brush", "lola"), "card", load)).rejects.toBeInstanceOf(UnprintableError);
  });

  test("a flower in the name or a Greek street does not stop the sticker", async () => {
    await expect(renderSvg(shop("Tulip 🌷", "round", "lola"), "window", 0, load)).resolves.toContain("<svg");
    expect(await renderSvg(shop("Lola", "round", "lola"), "window", 0, load)).not.toMatch(/@id@/);
    await expect(renderSvg({ ...shop("Lola", "round", "lola"), address: "Οδός Ερμού 12" }, "card", 0, load)).resolves.toContain("<svg");
  });
});
