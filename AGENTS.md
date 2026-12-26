# For coding agents

Read [CONTRIBUTING.md](CONTRIBUTING.md): the four rules there are not negotiable. Then [docs/decisions.md](docs/decisions.md) before you change how something behaves.

- `pnpm typecheck && pnpm test` is the fast check. `pnpm e2e` runs a whole order through a real browser and the real protocol against a running server.
- Look at what you changed: `node scripts/shots.mjs http://localhost:5173 screens` walks every page at phone and desktop width.
- Try the MCP server like a client would: `npx @modelcontextprotocol/inspector` with `http://localhost:5173/tuesday-pizza/mcp`.
- The two example shops are created on first sight from `SEEDS` in `app/domain/trades.ts`. Change them and bump `SEED_VERSION` in `workers/shop.ts`, or live ones keep the old menu.
- Locally, `env.ASSETS` answers requests for `http://localhost` only.
