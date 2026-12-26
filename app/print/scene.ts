// A printed page as plain data, in millimeters, y pointing down, the trimmed page at
// 0,0. The SVG writer and the PDF writer read the same scene, so the screen shows what
// the printer gets. Text never appears here: it is outlines by the time it arrives.

export type Cmd =
  | ["M", number, number]
  | ["L", number, number]
  | ["C", number, number, number, number, number, number]
  | ["Z"];

/** x' = a·x + c·y + e, y' = b·x + d·y + f, the order SVG and PDF both use. */
export type Matrix = [number, number, number, number, number, number];

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What a shape is for, so that a test can find it. */
export type Role = "name" | "qr" | "qr-panel" | "text";

interface Paint {
  fill?: string;
  stroke?: string;
  /** Millimeters. Joins are round. */
  strokeWidth?: number;
  role?: Role;
}

export interface RectNode extends Paint, Box {
  kind: "rect";
}
export interface CircleNode extends Paint {
  kind: "circle";
  cx: number;
  cy: number;
  r: number;
}
export interface PathNode extends Paint {
  kind: "path";
  cmds: Cmd[];
}
export interface GroupNode {
  kind: "group";
  matrix?: Matrix;
  /** Nothing outside is painted. In the coordinates around the group. */
  clip?: Box;
  children: Node[];
}
export type Node = RectNode | CircleNode | PathNode | GroupNode;

export interface Scene {
  widthMm: number;
  heightMm: number;
  /** A round piece is cut on the inscribed circle. */
  round: boolean;
  /** How far the inks run over the trim. 0 = the sheet itself is the final size. */
  bleedMm: number;
  nodes: Node[];
  /** Lines for the person at the guillotine. They lie outside the bleed, only the PDF has them. */
  marks: Node[];
  /** Where the shop's sign is painted, in the coordinates of the "name" shapes. Null when the page has none. */
  sign: Box | null;
}

export const rect = (x: number, y: number, w: number, h: number, fill: string, role?: Role): RectNode => ({
  kind: "rect", x, y, w, h, fill, ...(role ? { role } : {}),
});

export const path = (cmds: Cmd[], fill: string, role?: Role): PathNode => ({
  kind: "path", cmds, fill, ...(role ? { role } : {}),
});

export const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, strokeWidth: number): PathNode => ({
  kind: "path", cmds: [["M", x1, y1], ["L", x2, y2]], stroke, strokeWidth,
});

export function transform(cmds: Cmd[], [a, b, c, d, e, f]: Matrix): Cmd[] {
  return cmds.map((cmd) => {
    if (cmd[0] === "Z") return cmd;
    const out: (string | number)[] = [cmd[0]];
    for (let i = 1; i < cmd.length; i += 2) {
      const x = cmd[i] as number;
      const y = cmd[i + 1] as number;
      out.push(a * x + c * y + e, b * x + d * y + f);
    }
    return out as unknown as Cmd;
  });
}

export const place = (cmds: Cmd[], x: number, y: number, scale = 1): Cmd[] => transform(cmds, [scale, 0, 0, scale, x, y]);

/** Control points included, so it is never smaller than the ink. */
export function bounds(cmds: Cmd[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const cmd of cmds) {
    for (let i = 1; i < cmd.length; i += 2) {
      const x = cmd[i] as number;
      const y = cmd[i + 1] as number;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < x0 ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * The side walls of box letters: every edge that faces (dx, dy) swept along it, as
 * four-sided pieces that all turn the same way, so one non-zero fill joins them without
 * seams. The letters themselves are painted on top.
 */
export function walls(cmds: Cmd[], dx: number, dy: number): Cmd[] {
  const quads: { turn: number; cmds: Cmd[] }[] = [];
  let sx = 0, sy = 0, px = 0, py = 0;
  // Twice the signed area. Counters turn against the outer contours, so the sign of the sum tells which side is ink.
  let area = 0;
  const edge = (x: number, y: number) => {
    const turn = (x - px) * dy - (y - py) * dx;
    area += px * y - x * py;
    if (Math.abs(turn) > 1e-9) {
      const quad: [number, number][] = [[px, py], [x, y], [x + dx, y + dy], [px + dx, py + dy]];
      if (turn < 0) quad.reverse();
      quads.push({ turn, cmds: [...quad.map(([qx, qy], i): Cmd => [i ? "L" : "M", qx, qy]), ["Z"]] });
    }
    px = x;
    py = y;
  };
  for (const cmd of cmds) {
    if (cmd[0] === "M") {
      [sx, sy] = [cmd[1], cmd[2]];
      [px, py] = [sx, sy];
    } else if (cmd[0] === "L") edge(cmd[1], cmd[2]);
    else if (cmd[0] === "Z") edge(sx, sy);
    else {
      const [ax, ay] = [px, py];
      for (let i = 1; i <= 5; i++) {
        const t = i / 5, u = 1 - t;
        edge(
          u * u * u * ax + 3 * u * u * t * cmd[1] + 3 * u * t * t * cmd[3] + t * t * t * cmd[5],
          u * u * u * ay + 3 * u * u * t * cmd[2] + 3 * u * t * t * cmd[4] + t * t * t * cmd[6],
        );
      }
    }
  }
  return quads.filter((q) => q.turn * area < 0).flatMap((q) => q.cmds);
}
