import type { CSSProperties } from "react";
import { FACES, PALETTES } from "~/domain/sign";
import type { Sign } from "~/domain/types";

/** Average letter width of each face in em, measured on shop names. */
const WIDTH = { box: 0.74, cut: 0.39, brush: 0.42, round: 0.58 };

/** Splits a long name where its two lines come out most even. */
export function signLines(name: string): string[] {
  const words = name.trim().split(/\s+/);
  if (name.length <= 13 || words.length < 2) return [words.join(" ")];
  let best: string[] = [];
  let width = Infinity;
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const longest = Math.max(pair[0]!.length, pair[1]!.length);
    if (longest < width) [best, width] = [pair, longest];
  }
  return best;
}

export function SignBoard({ name, sign, height, className = "" }: { name: string; sign: Sign; height?: string; className?: string }) {
  const palette = PALETTES[sign.palette];
  const face = FACES[sign.face];
  const lines = signLines(name || " ");
  const longest = Math.max(5, ...lines.map((l) => l.length));
  const style = {
    "--board": palette.board, "--letter": palette.letter, "--line": palette.line,
    "--face": `${face.css.family}, Archivo, sans-serif`, "--weight": face.css.weight, "--stretch": face.css.stretch,
    "--longest": longest * WIDTH[sign.face], "--ceiling": `${(lines.length > 1 ? 12.5 : 15) * face.scale}cqi`,
    ...(height ? { "--height": height } : {}),
  } as CSSProperties;
  return (
    <div className={`sign ${sign.palette === "white-navy" ? "white" : ""} ${className}`} style={style}>
      <div className="sign-in">
        <div className="sign-name">{lines.join("\n")}</div>
        {sign.line ? <div className="sign-line">{sign.line}</div> : null}
      </div>
    </div>
  );
}
