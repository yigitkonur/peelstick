export type FormatId = "window" | "card" | "counter" | "sheet" | "round";

export interface Format {
  id: FormatId;
  name: string;
  /** Where the piece goes, in one sentence. */
  use: string;
  /** Final size after cutting, before folding. */
  widthMm: number;
  heightMm: number;
  pages: number;
}

/** The sheet is as large as the paper in the printer, and the world has two kinds. */
export type Paper = "a4" | "letter";

export const PAPERS: Record<Paper, { name: string; widthMm: number; heightMm: number }> = {
  a4: { name: "A4", widthMm: 210, heightMm: 297 },
  letter: { name: "US Letter", widthMm: 215.9, heightMm: 279.4 },
};

// The card is 3.5 x 2 inches and not the European 85 x 55 mm: five of those need 275 mm, which
// leaves a Letter page 2 mm at the top and bottom, where no printer prints. Five of these need
// 254 mm and stand on both papers. It is also the size of the pre-cut card sheets sold for Letter.
export const FORMATS: Record<FormatId, Format> = {
  window: { id: "window", name: "Window sticker", use: "For the door, the window or the shutter. It works while the shop is closed, too.", widthMm: 200, heightMm: 200, pages: 1 },
  card: { id: "card", name: "Business card", use: "Hand it over with the change.", widthMm: 88.9, heightMm: 50.8, pages: 2 },
  counter: { id: "counter", name: "Counter card", use: "Fold it in the middle and stand it next to the till. Both sides read the same.", widthMm: 148, heightMm: 210, pages: 1 },
  sheet: { id: "sheet", name: "Ten cards on a sheet", use: "Print both sides on your own printer and cut along the marks.", widthMm: PAPERS.a4.widthMm, heightMm: PAPERS.a4.heightMm, pages: 2 },
  round: { id: "round", name: "Round sticker", use: "For bags, boxes and wrapping paper.", widthMm: 70, heightMm: 70, pages: 1 },
};
