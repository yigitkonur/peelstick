import type { Sign, SignFace, SignPalette, TradeId } from "./types";

// A shop is recognized by its sign. The same sign is painted on the web pages (CSS), on the
// printed stickers (outlines in SVG and PDF) and in the counter's header, so its colors and
// letters live here, once.

export interface Palette {
  name: string;
  /** The board. */
  board: string;
  /** The letters. */
  letter: string;
  /** The small line and the frame. */
  line: string;
}

export const PALETTES: Record<SignPalette, Palette> = {
  "pink-maroon": { name: "Pink and maroon", board: "#F6B9CB", letter: "#7B0F3B", line: "#7B0F3B" },
  "yellow-red": { name: "Yellow and red", board: "#FFC800", letter: "#C40D1A", line: "#7A0A12" },
  "red-white": { name: "Red and white", board: "#C40D1A", letter: "#FFFFFF", line: "#FFD9A0" },
  "green-white": { name: "Green and white", board: "#0B6B43", letter: "#FFFFFF", line: "#CDEBD5" },
  "navy-yellow": { name: "Navy and yellow", board: "#14306B", letter: "#FFCE1F", line: "#FFFFFF" },
  "white-navy": { name: "White and navy", board: "#FFFFFF", letter: "#14306B", line: "#C40D1A" },
  "brown-cream": { name: "Brown and cream", board: "#4A2416", letter: "#FFE3A3", line: "#FFFFFF" },
  "teal-white": { name: "Teal and white", board: "#007E8A", letter: "#FFFFFF", line: "#FFE27A" },
};

export interface Face {
  name: string;
  /** /public/fonts/<file>.ttf, a static cut for print. */
  file: string;
  /** The same letters for the browser. */
  css: { family: string; weight: number; stretch: string };
  /** Optical size against the wide cut, so changing the face does not change the sign's weight. */
  scale: number;
}

export const FACES: Record<SignFace, Face> = {
  box: { name: "Box letters", file: "box", css: { family: "Archivo", weight: 900, stretch: "125%" }, scale: 1 },
  cut: { name: "Cut vinyl", file: "cut", css: { family: "Archivo", weight: 800, stretch: "62%" }, scale: 1.32 },
  brush: { name: "Brush", file: "brush", css: { family: "Peelstick Brush", weight: 400, stretch: "100%" }, scale: 1.4 },
  round: { name: "Round", file: "round", css: { family: "Sansita", weight: 900, stretch: "100%" }, scale: 1.12 },
};

export const TRADE_SIGN: Record<TradeId, Sign> = {
  food: { face: "box", palette: "yellow-red", line: "Slices and whole pies" },
  florist: { face: "brush", palette: "green-white", line: "Bouquets and plants" },
  cafe: { face: "round", palette: "brown-cream", line: "Coffee roasted here" },
  bakery: { face: "round", palette: "red-white", line: "Bread before seven" },
  tailor: { face: "cut", palette: "navy-yellow", line: "Alterations and repairs" },
  other: { face: "box", palette: "white-navy", line: "Your neighborhood shop" },
};
