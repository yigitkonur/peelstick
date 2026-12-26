import { useEffect, useRef, useState } from "react";
import { Form, Link } from "react-router";
import { priceCart } from "~/domain/cart";
import { clock, dayOf, parseTime, when } from "~/domain/hours";
import { installTargets } from "~/domain/install";
import { money } from "~/domain/money";
import { FLOWERS_SEED, PIZZA_SEED, SEEDS, TRADE_LIST, TRADES } from "~/domain/trades";
import type { TradeId } from "~/domain/types";
import { CopyField, Footer, Header, Lines, REPOSITORY, Totals } from "~/ui/bits";
import type { Route } from "./+types/home";
import "./home.css";

const TITLE = "Peelstick: an MCP server for your shop, on a door sticker";
const DESCRIPTION = "Type in your menu, print the sticker, put it on the door. Customers scan it once and their AI assistant can order from you at any hour. Open source.";

export const meta: Route.MetaFunction = ({ loaderData }) => [
  { title: TITLE },
  { name: "description", content: DESCRIPTION },
  { property: "og:title", content: TITLE },
  { property: "og:description", content: DESCRIPTION },
  { property: "og:image", content: `${loaderData?.origin ?? ""}/images/social.jpg` },
  { name: "twitter:card", content: "summary_large_image" },
];

/** The order in the story is a real one: priced by the same code that prices everybody's. */
export function loader({ url }: Route.LoaderArgs) {
  const shop = SEEDS[PIZZA_SEED]!();
  // A Friday, 2:47 in the morning on the shop's wall. It closed at two.
  const now = parseTime("2026-06-12T02:47", shop.timezone)!;
  const cart = priceCart(
    shop,
    {
      fulfillment: "delivery", area: "Greenpoint", requested_time: "2026-06-12T12:30",
      items: [
        { product_id: "margherita-pie", quantity: 1 },
        { product_id: "margherita-pie", quantity: 1, choices: ["gluten-free"] },
        { product_id: "lemonade", quantity: 4 },
      ],
    },
    now,
  );
  if (cart.problems.length || dayOf(cart.readyAt!, shop.timezone) !== dayOf(now, shop.timezone)) throw new Error("The story on the front page no longer adds up");
  return {
    origin: url.origin, cart,
    ready: when(cart.readyAt!, now, shop.timezone), readyClock: clock(cart.readyAt!, shop.timezone),
  };
}

const TRADES_SHOWN = TRADE_LIST.filter((t) => t.id !== "other");

const TOOLS: [name: string, does: string][] = [
  ["list_menu", "Prices, options, allergens, hours, and what is sold out right now."],
  ["check_availability", "Do you deliver there, when could it be ready, is it in stock."],
  ["build_cart", "Priced by the shop, never by the assistant. Orders nothing."],
  ["request_order_confirmation", "Gives a link to a page. The customer opens it and decides."],
  ["get_order_status", "Accepted, ready, or refused and why."],
];

export default function Home({ loaderData: { origin, cart, ready, readyClock } }: Route.ComponentProps) {
  const [name, setName] = useState("");
  const [trade, setTrade] = useState<TradeId>("food");
  // On a slow phone people type before the page is alive; take over what is already in the box.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const typed = new FormData(form.current!);
    setName(String(typed.get("name") ?? ""));
    setTrade((typed.get("trade") ?? "food") as TradeId);
  }, []);
  const shown = name.trim() || TRADES[trade].sampleName;
  const targets = installTargets({ name: "Tuesday Pizza", slug: PIZZA_SEED, url: `${origin}/${PIZZA_SEED}/mcp` });
  const claude = targets.find((t) => t.id === "claude")!;
  const terminal = targets.find((t) => t.id === "claude-code")!;

  return (
    <>
      <Header />
      <div className="front">
        <div className="front-scene">
          <img src="/images/shopfront.webp" width={1536} height={1024} alt="" fetchPriority="high" />
          <div className="fascia" aria-hidden="true"><span style={{ "--letters": Math.max(9, shown.length) } as React.CSSProperties}>{shown}</span></div>
          <Link className="door-sticker" to={`/${PIZZA_SEED}`} aria-label="Open the example pizzeria the sticker leads to">
            <img src={`/${PIZZA_SEED}/sticker/window.svg`} width={320} height={320} alt="A sticker on the shop's glass door. It says Agents welcome and carries a QR code." />
          </Link>
        </div>
        <div className="wrap front-words">
          <h1>Peel. Stick.<br />Take orders from AI.</h1>
          <p>
            Type in your menu and get a sticker for the door. Customers scan it once, and their assistant can order from you at any hour.
          </p>
          <Form ref={form} className="front-form" action="/new" method="get">
            <label htmlFor="name">What is your shop called?</label>
            <input id="name" name="name" className="input" maxLength={60} autoComplete="organization" placeholder={TRADES[trade].sampleName} value={name} onChange={(e) => setName(e.target.value)} />
            <fieldset className="trades">
              <legend className="sr">What do you sell?</legend>
              {TRADES_SHOWN.map((t) => (
                <label key={t.id}>
                  <input type="radio" name="trade" value={t.id} checked={trade === t.id} onChange={() => setTrade(t.id)} />
                  <span>{t.name}</span>
                </label>
              ))}
            </fieldset>
            <button className="btn">Make my sticker</button>
          </Form>
        </div>
      </div>

      <main>
        <section className="wrap section own">
          <div>
            <h2>Order from this door with your own assistant</h2>
            <p>Tuesday Pizza is made up. Its MCP server is not. Add it, ask for two slices, and see how far your assistant gets.</p>
          </div>
          <div className="own-ways">
            <a className="btn" href={claude.href} target="_blank" rel="noreferrer">Add Tuesday Pizza to Claude</a>
            <CopyField text={terminal.command!} />
            <p><Link to={`/${PIZZA_SEED}#connect`}>ChatGPT, Cursor, VS Code and the rest</Link></p>
          </div>
        </section>

        <section className="wrap section">
          <h2>Asked for at night, made in the morning</h2>
          <p>One order, three pairs of hands. The one in the middle is always the customer's.</p>
          <ol className="story">
            <li>
              <time>2:47 am</time>
              <p className="what">The customer asks. The assistant reads your menu and builds the cart with your prices.</p>
              <div>
                <p className="bubble me">Lunch for the office at 12:30. Two margheritas, one of them gluten-free, and four lemonades. We are in Greenpoint.</p>
                <p className="bubble">Tuesday Pizza is closed now but takes the order. {money(cart.total, cart.currency)} plus tax, at your door {ready}. Here is the page to confirm it.</p>
              </div>
            </li>
            <li>
              <time>2:49 am</time>
              <p className="what">The customer opens the page, types their own address and presses the button themselves.</p>
              <div className="confirm-cut" aria-hidden="true">
                <Totals cart={cart} />
                <dl>
                  <dt>Name</dt><dd>Dana Reyes</dd>
                  <dt>Address</dt><dd>40 Example Avenue, 3rd floor</dd>
                  <dt>Payment</dt><dd>Card at the door</dd>
                </dl>
                <span className="btn go">Send the order</span>
              </div>
            </li>
            <li>
              <time>11 am</time>
              <p className="what">You unlock the door and the slip is hanging there. You accept, and the customer hears about it.</p>
              <div className="slip">
                <div className="total"><span className="slip-no">1</span><b style={{ fontSize: 22 }}>for {readyClock}</b></div>
                <hr />
                <Lines lines={cart.lines} />
                <hr />
                <div className="total"><b>Dana Reyes</b><b>{money(cart.total, cart.currency)}</b></div>
              </div>
            </li>
          </ol>
          <p className="actions" style={{ marginTop: 44 }}>
            <Link className="btn" to="/try">Play it through</Link>
            <span className="muted">You are the customer and the shop. No sign-up.</span>
          </p>
        </section>

        <section className="wrap section">
          <h2>Five tools, and none of them places an order</h2>
          <p>An assistant that misunderstands should not be able to send forty pizzas to somebody's door. So it can prepare everything and finish nothing.</p>
          <dl className="tools">
            {TOOLS.map(([tool, does]) => <div key={tool}><dt>{tool}</dt><dd>{does}</dd></div>)}
          </dl>
          <ul className="limits">
            <li>Claiming "the customer said yes" changes nothing. The shop looks at its own record.</li>
            <li>Name, phone and address go on the customer's page. The assistant never sees them.</li>
            <li>If a price moved in between, the customer is asked again.</li>
          </ul>
        </section>

        <section className="wrap section">
          <h2>For the door, the counter and the bag</h2>
          <p>Every print carries your own sign. Send the PDF to a print shop, or print a sheet at home and cut it.</p>
          <div className="prints">
            <figure><img src={`/${PIZZA_SEED}/sticker/window.svg`} alt="Square door sticker" loading="lazy" /><figcaption><b>Door sticker.</b> 20 by 20 cm, 8 by 8 inches.</figcaption></figure>
            <figure><img src={`/${FLOWERS_SEED}/sticker/card.svg?page=2`} alt="Business card, side with the code" loading="lazy" /><figcaption><b>Business card.</b> Your sign is on the other side.</figcaption></figure>
            <figure><img src={`/${FLOWERS_SEED}/sticker/round.svg`} alt="Round sticker" loading="lazy" /><figcaption><b>Round sticker.</b> For bags, boxes and flower paper.</figcaption></figure>
          </div>
        </section>

        <section className="wrap section run">
          <h2>Run it yourself</h2>
          <p>One Cloudflare Worker. Every shop is its own small database, so two shops never share a customer list. Nothing else to set up.</p>
          <CopyField text={`git clone ${REPOSITORY} && cd peelstick && pnpm install && pnpm dev`} />
          <p className="actions"><a className="btn plain" href={REPOSITORY}>Read the code on GitHub</a></p>
        </section>
      </main>
      <Footer />
    </>
  );
}
