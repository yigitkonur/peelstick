import { shape, type FontKey, type Fonts } from "./fonts";
import { bounds, path, place, transform, type Box, type Cmd, type PathNode } from "./scene";

/** 6 pt. Nothing on any piece is set smaller. */
export const MIN_SIZE = 2.12;

export type Align = "left" | "center" | "right";

/** One line; x is the edge (or the middle) of the ink, y the baseline. */
export function textLine(fonts: Fonts, key: FontKey, text: string, x: number, y: number, size: number, fill: string, align: Align = "left"): PathNode {
  const { cmds, ink } = shape(fonts, key, text);
  const from = align === "left" ? ink.x : align === "right" ? ink.x + ink.w : ink.x + ink.w / 2;
  return path(place(cmds, x - from * size, y, size), fill, "text");
}

export const widthOf = (fonts: Fonts, key: FontKey, text: string, size = 1): number => shape(fonts, key, text).ink.w * size;

/** On one line as large as allowed; if that gets too small, on two lines cut at the best place. */
export function fitLines(fonts: Fonts, key: FontKey, text: string, width: number, size: number): { lines: string[]; size: number } {
  const one = Math.min(size, width / Math.max(widthOf(fonts, key, text), 1e-6));
  if (one >= MIN_SIZE) return { lines: [text], size: one };
  // An address has no spaces: it may also be cut after "/" and "-".
  const parts = text.split(/(?<=[\s/-])/);
  let best = { lines: [text], size: one };
  for (let i = 1; i < parts.length; i++) {
    const lines = [parts.slice(0, i).join("").trimEnd(), parts.slice(i).join("")];
    const fits = Math.min(size, width / Math.max(...lines.map((l) => widthOf(fonts, key, l))));
    if (fits > best.size) best = { lines, size: fits };
  }
  return best;
}

export interface NameBlock {
  cmds: Cmd[];
  box: Box;
  /** The smaller of the two lines, in mm. */
  size: number;
}

export interface NameOptions {
  align?: "left" | "center";
  /** Degrees, counter-clockwise. */
  tilt?: number;
  /** Clear space between the ink of the two lines, in parts of the size. */
  gap?: number;
  /** Extra condition for a board that is not a rectangle. */
  inside?: (line: Box) => boolean;
}

/**
 * The shop's name as large as the board allows, on one or two lines. Like a sign painter
 * the longer line is set smaller (at most RATIO), so that both fill the width. Lines are
 * spaced by their real ink: the accent on an É never touches the tail of the g above it.
 */
const RATIO = 1.8;

export function nameBlock(fonts: Fonts, key: FontKey, name: string, box: Box, options: NameOptions = {}): NameBlock {
  const words = name.trim().split(/\s+/);
  const cuts = [[words.join(" ")]];
  for (let i = 1; i < words.length; i++) cuts.push([words.slice(0, i).join(" "), words.slice(i).join(" ")]);

  let best: { score: number; block: NameBlock } | null = null;
  for (const lines of cuts) {
    const shaped = lines.map((l) => shape(fonts, key, l));
    const widths = shaped.map((s) => box.w / Math.max(s.ink.w, 1e-6));
    const smallest = Math.min(...widths);
    const sizes = widths.map((s) => Math.min(s, smallest * RATIO));

    const build = (k: number, drop: number) => {
      const placed: Cmd[][] = [];
      let y = 0;
      shaped.forEach((s, i) => {
        const size = sizes[i]! * k;
        if (i) y += (options.gap ?? 0.13) * smallest * k;
        const x = options.align === "left" ? box.x : box.x + (box.w - s.ink.w * size) / 2;
        placed.push(place(s.cmds, x - s.ink.x * size, y - s.ink.y * size, size));
        y += s.ink.h * size;
      });
      let all = placed.flat();
      if (options.tilt) {
        const a = (-options.tilt * Math.PI) / 180;
        all = transform(all, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]);
      }
      const b = bounds(all);
      const dx = options.align === "left" ? box.x - b.x : box.x + (box.w - b.w) / 2 - b.x;
      const dy = box.y + (box.h - b.h) * drop - b.y;
      return {
        cmds: place(all, dx, dy),
        box: { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h },
        ok: b.w <= box.w + 1e-6 && b.h <= box.h + 1e-6 && (!options.inside || placed.every((p) => options.inside!(bounds(place(p, dx, dy))))),
      };
    };

    let k = 1;
    // A round board is wider further down, so there the name may sink below the middle.
    const drops = options.inside ? [0.5, 0.65, 0.8, 1] : [0.5];
    const attempt = () => drops.map((d) => build(k, d)).find((b) => b.ok);
    let made = attempt();
    while (!made && k > 0.02) {
      k *= 0.98;
      made = attempt();
    }
    made ??= build(k, 0.5);
    // "The Corner of / Bread" reads badly: a small word goes with what follows it.
    const ends = lines.length === 2 && /(^|\s)(and|&|of|the|at|by|for|la|le|de)$/i.test(lines[0]!) ? 0.8 : 1;
    const score = sizes.reduce((sum, s, i) => sum + (s * k) ** 2 * shaped[i]!.ink.w, 0) * ends;
    if (!best || score > best.score) best = { score, block: { cmds: made.cmds, box: made.box, size: smallest * k } };
  }
  return best!.block;
}
