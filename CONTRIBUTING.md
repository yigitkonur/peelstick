# Contributing

Bug reports with the steps to see it are the most useful thing. For anything bigger than a fix, open an issue first so nobody builds the same thing twice.

```bash
pnpm install
pnpm dev
pnpm typecheck && pnpm test
pnpm e2e          # needs the dev server running and Playwright's Chromium: npx playwright install chromium
```

Four rules hold the project together:

1. **Rules live in `app/domain` and are pure.** The page, the MCP tool and the confirmation all call the same `priceCart`. Nothing is priced or validated anywhere else.
2. **`workers/shop.ts` is the only writer of an order.** `step()` is the only place its status changes, and `MOVES` in `app/domain/status.ts` says which changes exist.
3. **No MCP tool may accept or return a customer's name, phone or address**, and no tool may confirm an order. `tests/e2e/order.spec.ts` guards this.
4. **Every time goes through the shop's time zone, every amount through its currency.**

Words on the pages are plain American English, in sentence case, the way a person at the counter talks.

If you decide something that a reader of the code would wonder about, add it to [docs/decisions.md](docs/decisions.md): what you saw, what you thought, what you chose, and when to look at it again.
