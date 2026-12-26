import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { data, Link, redirect, useFetcher, useRevalidator, useSearchParams, type ShouldRevalidateFunctionArgs } from "react-router";
import { clock, dayLabel, MINUTE, when } from "~/domain/hours";
import { money } from "~/domain/money";
import { PALETTES } from "~/domain/sign";
import { STATUS_TEXT } from "~/domain/status";
import type { Order, OrderStatus, Shop } from "~/domain/types";
import { loadShop, sameOrigin, sessionOf, shopObject } from "~/lib/site.server";
import { Lines } from "~/ui/bits";
import { useLive, useNow } from "~/ui/live";
import type { MoveResult, PanelEvent, SaveResult } from "../../workers/shop";
import type { Route } from "./+types/counter";
import "./counter.css";

export async function loader({ request, params }: Route.LoaderArgs) {
  const { shop, expiresAt } = await loadShop(params.slug);
  const panel = (await shopObject(params.slug).panel(sessionOf(request))) as { orders: Order[]; waiting: number } | null;
  if (!panel) throw redirect(`/${params.slug}/login`);
  return data({ shop, expiresAt, now: Date.now(), ...panel }, { headers: { "cache-control": "no-store" } });
}

export const meta: Route.MetaFunction = ({ loaderData }) => [
  { title: loaderData ? `Counter, ${loaderData.shop.name}` : "Counter" }, { name: "robots", content: "noindex" },
];

type Reply = { ok: boolean; message?: string; order?: Order };

export async function action({ request, params }: Route.ActionArgs) {
  if (!sameOrigin(request)) throw data(null, { status: 403 });
  const f = await request.formData();
  const s = (k: string) => String(f.get(k) ?? "");
  const object = shopObject(params.slug);
  const session = sessionOf(request);
  if (f.get("intent") === "move") {
    const r = (await object.move(session, s("ref"), s("seen") as OrderStatus, s("to") as OrderStatus, {
      ...(s("minutes") ? { minutes: Number(s("minutes")) } : {}),
      reason: s("reason"),
    })) as MoveResult;
    if (r.ok) return { ok: true, order: r.order } satisfies Reply;
    if (r.reason === "auth") throw redirect(`/${params.slug}/login`);
    return {
      ok: false,
      ...(r.order ? { order: r.order } : {}),
      message: r.reason === "stale" ? `The customer or another screen was faster. This order is now: ${STATUS_TEXT[r.order!.status]}.` : "That did not work. Reload the page and try again.",
    } satisfies Reply;
  }
  const r = (f.get("intent") === "stock"
    ? await object.setSoldOut(session, s("product"), null, s("soldOut") === "1")
    : await object.pause(session, s("minutes") ? Number(s("minutes")) : null)) as SaveResult;
  if (!r.ok && r.reason === "auth") throw redirect(`/${params.slug}/login`);
  return { ok: r.ok } satisfies Reply;
}

// The socket and the action's answer already bring the change; loading everything again would only flicker.
export const shouldRevalidate = ({ formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) =>
  formMethod === "POST" ? false : defaultShouldRevalidate;

const RAILS: { status: OrderStatus; title: string; empty: string }[] = [
  { status: "new", title: "New", empty: "No orders waiting. When a customer sends one, its slip drops in here." },
  { status: "accepted", title: "Being made", empty: "Nothing being made." },
  { status: "ready", title: "Ready", empty: "Nothing waiting to go out." },
];

export default function Counter({ loaderData, params }: Route.ComponentProps) {
  const [orders, setOrders] = useState(loaderData.orders);
  const [shop, setShop] = useState(loaderData.shop);
  const [sound, setSound] = useState(false);
  const [gone, setGone] = useState(false);
  const fresh = useRef(new Set<string>());
  const ring = useBell(sound);
  const now = useNow(loaderData.now);
  // A wet finger taps twice, and after the first tap another button lies under it: a reason to refuse, or the next order.
  const [settling, setSettling] = useState(false);
  const onPress = (e: MouseEvent) => {
    if (!(e.target as Element).closest("button")) return;
    if (settling) return e.stopPropagation();
    setSettling(true);
    setTimeout(() => setSettling(false), 600);
  };
  const [query] = useSearchParams();
  const narrow = query.get("view") === "narrow";
  const revalidator = useRevalidator();

  // An order is announced once, whether the socket or a reload brings it.
  const known = useRef(new Set(loaderData.orders.map((o) => o.ref)));
  const announce = (order: Order) => {
    if (order.status !== "new" || known.current.has(order.ref)) return;
    known.current.add(order.ref);
    fresh.current.add(order.ref);
    ring();
  };
  useEffect(() => {
    loaderData.orders.forEach(announce);
    setOrders(loaderData.orders);
    setShop(loaderData.shop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaderData]);

  const put = (order: Order) => setOrders((all) => [order, ...all.filter((o) => o.ref !== order.ref)]);
  const { live, closed } = useLive<PanelEvent>(
    `/${params.slug}/live`,
    (e) => {
      // Said before the line is cut: a browser can take ten seconds to notice the cut itself.
      if (e.type === "gone") setGone(true);
      if (e.type === "shop") setShop(e.shop);
      if (e.type === "order") {
        announce(e.order);
        put(e.order);
      }
    },
    () => revalidator.revalidate(),
  );

  const byStatus = useMemo(() => {
    const key = (o: Order) => (o.status === "new" ? (o.confirmedAt ?? 0) : (o.promisedAt ?? 0));
    return (s: OrderStatus) => orders.filter((o) => o.status === s).sort((a, b) => key(a) - key(b));
  }, [orders]);
  const waiting = byStatus("new").length;
  const done = orders.filter((o) => ["completed", "rejected", "unanswered", "cancelled"].includes(o.status));

  useEffect(() => {
    document.title = `${waiting ? `(${waiting}) ` : ""}Counter, ${shop.name}`;
  }, [waiting, shop.name]);

  const palette = PALETTES[shop.sign.palette];
  return (
    <div className={`counter ${narrow ? "narrow-view" : ""}`}>
      <header className="counter-top" style={{ "--board": palette.board, "--letter": palette.letter } as CSSProperties}>
        <div>
          <h1 className="sr">Counter, {shop.name}</h1>
          <Link className="name" to={`/${shop.slug}`}>{shop.name}</Link>
          <span className={`line-state ${live ? "" : "offline"}`} role="status">{live ? "Connected" : "Connecting"}</span>
          <label className="switch"><input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />Bell</label>
          <nav aria-label="Shop">
            <Link to={`/${shop.slug}/sticker`}>Sticker</Link>
            <Link to={`/${shop.slug}/try`}>Try an order</Link>
            <Link to={`/${shop.slug}/settings`}>Menu and settings</Link>
          </nav>
        </div>
      </header>
      {gone || closed === 4100 ? <p className="notice bad counter-news" role="alert">{shop.demo ? <>This trial shop has closed. <Link to="/try" target="_top">Open a new one</Link></> : "This shop was deleted."}</p> : null}
      {closed === 4001 ? <p className="notice counter-news" role="alert">The shop's key was changed. <Link to={`/${shop.slug}/login`} target="_top">Sign in with the new one</Link></p> : null}
      <div className="counter-bar">
        <Pause shop={shop} now={now} />
        <a className="btn plain to-stock" href="#stock">Mark something sold out</a>
        {shop.demo === "sandbox" && loaderData.expiresAt ? <span className="muted">This trial shop is deleted {when(loaderData.expiresAt, now, shop.timezone)}.</span> : null}
      </div>
      <main className="rails">
        {RAILS.map((rail) => {
          const list = byStatus(rail.status);
          return (
            <section key={rail.status} className={`rail rail-${rail.status} ${list.length ? "" : "rail-empty"}`} aria-label={rail.title} aria-disabled={settling || undefined} onClickCapture={onPress}>
              <h2>{rail.title} {list.length ? <span className="num">{list.length}</span> : null}</h2>
              {list.length ? list.map((o) => <Slip key={o.ref} order={o} shop={shop} now={now} fresh={o.status === "new" && fresh.current.has(o.ref)} onChange={put} />) : <p className="empty">{rail.empty}</p>}
            </section>
          );
        })}
        <Stock shop={shop} />
      </main>
      {done.length ? (
        <details className="finished">
          <summary>Finished orders: {done.length}. Handed over: {money(done.filter((o) => o.status === "completed" && o.cart.currency === shop.currency).reduce((s, o) => s + o.cart.total, 0), shop.currency)}</summary>
          <table>
            <thead><tr><th>No.</th><th>Time</th><th>Customer</th><th>Result</th><th>Total</th></tr></thead>
            <tbody>
              {done.map((o) => (
                <tr key={o.ref}>
                  <td className="num">{o.no}</td><td className="num">{when(o.confirmedAt ?? o.createdAt, now, shop.timezone)}</td>
                  <td>{o.customer?.name ?? "Deleted"}</td><td>{STATUS_TEXT[o.status]}{o.reason ? `: ${o.reason}` : ""}</td><td className="num">{money(o.cart.total, o.cart.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </div>
  );
}

/** The customer and their assistant read these word for word. */
const REASONS = { any: ["Something ran out", "Too busy right now", "We are closing"], delivery: ["Nobody free to deliver", "The address is too far"] };

function Slip({ order, shop, now, fresh, onChange }: { order: Order; shop: Shop; now: number; fresh: boolean; onChange: (o: Order) => void }) {
  const fetcher = useFetcher<Reply>();
  const [refusing, setRefusing] = useState(false);
  const { cart, customer } = order;
  const busy = fetcher.state !== "idle";
  const delivery = cart.fulfillment === "delivery";
  // Minutes make sense for something that starts now. A wreath for tomorrow gets its time instead.
  const planned = cart.scheduled || cart.waitsForOpening || (cart.readyAt ?? 0) - (order.confirmedAt ?? 0) > 3 * 60 * MINUTE;
  const due = order.promisedAt ?? cart.readyAt ?? now;
  const left = Math.round((due - now) / MINUTE);

  useEffect(() => {
    if (fetcher.data?.order) onChange(fetcher.data.order);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.data]);

  const move = (to: OrderStatus, extra: Record<string, string> = {}) =>
    fetcher.submit({ intent: "move", ref: order.ref, seen: order.status, to, ...extra }, { method: "post" });

  // The four keys start from the time the shop itself promised the customer.
  const suggested = Math.max(5, Math.round(((cart.readyAt ?? now) - (order.confirmedAt ?? now)) / MINUTE / 5) * 5);
  const keys = [Math.max(5, suggested - 10), suggested, suggested + 15, suggested + 30].filter((m, i, a) => a.indexOf(m) === i);

  const how = delivery ? "Delivery" : "Pickup";
  const at = (ts: number) => clock(ts, shop.timezone);
  const headline = planned ? when(due, now, shop.timezone) : order.status === "accepted" ? (left >= 0 ? `${span(left)} left` : `${span(-left)} late`) : how;
  const detail = planned ? how : order.status === "new" ? `came in ${at(order.confirmedAt ?? order.createdAt)}` : order.status === "accepted" ? `${how}, ${at(due)}` : `promised ${at(due)}`;

  return (
    <article className={`slip ${fresh ? "just-in" : ""}`} aria-label={`Order ${order.no}`}>
      <div className="slip-head">
        <span className="slip-no num">{order.no}</span>
        <div className={`time num ${order.status === "accepted" && left < 0 ? "late" : ""}`}><b>{headline}</b>{detail}</div>
      </div>
      {shop.demo === null && order.source === "simulator" ? <span className="badge">Your own test</span> : null}
      {planned && order.status === "new" ? <span className="badge">{cart.scheduled ? "Ordered ahead" : cart.waitsForOpening ? "Make it after opening" : "Takes a while"}</span> : null}
      <hr />
      <Lines lines={cart.lines} />
      {customer?.note ? <p className="customer-note">Customer's note: {customer.note}</p> : null}
      <hr />
      {customer ? (
        <div className="who">
          <b>{customer.name}</b>
          <a href={`tel:${customer.phone.replace(/[^\d+]/g, "")}`} className="num">{customer.phone}</a>
          {delivery ? <span>{customer.address}, {cart.area}</span> : null}
        </div>
      ) : <p className="muted">The customer's details were deleted.</p>}
      <div className="total big"><span>{customer?.payment === "card" ? "Card" : "Cash"}</span><span className="num">{money(cart.total, cart.currency)}</span></div>
      {cart.taxIncluded ? null : <p className="muted">Add sales tax when they pay.</p>}

      <div className="slip-work">
        {fetcher.data && !fetcher.data.ok ? <p className="field-error" role="alert">{fetcher.data.message}</p> : null}
        {order.status === "new" && !refusing ? (
          <>
            {planned ? (
              <button className="btn go" disabled={busy} onClick={() => move("accepted")}>Accept, {when(due, now, shop.timezone)}</button>
            ) : (
              <fieldset disabled={busy}>
                <legend className="label">{delivery ? "Accept, at the door in" : "Accept, ready in"}</legend>
                <div className="minutes">
                  {keys.map((m) => <button key={m} className={`btn ${m === suggested ? "go" : "plain"}`} onClick={() => move("accepted", { minutes: String(m) })}><b>{m}</b> min</button>)}
                </div>
              </fieldset>
            )}
            <button className="link" disabled={busy} onClick={() => setRefusing(true)}>Can't take it</button>
            {order.deadline ? <p className="muted">Answer by {dayLabel(order.deadline, now, shop.timezone) === "today" ? at(order.deadline) : when(order.deadline, now, shop.timezone)}, or the order lapses.</p> : null}
          </>
        ) : null}
        {refusing && (order.status === "new" || order.status === "accepted") ? (
          <fieldset disabled={busy}>
            <legend className="label">Why not? The customer sees this.</legend>
            <div className="reasons">
              {[...REASONS.any, ...(delivery ? REASONS.delivery : [])].map((r) => <button key={r} className="btn plain" onClick={() => move("rejected", { reason: r })}>{r}</button>)}
              <button className="link" onClick={() => setRefusing(false)}>Go back</button>
            </div>
          </fieldset>
        ) : null}
        {order.status === "accepted" && !refusing ? (
          <>
            <button className="btn" disabled={busy} onClick={() => move("ready")}>{delivery ? "Out for delivery" : "Ready for pickup"}</button>
            <button className="link" disabled={busy} onClick={() => setRefusing(true)}>Can't finish it</button>
          </>
        ) : null}
        {order.status === "ready" ? <button className="btn plain" disabled={busy} onClick={() => move("completed")}>Handed over</button> : null}
      </div>
    </article>
  );
}

function span(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  if (h < 24) return minutes % 60 ? `${h} h ${minutes % 60} min` : `${h} h`;
  const days = Math.floor(h / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

function Stock({ shop }: { shop: Shop }) {
  const fetcher = useFetcher<Reply>();
  // What the merchant just switched, shown until the shop says the same.
  const [mine, setMine] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setMine((m) => Object.fromEntries(Object.entries(m).filter(([id, v]) => shop.products.some((p) => p.id === id && p.soldOut !== v))));
  }, [shop]);
  useEffect(() => {
    if (fetcher.data && !fetcher.data.ok) setMine({});
  }, [fetcher.data]);
  const flip = (id: string, soldOut: boolean) => {
    setMine((m) => ({ ...m, [id]: soldOut }));
    void fetcher.submit({ intent: "stock", product: id, soldOut: soldOut ? "1" : "0" }, { method: "post" });
  };
  return (
    <aside className="stock" id="stock">
      <h2>What do you have today?</h2>
      <p>Switch off what has run out. Assistants see it as sold out at once.</p>
      <ul>
        {shop.products.map((p) => (
          <li key={p.id}>
            <label className="switch"><span>{p.name}</span>
              <input type="checkbox" checked={!(mine[p.id] ?? p.soldOut)} onChange={(e) => flip(p.id, !e.target.checked)} />
            </label>
          </li>
        ))}
      </ul>
    </aside>
  );
}

function Pause({ shop, now }: { shop: Shop; now: number }) {
  const fetcher = useFetcher<Reply>();
  const set = (minutes: string) => fetcher.submit({ intent: "pause", minutes }, { method: "post" });
  const paused = shop.pausedUntil !== null && shop.pausedUntil > now;
  if (paused) {
    return (
      <div className="notice paused">
        <p><b>Paused.</b> New orders are promised for after {when(shop.pausedUntil!, now, shop.timezone)}.</p>
        <button className="btn go" disabled={fetcher.state !== "idle"} onClick={() => set("")}>Start again now</button>
      </div>
    );
  }
  return (
    <>
      <span className="label">Too busy?</span>
      <button className="btn plain" disabled={fetcher.state !== "idle"} onClick={() => set("30")}>Pause 30 minutes</button>
      <button className="btn plain" disabled={fetcher.state !== "idle"} onClick={() => set("90")}>Pause 90 minutes</button>
    </>
  );
}

/** A shop-door bell, two notes. Browsers allow sound only after a tap, hence the switch. */
function useBell(on: boolean): () => void {
  const audio = useRef<AudioContext | null>(null);
  const ring = () => {
    const ctx = audio.current;
    if (!ctx) return;
    [880, 1174.7].forEach((hz, i) => {
      const t = ctx.currentTime + i * 0.16;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.35, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.75);
    });
  };
  useEffect(() => {
    if (!on) return;
    audio.current = new AudioContext();
    ring();
    return () => {
      void audio.current?.close();
      audio.current = null;
    };
  }, [on]);
  return ring;
}
