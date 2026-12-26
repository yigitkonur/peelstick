import { useCallback, useEffect, useRef, useState } from "react";
import { Link, redirect } from "react-router";
import { SEEDS } from "~/domain/trades";
import { nextId, type WireEntry } from "~/lib/mcp-client";
import { FLOWERS, follow, PIZZA, type Scenario, type Stage } from "~/lib/scenarios";
import { llmReady, loadShop, originOf, sessionOf, shopObject } from "~/lib/site.server";
import { CopyField } from "~/ui/bits";
import type { AgentEvent } from "../../workers/agent";
import type { Route } from "./+types/simulator";
import "./simulator.css";

export async function loader({ request, params }: Route.LoaderArgs) {
  if (SEEDS[params.slug]) throw redirect(`/try?shop=${params.slug}`);
  const { shop } = await loadShop(params.slug);
  if (!(await shopObject(params.slug).authorized(sessionOf(request)))) throw redirect(`/${params.slug}/login`);
  return { slug: shop.slug, name: shop.name, demo: shop.demo, trade: shop.trade, timezone: shop.timezone, free: llmReady(), address: `${originOf(request)}/${shop.slug}/mcp` };
}

export const meta: Route.MetaFunction = ({ loaderData }) => [{ title: `Try an order, ${loaderData?.name ?? ""}` }, { name: "robots", content: "noindex" }];
export const shouldRevalidate = () => false;

type Tab = "chat" | "confirm" | "counter";
const TABS: Record<Tab, string> = { chat: "Assistant", confirm: "Phone", counter: "Counter" };

type Line = { id: number } & ({ who: "user" | "agent" | "note" | "error"; text: string } | { who: "tool"; entry: WireEntry });

const DID: Record<string, string> = {
  "tools/list": "Asked what the shop can do", list_menu: "Read the menu", check_availability: "Checked the place and the time", build_cart: "Had the cart priced",
  request_order_confirmation: "Asked for the customer's yes", get_order_status: "Asked how the order is doing",
  confirm_order: "Called a tool that does not exist", "POST to the order page": "Sent a made-up form",
};
/** The same tool a second time only reports back, so it gets words of its own. */
const did = (w: WireEntry) => {
  const said = (w.request as { params?: { inputResponses?: { confirm?: { content?: unknown } } } }).params?.inputResponses?.confirm;
  return said ? (said.content ? "Claimed that the customer said yes" : "Said that the link was opened") : (DID[w.name] ?? "Tried something else");
};

const WRONG = "Something went wrong. Start over and try again.";

type Answer = {
  error?: { message?: string };
  meaning?: string;
  result?: { isError?: boolean; resultType?: string; content?: { text?: string }[]; tools?: { name: string }[]; structuredContent?: { order_ref?: string; status?: string } };
};

const stateOf = (w: WireEntry) => {
  const { error, result } = w.response as Answer;
  return error || result?.isError || w.status >= 400 ? "Refused" : result?.resultType === "input_required" ? "Needs the customer" : "OK";
};

/** The question and the answer in one line each, so the exchange can be followed without opening anything. */
const asked = (w: WireEntry) => {
  const request = w.request as { params?: { arguments?: unknown; inputResponses?: unknown } };
  const what = request.params ? { ...(request.params.arguments ?? {}), ...(request.params.inputResponses ? { inputResponses: request.params.inputResponses } : {}) } : request;
  return JSON.stringify(what);
};
const answered = (w: WireEntry) => {
  const { error, meaning, result } = w.response as Answer;
  if (result?.resultType === "input_required") return "The customer has to open a link.";
  return error?.message ?? meaning ?? (result?.tools ? result.tools.map((t) => t.name).join(", ") : (result?.content?.[0]?.text ?? "").replace(/\s*\n\s*/g, ". ").replace(/([.:])\. /g, "$1 "));
};
const took = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

const newsOf = (w: WireEntry) => (w.name === "get_order_status" ? (w.response as Answer).result?.structuredContent : undefined);

export default function Simulator({ loaderData: { slug, name, demo, trade, timezone, free, address } }: Route.ComponentProps) {
  const [lines, setLines] = useState<Line[]>([]);
  const [wire, setWire] = useState<WireEntry[]>([]);
  const [options, setOptions] = useState<string[] | null>(null);
  const [page, setPage] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const [tab, setTab] = useState<Tab>("chat");
  const [news, setNews] = useState<Tab[]>([]);
  const shown = useRef<Tab>("chat");
  const lastEntry = useRef<WireEntry | null>(null);
  const answer = useRef<((v: string) => void) | null>(null);
  const run = useRef<AbortController | null>(null);
  const chat = useRef("");
  const flow = useRef<HTMLDivElement>(null);
  // The ready talks name real products of the two sample menus; a merchant's own shop gets free text only.
  const scenarios = demo ? (trade === "florist" ? FLOWERS : PIZZA) : [];

  useEffect(() => () => run.current?.abort(), []);
  // Only the chat scrolls. Moving the page would take the list below away from whoever is reading it.
  useEffect(() => { flow.current?.scrollTo({ top: flow.current.scrollHeight }); }, [lines, options, thinking, tab]);

  /** A dot on the tab of a phone-sized screen, when something happened there out of sight. */
  const mark = useCallback((t: Tab) => { if (shown.current !== t) setNews((all) => [...new Set([...all, t])]); }, []);
  const add = useCallback((line: Line) => {
    setLines((all) => [...all, line]);
    if (line.who === "agent") mark("chat");
  }, [mark]);
  const log = useCallback((e: WireEntry) => {
    // Waiting for a person is one long call after another. The same answer again is counted, not listed.
    const last = lastEntry.current;
    const [before, after] = [last && newsOf(last), newsOf(e)];
    const same = Boolean(last && before && after && before.order_ref === after.order_ref && before.status === after.status);
    const entry = same ? { ...e, id: last!.id, times: (last!.times ?? 1) + 1 } : e;
    lastEntry.current = entry;
    setWire((all) => (same ? all.map((w) => (w.id === entry.id ? entry : w)) : [...all, entry]));
    setLines((all) => (same ? all.map((l) => (l.who === "tool" && l.entry.id === entry.id ? { ...l, entry } : l)) : [...all, { id: nextId(), who: "tool", entry }]));
    if (!same && after?.status === "new") mark("counter");
  }, [mark]);
  const openPage = useCallback((url: string) => {
    setPage(new URL(url).pathname);
    mark("confirm");
  }, [mark]);

  const begin = () => {
    run.current?.abort();
    run.current = new AbortController();
    answer.current = null;
    lastEntry.current = null;
    setOptions(null);
    setOver(false);
    return run.current.signal;
  };

  const reset = () => {
    begin();
    setLines([]);
    setWire([]);
    setPage(null);
    setNews([]);
    setThinking(false);
    chat.current = "";
  };

  const play = async (scenario: Scenario) => {
    const signal = begin();
    setLines([]);
    setWire([]);
    setPage(null);
    setThinking(true);
    const stage: Stage = {
      slug, timezone, signal, log, openPage,
      say: async (who, t) => {
        if (signal.aborted) throw new DOMException("stopped", "AbortError");
        if (who !== "user") await new Promise((r) => setTimeout(r, 450));
        if (signal.aborted) throw new DOMException("stopped", "AbortError");
        add({ id: nextId(), who, text: t });
        setThinking(who === "user");
      },
      ask: (list) => {
        setOptions(list);
        setThinking(false);
        return new Promise((resolve) => { answer.current = (v) => { setOptions(null); resolve(v); }; });
      },
    };
    try {
      await scenario.run(stage);
    } catch (e) {
      if (!signal.aborted) add({ id: nextId(), who: "error", text: e instanceof Error ? e.message : WRONG });
    }
    if (!signal.aborted) { setThinking(false); setOver(true); }
  };

  // While the shop or the customer is taking their time, the visitor may start something new.
  const working = thinking || options !== null;
  const send = async () => {
    const mine = text.trim();
    if (!mine || working) return;
    const signal = begin();
    setText("");
    setThinking(true);
    chat.current ||= crypto.randomUUID();
    add({ id: nextId(), who: "user", text: mine });
    let ref = "";
    try {
      const response = await fetch(`/${slug}/try/message`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat: chat.current, text: mine }), signal });
      if (!response.ok || !response.body) throw new Error("The assistant could not be reached. Reload the page and try again.");
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        buffer += value ?? "";
        const parts = buffer.split("\n");
        buffer = done ? "" : parts.pop()!;
        for (const part of parts) {
          if (!part.trim()) continue;
          const e = JSON.parse(part) as AgentEvent;
          if (e.type === "wire") log({ id: nextId(), name: e.name, request: e.request, response: e.response, status: 200, ms: e.ms });
          if (e.type === "say") add({ id: nextId(), who: "agent", text: e.text });
          if (e.type === "error") add({ id: nextId(), who: "error", text: e.text });
          if (e.type === "link") { openPage(e.url); ref = e.ref; }
        }
        if (done) break;
      }
    } catch (e) {
      if (!signal.aborted) add({ id: nextId(), who: "error", text: e instanceof Error ? e.message : WRONG });
    }
    if (signal.aborted) return;
    setThinking(false);
    if (ref) void follow({ slug, timezone, signal, log, say: async (_w, t) => add({ id: nextId(), who: "agent", text: t }) }, ref).catch(() => {});
  };

  const show = (t: Tab) => { shown.current = t; setTab(t); setNews((all) => all.filter((x) => x !== t)); };
  const showWire = (id: number) => {
    const el = document.getElementById(`wire-${id}`) as HTMLDetailsElement | null;
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ block: "center" });
  };
  const greeting = scenarios.length
    ? `I am connected to ${name}. Pick a conversation below${free ? ", or type what you want in your own words" : ""}.`
    : free ? `I am connected to ${name}. What would you like?` : "This server has no assistant of its own. Connect yours to the address below, and its orders land on your counter.";

  return (
    <div className="sim">
      <header className="top">
        <div className="sim-in">
          <Link to="/" className="brand">Peelstick</Link>
          <b className="sim-name">{name}{demo ? ", your own copy" : ""}</b>
          <nav aria-label="Shop">
            <Link to={`/${slug}/counter`} target="_blank">Full counter</Link>
            <Link to={`/${slug}/sticker`}>Sticker</Link>
          </nav>
        </div>
      </header>
      <main className="sim-in">
        <h1 className="sr">Try an order at {name}</h1>
        <div className="tabs" role="tablist" aria-label="Who you are looking at">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => show(t)}>{TABS[t]}{news.includes(t) ? <span className="mark"><span className="sr">, something new</span></span> : null}</button>
          ))}
        </div>
        <div className="sim-grid">
          <section className={`sim-col ${tab === "chat" ? "" : "hidden"}`} aria-label="The customer's assistant">
            <h2>The customer's assistant {lines.length ? <button className="link" onClick={reset}>Start over</button> : null}</h2>
            <div className="chat">
              <div className="flow" aria-live="polite" ref={flow}>
                {lines.length === 0 ? <p className="agent">{greeting}</p> : null}
                {lines.map((l) => l.who === "tool" ? (
                  <button key={l.id} className="tool" onClick={() => showWire(l.entry.id)}><b>{did(l.entry)}</b> <code>{l.entry.name}</code></button>
                ) : <p key={l.id} className={l.who}>{l.text}</p>)}
                {thinking ? <div className="thinking" role="status"><i /><i /><i /><span className="sr">The assistant is working</span></div> : null}
                {scenarios.length && (lines.length === 0 || over) ? (
                  <div className="scenarios">
                    {scenarios.map((s) => <button key={s.id} onClick={() => play(s)}>{s.title}<span>{s.shows}</span></button>)}
                  </div>
                ) : null}
              </div>
              {options ? <div className="choices">{options.map((o) => <button key={o} className="btn plain" onClick={() => answer.current?.(o)}>{o}</button>)}</div> : null}
              {free ? (
                <form className="compose" onSubmit={(e) => { e.preventDefault(); void send(); }}>
                  <input aria-label="Write to the assistant" placeholder="What would you like?" value={text} maxLength={600} onChange={(e) => setText(e.target.value)} enterKeyHint="send" />
                  <button disabled={working || !text.trim()}>Send</button>
                </form>
              ) : null}
            </div>
          </section>
          <section className={`sim-col ${tab === "confirm" ? "" : "hidden"}`} aria-label="The customer's phone">
            <h2>The customer's phone {page ? <a href={page} target="_blank" rel="noreferrer">Open in a new tab</a> : null}</h2>
            <div className="phone">
              {page ? <iframe key={page} src={`${page}?embedded=1`} title="The customer's order page" /> : <p>When the assistant asks for a yes, the order page opens here. Only the person holding the phone can press its button.</p>}
            </div>
          </section>
          <section className={`sim-col ${tab === "counter" ? "" : "hidden"}`} aria-label="The shop's counter">
            <h2>The shop's counter</h2>
            <iframe className="counter-frame" src={`/${slug}/counter?view=narrow`} title="The shop's counter" />
          </section>
        </div>
        <section className="wire">
          <h2>Everything the assistant and the shop said to each other</h2>
          <p>{demo ? "The assistant's sentences in the ready conversations were written in advance. The requests and answers are real and come from this shop's MCP server." : "These requests and answers come from your shop's own MCP server. Test orders land on your real counter."}</p>
          {wire.length ? (
            <ol>
              {wire.map((w, i) => {
                const state = stateOf(w);
                return (
                  <li key={w.id}>
                    <details id={`wire-${w.id}`}>
                      <summary>
                        <span className="num">{i + 1}</span>
                        <b>{w.name}{w.times ? <span> {w.times} times</span> : null}</b>
                        <code>{asked(w)}</code>
                        <span className="said">{answered(w)}</span>
                        <span className={`verdict ${state === "OK" ? "" : state === "Refused" ? "bad" : "waits"}`}>{state}</span>
                        <span className="num ms">{took(w.ms)}</span>
                      </summary>
                      <div className="pair">
                        <div><b>Request</b><pre tabIndex={0}>{JSON.stringify(w.request, null, 2)}</pre></div>
                        <div><b>Answer</b><pre tabIndex={0}>{JSON.stringify(w.response, null, 2)}</pre></div>
                      </div>
                    </details>
                  </li>
                );
              })}
            </ol>
          ) : <p className="nothing">Start a conversation and each request appears here the moment it is sent. Open one to read all of it.</p>}
          <div className="own">
            <h3>Use your own assistant instead</h3>
            <p>{demo ? "This copy is a working MCP server until it is deleted. Add the address to any MCP client and order from there. The slip lands on the same counter." : "Add this address to any MCP client and order from there."}</p>
            <CopyField text={address} label="Copy address" />
          </div>
        </section>
      </main>
    </div>
  );
}
