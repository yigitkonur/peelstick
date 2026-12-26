// The whole product speaks these types. Money is an integer in the currency's smallest unit,
// time is epoch milliseconds, opening hours are minutes from the shop's own midnight.

/** Cents, pence, yen: whatever the shop's currency counts in. */
export type Minor = number;

export type TradeId = "food" | "florist" | "cafe" | "bakery" | "tailor" | "other";

export interface Choice {
  id: string;
  name: string;
  /** Added to the product price, may be negative. */
  delta: Minor;
  soldOut?: boolean;
}

export interface OptionGroup {
  id: string;
  name: string;
  /** 0 = optional. 1 = the customer must have one of these. */
  min: number;
  max: number;
  choices: Choice[];
  /** Used when nothing was picked, and always reported back as an assumption. */
  fallback?: string;
}

export interface Product {
  id: string;
  name: string;
  note: string;
  category: string;
  price: Minor;
  unit: string;
  groups: OptionGroup[];
  /** Extra preparation on top of the shop's own, e.g. a wreath or a trouser hem. */
  leadMinutes: number;
  soldOut: boolean;
  allergens: string[];
  /** Key of a picture in /public/products, without extension. */
  picture?: string;
}

/** close may exceed 1440: 6 pm to 2 am is { open: 1080, close: 1560 }. */
export interface Interval {
  open: number;
  close: number;
}

/** Index 0 is Monday. */
export type WeekHours = Interval[][];

export interface Delivery {
  enabled: boolean;
  /** Where the shop goes, in its own words: neighborhoods, towns or postcodes. */
  areas: string[];
  /** Typical minutes from the counter to a door. */
  minutes: number;
  fee: Minor;
  minOrder: Minor;
  /** Orders at or above this pay no delivery fee. 0 = never free. */
  freeOver: Minor;
}

export type SignFace = "box" | "cut" | "brush" | "round";
export type SignPalette =
  | "yellow-red"
  | "red-white"
  | "green-white"
  | "navy-yellow"
  | "pink-maroon"
  | "white-navy"
  | "brown-cream"
  | "teal-white";

export interface Sign {
  face: SignFace;
  palette: SignPalette;
  /** The small line under the shop name, painted on the sign. */
  line: string;
}

/** seed = the two public example shops, sandbox = a visitor's private copy. */
export type DemoKind = "seed" | "sandbox" | null;

export interface Shop {
  slug: string;
  name: string;
  trade: TradeId;
  about: string;
  phone: string;
  /** One line, the way the owner would say it. */
  address: string;
  /** IANA name, for example "America/New_York". Every hour the shop talks about is in it. */
  timezone: string;
  /** ISO 4217, for example "USD". */
  currency: string;
  /** false = prices are before sales tax, which the shop adds when it is paid. */
  taxIncluded: boolean;
  hours: WeekHours;
  prepMinutes: number;
  pickup: boolean;
  delivery: Delivery;
  sign: Sign;
  products: Product[];
  demo: DemoKind;
  /** Intake is stopped until this moment. */
  pausedUntil: number | null;
  createdAt: number;
  /** Bumped by every change of the shop, so a stale editor cannot overwrite a newer one. */
  revision: number;
}

export type Fulfillment = "delivery" | "pickup";

export interface CartItemInput {
  product_id: string;
  quantity: number;
  choices?: string[];
  note?: string;
}

export interface CartInput {
  items: CartItemInput[];
  fulfillment: Fulfillment;
  /** One of the shop's delivery areas. Needed for delivery only. */
  area?: string;
  /** ISO 8601. Left out = as soon as possible. */
  requested_time?: string;
}

export type ProblemCode =
  | "empty_cart"
  | "unknown_product"
  | "sold_out"
  | "quantity"
  | "unknown_choice"
  | "choice_sold_out"
  | "choice_required"
  | "too_many_choices"
  | "delivery_off"
  | "pickup_off"
  | "area_required"
  | "area_unknown"
  | "below_minimum"
  | "bad_time"
  | "time_in_past"
  | "time_too_soon"
  | "time_closed"
  | "time_too_far"
  | "no_opening";

export interface Problem {
  code: ProblemCode;
  message: string;
  product_id?: string;
  /** Machine-readable way out: product ids, choice ids, areas or times. */
  options?: string[];
}

export interface CartLine {
  productId: string;
  name: string;
  unit: string;
  quantity: number;
  choices: { id: string; group: string; name: string; delta: Minor }[];
  note: string;
  unitPrice: Minor;
  total: Minor;
}

export interface PricedCart {
  lines: CartLine[];
  fulfillment: Fulfillment;
  /** The delivery area as the shop spells it. null = pickup. */
  area: string | null;
  subtotal: Minor;
  deliveryFee: Minor;
  total: Minor;
  /** As they were when the cart was priced. A shop that changes its currency does not change its old orders. */
  currency: string;
  taxIncluded: boolean;
  /** When the order can be ready or at the door. */
  readyAt: number | null;
  /** true when the customer named a time, false for "as soon as possible". */
  scheduled: boolean;
  /** true when the work starts at a later opening: closed, paused, or too little time left tonight. */
  waitsForOpening: boolean;
  problems: Problem[];
  /** Things we filled in for the customer; the agent should say them out loud. */
  assumptions: string[];
}

export type OrderStatus =
  | "awaiting_customer" // link is out, the human has not decided
  | "declined" // the human said no
  | "expired" // the human never answered
  | "new" // confirmed by the human, waiting for the shop
  | "accepted" // the shop is on it
  | "ready" // on its way, or waiting at the counter
  | "completed"
  | "rejected" // the shop said no
  | "unanswered" // the shop never answered
  | "cancelled"; // the human took it back before the shop accepted

export type OrderSource = "agent" | "link" | "simulator";

export interface Customer {
  name: string;
  phone: string;
  address: string;
  note: string;
  payment: "cash" | "card";
}

export interface OrderEvent {
  at: number;
  status: OrderStatus;
  by: "agent" | "customer" | "shop" | "system";
}

/** The full order. Leaves the shop's Durable Object only towards its own panel. */
export interface Order {
  ref: string;
  no: number;
  status: OrderStatus;
  cart: PricedCart;
  customer: Customer | null;
  source: OrderSource;
  agentName: string;
  createdAt: number;
  confirmedAt: number | null;
  /** The moment the current status gives up by itself. */
  deadline: number | null;
  promisedAt: number | null;
  reason: string;
  events: OrderEvent[];
}
