import { Link } from "react-router";
import { renderSVG } from "uqr";
import { clock, DAY, describeWeek, openState, when } from "~/domain/hours";
import { installTargets, type InstallTarget } from "~/domain/install";
import { money } from "~/domain/money";
import type { Product, Shop } from "~/domain/types";
import { loadShop, originOf, sessionOf, shopObject } from "~/lib/site.server";
import { CopyField, Footer } from "~/ui/bits";
import { SignBoard } from "~/ui/sign";
import type { Route } from "./+types/shop";
import "./shop.css";

export async function loader({ request, params }: Route.LoaderArgs) {
  const { shop } = await loadShop(params.slug);
  const now = Date.now();
  const page = `${originOf(request)}/${shop.slug}`;
  return {
    shop,
    door: door(shop, now),
    address: `${page}/mcp`,
    code: renderSVG(page, { border: 0, blackColor: "#43091e", whiteColor: "#fff" }),
    owner: await shopObject(shop.slug).authorized(sessionOf(request)),
  };
}

export const meta: Route.MetaFunction = ({ loaderData }) =>
  loaderData
    ? [
        { title: `${loaderData.shop.name}: order with your AI assistant` },
        { name: "description", content: [loaderData.shop.about, loaderData.shop.address].filter(Boolean).join(" ") },
        ...(loaderData.shop.demo === "sandbox" ? [{ name: "robots", content: "noindex" }] : []),
      ]
    : [{ title: "Shop not found" }];

/** What hangs on the door right now. A closed or busy shop still takes orders, so every text says when it starts on them. */
function door(shop: Shop, now: number): { plate: "Open" | "Closed" | "Busy"; text: string } {
  const { open, closesAt, opensAt } = openState(shop, now);
  if (open && shop.pausedUntil !== null && shop.pausedUntil > now) {
    return { plate: "Busy", text: `We are catching up. Order now, we start on it ${when(shop.pausedUntil, now, shop.timezone)}.` };
  }
  if (open) {
    // Opening hours are read nine days ahead, so an end that far away means the door never closes.
    if (closesAt! - now > 7 * DAY) return { plate: "Open", text: "Day and night." };
    return { plate: "Open", text: `Until ${closesAt! - now < DAY ? clock(closesAt!, shop.timezone) : when(closesAt!, now, shop.timezone)}.` };
  }
  return {
    plate: "Closed",
    text: opensAt ? `Opens ${when(opensAt, now, shop.timezone)}. Order now, we start on it then.` : "",
  };
}

/** One sentence that works as it stands: something in stock, enough for a delivery, in an area the shop goes to. */
function sentence(shop: Shop): string | null {
  const { delivery } = shop;
  const minimum = delivery.enabled ? delivery.minOrder : 0;
  const inStock = shop.products.filter((p) => !p.soldOut);
  const plain = inStock.filter((p) => p.groups.every((g) => g.min === 0 || g.fallback));
  const product = plain.find((p) => p.price >= minimum) ?? inStock.find((p) => p.price >= minimum) ?? plain[0] ?? inStock[0];
  if (!product) return null;
  // Too cheap for a delivery on its own: then pick it up, if the shop allows that.
  const deliver = delivery.enabled && delivery.areas.length > 0 && (product.price >= minimum || !shop.pickup);
  const count = deliver && product.price > 0 ? Math.max(1, Math.ceil(minimum / product.price)) : 1;
  // "Margherita pie" reads like a menu, "margherita pie" like a person. "BLT" stays.
  const name = /^\p{Lu}\p{Ll}/u.test(product.name) ? product.name[0]!.toLowerCase() + product.name.slice(1) : product.name;
  const unit = product.unit.toLowerCase();
  const counted = unit !== "each" && !/\s/.test(unit) && !name.toLowerCase().includes(unit);
  const what = count > 1 ? `${count} x ${name}` : counted ? `1 ${unit} of ${name}` : `1 ${name}`;
  return `Order ${what} from ${shop.name}, ${deliver ? `delivered to ${delivery.areas[0]}` : "I will pick it up"}.`;
}

export default function ShopPage({ loaderData: { shop, door, address, code, owner } }: Route.ComponentProps) {
  const categories = [...new Set(shop.products.map((p) => p.category))];
  const cash = (n: number) => money(n, shop.currency);
  const { delivery } = shop;
  return (
    <>
      <div className="shop">
        <SignBoard name={shop.name} sign={shop.sign} height="18cqi" />
        <div className="shop-state">
          <span className={`plate ${door.plate.toLowerCase()}`}>{door.plate}</span>
          <span>{door.text}</span>
          {owner ? <Link to="counter" className="to-counter">Go to your counter</Link> : null}
        </div>
        {shop.demo ? (
          <p className="notice shop-demo">
            {shop.demo === "seed"
              ? "This shop is invented. You can place an order and watch it move, but nothing is made and nobody pays."
              : "This is a trial shop and it is invented. It is deleted with all its orders 24 hours after it was opened."}
          </p>
        ) : null}

        <main>
          <Connect shop={shop} address={address} code={code} />

          <div className="shop-in">
            <section className="menu">
              <h2>Menu</h2>
              {shop.about ? <p>{shop.about}</p> : null}
              {shop.taxIncluded ? null : <p className="muted">Prices are before sales tax. The shop adds it when you pay.</p>}
              {categories.map((c) => (
                <div key={c}>
                  <h3>{c}</h3>
                  {shop.products.filter((p) => p.category === c).map((p) => <ProductRow key={p.id} product={p} currency={shop.currency} />)}
                </div>
              ))}
            </section>
            <aside className="facts">
              <section>
                <h3>Hours</h3>
                <dl>{describeWeek(shop.hours).map((r) => <div key={r.days}><dt>{r.days}</dt><dd className="num">{r.hours}</dd></div>)}</dl>
              </section>
              <section>
                <h3>Delivery</h3>
                {delivery.enabled ? (
                  <>
                    <p>{delivery.areas.join(", ")}</p>
                    <dl>
                      <div><dt>Fee</dt><dd className="num">{delivery.fee ? cash(delivery.fee) : "Free"}</dd></div>
                      {delivery.fee && delivery.freeOver ? <div><dt>Free from</dt><dd className="num">{cash(delivery.freeOver)}</dd></div> : null}
                      {delivery.minOrder ? <div><dt>Smallest order</dt><dd className="num">{cash(delivery.minOrder)}</dd></div> : null}
                      <div><dt>On the road</dt><dd className="num">About {delivery.minutes} min</dd></div>
                    </dl>
                  </>
                ) : <p>No delivery. You pick your order up at the shop.</p>}
                {delivery.enabled ? <p>{shop.pickup ? "You can also pick it up." : "Delivery only, no pickup."}</p> : null}
              </section>
              {shop.address || shop.phone ? (
                <section>
                  <h3>Find us</h3>
                  {shop.address ? <p>{shop.address}</p> : null}
                  {shop.phone ? <p><a href={`tel:${shop.phone.replace(/[^\d+]/g, "")}`}>{shop.phone}</a></p> : null}
                </section>
              ) : null}
            </aside>
          </div>
        </main>
      </div>
      <Footer />
    </>
  );
}

const PHONE: InstallTarget["id"][] = ["claude", "chatgpt"];

function Connect({ shop, address, code }: { shop: Shop; address: string; code: string }) {
  const targets = installTargets({ name: shop.name, slug: shop.slug, url: address });
  const claude = targets.find((t) => t.id === "claude")!;
  const chatgpt = targets.find((t) => t.id === "chatgpt")!;
  const links = targets.filter((t) => !PHONE.includes(t.id) && t.href);
  const commands = targets.filter((t) => t.command);
  const say = sentence(shop);
  const copyAddress = <CopyField text={address} shown={address.replace(/^https?:\/\//, "")} label="Copy address" />;
  return (
    <section className="connect" id="connect">
      <div className="connect-in">
        <h1>Order with your AI assistant</h1>
        <p className="lead">It reads our menu and fills the cart. Nothing is ordered until you press the button yourself.</p>

        <h2><span className="num">1.</span> Add this shop</h2>
        {/* Radio buttons and CSS, so the choice works on a slow phone before any script has arrived. */}
        <fieldset className="pick">
          <legend className="sr">Which assistant do you use?</legend>
          <div className="keys">
            <label><input type="radio" name="assistant" value="claude" defaultChecked /><span>Claude</span></label>
            <label><input type="radio" name="assistant" value="chatgpt" /><span>ChatGPT</span></label>
            <label><input type="radio" name="assistant" value="other" /><span>Other apps</span></label>
          </div>

          <div className="pane" data-for="claude">
            <a className="btn" href={claude.href} target="_blank" rel="noreferrer">Add to Claude</a>
            <p>The name and address are already filled in. Check them and add the shop.</p>
            <div className="by-hand">
              <h3>No form on the screen?</h3>
              <p>On a phone the Claude app may open without it. Then add the shop by hand at claude.ai in your browser. After that it is in the app too.</p>
              {copyAddress}
              <Steps of={claude} />
              <p className="muted">Works on the free plan, which has room for one shop like this.</p>
            </div>
          </div>

          <div className="pane" data-for="chatgpt">
            <p><b>On the web only, for now in Business, Enterprise and Edu workspaces.</b></p>
            {copyAddress}
            <Steps of={chatgpt} />
          </div>

          <div className="pane" data-for="other">
            <h3>Opens in the app on this computer</h3>
            <div className="apps">
              {links.map((t) => <a key={t.id} className="btn plain small" href={t.href} {...(t.href!.startsWith("https:") ? { target: "_blank", rel: "noreferrer" } : {})}>{t.name}</a>)}
            </div>
            <h3>In a terminal</h3>
            <dl className="commands">
              {commands.map((t) => <div key={t.id}><dt>{t.name}</dt><dd><CopyField text={t.command!} /></dd></div>)}
            </dl>
            <h3>Anywhere else</h3>
            <p>Any app that takes a remote MCP server (Streamable HTTP) can use this address. No key, no sign-in.</p>
            {copyAddress}
          </div>
        </fieldset>

        {say ? (
          <>
            <h2><span className="num">2.</span> Tell it what you want</h2>
            <div className="say"><CopyField text={say} label="Copy sentence" /></div>
            <p>Or say it your own way. You get a link to check the order. Your name, phone and address go there, not into the chat.</p>
          </>
        ) : null}
      </div>

      <figure>
        <div className="taped">
          <div className="peel">
            <p>Agents welcome</p>
            <div role="img" aria-label="QR code of this page" dangerouslySetInnerHTML={{ __html: code }} />
          </div>
        </div>
        <figcaption>On a laptop? Scan this to open the page on your phone.</figcaption>
      </figure>
    </section>
  );
}

const Steps = ({ of }: { of: InstallTarget }) => <ol>{of.steps?.map((s) => <li key={s}>{s}</li>)}</ol>;

function ProductRow({ product: p, currency }: { product: Product; currency: string }) {
  // What the cheapest version costs. "from" only where a choice everybody has to make can cost more.
  const must = p.groups.filter((g) => g.min > 0 && g.choices.length > 0);
  const lowest = Math.max(0, p.price + must.reduce((sum, g) => sum + g.min * Math.min(...g.choices.map((c) => c.delta)), 0));
  const from = must.some((g) => new Set(g.choices.map((c) => c.delta)).size > 1);
  return (
    <article className={`product ${p.picture ? "" : "pictureless"} ${p.soldOut ? "gone" : ""}`}>
      {p.picture ? <img src={`/products/${p.picture}.webp`} alt="" width={92} height={92} loading="lazy" /> : null}
      <div>
        <h4>{p.name}</h4>
        <p>{p.soldOut ? "Sold out today." : p.note}</p>
        {!p.soldOut && p.groups.length ? <p>Options: {p.groups.map((g) => g.name.toLowerCase()).join(", ")}</p> : null}
      </div>
      <div className="price num">
        {from ? <small>from</small> : null}
        {money(lowest, currency)}
        {p.unit !== "each" ? <small>{p.unit}</small> : null}
      </div>
    </article>
  );
}
