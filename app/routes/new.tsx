import { useEffect, useRef, useState } from "react";
import { data, Link, useFetcher } from "react-router";
import { DAY } from "~/domain/hours";
import { isSandboxSlug, slugify, validSlug } from "~/domain/slug";
import { localDefaults, shopFrom, TRADES } from "~/domain/trades";
import type { TradeId } from "~/domain/types";
import { editable, shopInput, type ShopInput } from "~/domain/validate";
import { directory, originOf, sameOrigin, sessionCookie, shopObject, visitor } from "~/lib/site.server";
import { CopyField, Footer, Header } from "~/ui/bits";
import { firstProblem, ShopEditor, withCurrency, type EditorProblem } from "~/ui/editor";
import { SignBoard } from "~/ui/sign";
import { readable } from "../../workers/crypto";
import type { Route } from "./+types/new";

export async function loader({ url }: Route.LoaderArgs) {
  const q = url.searchParams;
  const wanted = q.get("trade") ?? "";
  const trade = TRADES[(Object.hasOwn(TRADES, wanted) ? wanted : "food") as TradeId];
  const start = editable(shopFrom(trade, { slug: "", name: (q.get("name") ?? "").slice(0, 60), createdAt: 0 }));
  return { start, host: url.host };
}

export const meta: Route.MetaFunction = () => [
  { title: "Open your shop to assistants in two minutes" },
  { name: "description", content: "Type your name, your hours, your prices and where you deliver. You get an address for assistants, a sticker for the door and a counter screen for the orders." },
];

type Reply = { ok: true; slug: string; key: string; origin: string } | { ok: false; message: string };

/** What the address falls back to when the name has no Latin letters. */
const NAMELESS = "my-shop";

/** Addresses to try, nicest first. The last ones always find a free place, also for the hundredth shop without Latin letters. */
function* addresses(name: string, areas: string[]) {
  const base = slugify(name) || NAMELESS;
  const short = base.slice(0, 28).replace(/-+$/, "");
  yield base;
  const area = slugify(areas[0] ?? "");
  if (area) yield slugify(`${base}-${area}`);
  if (base !== NAMELESS) for (let i = 2; i < 8; i++) yield `${short}-${i}`;
  for (let i = 0; i < 3; i++) yield `${short}-${readable(5).toLowerCase()}`;
}

export async function action({ request }: Route.ActionArgs) {
  if (!sameOrigin(request)) throw data(null, { status: 403 });
  const parsed = shopInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return data<Reply>({ ok: false, message: parsed.error.issues[0]?.message ?? "Something is not filled in right." }, { status: 422 });
  const input = parsed.data;

  const allowed = await directory().allow([{ key: `new|${visitor(request)}`, limit: 20, windowMs: DAY }]);
  if (!allowed.ok) return data<Reply>({ ok: false, message: "Too many shops were opened from this connection today. Try again tomorrow." }, { status: 429 });

  for (const slug of addresses(input.name, input.delivery.enabled ? input.delivery.areas : [])) {
    if (!validSlug(slug) || isSandboxSlug(slug)) continue;
    const made = await shopObject(slug).create({ ...input, slug, demo: null, pausedUntil: null, createdAt: Date.now(), revision: 1 });
    if (!made.ok) continue;
    await directory().register({ slug, name: input.name, trade: input.trade, demo: null });
    return data<Reply>({ ok: true, slug, key: made.key, origin: originOf(request) }, { headers: { "set-cookie": sessionCookie(slug, made.session), "cache-control": "no-store" } });
  }
  return data<Reply>({ ok: false, message: "This name is taken. Add your street or your last name to it." }, { status: 409 });
}

export default function Setup({ loaderData: { start, host } }: Route.ComponentProps) {
  const [value, setValue] = useState<ShopInput>(start);
  const [problem, setProblem] = useState<EditorProblem | null>(null);
  const fetcher = useFetcher<Reply>();
  const result = fetcher.data;

  // Only the browser knows where the shop is. This runs once, in the same moment that unlocks the
  // fields, so there is nothing yet that the owner could have changed.
  useEffect(() => {
    const here = localDefaults(navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone);
    setValue((v) => ({ ...withCurrency(v, here.currency, true), timezone: here.timezone || v.timezone }));
  }, []);

  if (result?.ok) return <Opened name={value.name} sign={value.sign} slug={result.slug} secret={result.key} origin={result.origin} />;

  const publish = () => {
    const parsed = shopInput.safeParse(value);
    if (!parsed.success) return setProblem(firstProblem(parsed.error.issues, value));
    setProblem(null);
    void fetcher.submit(JSON.parse(JSON.stringify(value)), { method: "post", encType: "application/json" });
  };

  const missing = [!value.name.trim() && "your shop's name", value.delivery.enabled && !value.delivery.areas.length && "at least one area you deliver to"].filter(Boolean);
  const busy = fetcher.state !== "idle";
  return (
    <>
      <Header><Link to="/try">Try it first</Link></Header>
      <main className="wrap">
        <h1 style={{ margin: "28px 0 22px" }}>Open your shop</h1>
        <p style={{ fontSize: 19, maxWidth: "56ch", marginBottom: 40 }}>Two minutes. Type your name and where you deliver, then check the prices. The rest is filled in for your trade, and you can change all of it later.</p>
        <ShopEditor
          fresh value={value} problem={problem} onChange={(next) => { setValue(next); setProblem(null); }}
          side={
            <>
              <SignBoard name={value.name || TRADES[value.trade].sampleName} sign={value.sign} height="34cqi" />
              <p>Your address<br /><b style={{ overflowWrap: "anywhere" }}>{host}/{slugify(value.name) || NAMELESS}</b><br /><small className="muted">If somebody has it already, we add a word or a number.</small></p>
              {result && !result.ok && !busy ? <p className="notice bad" role="alert">{result.message}</p> : null}
              <button type="button" className="btn" style={{ minHeight: 58, fontSize: 19 }} onClick={publish} disabled={busy}>{busy ? "Opening" : "Open the shop"}</button>
              <p className="muted">{missing.length ? `Still missing: ${missing.join(" and ")}.` : value.phone.trim() ? "Ready. Assistants can read your menu the moment you open." : "Ready to open. Add a phone number if customers should be able to call you when something goes wrong."}</p>
            </>
          }
        />
      </main>
      <Footer />
    </>
  );
}

function Opened({ slug, secret, name, sign, origin }: { slug: string; secret: string; name: string; sign: ShopInput["sign"]; origin: string }) {
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    top.current?.focus();
    // The key is on this page only. Closing the tab by mistake must not lose the shop.
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  return (
    <main className="opened">
      <SignBoard name={name} sign={sign} height="24cqi" />
      <h1 ref={top} tabIndex={-1} style={{ margin: "36px 0 18px", fontSize: "clamp(36px, 6vw, 54px)", outline: "none" }}>Your shop is open</h1>
      <p style={{ fontSize: 19 }}>Any assistant that has this address can read your menu and put an order together.</p>
      <div style={{ marginTop: 18 }}><CopyField text={`${origin}/${slug}`} shown={`${origin.replace(/^https?:\/\//, "")}/${slug}`} label="Copy address" /></div>

      <section className="save-key">
        <h2 style={{ fontSize: 28 }}>Save your key now</h2>
        <p style={{ margin: "10px 0 16px" }}>It opens your counter on any other phone or computer. We show it this once, and nobody can bring it back if you lose it.</p>
        <CopyField text={secret} label="Copy key" />
        <p style={{ margin: "18px 0 8px" }}>Or send yourself this link. It signs you in with one tap, so keep it to yourself.</p>
        <CopyField text={`${origin}/${slug}/login#${secret}`} shown="Sign-in link" label="Copy link" />
      </section>

      <h2 style={{ fontSize: 28, marginTop: 44 }}>Next, when the key is safe</h2>
      <ol className="next-steps">
        <li><Link className="btn" to={`/${slug}/sticker`}>Print the sticker</Link><p>For the door, the counter or the bag. Customers scan it to add your shop to their assistant.</p></li>
        <li><Link className="btn plain" to={`/${slug}/counter`}>Open the counter</Link><p>Orders drop in here. Keep it open on a phone or tablet in the shop.</p></li>
        <li><Link className="btn plain" to={`/${slug}/try`}>Order something yourself</Link><p>Play the customer once and watch the order arrive.</p></li>
      </ol>
    </main>
  );
}
