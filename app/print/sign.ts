import type { Sign } from "../domain/types";
import { FALLBACK, type FontKey, type Fonts } from "./fonts";
import { WHITE, type Inks } from "./inks";
import { path, rect, walls, type Box, type Cmd, type Node } from "./scene";
import { MIN_SIZE, fitLines, nameBlock, textLine, widthOf, type NameBlock } from "./text";

// The four faces are four trades of sign making, and each is built its own way:
// box: box letters with a side wall, over a full strip
// cut: cut vinyl, flat, with stripes running from the small line to the edge
// brush: brush script climbing a little, with one pulled stroke under it
// round: fat painted letters with a contour, under a striped awning

export interface SignOptions {
  name: string;
  sign: Sign;
  inks: Inks;
  /** Clear space to the edge of the board. */
  margin: number;
  /** Height of the part with the small line. */
  foot: number;
  /** Phone and place, at the right end of the small line. */
  facts: string[];
  /** How far the board runs over each side that is cut. */
  bleed: { top: number; side: number };
  /** The top of the round sticker: everything centered, no awning, inside the circle. */
  round?: (line: Box) => boolean;
}

/** On letters smaller than this the thread between letter and wall is too thin to print, so they stay flat. */
const KEYLINE_FROM = 8;

export function paintSign(fonts: Fonts, box: Box, o: SignOptions): Node[] {
  const { inks, sign, margin: m } = o;
  const left = box.x + m;
  const width = box.w - 2 * m;
  const footTop = box.y + box.h - o.foot;
  // Under a strip the board stops early, or it would show as a thread along the strip's lower edge.
  const board = sign.face === "box" ? box.h - o.foot / 2 : box.h;
  const nodes: Node[] = [rect(box.x - o.bleed.side, box.y - o.bleed.top, box.w + 2 * o.bleed.side, board + o.bleed.top, inks.board)];
  const keyline = (cmds: Cmd[], width: number): Node[] =>
    inks.keyline ? [{ kind: "path", cmds, fill: inks.board, stroke: inks.board, strokeWidth: width }] : [];

  const awning = sign.face === "round" && !o.round ? Math.min(box.h * 0.17, 11) : 0;
  if (awning) nodes.push(...awningOf(box, awning, o));

  // The strip and the awning are edges of their own, so the name keeps a smaller distance to them.
  const top = box.y + (awning ? awning + m * 0.45 : m * (o.round ? 0.7 : 0.75));
  const space: Box = { x: left, y: top, w: width, h: footTop - top - (sign.face === "box" ? m * 0.7 : m * 0.5) };
  const name = o.name;

  if (sign.face === "box") {
    // Two passes: the wall takes room from the letters that decide how deep it is.
    const DEPTH = 0.075;
    const fit = (cut: FontKey) => {
      const guess = nameBlock(fonts, cut, name, space, { inside: o.round, gap: 0.2 }).size * DEPTH;
      return nameBlock(fonts, cut, name, { ...space, w: space.w - guess, h: space.h - guess }, { inside: o.round, gap: 0.2 });
    };
    // A long name in wide letters is a thin ribbon on an empty board. Then the sign maker
    // takes a narrower cut of the same letter, and the name fills the board again.
    let block = fit("box");
    for (const cut of ["text-bold", "cut"] as const) if (block.box.h < space.h * 0.5) block = fit(cut);
    const d = block.size * DEPTH;
    if (!inks.keyline || block.size >= KEYLINE_FROM) nodes.push(path(walls(block.cmds, d, d), inks.wall), ...keyline(block.cmds, d * 0.75));
    nodes.push(path(block.cmds, inks.letter, "name"));
    nodes.push(rect(box.x - o.bleed.side, footTop, box.w + 2 * o.bleed.side, o.foot, inks.strip));
  } else if (sign.face === "cut") {
    const block = nameBlock(fonts, "cut", name, space, { align: o.round ? "center" : "left", inside: o.round });
    nodes.push(path(block.cmds, inks.letter, "name"));
  } else if (sign.face === "brush") {
    const stroke = Math.min(space.h * 0.12, 5);
    const block = nameBlock(fonts, "brush", name, { ...space, h: space.h - (o.round ? 0 : stroke) }, { tilt: o.round ? 0 : 3, gap: 0.02, inside: o.round });
    if (!o.round) nodes.push(path(brushStroke(block, stroke, 3), inks.line));
    nodes.push(path(block.cmds, inks.letter, "name"));
  } else {
    const CONTOUR = 0.085;
    const guess = nameBlock(fonts, "round", name, space, { inside: o.round, gap: 0.2 }).size * CONTOUR;
    const block = nameBlock(fonts, "round", name, { x: space.x + guess, y: space.y + guess, w: space.w - 2 * guess, h: space.h - 2 * guess }, { inside: o.round, gap: 0.2 });
    const contour = 2 * block.size * CONTOUR;
    if (!inks.keyline || block.size >= KEYLINE_FROM) nodes.push({ kind: "path", cmds: block.cmds, fill: inks.wall, stroke: inks.wall, strokeWidth: contour }, ...keyline(block.cmds, contour * 0.5));
    nodes.push(path(block.cmds, inks.letter, "name"));
  }
  nodes.push(...footOf(fonts, { x: left, y: footTop, w: width, h: o.foot }, o));
  return nodes;
}

function footOf(fonts: Fonts, box: Box, o: SignOptions): Node[] {
  const { inks, sign } = o;
  const strip = sign.face === "box";
  const fill = strip ? inks.onStrip : inks.line;
  // Without a strip the text sits on the lower margin of the board instead of in the middle of a bar.
  const base = (rows: number, size: number) =>
    strip || o.round ? box.y + box.h / 2 + size * 0.36 - ((rows - 1) * size * 1.2) / 2 : box.y + box.h - o.margin * 0.95 - (rows - 1) * size * 1.2;
  const nodes: Node[] = [];

  // A long address takes two lines and at most a good half of the width. One that still does not fit is left out.
  const room = sign.line.trim() ? box.w * 0.55 : box.w;
  const wanted = o.facts.filter(Boolean);
  const facts = wanted.flatMap((f) => {
    const fit = fitLines(fonts, "text-bold", f, room, box.h * (wanted.length > 1 ? 0.27 : 0.36));
    return fit.size >= MIN_SIZE ? fit.lines : [];
  });
  const factSize = Math.min(
    box.h * (facts.length > 1 ? 0.27 : 0.36), (box.h * 0.68) / (1.2 * Math.max(1, facts.length)),
    ...facts.map((f) => room / widthOf(fonts, "text-bold", f)),
  );
  const factWidth = Math.max(0, ...facts.map((f) => widthOf(fonts, "text-bold", f, factSize)));
  facts.forEach((f, i) => nodes.push(textLine(fonts, "text-bold", f, box.x + box.w, base(facts.length, factSize) + i * factSize * 1.2, factSize, fill, "right")));

  const line = sign.line.trim();
  if (!line) return nodes;
  const gap = factWidth ? o.margin : 0;
  const fit = fitLines(fonts, FALLBACK, line, box.w - factWidth - gap, box.h * (o.round ? 0.62 : 0.4));
  const y = base(fit.lines.length, fit.size);
  const centered = o.round || (!factWidth && sign.face !== "cut");
  fit.lines.forEach((l, i) =>
    nodes.push(textLine(fonts, FALLBACK, l, centered ? box.x + box.w / 2 : box.x, y + i * fit.size * 1.2, fit.size, fill, centered ? "center" : "left")),
  );

  if (sign.face === "cut" && !o.round) {
    const from = box.x + Math.max(...fit.lines.map((l) => widthOf(fonts, FALLBACK, l, fit.size))) + o.margin * 0.7;
    const to = factWidth ? box.x + box.w - factWidth - o.margin * 0.7 : box.x + box.w + o.margin + o.bleed.side;
    const thick = fit.size * 0.15;
    if (to - from > 4) for (let i = 0; i < 3; i++) nodes.push(rect(from, y - fit.size * 0.72 + i * (fit.size * 0.72 - thick) / 2, to - from, thick, i === 1 ? inks.line : inks.letter));
  }
  return nodes;
}

/** One pull of a loaded brush: enters blunt, swells, leaves thin. */
function brushStroke({ box }: NameBlock, t: number, tilt: number): Cmd[] {
  const slope = Math.tan((tilt * Math.PI) / 180);
  const x0 = box.x + box.w * 0.1, x1 = box.x + box.w * 0.98;
  const w = x1 - x0;
  const y0 = box.y + box.h + t * 0.6, y1 = y0 - w * slope;
  return [
    ["M", x0, y0 - t * 0.2],
    ["C", x0 + w * 0.25, y0 - w * 0.25 * slope - t * 0.75, x0 + w * 0.6, y0 - w * 0.6 * slope - t * 0.55, x1, y1],
    ["C", x0 + w * 0.62, y0 - w * 0.62 * slope + t * 0.05, x0 + w * 0.3, y0 - w * 0.3 * slope + t * 0.25, x0 + t * 0.25, y0 + t * 0.35],
    ["C", x0 - t * 0.15, y0 + t * 0.4, x0 - t * 0.3, y0 - t * 0.1, x0, y0 - t * 0.2],
    ["Z"],
  ];
}

function awningOf(box: Box, h: number, o: SignOptions): Node[] {
  const { inks } = o;
  const second = inks.line === inks.letter ? WHITE : inks.line;
  const count = Math.max(5, Math.round(box.w / (h * 0.95)) | 1);
  const w = box.w / count, r = w / 2;
  const K = 0.5523;
  // Under all of them one plain band, so that no board shows through between two stripes.
  const nodes: Node[] = [rect(box.x - o.bleed.side, box.y - o.bleed.top, box.w + 2 * o.bleed.side, h - r + o.bleed.top, inks.letter)];
  for (let i = -1; i <= count; i++) {
    if ((i < 0 || i === count) && !o.bleed.side) continue;
    const x = box.x + i * w;
    const y = box.y + h - r;
    const cmds: Cmd[] = [
      ["M", x, box.y - o.bleed.top], ["L", x + w, box.y - o.bleed.top], ["L", x + w, y],
      ["C", x + w, y + r * K, x + r + r * K, y + r, x + r, y + r],
      ["C", x + r - r * K, y + r, x, y + r * K, x, y], ["Z"],
    ];
    nodes.push(path(cmds, Math.abs(i) % 2 ? second : inks.letter));
  }
  return nodes;
}
