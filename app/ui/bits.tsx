import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { CartLine, PricedCart } from "~/domain/types";
import { money } from "~/domain/money";
import { FLOWERS_SEED, PIZZA_SEED } from "~/domain/trades";

export const REPOSITORY = "https://github.com/yigitkonur/peelstick";

export function Header({ children }: { children?: ReactNode }) {
  return (
    <header className="top">
      <div className="wrap">
        <Link to="/" className="brand">Peelstick</Link>
        <nav aria-label="Site">
          {children ?? (
            <>
              <Link to="/try">Try it</Link>
              <Link to="/new">Add your shop</Link>
              <a href={REPOSITORY}>GitHub</a>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="foot">
      <div className="wrap">
        <div>
          <Link to="/" className="brand">Peelstick</Link>
          <p style={{ marginTop: 16, maxWidth: "44ch" }}>
            An MCP server and a door sticker for any small shop. Open source. Customers pay the shop, nobody stands in between.
          </p>
        </div>
        <ul>
          <li><Link to="/new">Add your shop</Link></li>
          <li><Link to="/try">Try an order</Link></li>
          <li><Link to={`/${PIZZA_SEED}`}>Example pizzeria</Link></li>
          <li><Link to={`/${FLOWERS_SEED}`}>Example florist</Link></li>
        </ul>
        <div>
          <p><a href={REPOSITORY}>Read the code or run your own</a>. MIT licensed.</p>
          <p style={{ marginTop: 10 }}>The example shops are invented. There is no such pizza, and no such door.</p>
        </div>
      </div>
    </footer>
  );
}

export function useCopy(): [boolean, (text: string) => void] {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [
    done,
    (text) => {
      const ok = () => {
        setDone(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setDone(false), 2200);
      };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(ok, () => fallbackCopy(text) && ok());
      else if (fallbackCopy(text)) ok();
    },
  ];
}

function fallbackCopy(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const ok = document.execCommand("copy");
  area.remove();
  return ok;
}

export function CopyField({ text, shown, label = "Copy" }: { text: string; shown?: string; label?: string }) {
  const [done, copy] = useCopy();
  return (
    <div className="copy">
      <code>{shown ?? text}</code>
      <button type="button" onClick={() => copy(text)} aria-live="polite">{done ? "Copied" : label}</button>
    </div>
  );
}

/** Without a currency the prices stay off, as on a slip for whoever does the work. */
export function Lines({ lines, currency }: { lines: CartLine[]; currency?: string }) {
  return (
    <div>
      {lines.map((l, i) => (
        <div className="line-item" key={i}>
          <b className="num">{l.quantity} x</b>
          <b>{l.name}</b>
          {currency ? <span className="num">{money(l.total, currency)}</span> : <span />}
          {l.choices.length ? <span className="extra">{l.choices.map((c) => c.name).join(", ")}</span> : null}
          {l.note ? <span className="extra">Note: {l.note}</span> : null}
        </div>
      ))}
    </div>
  );
}

export function Totals({ cart }: { cart: PricedCart }) {
  const cash = (n: number) => money(n, cart.currency);
  return (
    <div>
      {cart.fulfillment === "delivery" ? (
        <>
          <div className="total"><span>Items</span><span className="num">{cash(cart.subtotal)}</span></div>
          <div className="total"><span>Delivery</span><span className="num">{cart.deliveryFee ? cash(cart.deliveryFee) : "Free"}</span></div>
        </>
      ) : null}
      <div className="total big"><span>Total</span><span className="num">{cash(cart.total)}</span></div>
      {cart.taxIncluded ? null : <div className="total muted"><span>Sales tax is added when you pay</span></div>}
    </div>
  );
}
