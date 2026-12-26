import {
  LineCapStyle, LineJoinStyle, PDFDocument, appendBezierCurve, clip, closePath, concatTransformationMatrix, endPath, fill, fillAndStroke, lineTo, moveTo,
  popGraphicsState, pushGraphicsState, setFillingRgbColor, setLineCap, setLineJoin, setLineWidth, setStrokingRgbColor, stroke, type PDFOperator,
} from "pdf-lib";
import { type Cmd, type Matrix, type Node, type Scene } from "./scene";

const PT = 72 / 25.4;
/** Paper around the bleed, for the crop marks. */
const SLUG = 7;

const r = (v: number) => Math.round(v * 10000) / 10000;
const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => r(parseInt(hex.slice(i, i + 2), 16) / 255)) as [number, number, number];

function outline(cmds: Cmd[]): PDFOperator[] {
  return cmds.map((c) => {
    if (c[0] === "M") return moveTo(r(c[1]), r(c[2]));
    if (c[0] === "L") return lineTo(r(c[1]), r(c[2]));
    if (c[0] === "C") return appendBezierCurve(r(c[1]), r(c[2]), r(c[3]), r(c[4]), r(c[5]), r(c[6]));
    return closePath();
  });
}

function circle(cx: number, cy: number, radius: number): Cmd[] {
  const k = radius * 0.5523;
  return [
    ["M", cx + radius, cy],
    ["C", cx + radius, cy + k, cx + k, cy + radius, cx, cy + radius],
    ["C", cx - k, cy + radius, cx - radius, cy + k, cx - radius, cy],
    ["C", cx - radius, cy - k, cx - k, cy - radius, cx, cy - radius],
    ["C", cx + k, cy - radius, cx + radius, cy - k, cx + radius, cy],
    ["Z"],
  ];
}

const box = (x: number, y: number, w: number, h: number): Cmd[] => [["M", x, y], ["L", x + w, y], ["L", x + w, y + h], ["L", x, y + h], ["Z"]];

function draw(node: Node, out: PDFOperator[]): void {
  if (node.kind === "group") {
    out.push(pushGraphicsState());
    if (node.clip) out.push(...outline(box(node.clip.x, node.clip.y, node.clip.w, node.clip.h)), clip(), endPath());
    if (node.matrix) out.push(concatTransformationMatrix(...(node.matrix.map(r) as Matrix)));
    for (const child of node.children) draw(child, out);
    out.push(popGraphicsState());
    return;
  }
  if (node.fill) out.push(setFillingRgbColor(...rgb(node.fill)));
  if (node.stroke) out.push(setStrokingRgbColor(...rgb(node.stroke)), setLineWidth(r(node.strokeWidth ?? 0)));
  const cmds = node.kind === "path" ? node.cmds : node.kind === "circle" ? circle(node.cx, node.cy, node.r) : box(node.x, node.y, node.w, node.h);
  for (const op of outline(cmds)) out.push(op);
  out.push(node.fill && node.stroke ? fillAndStroke() : node.stroke ? stroke() : fill());
}

export async function toPdf(scenes: Scene[], title: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title, { showInWindowTitleBar: true });
  doc.setLanguage("en");
  for (const scene of scenes) {
    const { widthMm: w, heightMm: h, bleedMm: b } = scene;
    const edge = b ? b + SLUG : 0;
    const page = doc.addPage([(w + 2 * edge) * PT, (h + 2 * edge) * PT]);
    page.setTrimBox(edge * PT, edge * PT, w * PT, h * PT);
    page.setBleedBox((edge - b) * PT, (edge - b) * PT, (w + 2 * b) * PT, (h + 2 * b) * PT);

    // From here on in the scene's own terms: millimeters, y down, the trimmed page at 0,0.
    const ops: PDFOperator[] = [pushGraphicsState(), concatTransformationMatrix(PT, 0, 0, -PT, edge * PT, (h + edge) * PT), setLineJoin(LineJoinStyle.Round), setLineCap(LineCapStyle.Butt), pushGraphicsState()];
    ops.push(...outline(scene.round ? circle(w / 2, h / 2, w / 2 + b) : box(-b, -b, w + 2 * b, h + 2 * b)), clip(), endPath());
    for (const node of scene.nodes) draw(node, ops);
    ops.push(popGraphicsState());
    for (const node of scene.marks) draw(node, ops);
    ops.push(popGraphicsState());
    for (let i = 0; i < ops.length; i += 5000) page.pushOperators(...ops.slice(i, i + 5000));
  }
  return doc.save();
}
