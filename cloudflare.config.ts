import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./workers/app.ts" with { type: "cf-worker" };

// Everything here works without a single variable set. These are read when you start or deploy.
const { DOMAIN, LLM_URL, LLM_MODEL, LLM_KEY } = process.env;

export default defineConfig({
  worker: {
    name: "peelstick",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint,
    observability: { enabled: true },
    // Your own domain, if it is on Cloudflare. Otherwise the shops live on workers.dev.
    domains: DOMAIN ? [DOMAIN] : [],
    env: {
      ASSETS: bindings.assets(),
      MCP_LIMIT: bindings.rateLimit({ namespace: "7240101", simple: { limit: 120, period: 60 } }),
      IP_LIMIT: bindings.rateLimit({ namespace: "7240103", simple: { limit: 600, period: 60 } }),
      FORM_LIMIT: bindings.rateLimit({ namespace: "7240102", simple: { limit: 20, period: 60 } }),
      // The assistant behind the free text on /try. Any endpoint that speaks OpenAI's chat completions.
      LLM_URL: bindings.text(LLM_URL ?? "https://api.anthropic.com/v1/chat/completions"),
      LLM_MODEL: bindings.text(LLM_MODEL ?? "claude-haiku-5-5"),
      // Model calls per day for everyone together.
      LLM_DAILY_CALLS: bindings.text("300"),
      // Its key. A secret that is listed here must exist before anything can be deployed, so it is listed only
      // when you have one: LLM_KEY=... pnpm dev. The README says how to add it to a deployed Worker.
      ...(LLM_KEY ? { LLM_KEY: bindings.secret() } : {}),
    },
    exports: {
      // One object per shop: its menu, its orders and its customers live nowhere else.
      ShopDO: exports.durableObject({ storage: "sqlite" }),
      // One object for the whole site: counters against abuse, and the list of shops.
      DirectoryDO: exports.durableObject({ storage: "sqlite" }),
    },
  },
});
