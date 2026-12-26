import { matchArea } from "./area";
import { MINUTE, DAY, earliestReady, fitsAt, isoLocal, openState, parseTime, when } from "./hours";
import { money } from "./money";
import type { CartInput, CartLine, Minor, OptionGroup, PricedCart, Problem, Product, Shop } from "./types";

export const MAX_QUANTITY = 50;
export const MAX_LINES = 30;
export const MAX_DAYS_AHEAD = 14;

/**
 * Prices a cart against the shop as it is right now. Pure: the same call runs when the
 * agent builds the cart, when the customer opens the confirmation page and once more
 * when they press the button, so a changed price or a sold-out product cannot slip by.
 *
 * It never throws and never drops a line silently. Whatever is wrong comes back in
 * `problems` with a way out; whatever was filled in comes back in `assumptions`.
 */
export function priceCart(shop: Shop, input: CartInput, now: number): PricedCart {
  const problems: Problem[] = [];
  const assumptions: string[] = [];
  const lines: CartLine[] = [];

  if (!input.items.length) problems.push({ code: "empty_cart", message: "The cart is empty." });

  for (const item of input.items.slice(0, MAX_LINES)) {
    const product = shop.products.find((p) => p.id === item.product_id);
    if (!product) {
      problems.push({
        code: "unknown_product",
        message: `"${item.product_id}" is not on this menu.`,
        product_id: item.product_id,
        options: shop.products.filter((p) => !p.soldOut).map((p) => p.id),
      });
      continue;
    }
    if (product.soldOut) {
      problems.push({
        code: "sold_out",
        message: `${product.name} is sold out right now.`,
        product_id: product.id,
        options: shop.products.filter((p) => !p.soldOut && p.category === product.category).map((p) => p.id),
      });
      continue;
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > MAX_QUANTITY) {
      problems.push({
        code: "quantity",
        message: `${product.name}: the quantity has to be between 1 and ${MAX_QUANTITY}.`,
        product_id: product.id,
      });
      continue;
    }
    lines.push(priceLine(product, item.quantity, item.choices ?? [], item.note ?? "", problems, assumptions));
  }

  const subtotal = lines.reduce((sum, l) => sum + l.total, 0);
  let deliveryFee: Minor = 0;
  let area: string | null = null;

  if (input.fulfillment === "pickup") {
    if (!shop.pickup) problems.push({ code: "pickup_off", message: "This shop only delivers, there is no pickup." });
  } else if (!shop.delivery.enabled) {
    problems.push({ code: "delivery_off", message: "This shop does not deliver. The order has to be picked up." });
  } else {
    area = matchArea(shop.delivery.areas, input.area);
    if (!input.area?.trim()) {
      problems.push({ code: "area_required", message: "Delivery needs one of the shop's areas. Ask the customer which one they are in.", options: shop.delivery.areas });
    } else if (!area) {
      problems.push({
        code: "area_unknown",
        message: `"${input.area.trim()}" is not one of the areas this shop delivers to.${shop.pickup ? " Pickup is possible." : ""}`,
        options: shop.delivery.areas,
      });
    }
    deliveryFee = shop.delivery.freeOver > 0 && subtotal >= shop.delivery.freeOver ? 0 : shop.delivery.fee;
    if (lines.length && subtotal < shop.delivery.minOrder) {
      problems.push({
        code: "below_minimum",
        message: `Delivery starts at ${money(shop.delivery.minOrder, shop.currency)}. This cart is ${money(shop.delivery.minOrder - subtotal, shop.currency)} short.`,
      });
    }
  }

  const time = scheduleFor(shop, input, lines, now, problems);
  return {
    lines,
    fulfillment: input.fulfillment,
    area,
    subtotal,
    deliveryFee,
    total: subtotal + deliveryFee,
    currency: shop.currency,
    taxIncluded: shop.taxIncluded,
    ...time,
    problems,
    assumptions,
  };
}

function priceLine(
  product: Product,
  quantity: number,
  picked: string[],
  note: string,
  problems: Problem[],
  assumptions: string[],
): CartLine {
  const wanted = [...new Set(picked)];
  const known = new Set(product.groups.flatMap((g) => g.choices.map((c) => c.id)));
  for (const id of wanted) {
    if (!known.has(id)) {
      problems.push({
        code: "unknown_choice",
        message: `${product.name} has no option "${id}".`,
        product_id: product.id,
        options: [...known],
      });
    }
  }

  const choices: CartLine["choices"] = [];
  for (const group of product.groups) {
    let mine = group.choices.filter((c) => wanted.includes(c.id));
    for (const c of mine) {
      if (c.soldOut) {
        problems.push({
          code: "choice_sold_out",
          message: `${product.name}: ${c.name} is not available right now.`,
          product_id: product.id,
          options: group.choices.filter((x) => !x.soldOut).map((x) => x.id),
        });
      }
    }
    if (mine.length > group.max) {
      problems.push({
        code: "too_many_choices",
        message: `${product.name}, ${group.name}: ${group.max} at most.`,
        product_id: product.id,
        options: group.choices.map((c) => c.id),
      });
      mine = mine.slice(0, group.max);
    }
    if (mine.length < group.min) {
      const filler = group.choices.find((c) => c.id === group.fallback && !c.soldOut);
      if (filler && group.min === 1) {
        mine = [filler];
        assumptions.push(`${product.name}, ${group.name.toLowerCase()} was not mentioned, so it is the usual: ${filler.name}.`);
      } else {
        problems.push({
          code: "choice_required",
          message: `${product.name} needs a choice of ${group.name.toLowerCase()}: ${names(group)}.`,
          product_id: product.id,
          options: group.choices.filter((c) => !c.soldOut).map((c) => c.id),
        });
      }
    }
    for (const c of mine) choices.push({ id: c.id, group: group.name, name: c.name, delta: c.delta });
  }

  const unitPrice = Math.max(0, product.price + choices.reduce((sum, c) => sum + c.delta, 0));
  return {
    productId: product.id,
    name: product.name,
    unit: product.unit,
    quantity,
    choices,
    note: note.trim().slice(0, 140),
    unitPrice,
    total: unitPrice * quantity,
  };
}

function scheduleFor(shop: Shop, input: CartInput, lines: CartLine[], now: number, problems: Problem[]) {
  const lead = Math.max(0, ...lines.map((l) => shop.products.find((p) => p.id === l.productId)?.leadMinutes ?? 0));
  const work = shop.prepMinutes + lead;
  const travel = input.fulfillment === "delivery" ? shop.delivery.minutes : 0;
  const paused = shop.pausedUntil !== null && shop.pausedUntil > now;
  const start = paused ? shop.pausedUntil! : now;
  const state = openState(shop, now);

  // A hem or a wreath that takes a day is not worked on in one opening: it is ready at
  // the first open moment after its lead time.
  const long = work > 8 * 60;
  const ready = long ? earliestReady(shop, start + work * MINUTE, 0) : earliestReady(shop, start, work);
  const earliest = ready === null ? null : ready + travel * MINUTE;
  // Also true minutes before closing, when the work no longer fits into tonight.
  const waitsForOpening = !state.open || paused || (!long && ready !== null && ready > state.closesAt!);
  if (earliest === null) {
    problems.push({ code: "no_opening", message: "The shop has no opening hours in the next days, so it cannot take an order." });
    return { readyAt: null, scheduled: false, waitsForOpening };
  }
  if (!input.requested_time) return { readyAt: earliest, scheduled: false, waitsForOpening };

  const asked = parseTime(input.requested_time, shop.timezone);
  const offer = [isoLocal(earliest, shop.timezone)];
  if (asked === null) {
    problems.push({ code: "bad_time", message: "The time has to be ISO 8601, for example 2026-12-31T19:30.", options: offer });
  } else if (asked < now) {
    problems.push({ code: "time_in_past", message: "That time has already passed.", options: offer });
  } else if (asked > now + MAX_DAYS_AHEAD * DAY) {
    problems.push({ code: "time_too_far", message: `Orders are taken up to ${MAX_DAYS_AHEAD} days ahead.`, options: offer });
  } else if (asked < earliest - 5 * MINUTE) {
    problems.push({ code: "time_too_soon", message: `The earliest is ${when(earliest, now, shop.timezone)}.`, options: offer });
  } else if (!fitsAt(shop, asked - travel * MINUTE, long ? 0 : work)) {
    const next = earliestReady(shop, asked - travel * MINUTE, long ? 0 : work);
    problems.push({
      code: "time_closed",
      message: `The shop is closed then.${next ? ` The nearest time is ${when(next + travel * MINUTE, now, shop.timezone)}.` : ""}`,
      options: next ? [isoLocal(next + travel * MINUTE, shop.timezone)] : offer,
    });
  } else {
    return { readyAt: asked, scheduled: true, waitsForOpening: false };
  }
  return { readyAt: earliest, scheduled: false, waitsForOpening };
}

function names(group: OptionGroup): string {
  return group.choices.filter((c) => !c.soldOut).map((c) => c.name).join(", ");
}

/** What the customer agreed to. If this differs at the moment of the click, we ask again. */
export function agreement(cart: PricedCart): string {
  return JSON.stringify([
    cart.lines.map((l) => [l.productId, l.quantity, l.choices.map((c) => c.id), l.unitPrice]),
    cart.fulfillment,
    cart.area,
    cart.deliveryFee,
    cart.total,
    cart.currency,
    cart.taxIncluded,
    cart.waitsForOpening,
  ]);
}
