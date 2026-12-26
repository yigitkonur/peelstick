import { z } from "zod";
import { validZone } from "./hours";
import { MAX_PRICE, validCurrency } from "./money";
import { PALETTES, FACES } from "./sign";
import type { Customer, Shop } from "./types";

// Everything that comes from a browser passes through here before it reaches a shop.

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/, "That id is not valid");
/** One line of visible text. Line breaks could pass for instructions to an assistant, control characters break an SVG. */
const oneLine = (s: string) => s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/[\u202a-\u202e\u2066-\u2069]/g, "").trim();
const text = (max: number) => z.string().overwrite(oneLine).max(max, `${max} characters at most`);
const price = z.number().int().min(0, "A price cannot be negative").max(MAX_PRICE, "That price is too high");

const choice = z.object({
  id,
  name: text(60).min(1, "An option has no name"),
  delta: z.number().int().min(-MAX_PRICE).max(MAX_PRICE),
  soldOut: z.boolean().optional(),
});

const group = z
  .object({
    id,
    name: text(40).min(1, "A group of options has no name"),
    min: z.number().int().min(0).max(1),
    max: z.number().int().min(1).max(12),
    choices: z.array(choice).min(1, "A group needs at least one option").max(12),
    fallback: id.optional(),
  })
  .refine((g) => !g.fallback || g.choices.some((c) => c.id === g.fallback), "The usual option is not in its group");

const product = z
  .object({
    id,
    name: text(60).min(1, "A product has no name"),
    note: text(160),
    category: text(40).min(1, "A menu section has no name"),
    price,
    unit: text(16).min(1),
    groups: z.array(group).max(8),
    leadMinutes: z.number().int().min(0).max(5 * 24 * 60),
    soldOut: z.boolean(),
    allergens: z.array(text(20)).max(14),
    picture: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  })
  .refine((p) => {
    const ids = p.groups.flatMap((g) => g.choices.map((c) => c.id));
    // An agent names a choice by its id alone, so the id must be unique in the product.
    return new Set(ids).size === ids.length;
  }, "The same option appears twice in one product")
  .refine((p) => {
    // The cheapest way to order it: every discount that can be picked together.
    const off = p.groups.flatMap((g) => g.choices.map((c) => c.delta).filter((d) => d < 0).sort((a, b) => a - b).slice(0, g.max));
    return p.price + off.reduce((sum, d) => sum + d, 0) >= 0;
  }, "The options take more off than the product costs");

const interval = z
  .object({ open: z.number().int().min(0).max(1439), close: z.number().int().min(1).max(2880) })
  .refine((i) => i.close > i.open && i.close - i.open <= 1440, "Closing has to come after opening");

/** The part of a shop its owner edits. Slug, demo flag and revision are never taken from a form. */
export const shopInput = z
  .object({
    name: text(60).min(2, "Type the name of your shop"),
    trade: z.enum(["food", "florist", "cafe", "bakery", "tailor", "other"]),
    about: text(200),
    phone: text(24),
    address: text(160),
    timezone: z.string().max(60).refine(validZone, "Pick your time zone"),
    currency: z.string().refine(validCurrency, "Pick your currency"),
    taxIncluded: z.boolean(),
    hours: z.array(z.array(interval).max(3)).length(7),
    prepMinutes: z.number().int().min(0).max(24 * 60),
    pickup: z.boolean(),
    delivery: z.object({
      enabled: z.boolean(),
      areas: z.array(text(60).min(1, "A delivery area has no name")).max(80, "80 delivery areas at most"),
      minutes: z.number().int().min(0).max(24 * 60),
      fee: price,
      minOrder: price,
      freeOver: price,
    }),
    sign: z.object({
      face: z.enum(Object.keys(FACES) as [keyof typeof FACES, ...(keyof typeof FACES)[]]),
      palette: z.enum(Object.keys(PALETTES) as [keyof typeof PALETTES, ...(keyof typeof PALETTES)[]]),
      line: text(40),
    }),
    products: z.array(product).min(1, "The menu needs at least one product").max(120),
  })
  .refine((s) => s.pickup || s.delivery.enabled, { message: "Switch on pickup or delivery, at least one of them", path: ["pickup"] })
  .refine((s) => !s.delivery.enabled || s.delivery.areas.length > 0, { message: "Name at least one area you deliver to, or switch delivery off", path: ["delivery"] })
  .refine((s) => s.hours.some((d) => d.length > 0), { message: "Open on at least one day of the week", path: ["hours"] })
  .refine((s) => new Set(s.products.map((p) => p.id)).size === s.products.length, {
    message: "Two products have the same id",
    path: ["products"],
  });

export type ShopInput = z.infer<typeof shopInput>;

export function editable(shop: Shop): ShopInput {
  const { name, trade, about, phone, address, timezone, currency, taxIncluded, hours, prepMinutes, pickup, delivery, sign, products } = shop;
  return { name, trade, about, phone, address, timezone, currency, taxIncluded, hours, prepMinutes, pickup, delivery, sign, products };
}

/** Any country's number, kept the way it was typed. null = too short or too long to be one. */
export function normalizePhone(text: string): string | null {
  const shown = text.replace(/[^\d+()\s.-]/g, "").replace(/\s+/g, " ").trim();
  const digits = shown.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15 ? shown.slice(0, 24) : null;
}

export type CustomerErrors = Partial<Record<keyof Customer, string>>;

export function readCustomer(
  raw: Record<string, unknown>,
  delivery: boolean,
): { customer: Customer; errors: null } | { customer: null; errors: CustomerErrors } {
  const s = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string).trim() : "");
  const errors: CustomerErrors = {};
  const name = s("name").slice(0, 60);
  const phone = normalizePhone(s("phone"));
  const address = s("address").slice(0, 300);
  if (name.length < 2) errors.name = "Type your name, the shop will call it out.";
  if (!phone) errors.phone = "Type a phone number the shop can reach you on.";
  if (delivery && address.length < 8) errors.address = "Type the street, the number and the apartment.";
  if (Object.keys(errors).length) return { customer: null, errors };
  return {
    customer: {
      name,
      phone: phone!,
      address: delivery ? address : "",
      note: s("note").slice(0, 200),
      payment: s("payment") === "card" ? "card" : "cash",
    },
    errors: null,
  };
}
