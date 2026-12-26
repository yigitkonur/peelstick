// opentype.js 2 ships without types; this is the part we use.
declare module "opentype.js" {
  export interface GlyphPathCommand {
    type: "M" | "L" | "C" | "Q" | "Z";
    x?: number;
    y?: number;
    x1?: number;
    y1?: number;
    x2?: number;
    y2?: number;
  }
  export interface RenderOptions {
    kerning?: boolean;
    features?: unknown;
  }
  export interface Font {
    charToGlyphIndex(char: string): number;
    getPath(text: string, x: number, y: number, size: number, options?: RenderOptions): { commands: GlyphPathCommand[] };
    getAdvanceWidth(text: string, size: number, options?: RenderOptions): number;
  }
  export function parse(buffer: ArrayBuffer): Font;
}
