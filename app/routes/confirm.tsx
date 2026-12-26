import { useEffect, useRef, useState } from "react";
import { data, Form, redirect, useNavigation, useRevalidator, useSearchParams } from "react-router";
import { clock, dayLabel, MINUTE, openState, when } from "~/domain/hours";
import { money } from "~/domain/money";
import { isFinal, type PublicOrder } from "~/domain/status";
import type { Shop } from "~/domain/types";
import type { CustomerErrors } from "~/domain/validate";
import { formAllowed, loadShop, sameOrigin, shopObject } from "~/lib/site.server";
import { Lines, Totals } from "~/ui/bits";
import { useLive, useNow } from "~/ui/live";
import { SignBoard } from "~/ui/sign";
import type { ConfirmPage } from "../../workers/shop";
import type { Route } from "./+types/confirm";
import "./confirm.css";

export async function loader({ params }: Route.LoaderArgs) {
  const { shop } = await loadShop(params.slug);
  const page = (await shopObject(params.slug).confirmPage(params.token)) as ConfirmPage;
  if (page.state === "gone") throw data(null, { status: 404 });
  return data({ shop, page, now: Date.now() }, { headers: { "cache-control": "no-store" } });
}

export const headers: Route.HeadersFunction = () => ({ "cache-control": "no-store", "referrer-policy": "same-origin" });
export const meta: Route.MetaFunction = ({ loaderData }) => [
  { title: loaderData ? `${loaderData.shop.name}: ${loaderData.page.state === "decide" ? "check your order" : "your order"}` : "Order not found" },
  { name: "robots", content: "noindex" },
];

type Problem = "stale_page" | "changed" | "problems" | "expired" | "busy";

export async function action({ request, params, url }: Route.ActionArgs) {
  if (!sameOrigin(request)) throw data(null, { status: 403 });
  if (!(await formAllowed(request, "confirm"))) return data({ problem: "busy" as Problem, errors: null, values: null }, { status: 429 });
  await loadShop(params.slug);
  const form = Object.fromEntries(await request.formData()) as Record<string, string>;
  const object = shopObject(params.slug);
  const nonce = form.nonce ?? "";
  const back = url.pathname + url.search;

  if (form.intent === "decline" || form.intent === "cancel") {
    const done = form.intent === "decline" ? await object.decline(params.token, nonce) : await object.cancel(params.token, nonce);
    if (!done.ok) return data({ problem: "stale_page" as Problem, errors: null, values: null }, { status: 409 });
    return redirect(back);
  }

  const result = await object.confirm(params.token, nonce, form.cart ?? "", form);
  if (result.ok) return redirect(back);
  if (result.reason === "details") return data({ problem: null, errors: result.errors, values: form }, { status: 422 });
  if (result.reason === "gone") throw data(null, { status: 404 });
  return data({ problem: result.reason as Problem, errors: null, values: form }, { status: 409 });
}

/** Also after a refused form: the refusal usually means that the cart on the page is out of date. */
export const shouldRevalidate = () => true;

const PROBLEM: Record<Problem, string> = {
  changed: "The price or the time changed after you opened this page. Both are below as they are now. If they are fine with you, send the order again.",
  problems: "Something changed at the shop and this cart cannot be ordered the way it is. The reason is below.",
  expired: "This link has run out, so the order was not sent.",
  stale_page: "This page was open for a long time, so we refreshed it. Check the order and send it again.",
  busy: "Too many tries in a row. Wait a minute, then send it again.",
};

export default function Confirm({ loaderData, actionData, params }: Route.ComponentProps) {
  const { shop, page } = loaderData;
  const now = useNow(loaderData.now);
  const [query] = useSearchParams();
  const revalidator = useRevalidator();
  const { closed } = useLive(`/${params.slug}/live?t=${params.token}`, () => revalidator.revalidate(), () => revalidator.revalidate());
  // The line is cut for good when the shop is deleted. Asking once more brings the page that says so.
  useEffect(() => { if (closed) revalidator.revalidate(); }, [closed]);
  const embedded = query.has("embedded");
  // Reloading the data of a live page wipes the router's action answer; the person still has to read it.
  const [answer, setAnswer] = useState(actionData);
  useEffect(() => { if (actionData) setAnswer(actionData); }, [actionData]);

  return (
    <div className={`confirm ${embedded ? "embedded" : ""}`}>
      <SignBoard name={shop.name} sign={shop.sign} height="15cqi" />
      {shop.demo ? <p className="notice" style={{ marginTop: 14 }}>This shop is invented. Nothing is made and nobody pays{page.state === "decide" ? ", so make up your details too" : ""}.</p> : null}
      {page.state === "decide"
        ? <Decide shop={shop} page={page} now={now} problem={answer?.problem ?? null} errors={answer?.errors ?? null} values={(answer?.values ?? {}) as Record<string, string>} />
        : page.state === "track" ? <Track shop={shop} order={page.order} nonce={page.nonce} now={now} /> : null}
    </div>
  );
}

function Decide({ shop, page, now, problem, errors, values }: {
  shop: Shop; page: Extract<ConfirmPage, { state: "decide" }>; now: number;
  problem: Problem | null; errors: CustomerErrors | null; values: Record<string, string>;
}) {
  const { cart, order } = page;
  const busy = useNavigation().state !== "idle";
  const blocked = cart.problems.length > 0;
  const delivery = cart.fulfillment === "delivery";
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (errors) document.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    else if (problem) top.current?.scrollIntoView({ block: "center" });
  }, [errors, problem]);

  return (
    <main>
      <h1>Check your order</h1>
      <p>
        {order.agentName ? <b>{order.agentName}</b> : "Your assistant"} prepared this. The shop gets nothing until you send it.
      </p>
      <div ref={top}>{problem ? <p role="alert" className={`notice ${problem === "expired" ? "bad" : ""}`} style={{ marginTop: 16 }}>{PROBLEM[problem]}</p> : null}</div>

      <div className="slip">
        <Lines lines={cart.lines} currency={cart.currency} />
        <hr />
        <Totals cart={cart} />
        {cart.readyAt ? (
          <>
            <hr />
            <div className="total">
              <b>{delivery ? "At your door" : "Ready"}</b>
              <b className="slip-when">{cart.scheduled ? when(cart.readyAt, now, shop.timezone) : `${dayLabel(cart.readyAt, now, shop.timezone)} around ${clock(cart.readyAt, shop.timezone)}`}</b>
            </div>
          </>
        ) : null}
        {!delivery ? <p>You pick it up at the shop{shop.address ? `, ${shop.address}` : ""}.</p> : null}
        {cart.waitsForOpening ? <p className="muted">{openState(shop, now).open && (shop.pausedUntil ?? 0) > now ? "The shop is busy and starts on it a little later." : "The shop starts on it when it opens again."}</p> : null}
      </div>

      {blocked ? (
        <div className="confirm-end">
          <div role="alert" className="notice bad">
            <b>This cart cannot be sent right now.</b>
            <ul>{cart.problems.map((p, i) => <li key={i}>{p.message}</li>)}</ul>
          </div>
          <p>Go back to your assistant and ask it to prepare the cart again.</p>
          <Form method="post"><input type="hidden" name="nonce" value={page.nonce} /><button className="btn plain" name="intent" value="decline">Close this order</button></Form>
        </div>
      ) : (
        <Form method="post" className="confirm-form" noValidate>
          <input type="hidden" name="nonce" value={page.nonce} />
          <input type="hidden" name="cart" value={page.agreement} />
          <div>
            <h2>Your details</h2>
            <p>
              Only {shop.name} sees them. Your assistant does not. They are deleted {shop.demo ? "within a day" : "after 30 days"}.
            </p>
          </div>
          <div className="pair">
            <Field name="name" label="Your name" autoComplete="name" errors={errors} values={values} />
            <Field name="phone" label="Your phone number" type="tel" inputMode="tel" autoComplete="tel" errors={errors} values={values} />
          </div>
          {delivery ? (
            <Field name="address" label={`Your address in ${cart.area}`} autoComplete="street-address" placeholder="Street, number, floor, apartment" rows={2} errors={errors} values={values}
              hint={`This delivery goes to ${cart.area}. If you are somewhere else, tell your assistant.`} />
          ) : null}
          <Field name="note" label="A note for the shop" placeholder="Only if you want to" errors={errors} values={values} />
          <fieldset>
            <legend className="label">Pay {delivery ? "at your door" : "at the shop"}</legend>
            <div className="payment">
              <label><input type="radio" name="payment" value="cash" defaultChecked={values.payment !== "card"} /><span>Cash</span></label>
              <label><input type="radio" name="payment" value="card" defaultChecked={values.payment === "card"} /><span>Card</span></label>
            </div>
          </fieldset>
          <div className="confirm-end">
            <button className="btn go" name="intent" value="send" disabled={busy}>{busy ? "Sending" : `Send the order, ${money(cart.total, cart.currency)}`}</button>
            <button className="link" name="intent" value="decline" formNoValidate>I do not want this order</button>
          </div>
        </Form>
      )}
      {order.deadline ? <p className="muted confirm-foot">You can use this link until {clock(order.deadline, shop.timezone)}.</p> : null}
    </main>
  );
}

function Field({ name, label, hint, rows, errors, values, ...input }: {
  name: "name" | "phone" | "address" | "note"; label: string; hint?: string; rows?: number;
  errors: CustomerErrors | null; values: Record<string, string>;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  const error = errors?.[name];
  const shared = {
    id: name, name, className: "input", defaultValue: values[name] ?? "",
    "aria-invalid": error ? (true as const) : undefined, "aria-describedby": error || hint ? name + "-hint" : undefined,
  };
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      {rows ? <textarea {...shared} rows={rows} placeholder={input.placeholder} autoComplete={input.autoComplete} /> : <input {...shared} {...input} />}
      {error ? <span className="field-error" id={name + "-hint"}>{error}</span> : hint ? <small id={name + "-hint"}>{hint}</small> : null}
    </div>
  );
}

const SAID: Record<PublicOrder["status"], (o: PublicOrder, s: Shop, now: number) => [tone: "" | "go" | "act", title: string, text: string]> = {
  awaiting_customer: () => ["", "Waiting for you", ""],
  declined: () => ["", "You said no", "Nothing was sent to the shop."],
  expired: () => ["", "This link has run out", "Nothing was sent to the shop. If you still want it, ask your assistant to prepare the cart again."],
  new: (o, s, now) => ["", "The shop has your order", (o.deadline ?? now) > now + 20 * MINUTE ? `${s.name} answers ${dayLabel(o.deadline!, now, s.timezone)} by ${clock(o.deadline!, s.timezone)}.` : `${s.name} answers in a few minutes.`],
  accepted: (o, s, now) => ["go", "The shop said yes", o.promisedAt ? `${o.cart.fulfillment === "delivery" ? "At your door" : "Ready"} ${when(o.promisedAt, now, s.timezone)}.` : ""],
  ready: (o, s) => o.cart.fulfillment === "delivery" ? ["go", "On its way", ""] : ["go", "Ready to pick up", s.address],
  completed: (o) => ["go", o.cart.fulfillment === "delivery" ? "Delivered" : "Picked up", "Enjoy it."],
  rejected: (o) => ["act", "The shop could not take it", o.reason],
  unanswered: () => ["act", "The shop did not answer", "The order was dropped. You owe nothing."],
  cancelled: () => ["", "You cancelled the order", "The shop has been told."],
};

const STEP: Record<PublicOrder["status"], string> = {
  awaiting_customer: "Your assistant prepared the cart", new: "You sent the order", accepted: "The shop said yes", ready: "Ready",
  completed: "Handed over", declined: "You said no", expired: "The link ran out", rejected: "The shop could not take it",
  unanswered: "The shop did not answer", cancelled: "You cancelled",
};

function Track({ shop, order, nonce, now }: { shop: Shop; order: PublicOrder; nonce: string; now: number }) {
  const [tone, title, text] = SAID[order.status](order, shop, now);
  const sent = order.confirmedAt !== null;
  return (
    <main>
      <div className={`state ${tone}`} role="status">
        <h1>{title}</h1>
        {text ? <p>{text}</p> : null}
      </div>
      {order.status === "new" ? (
        <Form method="post" style={{ marginTop: 14 }}>
          <input type="hidden" name="nonce" value={nonce} />
          <button className="link" name="intent" value="cancel">Cancel the order</button>
        </Form>
      ) : null}
      {!isFinal(order.status) ? <p className="muted track-live">This page updates by itself.</p> : null}
      <ol className="trail">
        {order.events.map((e, i) => (
          <li key={i}>
            <time className="num" dateTime={new Date(e.at).toISOString()}>{clock(e.at, shop.timezone)}</time>
            {e.status === "ready" && order.cart.fulfillment === "delivery" ? "On its way" : STEP[e.status]}
          </li>
        ))}
      </ol>
      <div className="slip">
        {/* A number is given when the order is sent. Before that there is nothing to call out. */}
        {order.no ? <><div className="total"><span>Order number</span><span className="slip-no">{order.no}</span></div><hr /></> : null}
        <Lines lines={order.cart.lines} currency={order.cart.currency} />
        <hr />
        <Totals cart={order.cart} />
      </div>
      {sent && shop.phone ? (
        <p>Something to ask? Call {shop.name}: <a className="num phone" href={`tel:${shop.phone.replace(/[^\d+]/g, "")}`}>{shop.phone}</a></p>
      ) : null}
    </main>
  );
}
