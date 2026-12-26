import { currencyFor, digitsOf, taxUsuallyIncluded } from "./money";
import { TRADE_SIGN } from "./sign";
import type { Choice, Delivery, Interval, OptionGroup, Product, Shop, TradeId, WeekHours } from "./types";

// Starter menus. An owner picks a trade and gets a menu that is already right in shape
// (portions, options, preparation times), so what is left to do is correct the prices.
// Written in cents; shopFrom() moves them to currencies that count differently.

const cents = (n: number) => Math.round(n * 100);
const h = (hour: number, minute = 0) => hour * 60 + minute;

const c = (id: string, name: string, delta = 0): Choice => ({ id, name, delta: cents(delta) });
const one = (id: string, name: string, fallback: string | undefined, choices: Choice[]): OptionGroup => ({
  id, name, min: 1, max: 1, choices, ...(fallback ? { fallback } : {}),
});
const some = (id: string, name: string, max: number, choices: Choice[]): OptionGroup => ({ id, name, min: 0, max, choices });

function p(
  id: string, name: string, category: string, price: number, note: string,
  extra: Partial<Pick<Product, "unit" | "groups" | "leadMinutes" | "allergens" | "picture">> = {},
): Product {
  return {
    id, name, category, note, price: cents(price),
    unit: "each", groups: [], leadMinutes: 0, soldOut: false, allergens: [], ...extra,
  };
}

const everyDay = (...day: Interval[]): WeekHours => Array.from({ length: 7 }, () => day.map((i) => ({ ...i })));
const week = (weekdays: Interval[], saturday: Interval[], sunday: Interval[]): WeekHours => [
  ...Array.from({ length: 5 }, () => weekdays.map((i) => ({ ...i }))), saturday, sunday,
];

const crust = one("crust", "Crust", "regular", [c("regular", "Regular crust"), c("thin", "Thin crust"), c("gluten-free", "Gluten-free crust", 4)]);
const size = one("size", "Size", "16-inch", [c("16-inch", "16 inch"), c("18-inch", "18 inch", 5)]);
const toppings = some("toppings", "Extra toppings", 4, [c("hot-honey", "Hot honey", 1.5), c("mushrooms", "Mushrooms", 3), c("olives", "Black olives", 2.5), c("extra-cheese", "Extra cheese", 3)]);
const heat = some("on-top", "On top", 2, [c("chili-flakes", "Chili flakes"), c("oregano", "Oregano")]);
const card = some("card", "Card", 1, [c("with-card", "Handwritten card", 2)]);

export interface Trade {
  id: TradeId;
  name: string;
  sampleName: string;
  about: string;
  hours: WeekHours;
  prepMinutes: number;
  pickup: boolean;
  delivery: Delivery;
  products: Product[];
}

export const TRADES: Record<TradeId, Trade> = {
  food: {
    id: "food", name: "Food", sampleName: "Tuesday Pizza",
    about: "Slices from the counter, whole pies in twenty minutes. The dough rests for two days.",
    hours: everyDay({ open: h(11), close: h(26) }),
    prepMinutes: 15, pickup: true,
    delivery: { enabled: true, areas: [], minutes: 20, fee: cents(4), minOrder: cents(15), freeOver: cents(50) },
    products: [
      p("plain-slice", "Plain slice", "Slices", 3.5, "Tomato, mozzarella, a little oregano.", { groups: [heat], allergens: ["gluten", "milk"], picture: "plain-slice" }),
      p("pepperoni-slice", "Pepperoni slice", "Slices", 4.5, "Small cups of pepperoni, crisp at the edge.", { groups: [heat, some("honey", "Extra", 1, [c("hot-honey", "Hot honey", 0.75)])], allergens: ["gluten", "milk"], picture: "pepperoni-slice" }),
      p("margherita-pie", "Margherita pie", "Whole pies", 22, "Fresh mozzarella, basil after the oven.", { unit: "pie", groups: [size, crust, toppings], allergens: ["gluten", "milk"], picture: "margherita-pie" }),
      p("pepperoni-pie", "Pepperoni pie", "Whole pies", 25, "The slice, eight times.", { unit: "pie", groups: [size, crust, toppings], allergens: ["gluten", "milk"], picture: "pepperoni-pie" }),
      p("white-pie", "White pie", "Whole pies", 24, "Ricotta, mozzarella, garlic. No tomato.", { unit: "pie", groups: [size, crust, toppings], allergens: ["gluten", "milk"], picture: "white-pie" }),
      p("garlic-knots", "Garlic knots", "On the side", 7, "Six knots, garlic butter, tomato dip.", { unit: "box of 6", allergens: ["gluten", "milk"], picture: "garlic-knots" }),
      p("caesar-salad", "Caesar salad", "On the side", 11, "Romaine, croutons, parmesan.", { groups: [one("anchovies", "Anchovies", "without", [c("without", "No anchovies"), c("with", "With anchovies")])], allergens: ["gluten", "milk", "egg", "fish"], picture: "caesar-salad" }),
      p("cannoli", "Cannoli", "On the side", 5, "Filled when you order.", { leadMinutes: 5, allergens: ["gluten", "milk", "nuts"], picture: "cannoli" }),
      p("lemonade", "Lemonade", "Drinks", 4, "Squeezed this morning, 16 oz.", { picture: "lemonade" }),
      p("soda", "Can of soda", "Drinks", 2.5, "Cold, 12 oz.", { groups: [one("flavor", "Flavor", undefined, [c("cola", "Cola"), c("orange", "Orange"), c("ginger-ale", "Ginger ale")])], picture: "soda" }),
    ],
  },
  florist: {
    id: "florist", name: "Flowers", sampleName: "Fern Street Flowers",
    about: "Bouquets, plants and wreaths. Fresh from the market three mornings a week.",
    hours: week([{ open: h(9), close: h(19) }], [{ open: h(9), close: h(19) }], [{ open: h(10), close: h(16) }]),
    prepMinutes: 40, pickup: true,
    delivery: { enabled: true, areas: [], minutes: 45, fee: cents(6), minOrder: 0, freeOver: cents(80) },
    products: [
      p("red-roses", "Red roses", "Bouquets", 32, "Wrapped in kraft paper with eucalyptus.", { unit: "bouquet", groups: [one("stems", "How many roses", undefined, [c("roses-6", "6 roses"), c("roses-12", "12 roses", 22), c("roses-24", "24 roses", 58)]), card], picture: "red-roses" }),
      p("mixed-tulips", "Mixed tulips", "Bouquets", 24, "Whatever colors came in, 15 stems.", { unit: "bouquet", groups: [card], picture: "mixed-tulips" }),
      p("daisies", "Daisies", "Bouquets", 16, "A big armful in white paper.", { unit: "bouquet", groups: [card], picture: "daisies" }),
      p("white-orchid", "White orchid", "Plants", 38, "Two stems in a ceramic pot.", { groups: [card], picture: "white-orchid" }),
      p("succulent-terrarium", "Succulent terrarium", "Plants", 29, "Three succulents under glass. Water it once a week.", { groups: [card], picture: "succulent-terrarium" }),
      p("door-wreath", "Eucalyptus door wreath", "Made to order", 54, "Tied by hand, dries well.", { leadMinutes: 180, groups: [one("width", "Width", "medium", [c("medium", "14 inch"), c("large", "20 inch", 26)])], picture: "door-wreath" }),
    ],
  },
  cafe: {
    id: "cafe", name: "Coffee", sampleName: "Second Cup Club",
    about: "We roast on Mondays and brew until the beans run out.",
    hours: week([{ open: h(7), close: h(18) }], [{ open: h(8), close: h(18) }], [{ open: h(8), close: h(16) }]),
    prepMinutes: 8, pickup: true,
    delivery: { enabled: false, areas: [], minutes: 15, fee: cents(3), minOrder: cents(12), freeOver: 0 },
    products: [
      p("filter-coffee", "Filter coffee", "Hot", 3.5, "Today's roast. Ask us which.", { groups: [one("size", "Size", "regular", [c("regular", "Regular"), c("large", "Large", 0.75)])], picture: "filter-coffee" }),
      p("latte", "Latte", "Hot", 4.75, "A double shot.", { groups: [one("milk", "Milk", "whole", [c("whole", "Whole milk"), c("oat", "Oat milk", 0.8), c("lactose-free", "Lactose-free", 0.5)]), some("extra", "Extra", 2, [c("extra-shot", "Extra shot", 1), c("vanilla", "Vanilla", 0.75)])], allergens: ["milk"], picture: "latte" }),
      p("basque-cheesecake", "Basque cheesecake", "Sweet", 6.5, "Baked every morning. When it is gone, it is gone.", { unit: "slice", allergens: ["milk", "egg", "gluten"], picture: "basque-cheesecake" }),
      p("cinnamon-bun", "Cinnamon bun", "Sweet", 4.5, "Warm until about ten.", { allergens: ["milk", "egg", "gluten"], picture: "cinnamon-bun" }),
      p("house-beans", "House beans", "To take home", 17, "12 oz. The roast date is on the bag.", { unit: "bag", groups: [one("grind", "Grind", "whole-bean", [c("whole-bean", "Whole bean"), c("for-filter", "For filter"), c("for-moka", "For moka pot"), c("for-espresso", "For espresso")])], picture: "house-beans" }),
    ],
  },
  bakery: {
    id: "bakery", name: "Bakery", sampleName: "Early Bread",
    about: "The first loaf is out at six.",
    hours: week([{ open: h(6, 30), close: h(17) }], [{ open: h(7), close: h(17) }], [{ open: h(7), close: h(14) }]),
    prepMinutes: 10, pickup: true,
    delivery: { enabled: false, areas: [], minutes: 20, fee: cents(3), minOrder: cents(12), freeOver: 0 },
    products: [
      p("sourdough", "Sourdough loaf", "Bread", 9, "Two pounds, eighteen hours of rest.", { unit: "loaf", groups: [one("cut", "Cut", "whole", [c("whole", "Whole"), c("sliced", "Sliced")])], allergens: ["gluten"], picture: "sourdough" }),
      p("baguette", "Baguette", "Bread", 4, "Baked at seven, noon and four.", { allergens: ["gluten"], picture: "baguette" }),
      p("croissant", "Croissant", "Pastry", 4.25, "Butter, and a lot of it.", { groups: [one("filling", "Filling", "plain", [c("plain", "Plain"), c("almond", "Almond", 1.25), c("chocolate", "Chocolate", 0.75)])], allergens: ["gluten", "milk", "egg", "nuts"], picture: "croissant" }),
      p("cinnamon-bun", "Cinnamon bun", "Pastry", 4.5, "Rolled at five in the morning.", { allergens: ["gluten", "milk", "egg"], picture: "cinnamon-bun" }),
    ],
  },
  tailor: {
    id: "tailor", name: "Tailor", sampleName: "Needle & Co.",
    about: "Hems, zips and jackets that used to fit. Come in for a fitting any time.",
    hours: week([{ open: h(9), close: h(18) }], [{ open: h(10), close: h(16) }], []),
    prepMinutes: 30, pickup: true,
    delivery: { enabled: false, areas: [], minutes: 30, fee: cents(6), minOrder: cents(20), freeOver: 0 },
    products: [
      p("trouser-hem", "Trouser hem", "Trousers", 15, "Jeans or cloth. Put the length in the note.", { leadMinutes: 24 * 60, groups: [one("stitch", "Stitch", "plain", [c("plain", "Plain stitch"), c("original", "Original jeans hem", 6)])], picture: "trouser-hem" }),
      p("new-zip", "New zip", "Repairs", 22, "The zip is included.", { leadMinutes: 48 * 60, groups: [one("where", "Where", undefined, [c("trousers", "Trousers"), c("skirt-or-dress", "Skirt or dress", 5), c("coat", "Coat", 16)])], picture: "new-zip" }),
      p("take-in-a-jacket", "Take in a jacket", "Jackets", 65, "Sides and back, with one fitting.", { leadMinutes: 72 * 60, picture: "take-in-a-jacket" }),
    ],
  },
  other: {
    id: "other", name: "Something else", sampleName: "Your shop",
    about: "",
    hours: week([{ open: h(9), close: h(18) }], [{ open: h(10), close: h(16) }], []),
    prepMinutes: 30, pickup: true,
    delivery: { enabled: false, areas: [], minutes: 30, fee: cents(5), minOrder: 0, freeOver: 0 },
    products: [],
  },
};

export const TRADE_LIST: Trade[] = (["food", "florist", "cafe", "bakery", "tailor", "other"] as const).map((id) => TRADES[id]);

/** Same digits in the new currency's unit: 3.50 dollars become 3.50 pounds, or 350 yen. A start, not an exchange rate. */
function inCurrency(products: Product[], delivery: Delivery, currency: string): { products: Product[]; delivery: Delivery } {
  const digits = digitsOf(currency);
  const move = (n: number) => (digits > 2 ? n * 10 ** (digits - 2) : n);
  return {
    products: structuredClone(products).map((x) => ({
      ...x, price: move(x.price), groups: x.groups.map((g) => ({ ...g, choices: g.choices.map((o) => ({ ...o, delta: move(o.delta) })) })),
    })),
    delivery: { ...structuredClone(delivery), fee: move(delivery.fee), minOrder: move(delivery.minOrder), freeOver: move(delivery.freeOver) },
  };
}

export function shopFrom(trade: Trade, over: Partial<Shop> & Pick<Shop, "slug" | "name" | "createdAt">): Shop {
  const currency = over.currency ?? "USD";
  return {
    trade: trade.id, about: trade.about, phone: "", address: "",
    timezone: "America/New_York", currency, taxIncluded: taxUsuallyIncluded(currency),
    hours: structuredClone(trade.hours), prepMinutes: trade.prepMinutes, pickup: trade.pickup,
    sign: { ...TRADE_SIGN[trade.id] }, ...inCurrency(trade.products, trade.delivery, currency),
    demo: null, pausedUntil: null, revision: 1, ...over,
  };
}

/** Time zone and currency of whoever opens the setup page, as far as their browser tells. */
export const localDefaults = (locale: string, timezone: string) => ({ timezone, currency: currencyFor(locale) });

export const PIZZA_SEED = "tuesday-pizza";
export const FLOWERS_SEED = "fern-street-flowers";

/** The two public example shops. Invented: no such shop, no such door, and numbers reserved for fiction. */
export const SEEDS: Record<string, () => Shop> = {
  [PIZZA_SEED]: () =>
    shopFrom(TRADES.food, {
      slug: PIZZA_SEED, name: "Tuesday Pizza", createdAt: 0, demo: "seed",
      phone: "(212) 555-0142", address: "12 Example Street, Brooklyn, NY", timezone: "America/New_York", currency: "USD",
      sign: { face: "box", palette: "yellow-red", line: "Open on the other days too" },
      delivery: { ...TRADES.food.delivery, areas: ["Greenpoint", "Williamsburg", "Bushwick", "11211", "11222", "11206"] },
    }),
  [FLOWERS_SEED]: () =>
    shopFrom(TRADES.florist, {
      slug: FLOWERS_SEED, name: "Fern Street Flowers", createdAt: 0, demo: "seed",
      phone: "020 7946 0142", address: "3 Example Row, Hackney, London", timezone: "Europe/London", currency: "GBP",
      delivery: { ...TRADES.florist.delivery, areas: ["Hackney", "Dalston", "Shoreditch", "E2", "E8", "E9", "N1"] },
    }),
};
