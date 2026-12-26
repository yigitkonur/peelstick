import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type InputHTMLAttributes, type ReactNode } from "react";
import { fold } from "~/domain/area";
import { clock, clockOf, WEEKDAYS } from "~/domain/hours";
import { digitsOf, MAX_PRICE, parseMoney, plainMoney, symbolOf, taxUsuallyIncluded } from "~/domain/money";
import { FACES, PALETTES } from "~/domain/sign";
import { slugify } from "~/domain/slug";
import { shopFrom, TRADE_LIST, TRADES } from "~/domain/trades";
import type { Interval, Product, SignFace, SignPalette, TradeId } from "~/domain/types";
import { editable, type ShopInput } from "~/domain/validate";
import { SignBoard } from "./sign";
import "./editor.css";

type Change = (patch: Partial<ShopInput>) => void;
type PartId = "sign" | "place" | "hours" | "menu";
/** What keeps the shop from being saved, and where on the page it is. */
export interface EditorProblem { text: string; part: PartId; field?: string }

/** The same four parts for opening a shop and for changing it later. */
export function ShopEditor({ value, onChange, side, fresh = false, problem }: {
  value: ShopInput; onChange: (next: ShopInput) => void; side: ReactNode; fresh?: boolean; problem: EditorProblem | null;
}) {
  const set: Change = (patch) => onChange({ ...value, ...patch });
  // Locked until the page is alive: a price typed before that would show in the box and be lost.
  const [alive, setAlive] = useState(false);
  useEffect(() => setAlive(true), []);
  // The message stands where the mistake is. On a phone the button is a long way below it.
  useEffect(() => {
    if (!problem) return;
    if (problem.field) document.getElementById(problem.field)?.focus({ preventScroll: true });
    document.getElementById(problem.part)?.scrollIntoView();
  }, [problem]);
  const wrong = (part: PartId) => (problem?.part === part ? <p className="notice bad" role="alert">{problem.text}</p> : null);
  return (
    <fieldset className="editor" disabled={!alive}>
      <div>
        <SignPart value={value} set={set} fresh={fresh} wrong={wrong("sign")} />
        <PlacePart value={value} set={set} fresh={fresh} alive={alive} wrong={wrong("place")} />
        <HoursPart value={value} set={set} wrong={wrong("hours")} />
        <MenuPart value={value} set={set} fresh={fresh} wrong={wrong("menu")} />
      </div>
      <aside className="editor-side">{side}</aside>
    </fieldset>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What a trade starts with, in this currency. */
const starter = (trade: TradeId, currency: string) => editable(shopFrom(TRADES[trade], { slug: "", name: "", createdAt: 0, currency }));

const amountsOf = ({ fee, minOrder, freeOver }: ShopInput["delivery"]) => ({ fee, minOrder, freeOver });

/** Same digits, new currency: 9.00 dollars become 9 yen, because 9 is what the owner reads on the screen. */
function sameDigits(from: string, to: string) {
  const by = 10 ** (digitsOf(to) - digitsOf(from));
  return (n: number) => Math.max(-MAX_PRICE, Math.min(MAX_PRICE, Math.round(n * by)));
}

/**
 * Moves the shop to another currency. On a new shop an untouched starter menu (and untouched delivery
 * amounts) are made again for it; whatever the owner has typed keeps its digits.
 */
export function withCurrency(value: ShopInput, currency: string, fresh: boolean): ShopInput {
  const [old, next] = [starter(value.trade, value.currency), starter(value.trade, currency)];
  const move = sameDigits(value.currency, currency);
  const { fee, minOrder, freeOver } = value.delivery;
  return {
    ...value,
    currency,
    taxIncluded: fresh && value.taxIncluded === taxUsuallyIncluded(value.currency) ? taxUsuallyIncluded(currency) : value.taxIncluded,
    products: fresh && same(value.products, old.products)
      ? next.products
      : value.products.map((p) => ({
          ...p, price: move(p.price), groups: p.groups.map((g) => ({ ...g, choices: g.choices.map((c) => ({ ...c, delta: move(c.delta) })) })),
        })),
    delivery: {
      ...value.delivery,
      ...(fresh && same(amountsOf(value.delivery), amountsOf(old.delivery))
        ? amountsOf(next.delivery)
        : { fee: move(fee), minOrder: move(minOrder), freeOver: move(freeOver) }),
    },
  };
}

/** Another trade brings its own starter, but only for the parts the owner has not touched yet. */
function withTrade(value: ShopInput, trade: TradeId): ShopInput {
  const [old, next] = [starter(value.trade, value.currency), starter(trade, value.currency)];
  const out = { ...value, trade };
  const take = <K extends keyof ShopInput>(key: K) => { if (same(value[key], old[key])) out[key] = next[key]; };
  (["sign", "about", "hours", "prepMinutes", "pickup", "delivery", "products"] as const).forEach((key) => take(key));
  return out;
}

function SignPart({ value, set, fresh, wrong }: { value: ShopInput; set: Change; fresh: boolean; wrong: ReactNode }) {
  const pickTrade = (id: TradeId) => set(fresh ? withTrade(value, id) : { trade: id });
  const sign = value.sign;
  return (
    <section className="editor-part" id="sign">
      <h2>Your sign</h2>
      {wrong}
      <div className="field">
        <label htmlFor="name">Shop name</label>
        <input id="name" className="input" value={value.name} maxLength={60} autoComplete="organization" onChange={(e) => set({ name: e.target.value })} />
      </div>
      <fieldset>
        <legend className="label">What do you sell?</legend>
        <div className="trades-light">
          {TRADE_LIST.map((t) => (
            <label className="pick" key={t.id}><input type="radio" name="trade" checked={value.trade === t.id} onChange={() => pickTrade(t.id)} /><span>{t.name}</span></label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Letters</legend>
        <div className="faces">
          {(Object.keys(FACES) as SignFace[]).map((face) => (
            <label className="pick" key={face} title={FACES[face].name}>
              <input type="radio" name="face" aria-label={FACES[face].name} checked={sign.face === face} onChange={() => set({ sign: { ...sign, face } })} />
              <SignBoard name={value.name || TRADES[value.trade].sampleName} sign={{ ...sign, face, line: "" }} height="42cqi" />
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="label">Colors</legend>
        <div className="colors">
          {(Object.keys(PALETTES) as SignPalette[]).map((id) => {
            const p = PALETTES[id];
            return (
              <label className="pick" key={id} title={p.name}>
                <input type="radio" name="palette" aria-label={p.name} checked={sign.palette === id} onChange={() => set({ sign: { ...sign, palette: id } })} />
                <div className="color" style={{ background: p.board, color: p.letter, borderColor: id === "white-navy" ? "var(--rule)" : p.board }}>Aa</div>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="columns-2">
        <div className="field">
          <label htmlFor="line">Small line on the sign</label>
          <input id="line" className="input" value={sign.line} maxLength={40} onChange={(e) => set({ sign: { ...sign, line: e.target.value } })} />
        </div>
        <div className="field">
          <label htmlFor="about">Your shop in one sentence</label>
          <input id="about" className="input" value={value.about} maxLength={200} onChange={(e) => set({ about: e.target.value })} />
        </div>
      </div>
    </section>
  );
}

// Browsers still list a few cities under a name their people no longer use.
const CITY: Record<string, string> = { Calcutta: "Kolkata", Kiev: "Kyiv", Saigon: "Ho Chi Minh City", Rangoon: "Yangon", Katmandu: "Kathmandu" };

/** "America/Argentina/Buenos_Aires" -> America: "Buenos Aires, Argentina" */
function zoneGroups(current: string): [string, { id: string; name: string }[]][] {
  const groups = new Map<string, { id: string; name: string }[]>();
  for (const id of new Set([current, ...Intl.supportedValuesOf("timeZone").filter((z) => z.includes("/"))])) {
    const [region = id, ...rest] = id.split("/");
    const place = rest.map((r) => CITY[r] ?? r.replaceAll("_", " ")).reverse().join(", ");
    const key = place ? region : "Other";
    groups.set(key, [...(groups.get(key) ?? []), { id, name: place || id }]);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b, "en")).map(([k, list]) => [k, list.sort((a, b) => a.name.localeCompare(b.name, "en"))]);
}

const COMMON = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY", "INR"];

function currencyGroups(current: string): [string, { id: string; name: string }[]][] {
  const names = new Intl.DisplayNames("en", { type: "currency" });
  const named = (id: string) => ({ id, name: `${names.of(id) ?? id} (${id})` });
  // Browsers also know money nobody pays with any more, with its years in the name, and gold and test codes.
  const used = ({ id, name }: { id: string; name: string }) => id === current || !(/\d{4}/.test(name) || /^X(?!AF|OF|PF|CD|CG)/.test(id));
  const rest = [...new Set([current, ...Intl.supportedValuesOf("currency")])].filter((id) => !COMMON.includes(id)).map(named).filter(used);
  return [["Common", COMMON.map(named)], ["All others", rest.sort((a, b) => a.name.localeCompare(b.name, "en"))]];
}

/** The long list is the browser's own, so it is filled in only once the page is alive; the server's may differ. */
function LongSelect({ id, value, alive, groups, onPick }: {
  id: string; value: string; alive: boolean; groups: (current: string) => [string, { id: string; name: string }[]][]; onPick: (id: string) => void;
}) {
  const options = useMemo(
    () => alive
      ? groups(value).map(([label, list]) => <optgroup key={label} label={label}>{list.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</optgroup>)
      : <option value={value}>{value}</option>,
    [alive, groups, value],
  );
  return <select id={id} className="input" value={value} onChange={(e) => onPick(e.target.value)}>{options}</select>;
}

function PlacePart({ value, set, fresh, alive, wrong }: { value: ShopInput; set: Change; fresh: boolean; alive: boolean; wrong: ReactNode }) {
  const { delivery } = value;
  const setDelivery = (patch: Partial<ShopInput["delivery"]>) => set({ delivery: { ...delivery, ...patch } });

  // The clock on the shop's wall is the quickest check that the zone is right.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(timer);
  }, []);

  // Yen have no cents, so stepping through the list past yen would round every price for good.
  // Until the owner changes a price, every pick starts from the prices as they were before the first one.
  const before = useRef<{ from: Pick<ShopInput, "currency" | "products"> & { amounts: ReturnType<typeof amountsOf> }; gave: ShopInput } | null>(null);
  const [kept, setKept] = useState(false);
  const pickCurrency = (currency: string) => {
    const last = before.current;
    const from = last && last.gave.products === value.products && same(amountsOf(last.gave.delivery), amountsOf(delivery))
      ? last.from
      : { currency: value.currency, products: value.products, amounts: amountsOf(delivery) };
    const moved = withCurrency({ ...value, currency: from.currency, products: from.products, delivery: { ...delivery, ...from.amounts } }, currency, fresh);
    const gave = currency === from.currency ? { ...moved, products: from.products, delivery: { ...delivery, ...from.amounts } } : moved;
    before.current = { from, gave };
    setKept(currency !== from.currency && value.products.length > 0 && !(fresh && same(gave.products, starter(value.trade, currency).products)));
    set({ currency, products: gave.products, delivery: gave.delivery, taxIncluded: withCurrency(value, currency, fresh).taxIncluded });
  };

  return (
    <section className="editor-part" id="place">
      <h2>Place and delivery</h2>
      {wrong}
      <div className="field">
        <label htmlFor="address">Address</label>
        <input id="address" className="input" autoComplete="street-address" maxLength={160} value={value.address} aria-describedby="address-hint" onChange={(e) => set({ address: e.target.value })} />
        <small id="address-hint">One line, the way you would tell a customer.</small>
      </div>
      <div className="columns-2">
        <div className="field">
          <label htmlFor="phone">Shop phone</label>
          <input id="phone" className="input" type="tel" autoComplete="tel" maxLength={24} value={value.phone} onChange={(e) => set({ phone: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="timezone">Time zone</label>
          <LongSelect id="timezone" value={value.timezone} alive={alive} groups={zoneGroups} onPick={(timezone) => set({ timezone })} />
          <small>{now ? `The clock on your wall says ${clock(now, value.timezone)}.` : "Your opening hours follow it."}</small>
        </div>
        <div className="field">
          <label htmlFor="currency">Currency</label>
          <LongSelect id="currency" value={value.currency} alive={alive} groups={currencyGroups} onPick={pickCurrency} />
          {kept ? <small role="status">The numbers stayed the same. Check your prices and the delivery fee.</small> : null}
        </div>
        <div className="tax">
          <label className="switch"><input type="checkbox" checked={value.taxIncluded} onChange={(e) => set({ taxIncluded: e.target.checked })} />Prices include tax</label>
          {value.taxIncluded ? null : <small>Customers read that sales tax is added when they pay.</small>}
        </div>
      </div>
      <div className="sides">
        <label className="switch"><input type="checkbox" checked={value.pickup} onChange={(e) => set({ pickup: e.target.checked })} />Customers can pick up</label>
        <label className="switch"><input type="checkbox" checked={delivery.enabled} onChange={(e) => setDelivery({ enabled: e.target.checked })} />We deliver</label>
      </div>
      {delivery.enabled ? (
        <>
          <Chips id="areas" label="Where do you deliver?" listLabel="Delivery areas" values={delivery.areas} onChange={(areas) => setDelivery({ areas })}
            most={MAX_AREAS} longest={60} tooLong="One area has 60 characters at most. Put a comma between two areas." tooMany={`${MAX_AREAS} areas are the most a shop can have.`}
            example="Greenpoint, 11222" hint="Neighborhoods, towns or postal codes, with a comma or Enter after each. Assistants can only choose from this list, so write them the way your customers do." />
          <div className="columns-2">
            <Minutes label="Minutes from your counter to a door" value={delivery.minutes} onChange={(minutes) => setDelivery({ minutes })} />
            <Money label="Delivery fee" currency={value.currency} value={delivery.fee} onChange={(fee) => setDelivery({ fee })} />
            <Money label="Smallest order you deliver" currency={value.currency} value={delivery.minOrder} onChange={(minOrder) => setDelivery({ minOrder })} />
            <Money label="Free delivery from" hint="0 means delivery is never free." currency={value.currency} value={delivery.freeOver} onChange={(freeOver) => setDelivery({ freeOver })} />
          </div>
        </>
      ) : null}
    </section>
  );
}

const MAX_AREAS = 80;
const BETWEEN = /[,;\n\r\t\u3001\uff0c]+/; // also the commas of Japanese and Chinese keyboards

type ChipsProps = {
  id: string; label: string; listLabel: string; values: string[]; onChange: (next: string[]) => void;
  most: number; longest: number; tooLong: string; tooMany: string; example: string; hint: string;
};
function Chips({ id, label, listLabel, values, onChange, most, longest, tooLong, tooMany, example, hint }: ChipsProps) {
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const add = (raw: string) => {
    const next = [...values];
    const left: string[] = [];
    let problem: string | null = null;
    for (const part of raw.split(BETWEEN).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean)) {
      if (next.some((a) => fold(a) === fold(part))) continue;
      if (part.length > longest) problem = tooLong;
      else if (next.length >= most) problem = tooMany;
      else { next.push(part); continue; }
      left.push(part);
    }
    if (next.length > values.length) onChange(next);
    setText(left.join(", "));
    setNote(problem);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="areas" onClick={(e) => e.target === e.currentTarget && input.current?.focus()}>
        {values.length ? (
          <ul aria-label={listLabel}>
            {values.map((value) => (
              <li key={value}>{value}<button type="button" aria-label={`Remove ${value}`} onClick={() => { onChange(values.filter((v) => v !== value)); input.current?.focus(); }}><svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true"><path d="M1 1l9 9M10 1l-9 9" stroke="currentColor" strokeWidth="2" /></svg></button></li>
            ))}
          </ul>
        ) : null}
        <input
          id={id} ref={input} value={text} autoComplete="off" enterKeyHint="done" aria-describedby={`${id}-hint`} aria-invalid={note ? true : undefined}
          placeholder={values.length ? "Add another" : example}
          onChange={(e) => {
            // Phone keyboards report no key for a comma, so look at the text. While a Japanese word is being put together, wait.
            if (BETWEEN.test(e.target.value) && !(e.nativeEvent as InputEvent).isComposing) add(e.target.value);
            else { setText(e.target.value); setNote(null); }
          }}
          onCompositionEnd={(e) => { if (BETWEEN.test(e.currentTarget.value)) add(e.currentTarget.value); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add(text); } }}
          onPaste={(e) => {
            // A one-line field swallows line breaks, and a pasted column would become one long word.
            const pasted = e.clipboardData.getData("text");
            if (!BETWEEN.test(pasted.trim())) return;
            e.preventDefault();
            add(`${text},${pasted}`);
          }}
          onBlur={() => add(text)}
        />
      </div>
      {note ? <span className="field-error" role="status">{note}</span> : null}
      <small id={`${id}-hint`}>{hint}</small>
    </div>
  );
}

type Plain = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">;

/** A text field that hands over a number as soon as the text is one, and says so when it goes back to the last good one. */
function NumberInput({ value, onChange, read, show, wrong, ...rest }: Plain & {
  value: number; onChange: (v: number) => void; read: (text: string) => number | null; show: (v: number) => string; wrong: string;
}) {
  const [text, setText] = useState(show(value));
  const [bad, setBad] = useState(false);
  const [undone, setUndone] = useState(false);
  // Only follow changes that came from outside this field, a new currency among them.
  const written = show(value);
  useEffect(() => {
    if (read(text) !== value) setText(written);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [written]);
  return (
    <>
      <input
        {...rest} className="input num" value={text} aria-invalid={bad || undefined}
        onChange={(e) => {
          const v = read(e.target.value);
          setText(e.target.value);
          setBad(v === null);
          setUndone(false);
          if (v !== null) onChange(v);
        }}
        onBlur={() => { setText(written); setUndone(bad); setBad(false); }}
      />
      {undone ? <span className="field-error" role="status">{wrong} Back to {written}.</span> : null}
    </>
  );
}

function PriceInput({ currency, signed = false, ...rest }: Plain & { currency: string; value: number; onChange: (v: number) => void; signed?: boolean }) {
  const symbol = symbolOf(currency);
  const read = (text: string) => {
    // An option may also make the product cheaper: "-2".
    const less = signed && /^\s*[-\u2212]/.test(text);
    const amount = /^\s*[-\u2212]/.test(text) && !less ? null : parseMoney(text.replace(/^\s*[-\u2212]/, ""), currency);
    return amount === null ? null : less && amount ? -amount : amount;
  };
  return (
    <div className="price-input" style={{ "--symbol": symbol.length } as CSSProperties}>
      <span aria-hidden="true">{symbol}</span>
      <NumberInput {...rest} inputMode={signed ? "text" : "decimal"} read={read} show={(v) => plainMoney(v, currency)} wrong="That is not a price." />
    </div>
  );
}

function Money({ label, hint, ...rest }: { label: string; hint?: string; currency: string; value: number; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <PriceInput id={id} {...rest} />
      {hint ? <small>{hint}</small> : null}
    </div>
  );
}

const readMinutes = (text: string) => (/^\s*\d{1,4}\s*$/.test(text) && Number(text) <= 1440 ? Number(text) : null);

function Minutes({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <NumberInput id={id} inputMode="numeric" value={value} onChange={onChange} read={readMinutes} show={String} wrong="Type minutes, 1440 at most." />
    </div>
  );
}

const HALF_HOURS = Array.from({ length: 48 }, (_, i) => i * 30);

function HoursPart({ value, set, wrong }: { value: ShopInput; set: Change; wrong: ReactNode }) {
  const setDay = (day: number, next: Interval[]) => set({ hours: value.hours.map((d, i) => (i === day ? next : d)) });
  const change = (day: number, part: "open" | "close", minutes: number) => {
    const now = value.hours[day]![0]!;
    const open = part === "open" ? minutes : now.open;
    let close = part === "close" ? minutes : now.close % 1440;
    // Closing at 2 am after opening at 11 am means the night, not a mistake.
    if (close <= open) close += 1440;
    setDay(day, [{ open, close }]);
  };
  const first = value.hours.findIndex((d) => d.length > 0);
  return (
    <section className="editor-part" id="hours">
      <h2>Hours</h2>
      {wrong}
      <p>The hours you work. Orders can come in at any time, and one that comes in while you are closed waits for the next opening.</p>
      <div>
        {value.hours.map((day, i) => (
          <div className="day" key={i}>
            <label className="switch"><input type="checkbox" checked={day.length > 0} onChange={(e) => setDay(i, e.target.checked ? structuredClone(value.hours[first] ?? [{ open: 540, close: 1140 }]) : [])} />{WEEKDAYS[i]}</label>
            {day[0] ? (
              <div className="hours">
                <select className="input" aria-label={`${WEEKDAYS[i]} opens`} value={day[0].open} onChange={(e) => change(i, "open", Number(e.target.value))}>{HALF_HOURS.map((m) => <option key={m} value={m}>{clockOf(m)}</option>)}</select>
                <span aria-hidden="true">to</span>
                <select className="input" aria-label={`${WEEKDAYS[i]} closes`} value={day[0].close % 1440} onChange={(e) => change(i, "close", Number(e.target.value))}>{HALF_HOURS.map((m) => <option key={m} value={m}>{clockOf(m)}</option>)}</select>
                {day[0].close > 1440 ? <span className="muted">the next day</span> : null}
                {i === first ? <button type="button" className="link" onClick={() => set({ hours: value.hours.map(() => structuredClone(day)) })}>Copy to every day</button> : null}
              </div>
            ) : <span className="muted">Closed</span>}
          </div>
        ))}
      </div>
      <div style={{ maxWidth: 320 }}>
        <Minutes label="Minutes an order usually takes to make" value={value.prepMinutes} onChange={(prepMinutes) => set({ prepMinutes })} />
      </div>
    </section>
  );
}

function freeId(name: string, used: string[]): string {
  const base = slugify(name) || "item";
  let id = base;
  for (let n = 2; used.includes(id); n++) id = `${base}-${n}`;
  return id;
}

function MenuPart({ value, set, fresh, wrong }: { value: ShopInput; set: Change; fresh: boolean; wrong: ReactNode }) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [added, setAdded] = useState(0);
  const products = value.products;
  const put = (i: number, patch: Partial<Product>) => set({ products: products.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const add = () => {
    const id = freeId("new-item", products.map((p) => p.id));
    set({ products: [...products, { id, name: "", note: "", category: products.at(-1)?.category ?? "Menu", price: 0, unit: "each", groups: [], leadMinutes: 0, soldOut: false, allergens: [] }] });
    setOpenId(products.length);
    setAdded((n) => n + 1);
  };
  useEffect(() => {
    if (added) document.getElementById(`product-${products.length - 1}`)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [added]);
  return (
    <section className="editor-part" id="menu">
      <h2>Menu and prices</h2>
      {wrong}
      <p>{!products.length ? "Add what you sell, or the jobs you do." : fresh ? "A starter menu for your trade. Correct the prices and take out what you do not sell." : "Sold out for today? Leave it here and switch it off at the counter."}</p>
      <div>
        {products.map((p, i) => (
          <div className="menu-row" key={i}>
            <div className="menu-main">
              {p.picture ? <img src={`/products/${p.picture}.webp`} alt="" /> : <span className="no-picture" />}
              <input id={`product-${i}`} className="input" aria-label="Product name" placeholder="Product name" maxLength={60} value={p.name}
                onChange={(e) => put(i, { name: e.target.value, ...(/^new-item/.test(p.id) || p.id === freeId(p.name, products.filter((x) => x !== p).map((x) => x.id)) ? { id: freeId(e.target.value, products.filter((x) => x !== p).map((x) => x.id)) } : {}) })} />
              <PriceInput aria-label={`Price of ${p.name || "the new product"}`} currency={value.currency} value={p.price} onChange={(price) => put(i, { price })} />
              <button type="button" className="link" aria-expanded={openId === i} aria-label={`${openId === i ? "Close" : "Edit"} ${p.name || "the new product"}`} onClick={() => setOpenId(openId === i ? null : i)}>{openId === i ? "Close" : "Edit"}</button>
            </div>
            {openId === i ? <ProductDetail product={p} edible={value.trade !== "florist" && value.trade !== "tailor"} currency={value.currency} put={(patch) => put(i, patch)} remove={() => { set({ products: products.filter((_, k) => k !== i) }); setOpenId(null); }} categories={[...new Set(products.map((x) => x.category))]} /> : null}
          </div>
        ))}
      </div>
      <button type="button" className="btn plain" style={{ justifySelf: "start" }} onClick={add}>Add a product</button>
    </section>
  );
}

function ProductDetail({ product: p, edible, currency, put, remove, categories }: { product: Product; edible: boolean; currency: string; put: (patch: Partial<Product>) => void; remove: () => void; categories: string[] }) {
  const list = useId();
  const used = () => p.groups.flatMap((g) => g.choices.map((c) => c.id));
  const setGroup = (gi: number, patch: Partial<Product["groups"][number]>) => put({ groups: p.groups.map((g, k) => (k === gi ? { ...g, ...patch } : g)) });
  return (
    <div className="menu-detail">
      <div className="field"><label>Description<input className="input" style={{ marginTop: 6, fontWeight: 400 }} maxLength={160} value={p.note} onChange={(e) => put({ note: e.target.value })} /></label></div>
      <div className="columns-3">
        <div className="field"><label>Section of the menu<input className="input" style={{ marginTop: 6, fontWeight: 400 }} list={list} maxLength={40} value={p.category} onChange={(e) => put({ category: e.target.value })} /></label><datalist id={list}>{categories.map((c) => <option key={c} value={c} />)}</datalist></div>
        <div className="field"><label>Sold by<input className="input" style={{ marginTop: 6, fontWeight: 400 }} maxLength={16} value={p.unit} onChange={(e) => put({ unit: e.target.value })} /></label></div>
        <div className="field">
          <label>Extra time to make it<select className="input" style={{ marginTop: 6, fontWeight: 400 }} value={p.leadMinutes} onChange={(e) => put({ leadMinutes: Number(e.target.value) })}>
            {[...new Set([0, 10, 20, 30, 60, 120, 180, 1440, 2880, 4320, p.leadMinutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m === 0 ? "None" : m < 60 ? `${m} minutes` : m < 1440 ? `${m / 60} ${m === 60 ? "hour" : "hours"}` : `${m / 1440} ${m === 1440 ? "day" : "days"}`}</option>)}
          </select></label>
        </div>
      </div>
      {edible || p.allergens.length ? (
        <Chips id={`${list}-allergens`} label="Allergens in it" listLabel="Allergens" values={p.allergens} onChange={(allergens) => put({ allergens })}
          most={14} longest={20} tooLong="One allergen has 20 characters at most. Put a comma between two." tooMany="14 allergens are the most a product can have."
          example="gluten, milk" hint="Assistants repeat this list. If you leave it empty, they tell an allergic customer to call you." />
      ) : null}
      {p.groups.map((g, gi) => (
        <div className="group" key={gi}>
          <div className="option">
            <input className="input" aria-label="Name of this choice" style={{ fontWeight: 700 }} maxLength={40} value={g.name} onChange={(e) => setGroup(gi, { name: e.target.value })} />
            <label className="switch" style={{ fontSize: 15, fontWeight: 550, gridColumn: "2 / -1" }}><input type="checkbox" checked={g.min > 0} onChange={(e) => setGroup(gi, e.target.checked ? { min: 1, max: 1 } : { min: 0, max: Math.max(1, g.choices.length), fallback: undefined })} />Customer must pick one</label>
          </div>
          <div>
            {g.choices.map((c, ci) => {
              const setChoice = (patch: Partial<typeof c>) => setGroup(gi, { choices: g.choices.map((x, k) => (k === ci ? { ...x, ...patch } : x)) });
              return (
                <div className="option" key={ci}>
                  <input className="input" aria-label="Option" maxLength={60} value={c.name} onChange={(e) => setChoice({ name: e.target.value })} />
                  <PriceInput aria-label={`Extra for ${c.name || "the new option"}`} currency={currency} signed value={c.delta} onChange={(delta) => setChoice({ delta })} />
                  <button type="button" className="link" onClick={() => g.choices.length > 1 ? setGroup(gi, { choices: g.choices.filter((_, k) => k !== ci), ...(g.fallback === c.id ? { fallback: undefined } : {}) }) : put({ groups: p.groups.filter((_, k) => k !== gi) })}>Remove</button>
                </div>
              );
            })}
          </div>
          <button type="button" className="link" style={{ justifySelf: "start" }} onClick={() => setGroup(gi, { choices: [...g.choices, { id: freeId("option", used()), name: "", delta: 0 }], ...(g.min === 0 ? { max: g.choices.length + 1 } : {}) })}>Add an option</button>
        </div>
      ))}
      <div style={{ display: "flex", gap: 24, flexWrap: "wrap" }}>
        <button type="button" className="link" onClick={() => put({ groups: [...p.groups, { id: freeId("choice", p.groups.map((g) => g.id)), name: "Size", min: 1, max: 1, choices: [{ id: freeId("option", used()), name: "", delta: 0 }] }] })}>Add a choice, such as size</button>
        <button type="button" className="link" style={{ color: "var(--act-deep)" }} onClick={remove}>Take it off the menu</button>
      </div>
    </div>
  );
}

/** Turns the first schema complaint into a sentence and the part of the page it belongs to. */
export function firstProblem(issues: { path: PropertyKey[]; message: string }[], value: ShopInput): EditorProblem {
  const { path, message } = issues[0] ?? { path: [], message: "Something is not filled in right." };
  const [root, index, key] = path;
  if (root === "products") {
    if (typeof index !== "number") return { text: message, part: "menu" };
    const name = value.products[index]?.name.trim();
    if (!name) return { text: `Product ${index + 1} has no name. Type one or take it off the menu.`, part: "menu", field: `product-${index}` };
    return { text: `${name}: ${key === "unit" ? "say how it is sold, for example each" : message}`, part: "menu", field: `product-${index}` };
  }
  if (root === "hours" || root === "prepMinutes") return { text: message, part: "hours" };
  if (root === "delivery") return { text: message, part: "place", field: "areas" };
  if (root === "pickup") return { text: message, part: "place" };
  if (root === "address" || root === "phone" || root === "timezone" || root === "currency") return { text: message, part: "place", field: root };
  return { text: message, part: "sign", ...(root === "name" ? { field: "name" } : {}) };
}
