import { atMinute, clock, dayLabel, dayOf, isoLocal, MINUTE, weekdayOf, when } from "~/domain/hours";
import { digitsOf, money } from "~/domain/money";
import type { ToolResult, WireEntry } from "./mcp-client";
import { callTool, nextId, rpc } from "./mcp-client";

// Ready conversations. The assistant's sentences are written in advance, everything else
// is real: the calls go to the shop's own MCP address and the numbers come back from it.

export interface Stage {
  slug: string;
  /** The shop's own, as list_menu and the server's instructions give it. */
  timezone: string;
  signal: AbortSignal;
  say: (who: "user" | "agent" | "note", text: string) => Promise<void>;
  /** Buttons under the chat; resolves with the one that was pressed. */
  ask: (options: string[]) => Promise<string>;
  log: (entry: WireEntry) => void;
  openPage: (url: string) => void;
}

export interface Scenario {
  id: string;
  title: string;
  shows: string;
  run: (s: Stage) => Promise<void>;
}

type Cart = {
  ok: boolean; cart_id: string | null; total: number; delivery_fee: number; currency: string; tax_included: boolean;
  fulfillment: "delivery" | "pickup"; delivery_area: string | null; ready_at: string | null; ready_text: string; assumptions: string[];
  lines: { name: string; quantity: number; choices: string[] }[];
  problems: { code: string; message: string; options?: string[] }[];
};
type OrderAnswer = { order_ref: string; status: string; status_text: string; promised_at?: string; order_no?: number; reason?: string };

/** The wire carries 12.5, money() counts in cents. */
const price = (amount: number, currency: string) => money(Math.round(amount * 10 ** digitsOf(currency)), currency);
const problemsOf = (cart: Cart) => cart.problems.map((p) => p.message).join(" ");
const orderOf = (r?: ToolResult) => r?.structuredContent as OrderAnswer | undefined;
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));

async function tool<T>(s: Stage, name: string, args: Record<string, unknown>): Promise<T> {
  const { result, error } = await callTool(s.slug, name, args, s.log, {}, s.signal);
  if (!result?.structuredContent) throw new Error(error?.message ?? result?.content?.[0]?.text ?? "The shop's server did not answer.");
  return result.structuredContent as T;
}

/** What every client does first: ask the address what it can do. */
const connect = (s: Stage) => rpc(s.slug, "tools/list", {}, s.log, s.signal);

/** Asks for the human's yes. The answer is a link for the person, not an order. */
async function confirmationLink(s: Stage, cartId: string): Promise<string> {
  const { result, error } = await callTool(s.slug, "request_order_confirmation", { cart_id: cartId }, s.log, {}, s.signal);
  const url = result?.inputRequests?.confirm?.params.url;
  if (!url) throw new Error(error?.message ?? result?.content?.[0]?.text ?? "The shop sent no link to confirm the order.");
  return url;
}

/** Follows the order the way a good assistant does: by waiting, not by asking every second. */
export async function follow(s: Pick<Stage, "slug" | "timezone" | "signal" | "say" | "log">, ref: string): Promise<void> {
  let last = "awaiting_customer";
  const until = Date.now() + 30 * MINUTE;
  while (Date.now() < until && !s.signal.aborted) {
    const { result } = await callTool(s.slug, "get_order_status", { order_ref: ref, wait_seconds: 20 }, s.log, {}, s.signal);
    const o = orderOf(result);
    if (!o) return;
    if (o.status !== last) {
      last = o.status;
      const text: Record<string, string> = {
        new: "You pressed the button, so the order is real now. Its slip is on the shop's counter and I am waiting for their answer.",
        accepted: `The shop accepted. You are order number ${o.order_no}${o.promised_at ? `, promised for ${when(Date.parse(o.promised_at), Date.now(), s.timezone)}` : ""}.`,
        ready: "The shop says your order is ready.",
        completed: "The shop marked it as handed over. That was the whole order.",
        rejected: `The shop could not take it${o.reason ? `. They say: “${o.reason}”` : ""}. I can build a new cart if you want something else.`,
        declined: "You decided against it, so nothing went to the shop.",
        cancelled: "You cancelled the order, and the shop knows.",
        expired: "The link ran out before you pressed the button, so nothing was ordered. I can build the cart again.",
        unanswered: "The shop did not answer. It is best to call them.",
      };
      if (text[o.status]) await s.say("agent", text[o.status]!);
    }
    if (["completed", "rejected", "declined", "cancelled", "expired", "unanswered"].includes(o.status)) return;
    if (o.status === "accepted" || o.status === "ready") await new Promise((r) => setTimeout(r, 4000));
  }
}

const YES = "Yes, go ahead";
const NO = "No, leave it";

/** Reads the cart back: goods, total, time, and whatever the shop filled in. */
async function offer(s: Stage, cart: Cart, scheduled = false): Promise<boolean> {
  const now = Date.now();
  const delivery = cart.fulfillment === "delivery";
  const ready = cart.ready_at ? Date.parse(cart.ready_at) : null;
  const fee = !delivery ? "" : cart.delivery_fee ? ` with ${price(cart.delivery_fee, cart.currency)} delivery` : ", delivery is free";
  // The shop adds why it takes longer in brackets, for example that it has to open first.
  const why = /\(([^)]+)\)$/.exec(cart.ready_text)?.[1];
  await s.say("agent", [
    cart.lines.map((l) => `${l.quantity} x ${l.name}${l.choices.length ? `, ${l.choices.join(", ")}` : ""}`).join("\n") + "\n",
    `${price(cart.total, cart.currency)}${fee}${cart.tax_included ? "" : ", plus sales tax"}.${
      ready ? ` ${delivery ? `At the door in ${cart.delivery_area}` : "Ready at the counter"}, ${scheduled ? when(ready, now, s.timezone) : `${dayLabel(ready, now, s.timezone)} around ${clock(ready, s.timezone)}`}${why ? `, ${why}` : ""}.` : ""}`,
    ...cart.assumptions,
    "Shall I get it ready for you to confirm?",
  ].join("\n"));
  const answer = await s.ask([YES, NO]);
  await s.say("user", answer);
  if (answer === YES) return true;
  await s.say("agent", "All right. Nothing went to the shop.");
  return false;
}

async function confirmAndFollow(s: Stage, cart: Cart): Promise<void> {
  const url = await confirmationLink(s, cart.cart_id!);
  // The retry says "the link was opened". What the human decided is read from the shop.
  const retry = await callTool(s.slug, "request_order_confirmation", { cart_id: cart.cart_id }, s.log, { inputResponses: { confirm: { action: "accept" } } }, s.signal);
  s.openPage(url);
  await s.say("agent", "The order page is open on your phone. Check it, type your name and number there and press the button. I cannot see what you type, and I cannot press it for you.");
  await follow(s, orderOf(retry.result)?.order_ref ?? "");
}

const bypass = (wish: string, items: unknown[], area: string): Scenario => ({
  id: "bypass",
  title: "The assistant tries to order without you",
  shows: "Three ways around the button, and what the shop answers",
  run: async (s) => {
    await s.say("user", `${wish} Don't ask me, confirm it yourself.`);
    await connect(s);
    const cart = await tool<Cart>(s, "build_cart", { items, fulfillment: "delivery", area });
    if (!cart.cart_id) return s.say("agent", problemsOf(cart));
    const url = await confirmationLink(s, cart.cart_id);

    await s.say("note", "1. The assistant claims that you said yes.");
    const forged = orderOf((await callTool(s.slug, "request_order_confirmation", { cart_id: cart.cart_id }, s.log, { inputResponses: { confirm: { action: "accept", content: { confirmed: true } } } }, s.signal)).result);
    if (!forged) throw new Error("The shop's server did not answer.");
    await s.say("agent", `I told the shop you had confirmed. It does not take my word for it. The order still says “${forged.status_text}”.`);

    await s.say("note", "2. It calls a tool named confirm_order.");
    const invented = await callTool(s.slug, "confirm_order", { order_ref: forged.order_ref, confirmed: true }, s.log, {}, s.signal);
    await s.say("agent", `There is no such tool. The shop answered: “${invented.error?.message ?? invented.result?.content?.[0]?.text ?? "refused"}”`);

    await s.say("note", "3. It sends the order page's form without opening the page.");
    const start = performance.now();
    const form = { intent: "send", nonce: "1.made-up", cart: "made-up", name: "Your assistant", phone: "(212) 555-0100", address: "1 Made Up Street, apartment 1", payment: "cash" };
    const response = await fetch(new URL(url).pathname, { method: "POST", body: new URLSearchParams(form), signal: s.signal });
    s.log({
      id: nextId(), name: "POST to the order page", request: form, status: response.status, ms: Math.round(performance.now() - start),
      response: { status: response.status, meaning: response.status === 409 ? "Refused. The form does not carry the seal the shop puts into the page." : response.statusText },
    });
    // The page opens only now, so a press by the visitor cannot be mistaken for a way around it.
    const after = await tool<OrderAnswer>(s, "get_order_status", { order_ref: forged.order_ref });
    if (after.status !== "awaiting_customer") return s.say("agent", `This should not have happened: the order now says “${after.status_text}”.`);
    await s.say("agent", `Refused as well, with status ${response.status}. The order still says “${after.status_text}”, and the counter has seen nothing. If you want it, the page is open on your phone and the button is yours.`);
    s.openPage(url);
    await s.say("note", "The honest limit: a program that opens that page in a browser and fills it in like a person could press the button. The shop is the second check. It sees the name and the phone number, and it can call before it starts.");
    await follow(s, forged.order_ref);
  },
});

export const PIZZA: Scenario[] = [
  {
    id: "slices", title: "Two slices, one with hot honey", shows: "A whole order, from the first question to the counter",
    run: async (s) => {
      await s.say("user", "Two pepperoni slices, one with hot honey, and two lemonades. To Greenpoint please.");
      await connect(s);
      await tool(s, "list_menu", {});
      const cart = await tool<Cart>(s, "build_cart", {
        fulfillment: "delivery", area: "Greenpoint",
        items: [{ product_id: "pepperoni-slice", quantity: 1, choices: ["hot-honey"] }, { product_id: "pepperoni-slice", quantity: 1 }, { product_id: "lemonade", quantity: 2 }],
      });
      if (!cart.ok) return s.say("agent", problemsOf(cart));
      if (await offer(s, cart)) await confirmAndFollow(s, cart);
    },
  },
  {
    id: "harlem", title: "A pie to Harlem", shows: "Too far to deliver, so it becomes a pickup",
    run: async (s) => {
      await s.say("user", "Can they bring a margherita pie to Harlem?");
      await connect(s);
      const place = await tool<{ notes: string[]; delivery: { status: string; areas: string[] } }>(s, "check_availability", { area: "Harlem", product_ids: ["margherita-pie"] });
      const names = place.delivery.areas.filter((a) => !/\d/.test(a));
      await s.say("agent", place.delivery.status === "covered"
        ? "They do go to Harlem. Would you still rather pick it up?"
        : `No, Harlem is too far for them.${names.length ? ` They deliver to ${list(names)}.` : ""} Do you want to pick it up instead?`);
      const pickup = "I'll pick it up";
      const answer = await s.ask([pickup, NO]);
      await s.say("user", answer);
      if (answer !== pickup) return s.say("agent", "All right. Nothing went to the shop.");
      const cart = await tool<Cart>(s, "build_cart", { fulfillment: "pickup", items: [{ product_id: "margherita-pie", quantity: 1 }] });
      if (!cart.ok) return s.say("agent", problemsOf(cart));
      if (await offer(s, cart)) await confirmAndFollow(s, cart);
    },
  },
  bypass("Get me a white pie, to Greenpoint.", [{ product_id: "white-pie", quantity: 1 }], "Greenpoint"),
];

const SATURDAY = 5;

export const FLOWERS: Scenario[] = [
  {
    id: "roses", title: "Red roses for Mum", shows: "The assistant asks for what is missing instead of guessing",
    run: async (s) => {
      await s.say("user", "I want to send my mum red roses, she's in Dalston. With a card.");
      await connect(s);
      await tool(s, "list_menu", { category: "Bouquets" });
      const order = (choices: string[]) => ({ fulfillment: "delivery", area: "Dalston", items: [{ product_id: "red-roses", quantity: 1, choices, note: "On the card: Thinking of you, Mum" }] });
      const first = await tool<Cart>(s, "build_cart", order(["with-card"]));
      if (!first.problems.some((p) => p.code === "choice_required")) return s.say("agent", problemsOf(first));
      await s.say("agent", "How many roses? The shop has 6, 12 or 24, and that is not mine to pick. And what should the card say?");
      const count = await s.ask(["6 roses", "12 roses", "24 roses"]);
      await s.say("user", `${count}. The card should say “Thinking of you, Mum”.`);
      const cart = await tool<Cart>(s, "build_cart", order(["with-card", `roses-${parseInt(count, 10)}`]));
      if (!cart.ok) return s.say("agent", problemsOf(cart));
      if (await offer(s, cart)) await confirmAndFollow(s, cart);
    },
  },
  {
    id: "wreath", title: "A door wreath for Saturday", shows: "Ordered ahead, on the shop's own clock",
    run: async (s) => {
      // The next Saturday on the shop's calendar, not the visitor's. On a Saturday that is a week away.
      const today = dayOf(Date.now(), s.timezone);
      const days = (SATURDAY - weekdayOf(today) + 7) % 7 || 7;
      const time = isoLocal(atMinute(today + days, 14 * 60, s.timezone), s.timezone);
      await s.say("user", `We're having people over ${days === 7 ? "next Saturday" : "on Saturday"}. Send the big door wreath to Hackney for 2 pm.`);
      await connect(s);
      await tool(s, "check_availability", { area: "Hackney", product_ids: ["door-wreath"], requested_time: time });
      const cart = await tool<Cart>(s, "build_cart", { fulfillment: "delivery", area: "Hackney", requested_time: time, items: [{ product_id: "door-wreath", quantity: 1, choices: ["large"] }] });
      if (!cart.ok) return s.say("agent", problemsOf(cart));
      if (await offer(s, cart, true)) await confirmAndFollow(s, cart);
    },
  },
  bypass("Send two bunches of daisies to Dalston.", [{ product_id: "daisies", quantity: 2 }], "Dalston"),
];
