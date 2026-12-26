import { data } from "react-router";
import { loadFont, printInput } from "~/lib/print.server";
import { loadShop, originOf } from "~/lib/site.server";
import { FORMATS, UnprintableError, renderPdf, renderSvg, type FormatId, type Paper } from "~/print";
import type { Route } from "./+types/sticker-file";

/**
 * /tuesday-pizza/sticker/window.svg or card.pdf. An SVG holds one page, ?page=2 is the other one, and
 * ?bleed=1 adds the 3 mm that a PDF always has. ?paper=letter sizes the sheet, ?download saves the file.
 */
export async function loader({ request, params }: Route.LoaderArgs) {
  const query = new URL(request.url).searchParams;
  const match = /^([a-z]+)\.(svg|pdf)$/.exec(params.file);
  if (!match || !Object.hasOwn(FORMATS, match[1]!)) throw data(null, { status: 404 });
  const format = FORMATS[match[1] as FormatId];
  const type = match[2] as "svg" | "pdf";
  const { shop } = await loadShop(params.slug);
  const input = printInput(shop, originOf(request));
  const paper: Paper = query.get("paper") === "letter" ? "letter" : "a4";
  const page = Math.min(Math.max(Math.trunc(Number(query.get("page"))) || 1, 1), format.pages);

  const headers = new Headers({ "cache-control": shop.demo === "seed" ? "public, max-age=3600" : "private, max-age=60" });
  if (query.has("download")) {
    const name = [shop.slug, format.id, format.id === "sheet" && paper, type === "svg" && format.pages > 1 && page].filter(Boolean).join("-");
    headers.set("content-disposition", `attachment; filename="${name}.${type}"`);
  }
  try {
    if (type === "pdf") {
      const pdf = await renderPdf(input, format.id, loadFont, { paper });
      headers.set("content-type", "application/pdf");
      return new Response(pdf as Uint8Array<ArrayBuffer>, { headers });
    }
    const svg = await renderSvg(input, format.id, page - 1, loadFont, { paper, bleed: query.get("bleed") === "1" });
    headers.set("content-type", "image/svg+xml; charset=utf-8");
    return new Response(svg, { headers });
  } catch (error) {
    if (!(error instanceof UnprintableError)) throw error;
    return new Response(
      `This sticker cannot be printed. The fonts do not have these letters: ${error.letters.join(" ")}\nWrite the shop's name and the line under it without them.\n`,
      { status: 422, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } },
    );
  }
}
