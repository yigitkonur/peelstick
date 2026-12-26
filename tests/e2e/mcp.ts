import type { APIRequestContext, Page } from "@playwright/test";

type Json = Record<string, any>;

/** A minimal 2026-07-28 client. */
export function client(request: APIRequestContext, slug: string, capabilities: Json = {}) {
  let id = 0;
  const rpc = async (method: string, params: Json = {}): Promise<Json> => {
    const r = await request.post(`/${slug}/mcp`, {
      headers: { accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(params.name ? { "mcp-name": params.name } : {}) },
      data: { jsonrpc: "2.0", id: ++id, method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "e2e", version: "1" }, "io.modelcontextprotocol/clientCapabilities": capabilities } } },
    });
    return { httpStatus: r.status(), ...(await r.json()) };
  };
  const call = async (name: string, args: Json, extra: Json = {}): Promise<Json> => (await rpc("tools/call", { name, arguments: args, ...extra })) as Json;
  const data = async (name: string, args: Json): Promise<Json> => {
    const r = await call(name, args);
    if (!r.result?.structuredContent) throw new Error(JSON.stringify(r));
    return r.result.structuredContent;
  };
  return { rpc, call, data };
}

/** Opens a private copy of an example shop in this browser and returns its slug. */
export async function sandbox(page: Page, kind: "pizzeria" | "florist" = "pizzeria"): Promise<string> {
  await page.goto("/try");
  await page.getByRole("button", { name: `Try the ${kind}` }).click();
  await page.waitForURL(/\/try-[a-z0-9]+\/try/);
  return new URL(page.url()).pathname.split("/")[1]!;
}

/** A page whose live line never comes up, so it goes on showing what it was drawn with. */
export const withoutLiveLine = (page: Page) =>
  page.addInitScript(() => {
    window.WebSocket = class { readyState = 0; send() {} close() {} } as unknown as typeof WebSocket;
  });

/** 2 x (4.50 + 0.75) + 2 x 4 = 18.50, and 4 to bring it. */
export const SLICES = {
  fulfillment: "delivery", area: "Greenpoint",
  items: [{ product_id: "pepperoni-slice", quantity: 2, choices: ["hot-honey"] }, { product_id: "lemonade", quantity: 2 }],
};

export async function fillCustomer(page: Page, who = "Dana Reyes") {
  await page.getByLabel("Your name").fill(who);
  await page.getByLabel("Your phone number").fill("(212) 555-0177");
  const address = page.getByLabel(/^Your address/);
  if (await address.count()) await address.fill("7 Example Avenue, apartment 5");
}

/** The first key on a new slip: minutes for something made now, one button for something planned. */
export const ACCEPT = / min$|^Accept, /;
