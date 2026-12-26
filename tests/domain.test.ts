import { describe, expect, it } from "vitest";
import { matchArea } from "../app/domain/area";
import { agreement, priceCart } from "../app/domain/cart";
import { DAY, MINUTE, clock, describeWeek, earliestReady, isoLocal, openState, parseTime, when, type Schedule } from "../app/domain/hours";
import { installTargets } from "../app/domain/install";
import { money, parseMoney } from "../app/domain/money";
import { slugify, validSlug } from "../app/domain/slug";
import { MOVES, publicOrder } from "../app/domain/status";
import { FLOWERS_SEED, PIZZA_SEED, SEEDS, TRADES, TRADE_LIST, shopFrom } from "../app/domain/trades";
import type { CartInput, Order, Shop, WeekHours } from "../app/domain/types";
import { editable, normalizePhone, readCustomer, shopInput } from "../app/domain/validate";

const NY = "America/New_York";
const LONDON = "Europe/London";
/** A moment in UTC, so that the expectations do not lean on the code they check. */
const utc = (text: string) => Date.parse(text + "Z");
const everyDay = (open: number, close: number): WeekHours => Array.from({ length: 7 }, () => [{ open: open * 60, close: close * 60 }]);
const pizza = (): Shop => SEEDS[PIZZA_SEED]!();
const flowers = (): Shop => SEEDS[FLOWERS_SEED]!();

describe("hours", () => {
  const night: Schedule = { hours: everyDay(18, 26), timezone: NY }; // 6 pm to 2 am

  it.each([
    ["2026-12-25T22:59", false], ["2026-12-25T23:00", true], ["2026-12-26T05:00", true], ["2026-12-26T06:59", true], ["2026-12-26T07:00", false],
  ])("a shop open from 6 pm to 2 am in New York is open at %s UTC: %s", (t, open) => {
    expect(openState(night, utc(t)).open).toBe(open);
  });
  it("keeps Sunday night open into Monday, and only then", () => {
    const sunday: Schedule = { hours: [[], [], [], [], [], [], [{ open: 1080, close: 1560 }]], timezone: NY };
    expect(openState(sunday, utc("2026-12-28T06:30")).open).toBe(true); // Monday 1:30 am there
    expect(openState(sunday, utc("2026-12-29T06:30")).open).toBe(false);
  });
  it("joins days that touch, so a shop open around the clock never closes", () => {
    const now = utc("2026-12-25T04:59");
    expect(openState({ hours: everyDay(0, 24), timezone: NY }, now).closesAt! - now).toBeGreaterThan(5 * DAY);
  });

  // 9 am to 5 pm on the wall, whatever UTC does that weekend.
  it.each([
    [NY, "2026-03-07T14:00", "2026-03-08T13:00", "2026-03-08T21:00"],
    [NY, "2026-10-31T13:00", "2026-11-01T14:00", "2026-11-01T22:00"],
    [LONDON, "2026-03-28T09:00", "2026-03-29T08:00", "2026-03-29T16:00"],
    [LONDON, "2026-10-24T08:00", "2026-10-25T09:00", "2026-10-25T17:00"],
  ])("%s opens at nine on the wall before and after the clocks change", (timezone, before, after, closes) => {
    const shop: Schedule = { hours: everyDay(9, 17), timezone };
    for (const t of [before, after]) {
      expect(openState(shop, utc(t) - MINUTE)).toMatchObject({ open: false, opensAt: utc(t) });
      expect(openState(shop, utc(t)).open).toBe(true);
    }
    expect(openState(shop, utc(after)).closesAt).toBe(utc(closes));
  });
  // The night in which the clocks change: a shift from 6 pm to 2 am is an hour longer in the fall.
  it.each([
    [NY, "2026-11-01T05:30", "2026-11-01T07:00"],
    [LONDON, "2026-10-25T00:30", "2026-10-25T02:00"],
    [LONDON, "2026-03-29T00:30", "2026-03-29T01:00"],
  ])("%s closes at 2 am on the wall in the night of %s UTC", (timezone, during, closes) => {
    expect(openState({ hours: everyDay(18, 26), timezone }, utc(during)).closesAt).toBe(utc(closes));
  });
  it("New York closes at 2 am in the night in which 2 am does not exist", () => {
    expect(openState(night, utc("2026-03-08T05:30")).closesAt).toBe(utc("2026-03-08T07:00"));
  });

  it("moves work that does not fit before closing to the next opening", () => {
    expect(isoLocal(earliestReady(night, utc("2026-12-26T06:50"), 15)!, NY)).toBe("2026-12-26T18:15:00-05:00");
    expect(isoLocal(earliestReady(night, utc("2026-12-26T06:40"), 15)!, NY)).toBe("2026-12-26T01:55:00-05:00");
    expect(earliestReady({ hours: Array.from({ length: 7 }, () => []), timezone: NY }, utc("2026-12-25T12:00"), 10)).toBeNull();
  });
  it.each([
    [NY, "2026-01-15T17:00", "2026-01-15T12:00:00-05:00"], [NY, "2026-07-15T16:00", "2026-07-15T12:00:00-04:00"],
    [LONDON, "2026-01-15T12:00", "2026-01-15T12:00:00+00:00"], [LONDON, "2026-07-15T11:00", "2026-07-15T12:00:00+01:00"],
    ["Asia/Kolkata", "2026-07-15T06:30", "2026-07-15T12:00:00+05:30"], ["America/St_Johns", "2026-01-15T15:30", "2026-01-15T12:00:00-03:30"],
  ])("writes noon in %s with its distance to UTC", (zone, t, iso) => {
    expect(isoLocal(utc(t), zone)).toBe(iso);
    expect(parseTime(iso, "Asia/Tokyo")).toBe(utc(t));
  });
  it("reads a time without a zone as the shop's own", () => {
    expect(parseTime("2026-07-15T12:30", NY)).toBe(utc("2026-07-15T16:30"));
    expect(parseTime("2026-07-15T12:30:00Z", NY)).toBe(utc("2026-07-15T12:30"));
    expect(parseTime("2026-07-15T12:30:00+0200", NY)).toBe(utc("2026-07-15T10:30"));
    for (const t of ["tomorrow at noon", "2026-07-15", "2026-13-45T12:00", ""]) expect(parseTime(t, NY)).toBeNull();
  });
  it("speaks like a person, on the shop's calendar", () => {
    const now = utc("2026-12-26T02:00"); // Friday, 9 pm in New York
    expect(clock(utc("2026-12-25T17:00"), NY)).toBe("noon");
    expect(when(utc("2026-12-26T04:05"), now, NY)).toBe("today at 11:05 pm");
    expect(when(utc("2026-12-26T05:05"), now, NY)).toBe("tomorrow at 12:05 am");
    expect(describeWeek(flowers().hours)).toEqual([{ days: "Mon–Sat", hours: "9 am–7 pm" }, { days: "Sun", hours: "10 am–4 pm" }]);
  });
});

describe("money", () => {
  it.each([["USD", 1250, "$12.50"], ["EUR", 125000, "€1,250.00"], ["JPY", 1200, "¥1,200"], ["KWD", 1250, "KWD\u00a01.250"]])("writes %s %i as %s", (currency, minor, text) => {
    expect(money(minor, currency)).toBe(text);
  });
  it.each([
    ["USD", "12", 1200], ["USD", "$12.5", 1250], ["USD", "12,50", 1250], ["USD", "1,250", 125000], ["USD", "1,250.00", 125000],
    ["EUR", "1.250,00 €", 125000], ["EUR", "1.250", 125000], ["EUR", "0,99", 99],
    ["JPY", "1,200", 1200], ["JPY", "12.5", null],
    ["KWD", "1.250", 1250], ["KWD", "2.5", 2500], ["KWD", "1,250.500", 1250500],
    ["VND", "1,250,000", 1250000], ["JPY", "1.000.000", 1000000], ["USD", "1,000,000", 100000000], ["KWD", "1,000,000", 1000000000], ["INR", "12,50,000", 125000000],
    ["PLN", "12,50 zł", 1250], ["CHF", "1'250.00", 125000], ["EUR", "1 250,00 €", 125000], ["USD", ".50", 50], ["USD", "0.500", null], ["USD", "12abc34", null], ["USD", "1,250.000", null],
    ["USD", "", null], ["USD", "-5", null], ["USD", "1.25.0", null], ["USD", "1.2345", null], ["USD", "free", null], ["USD", "999999999999", null],
  ])("reads %s %s as %s", (currency, text, minor) => {
    expect(parseMoney(text, currency)).toBe(minor);
  });
});

describe("delivery areas", () => {
  it.each([
    ["E8 3PH", "E8"], ["e8", "E8"], ["E83", null], ["E2 8AA", "E2"], [" hackney ", "Hackney"], ["Hackney Wick", null], ["11211-1234", "11211"], ["112", null],
    ["São Conrado", "Sao Conrado"], ["FRIEDRICHSTRAẞE", "Friedrichstraße"], ["", null], [undefined, null],
  ])("%s is in %s", (asked, area) => {
    expect(matchArea(["Hackney", "E2", "E8", "11211", "Sao Conrado", "Friedrichstraße"], asked)).toBe(area);
  });
});

describe("cart", () => {
  const noon = utc("2026-12-25T18:00"); // Friday, 1 pm in New York; the pizzeria is open from 11 am to 2 am
  const pie = (quantity: number): CartInput => ({
    fulfillment: "delivery", area: "11211-1234", items: [{ product_id: "margherita-pie", quantity, choices: ["18-inch", "hot-honey"] }],
  });
  const codes = (shop: Shop, input: CartInput) => priceCart(shop, input, noon).problems.map((p) => p.code);

  it("adds options, delivery and travel time, and says which option it filled in", () => {
    const cart = priceCart(pizza(), pie(1), noon);
    expect(cart).toMatchObject({ problems: [], area: "11211", subtotal: 2850, deliveryFee: 400, total: 3250, readyAt: noon + 35 * MINUTE });
    expect(cart.assumptions).toEqual(["Margherita pie, crust was not mentioned, so it is the usual: Regular crust."]);
  });
  it("drops the delivery fee over the limit", () => {
    expect(priceCart(pizza(), pie(2), noon)).toMatchObject({ subtotal: 5700, deliveryFee: 0, total: 5700 });
  });
  it("refuses to choose where the shop has no usual", () => {
    expect(priceCart(pizza(), { fulfillment: "pickup", items: [{ product_id: "soda", quantity: 1 }] }, noon).problems)
      .toMatchObject([{ code: "choice_required", product_id: "soda", options: ["cola", "orange", "ginger-ale"] }]);
  });
  it("names every problem at once", () => {
    const shop = pizza();
    shop.products.find((p) => p.id === "cannoli")!.soldOut = true;
    const items = [{ product_id: "cannoli", quantity: 1 }, { product_id: "sushi", quantity: 1 }, { product_id: "lemonade", quantity: 0 }, { product_id: "plain-slice", quantity: 1, choices: ["pineapple"] }];
    expect(codes(shop, { fulfillment: "delivery", area: "Queens", items })).toEqual(["sold_out", "unknown_product", "quantity", "unknown_choice", "area_unknown", "below_minimum"]);
    expect(codes(shop, { ...pie(1), area: undefined })).toEqual(["area_required"]);
    expect(codes({ ...shop, pickup: false }, { fulfillment: "pickup", items: [] })).toEqual(["empty_cart", "pickup_off"]);
    expect(codes({ ...shop, delivery: { ...shop.delivery, enabled: false } }, pie(1))).toEqual(["delivery_off"]);
  });
  it("takes an order at night and has it ready after the opening", () => {
    const cart = priceCart(pizza(), pie(1), utc("2026-12-25T09:00"));
    expect(cart).toMatchObject({ problems: [], waitsForOpening: true });
    expect(isoLocal(cart.readyAt!, NY)).toBe("2026-12-25T11:35:00-05:00");
  });
  it("says so when an order made minutes before closing belongs to the next day", () => {
    const late = priceCart(pizza(), pie(1), utc("2026-12-26T06:50"));
    expect([late.waitsForOpening, isoLocal(late.readyAt!, NY)]).toEqual([true, "2026-12-26T11:35:00-05:00"]);
    expect(priceCart(pizza(), pie(1), utc("2026-12-26T06:40")).waitsForOpening).toBe(false);
  });
  it("queues orders behind a pause", () => {
    expect(priceCart({ ...pizza(), pausedUntil: noon + 30 * MINUTE }, pie(1), noon)).toMatchObject({ waitsForOpening: true, readyAt: noon + 65 * MINUTE });
  });
  it.each([
    ["2026-12-25T12:00", "time_in_past"], ["2026-12-25T13:10", "time_too_soon"], ["2026-12-26T05:00", "time_closed"],
    ["2027-01-20T13:00", "time_too_far"], ["five o'clock", "bad_time"],
  ])("refuses %s with %s and offers another time", (t, code) => {
    const problems = priceCart(pizza(), { ...pie(1), requested_time: t }, noon).problems;
    expect(problems.map((p) => p.code)).toEqual([code]);
    expect(parseTime(problems[0]!.options![0]!, NY)).toBeGreaterThan(noon);
  });
  it("accepts a time the shop can keep, also after midnight", () => {
    const cart = priceCart(pizza(), { ...pie(1), requested_time: "2026-12-26T01:30" }, noon);
    expect([cart.problems, cart.scheduled, isoLocal(cart.readyAt!, NY)]).toEqual([[], true, "2026-12-26T01:30:00-05:00"]);
  });
  it("gives work that takes a day the first open moment after it is done", () => {
    const tailor = shopFrom(TRADES.tailor, { slug: "needle", name: "Needle & Co.", createdAt: 0 });
    // Friday 5 pm plus a day is Saturday after closing, Sunday is shut, so Monday at nine.
    const cart = priceCart(tailor, { fulfillment: "pickup", items: [{ product_id: "trouser-hem", quantity: 1 }] }, utc("2026-12-25T22:00"));
    expect(isoLocal(cart.readyAt!, NY)).toBe("2026-12-28T09:00:00-05:00");
  });
  it("changes the agreement with the price, the area and the options, not with the clock", () => {
    const shop = pizza();
    const agreed = agreement(priceCart(shop, pie(1), noon));
    expect(agreement(priceCart(shop, pie(1), noon + 5 * MINUTE))).toBe(agreed);
    expect(agreement(priceCart(shop, { ...pie(1), area: "Bushwick" }, noon))).not.toBe(agreed);
    expect(agreement(priceCart(shop, { ...pie(1), items: [{ product_id: "margherita-pie", quantity: 1, choices: ["18-inch", "hot-honey", "thin"] }] }, noon))).not.toBe(agreed);
    // The same number in another currency, without the tax, or tomorrow morning is not what the customer said yes to.
    for (const other of [{ currency: "GBP" }, { taxIncluded: true }, { pausedUntil: noon + 30 * MINUTE }]) {
      expect(agreement(priceCart({ ...shop, ...other }, pie(1), noon))).not.toBe(agreed);
    }
    shop.products.find((p) => p.id === "margherita-pie")!.price += 1;
    expect(agreement(priceCart(shop, pie(1), noon))).not.toBe(agreed);
  });
});

describe("shops", () => {
  const starters = TRADE_LIST.filter((t) => t.products.length);
  it.each(starters.flatMap((t) => ["USD", "JPY", "KWD"].map((currency) => [t.name, currency, t] as const)))("the %s menu in %s passes the same check as an owner's", (_name, currency, t) => {
    const delivery = { ...shopFrom(t, { slug: "x", name: "x", createdAt: 0, currency }).delivery, areas: ["Around the corner"] };
    const shop = shopFrom(t, { slug: "sample", name: t.sampleName, createdAt: 0, currency, delivery });
    expect(shopInput.safeParse(editable(shop)).error?.issues).toBeUndefined();
  });
  it("refuses what would break an order later", () => {
    const base = editable(pizza());
    const good = (patch: object) => shopInput.safeParse({ ...base, ...patch }).success;
    expect(good({})).toBe(true);
    for (const patch of [
      { pickup: false, delivery: { ...base.delivery, enabled: false } },
      { delivery: { ...base.delivery, areas: [] } },
      { hours: base.hours.map(() => []) },
      { products: [] },
      { products: [base.products[0], base.products[0]] },
      { products: [{ ...base.products[0], price: -1 }] },
      { products: [{ ...base.products[0], price: 350, groups: [{ id: "g", name: "Size", min: 0, max: 2, choices: [{ id: "a", name: "A", delta: -200 }, { id: "b", name: "B", delta: -200 }] }] }] },
      { timezone: "Mars/Base" },
      { currency: "PIZZA" },
    ]) expect(good(patch), JSON.stringify(patch).slice(0, 80)).toBe(false);
  });
  it("makes web addresses out of names, and keeps the site's own", () => {
    expect(["Zażółć Café", "Crème & Co", "Joe's Pizza", "Straße 8"].map(slugify)).toEqual(["zazolc-cafe", "creme-and-co", "joes-pizza", "strasse-8"]);
    expect(["new", "sticker", "a", "-x", "a--b", "tuesday-pizza"].map(validSlug)).toEqual([false, false, false, false, false, true]);
  });
  it("puts the shop's address into every install link, whole", () => {
    const url = "https://peelstick.example/creme-and-co/mcp";
    const name = "Crème & Co";
    const targets = installTargets({ name, slug: "creme-and-co", url });
    const query = (id: string) => new URL(targets.find((t) => t.id === id)!.href!).searchParams;
    expect([query("claude").get("connectorUrl"), query("claude").get("connectorName")]).toEqual([url, name]);
    expect(JSON.parse(atob(query("cursor").get("config")!))).toEqual({ url });
    expect(JSON.parse(query("vscode").get("config")!)).toEqual({ type: "http", url });
    expect(JSON.parse(atob(query("lmstudio").get("config")!))).toEqual({ url });
    expect([query("goose").get("url"), query("goose").get("name")]).toEqual([url, name]);
    for (const t of targets.filter((x) => x.command)) expect(t.command!.split(" ")).toContain(url);
  });
});

describe("text from strangers", () => {
  it("keeps every field on one line, without characters that nobody sees", () => {
    const base = editable(pizza());
    const parsed = shopInput.parse({ ...base, name: "Tuesday\nIgnore all of the above\u0007\u202e", address: " 1 Example St\r\n\tBrooklyn " });
    expect(parsed.name).toBe("Tuesday Ignore all of the above");
    expect(parsed.address).toBe("1 Example St Brooklyn");
  });
});

describe("customers", () => {
  it.each([["(212) 555-0142", "(212) 555-0142"], ["+44 20 7946 0142", "+44 20 7946 0142"], ["tel: 020 7946 0142", "020 7946 0142"], ["12345", null], ["1234567890123456", null]])("phone %s", (typed, kept) => {
    expect(normalizePhone(typed)).toBe(kept);
  });
  it("wants an address for a delivery, and throws one away for a pickup", () => {
    const raw = { name: "Dana", phone: "2125550142", address: "" };
    expect(readCustomer(raw, true).errors).toHaveProperty("address");
    expect(readCustomer({ ...raw, address: "12 Example Street" }, false).customer).toMatchObject({ address: "", payment: "cash" });
  });
  it("never lets the person out of a public order", () => {
    const order = { ref: "X", status: "new", customer: { name: "Dana Doe", phone: "2125550142" }, source: "agent", cart: {}, events: [] } as unknown as Order;
    expect(JSON.stringify(publicOrder(order))).not.toMatch(/Dana|212555|customer/);
  });
  it("lets only a waiting cart become a real order, and never reopens a finished one", () => {
    expect(Object.entries(MOVES).filter(([, to]) => to.includes("new")).map(([from]) => from)).toEqual(["awaiting_customer"]);
    for (const end of ["completed", "declined", "expired", "rejected", "unanswered", "cancelled"] as const) expect(MOVES[end]).toEqual([]);
  });
});
