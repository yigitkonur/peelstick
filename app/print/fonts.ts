/// <reference path="./opentype.d.ts" />
import * as opentype from "opentype.js";
import type { Font } from "opentype.js";
import { bounds, place, type Box, type Cmd } from "./scene";

/** Hands over /public/fonts/<file>.ttf. The caller knows where files live: Worker, Node or browser. */
export type FontLoader = (file: string) => Promise<ArrayBuffer>;

export type FontKey = "box" | "cut" | "brush" | "round" | "text" | "text-bold";

/** Has the most letters and currency signs, so it stands in where a sign face has a gap. */
export const FALLBACK: FontKey = "text-bold";

// Node sees the CommonJS build (everything under "default"), bundlers see the ES one.
const lib = opentype as unknown as Record<string, unknown>;
const parse = (lib["parse"] ?? (lib["default"] as Record<string, unknown>)["parse"]) as (buffer: ArrayBuffer) => Font;

const cache = new WeakMap<FontLoader, Map<string, Promise<Font>>>();

function loadFont(load: FontLoader, file: FontKey): Promise<Font> {
  let fonts = cache.get(load);
  if (!fonts) cache.set(load, (fonts = new Map()));
  let font = fonts.get(file);
  if (!font) {
    font = load(file).then(parse);
    fonts.set(file, font);
    font.catch(() => fonts.delete(file));
  }
  return font;
}

export type Fonts = Partial<Record<FontKey, Font>>;

export async function loadFonts(load: FontLoader, files: FontKey[]): Promise<Fonts> {
  const unique = [...new Set<FontKey>([...files, FALLBACK])];
  const loaded = await Promise.all(unique.map((file) => loadFont(load, file)));
  return Object.fromEntries(unique.map((file, i) => [file, loaded[i]!]));
}

export interface Run {
  font: FontKey;
  text: string;
}

// Two currency signs that Archivo does not have, as the letters a price list would use instead.
const SPELLED: Record<string, string> = { "₪": "ILS", "₴": "UAH" };

const clean = (text: string) => text.normalize("NFC").replace(/[₪₴]/g, (sign) => SPELLED[sign]!).replace(/\s+/g, " ");

/**
 * The letters, digits and currency signs of a text that no print font has: Greek, Cyrillic,
 * Japanese and so on. A flower or a heart is not in the list, a name reads the same without it.
 */
export function unprintable(fonts: Fonts, text: string): string[] {
  const chars = [...clean(text)].filter((c) => /[\p{L}\p{M}\p{N}\p{Sc}]/u.test(c));
  return [...new Set(chars)].filter((c) => !fonts[FALLBACK]!.charToGlyphIndex(c));
}

/** Thrown instead of drawing a name with holes in it. */
export class UnprintableError extends Error {
  constructor(readonly letters: string[]) {
    super(`The print fonts do not have these letters: ${letters.join(" ")}`);
  }
}

/** Splits a text by the font that can draw it. What no font can draw is left out: a gap is better than a box. */
export function runs(fonts: Fonts, key: FontKey, text: string): Run[] {
  const out: Run[] = [];
  for (const char of clean(text)) {
    const font = [key, FALLBACK].find((k) => (fonts[k as FontKey]?.charToGlyphIndex(char) ?? 0) > 0) as FontKey | undefined;
    if (!font) continue;
    const last = out[out.length - 1];
    if (last?.font === font) last.text += char;
    else out.push({ font, text: char });
  }
  return out;
}

export interface Shaped {
  /** Outlines at a font size of 1 mm, baseline at 0. */
  cmds: Cmd[];
  advance: number;
  /** Where there is ink; marks and descenders included. */
  ink: Box;
}

// Shaped at 1000 and scaled down, because opentype.js rounds small numbers. Ligatures are
// off: "fi" joined would swallow the dot that Turkish needs to tell its two letters i apart.
const UNIT = 1000;
const OPTIONS = { kerning: true, features: [] };

export function shape(fonts: Fonts, key: FontKey, text: string): Shaped {
  const cmds: Cmd[] = [];
  let x = 0;
  for (const run of runs(fonts, key, text)) {
    const font = fonts[run.font]!;
    let px = 0, py = 0;
    for (const c of font.getPath(run.text, x, 0, UNIT, OPTIONS).commands) {
      if (c.type === "Z") cmds.push(["Z"]);
      else if (c.type === "C") cmds.push(["C", c.x1!, c.y1!, c.x2!, c.y2!, c.x!, c.y!]);
      else if (c.type === "Q") {
        cmds.push([
          "C",
          px + (2 / 3) * (c.x1! - px), py + (2 / 3) * (c.y1! - py),
          c.x! + (2 / 3) * (c.x1! - c.x!), c.y! + (2 / 3) * (c.y1! - c.y!),
          c.x!, c.y!,
        ]);
      } else cmds.push([c.type, c.x!, c.y!]);
      if (c.type !== "Z") [px, py] = [c.x!, c.y!];
    }
    x += font.getAdvanceWidth(run.text, UNIT, OPTIONS);
  }
  const small = place(cmds, 0, 0, 1 / UNIT);
  return { cmds: small, advance: x / UNIT, ink: bounds(small) };
}
