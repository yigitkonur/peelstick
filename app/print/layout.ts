import { describeWeek } from "../domain/hours";
import { FACES } from "../domain/sign";
import type { Sign, WeekHours } from "../domain/types";
import { UnprintableError, loadFonts, shape, unprintable, type FontKey, type FontLoader, type Fonts } from "./fonts";
import { FORMATS, PAPERS, type FormatId, type Paper } from "./formats";
import { INK, WHITE, inksOf, type Inks } from "./inks";
import { QUIET, qr } from "./qr";
import { line, path, place, rect, transform, type Box, type Node, type Scene } from "./scene";
import { paintSign, type SignOptions } from "./sign";
import { MIN_SIZE, fitLines, textLine, widthOf } from "./text";

export interface PrintInput {
  name: string;
  sign: Sign;
  phone: string;
  hours: WeekHours;
  /** One line, the way the owner would say it. On the card only: a sticker hangs at the address. */
  address: string;
  /** The full https address the QR holds. */
  url: string;
  demo: boolean;
}

export const BLEED = 3;
const LEAD = 1.35;
const HOW = "Scan it, then add this shop to your AI assistant.";
const SAFE = "Nothing is ordered until you press the button.";
const DEMO = "This is an example shop. No order here is real.";
/** Neighboring colors overlap by this much, so no paper shows between them. */
const LAP = 0.4;

interface Ctx {
  input: PrintInput;
  fonts: Fonts;
  inks: Inks;
  /** The web address as it is written out: without https and a slash at the end. */
  link: string;
}

/** Letters of a text that no print font has. */
export const missingLetters = async (text: string, load: FontLoader): Promise<string[]> => unprintable(await loadFonts(load, []), text);

/** What has to be printable, or there is no sticker: the name and the small line under it. */
export const signText = (name: string, sign: Sign) => `${name} ${sign.line}`;

export async function buildScene(input: PrintInput, format: FormatId, page: number, load: FontLoader, paper: Paper = "a4"): Promise<Scene> {
  const { pages } = FORMATS[format];
  const { widthMm, heightMm } = format === "sheet" ? PAPERS[paper] : FORMATS[format];
  if (!Number.isInteger(page) || page < 0 || page >= pages) throw new RangeError(`${format} has pages 0 to ${pages - 1}, not ${page}`);
  const missing = await missingLetters(signText(input.name, input.sign), load);
  if (missing.length) throw new UnprintableError(missing);
  const face = FACES[input.sign.face].file as FontKey;
  const fonts = await loadFonts(load, [face, "cut", "round", "text"]);
  const ctx: Ctx = { input, fonts, inks: inksOf(input.sign.palette), link: input.url.replace(/^https?:\/\//, "").replace(/\/$/, "") };
  const scene: Scene = { widthMm, heightMm, round: false, bleedMm: BLEED, nodes: [], marks: cropMarks(widthMm, heightMm), sign: null };

  if (format === "card") {
    if (page === 0) Object.assign(scene, cardSign(ctx));
    else scene.nodes = cardCode(ctx);
  } else if (format === "sheet") {
    Object.assign(scene, sheet(ctx, page, paper));
  } else if (format === "counter") {
    Object.assign(scene, tent(ctx));
    scene.marks.push(line(-8, 105, -3.5, 105, INK, 0.1), line(151.5, 105, 156, 105, INK, 0.1));
  } else if (format === "window") {
    Object.assign(scene, windowSticker(ctx));
  } else {
    Object.assign(scene, roundSticker(ctx), { round: true });
  }
  return scene;
}

const signOptions = (ctx: Ctx, more: Partial<SignOptions> & Pick<SignOptions, "margin" | "foot">): SignOptions => ({
  name: ctx.input.name, sign: ctx.input.sign, inks: ctx.inks, facts: [], bleed: { top: BLEED, side: BLEED }, ...more,
});

// ---- the pieces ---------------------------------------------------------------------

const CARD = { w: FORMATS.card.widthMm, h: FORMATS.card.heightMm };

function cardSign(ctx: Ctx): Pick<Scene, "nodes" | "sign"> {
  const sign: Box = { x: 0, y: 0, w: CARD.w, h: CARD.h };
  // An address in other letters would print with holes. The name is what a card cannot do without.
  const where = unprintable(ctx.fonts, ctx.input.address).length ? "" : ctx.input.address.trim();
  const painted = paintSign(ctx.fonts, sign, signOptions(ctx, { margin: 5, foot: 12, facts: [ctx.input.phone, where] }));
  // The sign ends with the card here, so its lowest ink has to run over the edge as well.
  const under = rect(-BLEED, CARD.h - 1, CARD.w + 2 * BLEED, BLEED + 1, ctx.input.sign.face === "box" ? ctx.inks.strip : ctx.inks.board);
  return { sign, nodes: [painted[0]!, under, ...painted.slice(1)] };
}

const cardCode = (ctx: Ctx): Node[] => message(ctx, { x: 0, y: 0, ...CARD }, { panel: 37, margin: 4.5, top: BLEED, ecc: "M", how: 2.3, link: 3.1, hours: false });

/**
 * Read from two distances. From across the street: the name and "Agents welcome", as wide as the code
 * leaves room for. From an arm's length: what to do on the left, the hours under the code on the right.
 */
function windowSticker(ctx: Ctx): Pick<Scene, "nodes" | "sign"> {
  const { fonts, inks, input } = ctx;
  const SIDE = 200, TOP = 51, M = 9, P = 84;
  const sign: Box = { x: 0, y: 0, w: SIDE, h: TOP };
  const panel: Box = { x: SIDE - P, y: TOP, w: P, h: P };
  const inset = codeInset(ctx, panel, "Q", 1);
  const left = panel.x - 2 * M;
  const band = panel.y + panel.h;
  const nodes = [...ground(ctx, { x: 0, y: TOP, w: SIDE, h: SIDE - TOP }, panel, LAP), ...code(ctx, panel, "Q", 1)];
  nodes.push(...welcome(ctx, M, panel.y + inset, left, P - inset).nodes);

  const link = fitLines(fonts, "text-bold", ctx.link, SIDE - 2 * M, 9.2);
  let y = band + M * 0.45 + link.size * 0.75;
  link.lines.forEach((l, i) => nodes.push(textLine(fonts, "text-bold", l, M, y + i * link.size * 1.15, link.size, inks.small)));
  y += (link.lines.length - 1) * link.size * 1.15 + link.size * 0.3 + M * 0.5;

  const bottom = SIDE - M;
  const how: [FontKey, string][] = [
    ["text", "Scan it, then add this shop"], ["text", "to your AI assistant."],
    ...(input.demo
      ? ([["text-bold", "This is an example shop."], ["text-bold", "No order here is real."]] as [FontKey, string][])
      : ([["text", "Nothing is ordered until"], ["text", "you press the button."]] as [FontKey, string][])),
  ];
  const size = Math.min((bottom - y) / (4 * LEAD), left / Math.max(...how.map(([font, l]) => widthOf(fonts, font, l))));
  how.forEach(([font, l], i) => nodes.push(textLine(fonts, font, l, M, bottom - (3 - i) * size * LEAD, size, inks.small)));

  // The hours start under the first column of dark modules.
  const x = panel.x + inset;
  const table = timetable(ctx, weekOf(input), { x, y, w: SIDE - M - x, h: bottom - y }, size * 0.86);
  if (table) nodes.push(...table.nodes);
  return { sign, nodes: [...nodes, ...paintSign(fonts, sign, signOptions(ctx, { margin: M, foot: 13, facts: [input.phone] }))] };
}

const weekOf = (input: PrintInput) => (input.hours.some((day) => day.length) ? describeWeek(input.hours) : []);

function tent(ctx: Ctx): Pick<Scene, "nodes" | "sign"> {
  // One face, 148 x 105, with its top at the fold. The other is the same, turned round.
  const sign: Box = { x: 0, y: 0, w: 148, h: 37 };
  const face: Node[] = [
    ...message(ctx, { x: 0, y: 37, w: 148, h: 68 }, { panel: 49, margin: 7, top: LAP, ecc: "Q", how: 3.1, link: 4.8, hours: true }),
    ...paintSign(ctx.fonts, sign, signOptions(ctx, { margin: 7, foot: 10, facts: [ctx.input.phone], bleed: { top: LAP, side: BLEED } })),
  ];
  const fold: Node[] = [];
  for (let x = 0; x < 148; x += 4) fold.push(line(x, 105, x + 2, 105, ctx.input.sign.face === "round" ? ctx.inks.board : ctx.inks.letter, 0.2));
  return {
    sign,
    nodes: [
      { kind: "group", matrix: [1, 0, 0, 1, 0, 105], children: face },
      { kind: "group", matrix: [-1, 0, 0, -1, 148, 105], children: face },
      ...fold,
    ],
  };
}

function sheet(ctx: Ctx, page: number, paper: Paper): Pick<Scene, "nodes" | "sign" | "marks" | "bleedMm"> {
  const { widthMm: W, heightMm: H } = PAPERS[paper];
  const [ox, oy] = [(W - 2 * CARD.w) / 2, (H - 5 * CARD.h) / 2];
  const front = page === 1 ? cardSign(ctx) : null;
  const card = front?.nodes ?? cardCode(ctx);
  const nodes: Node[] = [rect(ox, oy, 2 * CARD.w, 5 * CARD.h, page === 1 ? ctx.inks.board : ctx.inks.letter)];
  // The back runs from right to left, so that card 1 has its own back when the sheet is
  // turned over its long side. Cards stand edge to edge: ink runs over only on the outside.
  const columns = page === 1 ? [1, 0] : [0, 1];
  for (let row = 0; row < 5; row++) {
    for (const col of columns) {
      const [x, y] = [ox + col * CARD.w, oy + row * CARD.h];
      const [l, r, t, b] = [col === 0, col === 1, row === 0, row === 4].map((outer) => (outer ? BLEED : 0)) as [number, number, number, number];
      nodes.push({ kind: "group", matrix: [1, 0, 0, 1, x, y], clip: { x: x - l, y: y - t, w: CARD.w + l + r, h: CARD.h + t + b }, children: card });
    }
  }
  for (let c = 0; c <= 2; c++) for (const [a, b] of [[oy - 7.5, oy - 3.5], [H - oy + 3.5, H - oy + 7.5]] as const) nodes.push(line(ox + c * CARD.w, a, ox + c * CARD.w, b, INK, 0.12));
  for (let r = 0; r <= 5; r++) for (const [a, b] of [[ox - 7.5, ox - 3.5], [W - ox + 3.5, W - ox + 7.5]] as const) nodes.push(line(a, oy + r * CARD.h, b, oy + r * CARD.h, INK, 0.12));
  return { nodes, sign: front?.sign ?? null, marks: [], bleedMm: 0 };
}

function roundSticker(ctx: Ctx): Pick<Scene, "nodes" | "sign"> {
  const { fonts, inks, input } = ctx;
  const R = 35, SPLIT = 26;
  const within = (r: number) => (b: Box) =>
    [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].every(([x, y]) => Math.hypot(x! - R, y! - R) <= r);
  const sign: Box = { x: 0, y: 0, w: 70, h: SPLIT };
  const nodes: Node[] = [
    rect(-BLEED, SPLIT - LAP, 70 + 2 * BLEED, 70 - SPLIT + BLEED + LAP, inks.letter),
    ...paintSign(fonts, sign, signOptions(ctx, { margin: 5, foot: 5.2, round: within(R - 3) })),
  ];
  const panel: Box = { x: 12.8, y: SPLIT + 1.8, w: 25.4, h: 25.4 };
  nodes.push(...code(ctx, panel, "M", 0));
  const block = welcome(ctx, 40.4, 0, 19.4, 24);
  nodes.push(...block.nodes.map((n) => shift(n, 0, panel.y + (panel.h - block.h) / 2)));
  const note = ["Scan it, add this shop to your AI.", input.demo ? "Example shop, no real orders." : "You press the button to order."];
  note.forEach((l, i) => nodes.push(textLine(fonts, "text-bold", l, R, 56.6 + i * 2.7, MIN_SIZE, inks.small, "center")));
  nodes.push(...onRim(ctx, ctx.link, R, 32.3, 2.5));
  return { sign, nodes };
}

// ---- the parts ----------------------------------------------------------------------

interface MessageOptions {
  panel: number;
  margin: number;
  /** Bleed at the top; the sides and the bottom are always cut. */
  top: number;
  ecc: "M" | "Q";
  how: number;
  link: number;
  hours: boolean;
}

/** The sign turned inside out: its letter color as the ground, the words in its board color, the code on white. */
function message(ctx: Ctx, box: Box, o: MessageOptions): Node[] {
  const { fonts, inks, input } = ctx;
  const m = o.margin;
  const panel: Box = { x: box.x + box.w - o.panel, y: box.y, w: o.panel, h: o.panel };
  const nodes = [...ground(ctx, box, panel, o.top), ...code(ctx, panel, o.ecc, 1)];

  // The column beside the code starts and ends with its dark modules.
  const inset = codeInset(ctx, panel, o.ecc, 1);
  const column: Box = { x: box.x + m, y: panel.y + inset, w: panel.x - box.x - 2 * m, h: panel.h - 2 * inset };
  const rows = o.hours ? weekOf(input) : [];
  nodes.push(...welcomeAndHours(ctx, rows, column, m * 0.8, o.how * 1.05));

  // Address and instruction hang from the lower margin.
  const width = box.w - 2 * m;
  const address = fitLines(fonts, "text-bold", ctx.link, width, o.link);
  let y = box.y + box.h - m * 0.9;
  // Two sentences: side by side where they fit, otherwise one under the other, never broken inside.
  const [second, weight] = input.demo ? ([DEMO, "text-bold"] as const) : ([SAFE, "text"] as const);
  const after = widthOf(fonts, "text", HOW) + 0.35;
  const joined = Math.min(o.how, width / (after + widthOf(fonts, weight, second)));
  const oneRow = joined >= Math.max(MIN_SIZE, o.how * 0.88);
  const how = oneRow ? joined : o.how;
  nodes.push(textLine(fonts, weight, second, column.x + (oneRow ? after * how : 0), y, how, inks.small));
  if (!oneRow) y -= how * 1.25;
  nodes.push(textLine(fonts, "text", HOW, column.x, y, how, inks.small));
  y -= how * 1.5;
  for (const l of [...address.lines].reverse()) {
    nodes.push(textLine(fonts, "text-bold", l, column.x, y, address.size, inks.small));
    y -= address.size * 1.15;
  }
  return nodes;
}

/** The ground goes round the white panel, not under it: its color would show as a thread along the cut. */
const ground = ({ inks }: Ctx, box: Box, panel: Box, top: number): Node[] => [
  rect(box.x - BLEED, box.y - top, panel.x - box.x + BLEED + LAP, box.h + top + BLEED, inks.letter),
  rect(box.x - BLEED, box.y + panel.h - LAP, box.w + 2 * BLEED, box.h - panel.h + LAP + BLEED, inks.letter),
  rect(panel.x, panel.y - top, panel.w + BLEED, panel.h + top, WHITE, "qr-panel"),
];

const codeInset = (ctx: Ctx, panel: Box, ecc: "M" | "Q", spare: number): number =>
  spare + (QUIET * (panel.w - 2 * spare)) / (qr(ctx.input.url, ecc).size + 2 * QUIET);

/** The code with its quiet zone in the middle of a white panel. `spare` is extra white for a knife that wanders. */
function code(ctx: Ctx, panel: Box, ecc: "M" | "Q", spare: number): Node[] {
  const q = qr(ctx.input.url, ecc);
  const module = (panel.w - 2 * spare) / (q.size + 2 * QUIET);
  const inset = (panel.w - q.size * module) / 2;
  return [rect(panel.x, panel.y, panel.w, panel.h, WHITE, "qr-panel"), path(q.cmds(panel.x + inset, panel.y + inset, module), INK, "qr")];
}

/**
 * "Agents welcome" in the letters of the Peelstick headline, the same on every shop's sticker, so that
 * people know it again on the next door. Under it, on a plate, what the agent does here. The words are
 * set as large as the space allows: they are for the other side of the street.
 */
function welcome(ctx: Ctx, x: number, y: number, width: number, height: number): Block {
  const { fonts, inks } = ctx;
  const PAD = 0.05, GAP = 0.045;
  let best: (Block & { score: number }) | null = null;
  for (const words of [["Agents", "welcome"], ["Agents welcome"]]) {
    for (const order of [["Order 24/7 with your AI"], ["Order 24/7", "with your AI"]]) {
      const big = words.map((word) => shape(fonts, "round", word));
      const small = order.map((text) => shape(fonts, "text-bold", text));
      // Laid out for a width of 1 first: everything is proportional, so its height tells the scale.
      const size = (1 - 2 * PAD) / Math.max(...small.map((s) => s.ink.w));
      let at = 0;
      const parts: { s: (typeof big)[number]; x: number; y: number; size: number; fill: string }[] = [];
      for (const s of big) {
        parts.push({ s, x: 0, y: at, size: 1 / s.ink.w, fill: inks.board });
        at += s.ink.h / s.ink.w + GAP;
      }
      const plate = at;
      at += PAD * 0.9;
      small.forEach((s, i) => {
        parts.push({ s, x: PAD, y: at, size, fill: inks.letter });
        at += s.ink.h * size + (i < small.length - 1 ? size * 0.22 : PAD * 0.9);
      });
      const w = Math.min(width, height / at);
      const score = w * (2 / Math.max(...big.map((s) => s.ink.w)) + size);
      if (best && score <= best.score) continue;
      best = {
        score, w, h: at * w,
        nodes: [
          rect(x, y + plate * w, w, (at - plate) * w, inks.board),
          ...parts.map((p) => path(place(p.s.cmds, x + (p.x - p.s.ink.x * p.size) * w, y + (p.y - p.s.ink.y * p.size) * w, p.size * w), p.fill, "text")),
        ],
      };
    }
  }
  return best!;
}

interface Block {
  nodes: Node[];
  w: number;
  h: number;
}

/** The welcome with the hours under it or beside it. It gives way until the hours can be read, but never below 60%. */
function welcomeAndHours(ctx: Ctx, rows: { days: string; hours: string }[], box: Box, gap: number, wanted: number): Node[] {
  let small: { nodes: Node[]; size: number } | null = null;
  for (let k = 1; rows.length && k > 0.6; k -= 0.02) {
    const block = welcome(ctx, box.x, box.y, box.w * k, box.h * k);
    const under: Box = { x: box.x, y: box.y + block.h + gap, w: box.w, h: box.h - block.h - gap };
    const beside: Box = { x: box.x + block.w + gap * 1.5, y: box.y, w: box.w - block.w - gap * 1.5, h: box.h };
    for (const free of [under, beside]) {
      const table = timetable(ctx, rows, free, wanted);
      if (!table) continue;
      const nodes = [...block.nodes, ...table.nodes];
      if (table.size >= wanted * 0.95) return nodes;
      if (!small || table.size > small.size * 1.03) small = { nodes, size: table.size };
    }
  }
  return small?.nodes ?? welcome(ctx, box.x, box.y, box.w, box.h).nodes;
}

/** Days and hours in two columns, or stacked where the space is narrow. Null when it would be too small to read. */
function timetable(ctx: Ctx, rows: { days: string; hours: string }[], box: Box, wanted: number): { nodes: Node[]; size: number } | null {
  if (!rows.length) return null;
  const { fonts, inks } = ctx;
  const HEADING = "Shop hours";
  const days = Math.max(...rows.map((r) => widthOf(fonts, "text-bold", r.days)));
  const times = Math.max(...rows.map((r) => widthOf(fonts, "text", r.hours)));
  const heading = widthOf(fonts, "text-bold", HEADING);
  const fit = (width: number, lines: number) => Math.min(wanted, box.w / width, box.h / (lines * LEAD));
  const columns = fit(Math.max(days + 0.8 + times, heading), rows.length + 1);
  const stacked = fit(Math.max(days, times, heading), 2 * rows.length + 1);
  const stack = stacked > columns * 1.1;
  const size = stack ? stacked : columns;
  if (size < MIN_SIZE) return null;

  const lines: [FontKey, string, string, number][][] = [
    [["text-bold", HEADING, inks.board, 0]],
    ...rows.flatMap((r): [FontKey, string, string, number][][] => (stack
      ? [[["text-bold", r.days, inks.small, 0]], [["text", r.hours, inks.small, 0]]]
      : [[["text-bold", r.days, inks.small, 0], ["text", r.hours, inks.small, days + 0.8]]])),
  ];
  const nodes = lines.flatMap((parts, i) =>
    parts.map(([font, text, fill, x]) => textLine(fonts, font, text, box.x + x * size, box.y + box.h - (lines.length - 1 - i) * size * LEAD, size, fill)),
  );
  return { nodes, size };
}

/** A text along the lower rim, read from left to right with its feet to the edge. */
function onRim(ctx: Ctx, text: string, center: number, radius: number, wanted: number): Node[] {
  const total = shape(ctx.fonts, "text-bold", text).advance;
  const size = Math.max(MIN_SIZE, Math.min(wanted, (radius * Math.PI * 0.85) / total));
  const nodes: Node[] = [];
  let before = "";
  for (const char of text) {
    const from = shape(ctx.fonts, "text-bold", before).advance * size;
    before += char;
    const to = shape(ctx.fonts, "text-bold", before).advance * size;
    const glyph = shape(ctx.fonts, "text-bold", char);
    const angle = ((total * size) / 2 - (from + to) / 2) / radius;
    // At angle 0 the letter stands upright at six o'clock; positive goes to the left.
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const local = place(glyph.cmds, (-glyph.advance / 2) * size, 0, size);
    nodes.push(path(transform(local, [cos, sin, -sin, cos, center - radius * sin, center + radius * cos]), ctx.inks.small, "text"));
  }
  return nodes;
}

function shift(node: Node, dx: number, dy: number): Node {
  if (node.kind === "rect") return { ...node, x: node.x + dx, y: node.y + dy };
  if (node.kind === "path") return { ...node, cmds: place(node.cmds, dx, dy) };
  return { kind: "group", matrix: [1, 0, 0, 1, dx, dy], children: [node] };
}

function cropMarks(w: number, h: number): Node[] {
  const [near, far] = [BLEED + 0.5, BLEED + 5.5];
  const out: Node[] = [];
  for (const x of [0, w]) out.push(line(x, -far, x, -near, INK, 0.1), line(x, h + near, x, h + far, INK, 0.1));
  for (const y of [0, h]) out.push(line(-far, y, -near, y, INK, 0.1), line(w + near, y, w + far, y, INK, 0.1));
  return out;
}
