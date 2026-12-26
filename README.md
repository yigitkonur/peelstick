<p align="center">
  <a href="https://peelstick.endpoints.lol"><img src="docs/images/door.jpg" alt="A pink shop door with a QR sticker on the glass that says Agents welcome" width="100%"></a>
</p>

# Peelstick

**An MCP server for the shop on your corner. It comes as a door sticker.**

A pizzeria, a florist or a tailor types in a menu and prints a sticker. A customer scans it, adds the shop to Claude, ChatGPT or whatever they use, and from then on can say "two pepperoni slices from Tuesday Pizza" at any hour. The assistant builds the cart. The customer checks it on a page of their own and presses the button. The slip drops in at the counter.

[Live demo](https://peelstick.endpoints.lol) | [Play customer and shop](https://peelstick.endpoints.lol/try) | [Why it is built this way](docs/decisions.md)

## Order a pizza that does not exist

The example shop is invented, its server is not. Add it to your own assistant:

```bash
claude mcp add --transport http tuesday-pizza https://peelstick.endpoints.lol/tuesday-pizza/mcp
```

Then ask for lunch. Or use the [button for claude.ai](https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Tuesday%20Pizza&connectorUrl=https%3A%2F%2Fpeelstick.endpoints.lol%2Ftuesday-pizza%2Fmcp), or the [shop's page](https://peelstick.endpoints.lol/tuesday-pizza) for ChatGPT, Cursor, VS Code, Codex, Gemini CLI, Goose and LM Studio.

<p align="center"><img src="docs/images/order.gif" alt="An order from the first message to the slip at the counter" width="100%"></p>

## What a shop gets

- **An MCP server** at `/<shop>/mcp`: menu, stock, hours, delivery areas, carts, order status.
- **A sticker for the door** with its own sign and a QR code, plus a business card, a counter card and a round one for bags. SVG and print-ready PDF.
- **A counter screen** where confirmed orders drop in live, with a bell. One tap closes what is sold out, and every assistant knows a second later.
- **Orders while it is closed.** They are written for the next opening, and the customer is told so before they agree.

Any currency, any time zone, prices with or without tax. No account and no e-mail: the shop gets one key.

## Five tools, and none of them places an order

```
assistant                     shop                            customer                   counter

list_menu            ──────►  menu, stock, hours
check_availability   ──────►  area, time, stock
build_cart           ──────►  priced cart
request_order_
  confirmation       ──────►  a link  ─────────────────────►  reads the cart,
                                                              types name and address,
                              priced once more, compared  ◄─  presses the button
                              with what they saw
                              order is real  ──────────────────────────────────────────►  slip
get_order_status     ◄──────  accepted, 12:30 pm          ◄─────────────────────────────  accept
```

An assistant that misunderstands should not be able to send forty pizzas to somebody's door. So:

- There is no tool that confirms. Saying "the customer agreed" changes nothing, because the shop looks at its own record.
- There is no field for a name, a phone number or an address. The customer types those on their own page and the assistant never sees them.
- The price is calculated when the cart is built, when the page opens and when the button is pressed. If it moved, the customer is asked again.

The honest limit: a program that opens the page and fills in the form like a person can press that button. Without SMS or a card nobody can tell the two apart. The second check is the shop, which sees a phone number and can call it.

## Run it

```bash
git clone https://github.com/yigitkonur/peelstick && cd peelstick
pnpm install
pnpm dev          # http://localhost:5173
```

Nothing to configure. Node 24 or newer.

### Put it online

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/yigitkonur/peelstick)

or from a terminal:

```bash
npx cf auth login
DOMAIN=shops.example.com pnpm run deploy     # leave DOMAIN out to use workers.dev
```

It is one Worker with SQLite-backed Durable Objects. One deployment can host a single shop or a whole street.

The assistant at `/try` has ready conversations that always work. To type to it freely you need a key for a model, behind any endpoint that speaks OpenAI's chat completions. Without one the text field is simply not there.

```bash
LLM_KEY=sk-... pnpm dev                                                          # on your machine
npx cf workers secrets update LLM_KEY --worker peelstick --type secret_text --text sk-...   # online, once
```

It uses Claude Haiku at Anthropic. Set `LLM_URL` and `LLM_MODEL` when you start or deploy to use something else.

## How it is put together

| Path | What |
|---|---|
| `app/domain/` | The rules, pure and tested: hours, prices, areas, order states, starter menus, install links |
| `workers/mcp.ts` | The MCP server and its five tools |
| `workers/shop.ts` | One Durable Object per shop: menu, carts, orders, customers, key, live sockets |
| `workers/app.ts` | Entry: MCP, server card, AI catalog, sockets, then the pages |
| `app/print/` | One description of a sticker in millimeters, two writers: SVG and PDF |
| `app/routes/` | The pages. React Router on Workers |

It speaks MCP `2026-07-28` (stateless, with the confirmation page as a URL elicitation) and answers clients from `2025-03-26` on, which get the link as an ordinary result.

```bash
pnpm typecheck && pnpm test
pnpm e2e                                   # against a running server
BASE=https://shops.example.com pnpm e2e    # or against yours
```

## Not there yet

- No payment. Customers pay the shop at the door or at the counter.
- No way back in for an owner who loses the key and the browser.
- Orders, not appointments: a barber can use the menu but not a calendar.
- The pages are in English. Menus can be in any language, and the assistant speaks the customer's.
- Stickers have letters for Latin alphabets only.

Issues and pull requests are welcome, [CONTRIBUTING.md](CONTRIBUTING.md) is short.

## License

[MIT](LICENSE). Fonts: Archivo, Sansita and a cut of Yesteryear named Peelstick Brush, all under the SIL Open Font License, texts in `public/fonts`. The product pictures and the shopfront are generated. The example shops, their addresses and their phone numbers are fictional.
