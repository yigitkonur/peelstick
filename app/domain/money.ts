import type { Minor } from "./types";

/** Above this a price is a typing mistake. Keeps every sum of a full cart an exact integer. */
export const MAX_PRICE = 10_000_000_000;

const formatters = new Map<string, Intl.NumberFormat>();

function formatter(currency: string): Intl.NumberFormat {
  let f = formatters.get(currency);
  if (!f) {
    f = new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" });
    formatters.set(currency, f);
  }
  return f;
}

/** 2 for dollars, 0 for yen, 3 for Kuwaiti dinar. */
export const digitsOf = (currency: string) => formatter(currency).resolvedOptions().maximumFractionDigits ?? 2;

export function validCurrency(currency: string): boolean {
  return /^[A-Z]{3}$/.test(currency) && Intl.supportedValuesOf("currency").includes(currency);
}

/** (1250, "USD") -> 12.5, for the wire, where a program reads it. */
export const major = (minor: Minor, currency: string) => minor / 10 ** digitsOf(currency);

/** (1250, "USD") -> "$12.50", (1200, "JPY") -> "¥1,200" */
export const money = (minor: Minor, currency: string) => formatter(currency).format(major(minor, currency));

/** "$", "£", "₺": what stands next to a price field. */
export const symbolOf = (currency: string) =>
  formatter(currency).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;

/** What an owner types into a price field: "12", "12.5", "12,50", "$1,250.00", "1.250,00 €". null = not a price. */
export function parseMoney(text: string, currency: string): Minor | null {
  const digits = digitsOf(currency);
  // A currency sign or word may stand before or after the number, but nothing in the middle of it.
  let t = text.trim().replace(/^[^\d.,-]+/, "").replace(/[^\d.,]+\.?$/, "").replace(/(?<=\d)[\s'\u2019](?=\d)/g, "");
  if (/^[.,]\d/.test(t)) t = "0" + t;
  if (!/^\d+([.,]\d+)*$/.test(t)) return null;

  const last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  const mark = t[last];
  const after = last < 0 ? 0 : t.length - last - 1;
  const alone = last >= 0 && t.indexOf(mark!) === last;
  // The last mark is a decimal one if it stands there once and no more digits follow than the currency has.
  const decimal = alone && after <= digits;
  const whole = decimal ? t.slice(0, last) : t;
  const rest = decimal ? t.slice(last + 1) : "";
  // The other marks part thousands: 1,250,000 or, in India, 12,50,000. One kind only, and not the decimal one.
  if (/[.,]/.test(whole)) {
    const used = new Set(whole.match(/[.,]/g));
    if (used.size > 1 || (decimal && used.has(mark!)) || !/^[1-9]\d{0,2}([.,]\d{3})+$|^[1-9]\d?([.,]\d{2})+[.,]\d{3}$/.test(whole)) return null;
  }
  const value = Number(whole.replace(/[.,]/g, "") + rest.padEnd(digits, "0"));
  return Number.isSafeInteger(value) && value <= MAX_PRICE ? value : null;
}

/** For a price field: 1250 -> "12.50", 1200 -> "12" */
export function plainMoney(minor: Minor, currency: string): string {
  const value = major(minor, currency);
  return Number.isInteger(value) ? String(value) : value.toFixed(digitsOf(currency));
}

// Where the browser tells a region but not its money. Everything else starts with dollars and is one click away.
const BY_REGION: Record<string, string> = {
  GB: "GBP", IE: "EUR", DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", BE: "EUR", AT: "EUR", PT: "EUR", FI: "EUR", GR: "EUR",
  CA: "CAD", AU: "AUD", NZ: "NZD", IN: "INR", JP: "JPY", KR: "KRW", BR: "BRL", MX: "MXN", TR: "TRY", CH: "CHF", SE: "SEK", NO: "NOK",
  DK: "DKK", PL: "PLN", CZ: "CZK", ZA: "ZAR", SG: "SGD", AE: "AED", ID: "IDR", PH: "PHP", TH: "THB", VN: "VND", IL: "ILS", UA: "UAH",
};

/** "en-GB" -> "GBP" */
export function currencyFor(locale: string): string {
  try {
    return BY_REGION[new Intl.Locale(locale).maximize().region ?? ""] ?? "USD";
  } catch {
    return "USD";
  }
}

/** Where shelf prices are normally shown before tax. */
export const taxUsuallyIncluded = (currency: string) => !["USD", "CAD"].includes(currency);
