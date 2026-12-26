import { PALETTES } from "../domain/sign";
import type { SignPalette } from "../domain/types";

export const INK = "#16202E";
export const WHITE = "#FFFFFF";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const legible = (on: string, choices: string[]): string =>
  choices.find((c) => contrast(c, on) >= 4.5) ?? choices.reduce((a, b) => (contrast(a, on) >= contrast(b, on) ? a : b));

export interface Inks {
  board: string;
  letter: string;
  line: string;
  /** Side wall and contour of the letters. */
  wall: string;
  /** Wall and letters are both dark: a thread of the board between them keeps the letters readable. See KEYLINE_FROM. */
  keyline: boolean;
  /** The strip under the name, and what is written on it. */
  strip: string;
  onStrip: string;
  /** Small text on the message field, which is the sign turned inside out: letter color below, board color on it. */
  small: string;
}

/** Every piece is printed with the palette's own colors, white and one dark ink. */
export function inksOf(palette: SignPalette): Inks {
  const { board, letter, line } = PALETTES[palette];
  const lightLetter = luminance(letter) > luminance(board);
  const strip = line === letter ? WHITE : line;
  const wall = lightLetter ? INK : line === letter ? WHITE : line;
  return {
    board,
    letter,
    line,
    wall,
    keyline: contrast(wall, letter) < 3,
    strip,
    onStrip: legible(strip, [board, letter, INK]),
    small: legible(letter, [WHITE, INK]),
  };
}
