import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { loadFont } from "~/lib/print.server";
import { loadShop, sessionOf, shopObject } from "~/lib/site.server";
import { missingLetters, signText } from "~/print";
import { FORMATS, PAPERS, type Format, type FormatId, type Paper } from "~/print/formats";
import { Footer, Header } from "~/ui/bits";
import type { Route } from "./+types/sticker";
import "./sticker.css";

export async function loader({ request, params }: Route.LoaderArgs) {
  const { shop } = await loadShop(params.slug);
  const [owner, missing, addressMissing] = await Promise.all([
    shopObject(params.slug).authorized(sessionOf(request)),
    missingLetters(signText(shop.name, shop.sign), loadFont),
    missingLetters(shop.address, loadFont),
  ]);
  return { name: shop.name, slug: shop.slug, revision: shop.revision, demo: shop.demo, owner, missing, addressLeftOut: addressMissing.length > 0 };
}

// Another format is only another picture of the same shop.
export const shouldRevalidate = () => false;

export const meta: Route.MetaFunction = ({ loaderData }) => [{ title: `Stickers and cards, ${loaderData?.name ?? ""}` }];

const short = (n: number) => String(Math.round(n * 10) / 10);

function sizeOf(f: Format): string {
  if (f.id === "sheet") return "A4 or US Letter";
  if (f.id === "round") return `${short(f.widthMm / 10)} cm across, ${short(f.widthMm / 25.4)} in`;
  return `${short(f.widthMm / 10)} x ${short(f.heightMm / 10)} cm, ${short(f.widthMm / 25.4)} x ${short(f.heightMm / 25.4)} in`;
}

export default function StickerPage({ loaderData: { name, slug, revision, demo, owner, missing, addressLeftOut } }: Route.ComponentProps) {
  const [query, setQuery] = useSearchParams();
  const [picked, setPicked] = useState<FormatId | null>(null);
  const wanted = picked ?? query.get("format") ?? "";
  const format = FORMATS[(Object.hasOwn(FORMATS, wanted) ? wanted : "window") as FormatId];
  const file = (type: "svg" | "pdf", rest: string) => `/${slug}/sticker/${format.id}.${type}?${rest}`;
  const pages = Array.from({ length: format.pages }, (_, i) => i + 1);
  const isCard = format.id === "card" || format.id === "sheet";
  return (
    <>
      <Header>
        <Link to={`/${slug}`}>Shop page</Link>
        {owner ? <Link to={`/${slug}/counter`}>Counter</Link> : null}
      </Header>
      <main className="wrap">
        <h1 className="print-title">Put it on the door</h1>
        {missing.length ? null : <p className="print-intro">People scan it and add {name} to their AI assistant. What you see here is what gets printed.</p>}
        {missing.length ? (
          <div className="notice bad unprintable">
            <h2>This sign cannot be printed yet</h2>
            <p>The sticker fonts have most Latin letters and no other alphabets. These are missing:</p>
            <p className="letters">{missing.slice(0, 24).join(" ")}</p>
            <p>Write the shop's name and the line under it without them, and the stickers appear here. Until then the shop's page works as it is.</p>
            {owner ? <Link className="btn" to={`/${slug}/settings`}>Change the sign</Link> : null}
          </div>
        ) : (
          <div className="print">
            <div className={`stage ${format.pages > 1 ? "two" : ""}`}>
              {pages.map((page) => (
                <img key={format.id + page} src={file("svg", `page=${page}&v=${revision}`)} className={format.id === "round" ? "round" : ""} width={format.widthMm * 4} height={format.heightMm * 4}
                  alt={`${name}, ${format.name.toLowerCase()}${format.pages > 1 ? `, side ${page}` : ""}`} />
              ))}
            </div>
            <div className="print-side">
              <fieldset className="formats">
                <legend className="sr">What to print</legend>
                {Object.values(FORMATS).map((f) => (
                  <label key={f.id}>
                    <input type="radio" name="format" checked={f.id === format.id} onChange={() => { setPicked(f.id); setQuery({ format: f.id }, { replace: true, preventScrollReset: true }); }} />
                    <span><b>{f.name}</b>{f.use}<small className="num">{sizeOf(f)}</small></span>
                  </label>
                ))}
              </fieldset>
              <div className="downloads">
                {format.id === "sheet"
                  ? (Object.keys(PAPERS) as Paper[]).map((paper) => (
                      <a key={paper} className="btn" href={file("pdf", `paper=${paper}&download`)}>Download PDF for {PAPERS[paper].name}</a>
                    ))
                  : <a className="btn" href={file("pdf", "download")}>Download PDF</a>}
                {pages.map((page) => (
                  <a key={page} className="btn plain" href={file("svg", `page=${page}&download`)}>Download SVG{format.pages > 1 ? `, side ${page}` : ""}</a>
                ))}
              </div>
              <p className="muted">
                {format.id === "sheet"
                  ? "Pick the paper in your printer. Print at actual size (100%), on both sides, flipped on the long edge."
                  : "The PDF has 3 mm of extra color around the edge and crop marks. Send it to a print shop as it is."}
              </p>
              {isCard && addressLeftOut ? <p className="notice">The card leaves out the address, because the fonts do not have all of its letters.</p> : null}
              {demo ? <p className="notice">This is an example shop, and everything printed for it says so.</p> : null}
            </div>
          </div>
        )}
      </main>
      <Footer />
    </>
  );
}
