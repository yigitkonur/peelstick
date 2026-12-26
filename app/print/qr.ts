import { encode } from "uqr";
import type { Cmd } from "./scene";

export interface Qr {
  /** Modules per side, without the quiet zone. */
  size: number;
  cmds: (x: number, y: number, module: number) => Cmd[];
}

export const QUIET = 4;

/** Dark modules merged into the largest rectangles, all in one path, so no hairlines show between them. */
export function qr(url: string, ecc: "M" | "Q"): Qr {
  const { data, size } = encode(url, { ecc, border: 0 });
  const taken = data.map((row) => row.map(() => false));
  const free = (x: number, y: number) => y < size && x < size && data[y]![x]! && !taken[y]![x]!;
  const pieces: [number, number, number, number][] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!free(x, y)) continue;
      let w = 1;
      while (free(x + w, y)) w++;
      let h = 1;
      while (Array.from({ length: w }, (_, i) => free(x + i, y + h)).every(Boolean)) h++;
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) taken[y + j]![x + i] = true;
      pieces.push([x, y, w, h]);
    }
  }
  return {
    size,
    cmds: (ox, oy, m) =>
      pieces.flatMap(([x, y, w, h]): Cmd[] => [
        ["M", ox + x * m, oy + y * m],
        ["L", ox + (x + w) * m, oy + y * m],
        ["L", ox + (x + w) * m, oy + (y + h) * m],
        ["L", ox + x * m, oy + (y + h) * m],
        ["Z"],
      ]),
  };
}
