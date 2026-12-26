import type { Cmd, Node, Scene } from "./scene";

const n = (v: number): string => String(Math.round(v * 500) / 500 + 0);

export const pathData = (cmds: Cmd[]): string => cmds.map((c) => (c[0] === "Z" ? "Z" : c[0] + (c.slice(1) as number[]).map(n).join(" "))).join("");

export function toSvg(scene: Scene, bleed: boolean, title: string): string {
  const b = bleed ? scene.bleedMm : 0;
  // Several pieces can stand on one web page. Their ids end up named after their content.
  const uid = "@id@";
  const [w, h] = [scene.widthMm + 2 * b, scene.heightMm + 2 * b];
  // A face or a card that appears more than once is written once.
  const defs: string[] = [];
  const known = new Map<Node[], string>();
  const count = new Map<Node[], number>();
  for (const node of scene.nodes) if (node.kind === "group") count.set(node.children, (count.get(node.children) ?? 0) + 1);

  const paint = (p: { fill?: string; stroke?: string; strokeWidth?: number }) =>
    ` fill="${p.fill ?? "none"}"` + (p.stroke ? ` stroke="${p.stroke}" stroke-width="${n(p.strokeWidth ?? 0)}" stroke-linejoin="round"` : "");
  const draw = (node: Node): string => {
    if (node.kind === "rect") return `<rect x="${n(node.x)}" y="${n(node.y)}" width="${n(node.w)}" height="${n(node.h)}"${paint(node)}/>`;
    if (node.kind === "circle") return `<circle cx="${n(node.cx)}" cy="${n(node.cy)}" r="${n(node.r)}"${paint(node)}/>`;
    if (node.kind === "path") return `<path d="${pathData(node.cmds)}"${paint(node)}/>`;
    if (node.clip) {
      const { x, y, w, h } = node.clip;
      const id = `${uid}-k${defs.length}`;
      defs.push(`<clipPath id="${id}"><rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"/></clipPath>`);
      return `<g clip-path="url(#${id})">${draw({ ...node, clip: undefined })}</g>`;
    }
    const matrix = node.matrix ? ` transform="matrix(${node.matrix.map(n).join(" ")})"` : "";
    if ((count.get(node.children) ?? 0) < 2) return `<g${matrix}>${node.children.map(draw).join("")}</g>`;
    let id = known.get(node.children);
    if (!id) {
      known.set(node.children, (id = `${uid}-${known.size}`));
      defs.push(`<g id="${id}">${node.children.map(draw).join("")}</g>`);
    }
    return `<use href="#${id}"${matrix}/>`;
  };

  let body = scene.nodes.map(draw).join("");
  if (scene.round) {
    defs.push(`<clipPath id="${uid}-c"><circle cx="${n(scene.widthMm / 2)}" cy="${n(scene.heightMm / 2)}" r="${n(scene.widthMm / 2 + b)}"/></clipPath>`);
    body = `<g clip-path="url(#${uid}-c)">${body}</g>`;
  }
  const drawn = (defs.length ? `<defs>${defs.join("")}</defs>` : "") + body;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}mm" height="${n(h)}mm" viewBox="${n(-b)} ${n(-b)} ${n(w)} ${n(h)}" role="img"><title>${escapeXml(title)}</title>` +
    drawn.replaceAll(uid, `p${hash(drawn)}`) + "</svg>"
  );
}

// XML has no way to write most control characters, not even escaped.
const escapeXml = (s: string) => s.replace(/[\p{Cc}\p{Cs}\ufffe\uffff]/gu, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
