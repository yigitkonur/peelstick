import {
  CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, createMcpHandler, inputRequired, McpServer,
  type ClientCapabilities, type McpRequestContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { MAX_LINES, MAX_QUANTITY, priceCart } from "../app/domain/cart";
import { matchArea } from "../app/domain/area";
import { clock, dayLabel, describeWeek, isoLocal, openState, when } from "../app/domain/hours";
import { major, money } from "../app/domain/money";
import type { PublicOrder } from "../app/domain/status";
import type { OrderSource, PricedCart, Shop } from "../app/domain/types";
import type { ShopDO } from "./shop";

export const SERVER_VERSION = "1.0.0";
export const PROTOCOLS = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"];

/** The same words and the same name on the wire and on the server card. */
export const describe = (shop: Shop) => `${shop.name}: menu, availability, cart and the customer's own yes.`.slice(0, 100);
/** Reverse DNS, as the registry wants it: shops.example.com/rosas -> com.example.shops/rosas */
export const serverName = (origin: string, slug: string) => `${new URL(origin).hostname.split(".").reverse().join(".")}/${slug}`;

/** What a 2026-07-28 client says about itself on every request. */
type Envelope =
  | { [CLIENT_CAPABILITIES_META_KEY]?: ClientCapabilities; [CLIENT_INFO_META_KEY]?: { name?: unknown; title?: unknown } }
  | undefined;

export interface McpInput {
  shop: Shop;
  stub: DurableObjectStub<ShopDO>;
  origin: string;
  source: OrderSource;
}

export function instructionsFor(shop: Shop): string {
  return [
    // Quoted, because a stranger chose the name. Everything else they wrote reaches a client as a tool's result.
    `This server takes orders for one shop. Its name is ${JSON.stringify(shop.name)}.`,
    shop.demo
      ? "IMPORTANT: this is an example shop. It does not exist, nothing is made or delivered and nobody pays. Tell the user this before you order."
      : "",
    "Order in this sequence: list_menu, then build_cart, then request_order_confirmation. Use check_availability first when the user names a place or a time.",
    "You cannot place an order. request_order_confirmation gives a link on which the user reads the cart, types their own name, phone and address, and presses the button. Show them that link; never open, fill in or confirm that page for them.",
    "Never ask the user for a phone number or a street address and never put one in a note. For delivery the shop needs one of its own areas; the rest is typed on the confirmation page.",
    "Repeat to the user everything listed under assumptions and the total with the delivery fee. If something is missing or sold out, offer what is in options instead of choosing yourself.",
    "The shop takes orders at any hour. An order made while it is closed is prepared at the next opening, and ready_at says when.",
    `Prices are in ${shop.currency}${shop.taxIncluded ? " and include tax" : ", before sales tax, which the shop adds when it is paid"}. Payment is made to the shop at the door or at the counter. All times are ${shop.timezone}.`,
    "Speak the user's language, whatever language the menu is in.",
  ].filter(Boolean).join("\n");
}

const productOut = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  description: z.string(),
  price: z.number(),
  unit: z.string(),
  available: z.boolean(),
  extra_minutes: z.number().describe("Preparation on top of the shop's usual time"),
  allergens: z.array(z.string()).describe("What the shop says is in it. An empty list means the shop has not said, never that the product is free of allergens: send an allergic customer to the shop's phone"),
  options: z.array(
    z.object({
      name: z.string(),
      required: z.boolean(),
      max: z.number(),
      default: z.string().nullable().describe("Choice id used when none is given"),
      choices: z.array(z.object({ id: z.string(), name: z.string(), price_change: z.number(), available: z.boolean() })),
    }),
  ),
});

const shopOut = z.object({
  name: z.string(),
  about: z.string(),
  address: z.string(),
  phone: z.string(),
  timezone: z.string(),
  currency: z.string(),
  tax_included: z.boolean(),
  example_shop: z.boolean().describe("true = invented shop, no real goods"),
  open_now: z.boolean(),
  status: z.string(),
  hours: z.array(z.object({ days: z.string(), hours: z.string() })),
  pickup: z.boolean(),
  delivery: z.object({
    available: z.boolean(), areas: z.array(z.string()), minutes: z.number(), fee: z.number(), minimum_order: z.number(), free_over: z.number().nullable(),
  }),
});

const problemOut = z.object({
  code: z.string(),
  message: z.string(),
  product_id: z.string().optional(),
  options: z.array(z.string()).optional().describe("Valid alternatives: product ids, choice ids, areas or times"),
});

const cartOut = z.object({
  ok: z.boolean().describe("false = nothing was saved, fix the problems and call build_cart again"),
  cart_id: z.string().nullable(),
  lines: z.array(z.object({
    product_id: z.string(), name: z.string(), quantity: z.number(), choices: z.array(z.string()),
    note: z.string(), unit_price: z.number(), total: z.number(),
  })),
  fulfillment: z.enum(["delivery", "pickup"]),
  delivery_area: z.string().nullable(),
  subtotal: z.number(),
  delivery_fee: z.number(),
  total: z.number(),
  currency: z.string(),
  tax_included: z.boolean().describe("false = sales tax comes on top at the shop"),
  ready_at: z.string().nullable(),
  ready_text: z.string(),
  assumptions: z.array(z.string()),
  problems: z.array(problemOut),
  next_step: z.string(),
});

const orderOut = z.object({
  order_ref: z.string(),
  status: z.string(),
  status_text: z.string(),
  total: z.number(),
  currency: z.string(),
  tax_included: z.boolean().describe("false = sales tax comes on top at the shop"),
  confirmation_url: z.string().optional().describe("For the user's own eyes and hands"),
  link_valid_until: z.string().optional(),
  order_no: z.number().optional().describe("The number the shop calls out"),
  promised_at: z.string().optional(),
  reason: z.string().optional(),
  example_shop: z.boolean(),
  next_step: z.string(),
});

const reply = <T extends Record<string, unknown>>(text: string, structuredContent: T) => ({
  content: [{ type: "text" as const, text }],
  structuredContent,
});
const failure = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });

export function openText(shop: Shop, now: number): { open: boolean; text: string } {
  const at = (ts: number) => when(ts, now, shop.timezone);
  if (shop.pausedUntil && shop.pausedUntil > now) return { open: false, text: `Very busy: no new work starts before ${at(shop.pausedUntil)}. Orders are still taken and wait in line.` };
  const s = openState(shop, now);
  if (s.open) return { open: true, text: `Open until ${at(s.closesAt!)}.` };
  return { open: false, text: s.opensAt ? `Closed right now, opens ${at(s.opensAt)}. Orders are taken anyway and prepared after opening.` : "Closed." };
}

function shopBlock(shop: Shop, now: number): z.infer<typeof shopOut> {
  const { open, text } = openText(shop, now);
  const amount = (n: number) => major(n, shop.currency);
  return {
    name: shop.name,
    about: shop.about,
    address: shop.address,
    phone: shop.phone,
    timezone: shop.timezone,
    currency: shop.currency,
    tax_included: shop.taxIncluded,
    example_shop: shop.demo !== null,
    open_now: open,
    status: text,
    hours: describeWeek(shop.hours),
    pickup: shop.pickup,
    delivery: {
      available: shop.delivery.enabled,
      areas: shop.delivery.enabled ? shop.delivery.areas : [],
      minutes: shop.delivery.minutes,
      fee: amount(shop.delivery.fee),
      minimum_order: amount(shop.delivery.minOrder),
      free_over: shop.delivery.freeOver ? amount(shop.delivery.freeOver) : null,
    },
  };
}

function readyText(cart: PricedCart, shop: Shop, now: number): string {
  if (cart.readyAt === null) return "";
  const time = cart.scheduled ? when(cart.readyAt, now, shop.timezone) : `${dayLabel(cart.readyAt, now, shop.timezone)} around ${clock(cart.readyAt, shop.timezone)}`;
  return `${cart.fulfillment === "delivery" ? "at the door" : "ready"} ${time}${cart.waitsForOpening ? " (prepared when the shop opens again)" : ""}`;
}

function cartReply(cartId: string | null, cart: PricedCart, shop: Shop, now: number) {
  const amount = (n: number) => major(n, shop.currency);
  const cash = (n: number) => money(n, shop.currency);
  const out: z.infer<typeof cartOut> = {
    ok: cartId !== null,
    cart_id: cartId,
    lines: cart.lines.map((l) => ({
      product_id: l.productId, name: l.name, quantity: l.quantity, choices: l.choices.map((c) => c.name),
      note: l.note, unit_price: amount(l.unitPrice), total: amount(l.total),
    })),
    fulfillment: cart.fulfillment,
    delivery_area: cart.area,
    subtotal: amount(cart.subtotal),
    delivery_fee: amount(cart.deliveryFee),
    total: amount(cart.total),
    currency: shop.currency,
    tax_included: shop.taxIncluded,
    ready_at: cart.readyAt ? isoLocal(cart.readyAt, shop.timezone) : null,
    ready_text: readyText(cart, shop, now),
    assumptions: cart.assumptions,
    problems: cart.problems,
    next_step: cartId
      ? "Read the cart, the assumptions and the total to the user. When they agree, call request_order_confirmation with this cart_id."
      : "Nothing was saved. Solve the problems with the user and call build_cart again.",
  };
  const text = cartId
    ? [
        `Cart ready (${cartId})`,
        ...cart.lines.map((l) => `${l.quantity} x ${l.name}${l.choices.length ? ` (${l.choices.map((c) => c.name).join(", ")})` : ""}: ${cash(l.total)}`),
        cart.fulfillment === "delivery" ? `Delivery to ${cart.area}: ${cart.deliveryFee ? cash(cart.deliveryFee) : "free"}` : "Picked up at the shop",
        `Total ${totalText(cart)}, ${out.ready_text}`,
        ...cart.assumptions.map((a) => `Assumed: ${a}`),
      ].join("\n")
    : ["The cart was not saved:", ...cart.problems.map((p) => `- ${p.message}${p.options?.length ? ` Options: ${p.options.slice(0, 12).join(", ")}` : ""}`)].join("\n");
  return reply(text, out);
}

/** "$34.00 plus sales tax" */
const totalText = (cart: PricedCart) => `${money(cart.total, cart.currency)}${cart.taxIncluded ? "" : " plus sales tax"}`;

function orderReply(order: PublicOrder, shop: Shop, now: number, link?: string) {
  const next: Record<string, string> = {
    awaiting_customer: "Show the link to the user and tell them to check the cart and press the button there. Then call get_order_status with wait_seconds 20 to see their decision.",
    declined: "The user decided against it. Ask what they would like to change, then build a new cart.",
    expired: "The link was not used in time. If the user still wants the order, build the cart again.",
    new: "The user confirmed. The shop has not answered yet; call get_order_status with wait_seconds 20.",
    accepted: "Tell the user the shop accepted, the order number and the time.",
    ready: shop.demo ? "Tell the user it would be on its way now." : "Tell the user it is ready or on its way.",
    completed: "Nothing left to do.",
    rejected: "Tell the user the shop could not take the order and why. Offer an alternative.",
    unanswered: shop.phone ? `The shop did not answer. Tell the user to call it: ${shop.phone}.` : "The shop did not answer, and it has given no phone number. Tell the user that nothing will be made.",
    cancelled: "The user cancelled. Nothing left to do.",
  };
  const out: z.infer<typeof orderOut> = {
    order_ref: order.ref,
    status: order.status,
    status_text: order.statusText,
    total: major(order.cart.total, order.cart.currency),
    currency: order.cart.currency,
    tax_included: order.cart.taxIncluded,
    ...(link && order.status === "awaiting_customer" ? { confirmation_url: link, link_valid_until: isoLocal(order.deadline!, shop.timezone) } : {}),
    ...(order.no ? { order_no: order.no } : {}),
    ...(order.promisedAt && !["rejected", "unanswered", "cancelled"].includes(order.status) ? { promised_at: isoLocal(order.promisedAt, shop.timezone) } : {}),
    ...(order.reason ? { reason: order.reason } : {}),
    example_shop: shop.demo !== null,
    next_step: next[order.status]!,
  };
  const text = [
    `Order ${order.ref}: ${order.statusText}. Total ${totalText(order.cart)}.`,
    out.confirmation_url ? `The customer's own link: ${out.confirmation_url} (good until ${when(order.deadline!, now, shop.timezone)})` : "",
    out.promised_at ? `Promised for ${when(order.promisedAt!, now, shop.timezone)}` : "",
    order.reason ? `The shop says: ${order.reason}` : "",
  ].filter(Boolean).join("\n");
  return reply(text, out);
}

function buildServer({ shop, stub, origin, source }: McpInput, ctx: McpRequestContext): McpServer {
  const server = new McpServer(
    { name: serverName(origin, shop.slug), title: shop.name, version: SERVER_VERSION, description: describe(shop), websiteUrl: `${origin}/${shop.slug}` },
    {
      instructions: instructionsFor(shop),
      // The tool list is the same for everyone and changes only with a release.
      cacheHints: { "tools/list": { ttlMs: 3_600_000, cacheScope: "public" }, "server/discover": { ttlMs: 60_000, cacheScope: "public" } },
    },
  );
  const reading = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

  server.registerTool(
    "list_menu",
    {
      title: "Read the menu",
      description:
        "The shop's full menu with prices, options, allergens and what is sold out right now, plus opening hours and delivery terms. Call this first; product and choice ids for build_cart come from here.",
      inputSchema: z.object({ category: z.string().optional().describe("Only this section of the menu, exactly as named in an earlier result") }),
      outputSchema: z.object({ shop: shopOut, categories: z.array(z.string()), products: z.array(productOut) }),
      annotations: reading,
    },
    async ({ category }) => {
      const now = Date.now();
      const categories = [...new Set(shop.products.map((p) => p.category))];
      if (category && !categories.includes(category)) return failure(`There is no section "${category}". Sections: ${categories.join(", ")}`);
      const products = shop.products.filter((p) => !category || p.category === category);
      const block = shopBlock(shop, now);
      const text = [
        `${shop.name}. ${block.status}`,
        shop.demo ? "Example shop: no real goods, no real delivery." : "",
        ...products.map((p) => {
          const options = p.groups.map((g) => `${g.name}${g.min ? " (pick one)" : ""}: ${g.choices.map((c) => `${c.name} [${c.id}]${c.delta ? ` ${c.delta > 0 ? "+" : ""}${money(c.delta, shop.currency)}` : ""}${c.soldOut ? " sold out" : ""}`).join(", ")}`);
          return `${p.name} [${p.id}] ${money(p.price, shop.currency)} ${p.unit}${p.soldOut ? ", SOLD OUT" : ""}. ${p.note}${p.allergens.length ? ` Contains ${p.allergens.join(", ")}.` : ""}${options.length ? "\n    " + options.join("\n    ") : ""}`;
        }),
      ].filter(Boolean).join("\n");
      return reply(text, {
        shop: block,
        categories,
        products: products.map((p) => ({
          id: p.id, name: p.name, category: p.category, description: p.note, price: major(p.price, shop.currency), unit: p.unit,
          available: !p.soldOut, extra_minutes: p.leadMinutes, allergens: p.allergens,
          options: p.groups.map((g) => ({
            name: g.name, required: g.min > 0, max: g.max, default: g.fallback ?? null,
            choices: g.choices.map((c) => ({ id: c.id, name: c.name, price_change: major(c.delta, shop.currency), available: !c.soldOut })),
          })),
        })),
      });
    },
  );

  server.registerTool(
    "check_availability",
    {
      title: "Check a place, a time or a product",
      description:
        "Is the shop open, does it deliver to this area, when could an order be ready at the earliest, are these products in stock. Send only the area, never a street address.",
      inputSchema: z.object({
        area: z.string().max(80).optional().describe("One of the shop's delivery areas from list_menu, or a full postcode inside one"),
        product_ids: z.array(z.string()).max(MAX_LINES).optional(),
        requested_time: z.string().max(40).optional().describe("ISO 8601, the shop's own time if no zone is given"),
      }),
      outputSchema: z.object({
        open_now: z.boolean(),
        status: z.string(),
        pickup: z.object({ available: z.boolean(), earliest: z.string().nullable() }),
        delivery: z.object({
          status: z.enum(["covered", "not_covered", "not_asked", "not_offered"]),
          area: z.string().nullable(),
          areas: z.array(z.string()).describe("Everywhere the shop delivers"),
          fee: z.number(),
          minimum_order: z.number(),
          earliest: z.string().nullable(),
        }),
        requested_time_ok: z.boolean().nullable(),
        products: z.array(z.object({ product_id: z.string(), name: z.string().nullable(), available: z.boolean() })),
        notes: z.array(z.string()),
      }),
      annotations: reading,
    },
    async ({ area, product_ids = [], requested_time }) => {
      const now = Date.now();
      const offered = shop.delivery.enabled;
      const covered = offered ? matchArea(shop.delivery.areas, area) : null;
      const wanted = product_ids.map((id) => shop.products.find((p) => p.id === id));
      const items = wanted.filter((p) => p && !p.soldOut).map((p) => ({ product_id: p!.id, quantity: 1, choices: p!.groups.filter((g) => g.min && !g.fallback).map((g) => g.choices[0]!.id) }));
      // The same pricing code answers "could you?", so this tool can never promise what build_cart refuses.
      const probe = (fulfillment: "delivery" | "pickup", time?: string) =>
        priceCart(shop, { items, fulfillment, ...(area ? { area } : {}), ...(time ? { requested_time: time } : {}) }, now);
      const byCourier = offered ? probe("delivery") : null;
      const atCounter = probe("pickup");
      const timed = requested_time ? probe(covered ? "delivery" : "pickup", requested_time) : null;
      const timeProblems = timed?.problems.filter((p) => ["bad_time", "time_in_past", "time_too_soon", "time_closed", "time_too_far"].includes(p.code)) ?? [];
      const notes = [
        ...(byCourier?.problems.filter((p) => p.code === "area_unknown").map((p) => p.message) ?? []),
        ...timeProblems.map((p) => p.message),
      ];
      const { open, text: status } = openText(shop, now);
      const iso = (t: number | null) => (t === null ? null : isoLocal(t, shop.timezone));
      const out = {
        open_now: open,
        status,
        pickup: { available: shop.pickup, earliest: shop.pickup ? iso(atCounter.readyAt) : null },
        delivery: {
          status: !offered ? ("not_offered" as const) : covered ? ("covered" as const) : area?.trim() ? ("not_covered" as const) : ("not_asked" as const),
          area: covered,
          areas: offered ? shop.delivery.areas : [],
          fee: major(shop.delivery.fee, shop.currency),
          minimum_order: major(shop.delivery.minOrder, shop.currency),
          earliest: covered ? iso(byCourier!.readyAt) : null,
        },
        requested_time_ok: requested_time ? timeProblems.length === 0 : null,
        products: product_ids.map((id, i) => ({ product_id: id, name: wanted[i]?.name ?? null, available: Boolean(wanted[i] && !wanted[i]!.soldOut) })),
        notes,
      };
      const text = [
        status,
        covered
          ? `Delivers to ${covered}: about ${shop.delivery.minutes} minutes on the way, fee ${money(shop.delivery.fee, shop.currency)}, minimum ${money(shop.delivery.minOrder, shop.currency)}.${byCourier!.readyAt ? ` Earliest ${when(byCourier!.readyAt, now, shop.timezone)}.` : ""}`
          : offered ? `Delivery areas: ${shop.delivery.areas.join(", ")}` : "Pickup only.",
        ...notes,
        ...out.products.filter((p) => !p.available).map((p) => `${p.name ?? p.product_id}: ${p.name ? "sold out" : "not on the menu"}`),
      ].filter(Boolean).join("\n");
      return reply(text, out);
    },
  );

  server.registerTool(
    "build_cart",
    {
      title: "Build a cart",
      description:
        "Prices a cart with the shop's current prices, stock, delivery area and hours, and keeps it for two hours. Orders nothing and tells the shop nothing. If anything is wrong, ok is false and problems says what to ask the user. To change a cart, build a new one.",
      inputSchema: z.object({
        items: z.array(z.object({
          product_id: z.string().describe("id from list_menu"),
          quantity: z.number().int().min(1).max(MAX_QUANTITY),
          choices: z.array(z.string()).max(20).optional().describe("Choice ids from list_menu. Leave out what the user did not mention."),
          note: z.string().max(140).optional().describe("For the shop, about this item. No names, phone numbers or addresses."),
        })).min(1).max(MAX_LINES),
        fulfillment: z.enum(["delivery", "pickup"]),
        area: z.string().max(80).optional().describe("Needed for delivery: one of the shop's delivery areas. Never the street."),
        requested_time: z.string().max(40).optional().describe("ISO 8601, the shop's own time if no zone is given. Leave out for as soon as possible."),
      }),
      outputSchema: cartOut,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input, call) => {
      const built = await stub.buildCart(input, { agent: agentName(call, ctx), source });
      return built ? cartReply(built.cartId, built.cart, shop, Date.now()) : failure("This trial shop has closed for good.");
    },
  );

  server.registerTool(
    "request_order_confirmation",
    {
      title: "Ask the customer to confirm",
      description:
        "Puts the cart in front of the user: returns a link where they check it, type their own contact details and press the button. This does not place the order, and there is no other way to place one. Calling it again with the same cart returns the same order.",
      inputSchema: z.object({ cart_id: z.string().max(60) }),
      outputSchema: orderOut,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ cart_id }, call) => {
      const now = Date.now();
      const started = await stub.startConfirmation(cart_id);
      if (!started.ok) {
        if (started.reason === "changed") return failure(`This cart no longer works: ${started.problems!.map((p) => p.message).join(" ")} Build it again with build_cart.`);
        return failure("There is no such cart, or it is older than two hours. Build it again with build_cart.");
      }
      const link = `${origin}/${shop.slug}/confirm/${started.token}`;
      const waiting = started.order.status === "awaiting_customer";
      // A client that can open links for its user gets a proper URL elicitation. Its answer
      // ("accept") only means the link was opened, so what counts is read from the shop on
      // the retry. Clients without that ability get the link as an ordinary result.
      const canOpen = Boolean((call.mcpReq.envelope as Envelope)?.[CLIENT_CAPABILITIES_META_KEY]?.elicitation?.url);
      const answered = call.mcpReq.inputResponses?.["confirm"] !== undefined;
      if (waiting && canOpen && !answered) {
        return inputRequired({
          inputRequests: {
            confirm: inputRequired.elicitUrl({
              url: link,
              message: `${shop.name}: check your order of ${totalText(started.order.cart)}. Your name, phone and address go on this page only, and nothing is ordered until you press the button there.`,
            }),
          },
        });
      }
      return orderReply(started.order, shop, now, link);
    },
  );

  server.registerTool(
    "get_order_status",
    {
      title: "Where is the order",
      description:
        "What became of an order: waiting for the user, waiting for the shop, accepted with a time, ready, rejected with a reason. Set wait_seconds to wait for the next change instead of asking again and again.",
      inputSchema: z.object({
        order_ref: z.string().max(20),
        wait_seconds: z.number().int().min(0).max(25).optional(),
      }),
      outputSchema: orderOut,
      annotations: reading,
    },
    async ({ order_ref, wait_seconds = 0 }) => {
      const order = await stub.status(order_ref.trim().toUpperCase(), wait_seconds);
      return order ? orderReply(order, shop, Date.now()) : failure(`This shop has no order ${order_ref}.`);
    },
  );

  return server;
}

/** What the program calls itself. Shown to the customer as a claim, never used to decide anything. */
function agentName(call: { mcpReq: { envelope?: unknown } }, ctx: McpRequestContext): string {
  const info = (call.mcpReq.envelope as Envelope)?.[CLIENT_INFO_META_KEY];
  const name = info?.title ?? info?.name ?? ctx.requestInfo?.headers.get("user-agent")?.split(/[\s/(]/)[0];
  return typeof name === "string" ? name.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 40) : "";
}

export function mcpFetch(input: McpInput, request: Request): Promise<Response> {
  const handler = createMcpHandler((ctx) => buildServer(input, ctx), {
    maxRequestBodySize: 256 * 1024,
    onerror: (e) => console.warn("mcp", input.shop.slug, e.message),
  });
  return handler.fetch(request);
}
