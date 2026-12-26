import { env, exports } from "cloudflare:workers";
import { hostHeaderValidationResponse, localhostAllowedHostnames, localhostAllowedOrigins, originValidationResponse } from "@modelcontextprotocol/server";
import { createRequestHandler } from "react-router";
import { validSlug } from "../app/domain/slug";
import type { Shop } from "../app/domain/types";
import { FLOWERS_SEED, PIZZA_SEED } from "../app/domain/trades";
import { describe, mcpFetch, PROTOCOLS, SERVER_VERSION, serverName } from "./mcp";

export { ShopDO } from "./shop";
export { DirectoryDO } from "./directory";

const pages = createRequestHandler(() => import("virtual:react-router/server-build"), import.meta.env.MODE);

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, accept, authorization, mcp-protocol-version, mcp-method, mcp-name, mcp-session-id, last-event-id",
  "access-control-expose-headers": "mcp-protocol-version, www-authenticate",
  "access-control-max-age": "86400",
};

const document = (body: unknown, type: string) =>
  new Response(JSON.stringify(body, null, 2), { headers: { "content-type": type, "cache-control": "public, max-age=300", ...CORS } });
const refuse = (status: number, message: string, headers = {}) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }, { status, headers: { ...CORS, "cache-control": "no-store", ...headers } });
const noShop = () => refuse(404, "There is no shop at this address.");

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const [, first = "", second = "", third = ""] = url.pathname.split("/");

    const machine = url.pathname === "/.well-known/ai-catalog.json" || second === "mcp" || (second === "live" && !third);
    if (machine) {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
      const ip = request.headers.get("cf-connecting-ip") ?? "local";
      // Per visitor over all shops; mcp() counts per shop as well.
      if (!(await env.IP_LIMIT.limit({ key: ip })).success) return refuse(429, "Too many requests", { "retry-after": "30" });
      if (first === ".well-known") return catalog(url.origin);
      if (!validSlug(first)) return noShop();
      if (second === "live") return live(request, url, first);
      if (!third) return mcp(request, url, first, ip);
      if (third !== "server-card") return refuse(404, "Not found");
      const found = await exports.ShopDO.getByName(first).shop(first);
      return found ? document(serverCard(found.shop, url.origin), "application/mcp-server-card+json") : noShop();
    }

    // Drawing a sticker is the most expensive thing anybody can ask for without a key.
    if (second === "sticker" && third && !(await env.MCP_LIMIT.limit({ key: `sticker|${request.headers.get("cf-connecting-ip") ?? "local"}` })).success) {
      return new Response("Too many stickers at once. Try again in a minute.\n", { status: 429, headers: { "retry-after": "60", "cache-control": "no-store" } });
    }

    const response = await pages(request);
    const headers = new Headers(response.headers);
    // Pages carry keys, names and addresses, and React Router drops the headers of a loader. So nothing is kept unless a route says so.
    if (!headers.has("cache-control")) headers.set("cache-control", "no-store");
    headers.set("x-content-type-options", "nosniff");
    if (!headers.has("referrer-policy")) headers.set("referrer-policy", "strict-origin-when-cross-origin");
    // The confirmation page must never be drawn inside somebody else's page.
    headers.set("content-security-policy", "frame-ancestors 'self'");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  },
} satisfies ExportedHandler<Env>;

async function mcp(request: Request, url: URL, slug: string, ip: string): Promise<Response> {
  // Somebody pasted the address into a browser: show them the shop and how to connect.
  if (request.method === "GET" && request.headers.get("accept")?.includes("text/html")) {
    return Response.redirect(`${url.origin}/${slug}#connect`, 302);
  }
  // The endpoint is public and knows no cookies, so any web page may call it. The one case
  // that needs care is a development server: on localhost a foreign Origin means DNS rebinding.
  if (localhostAllowedHostnames().includes(url.hostname)) {
    const rejected = hostHeaderValidationResponse(request, localhostAllowedHostnames()) ?? originValidationResponse(request, localhostAllowedOrigins());
    if (rejected) return rejected;
  }
  if (!(await env.MCP_LIMIT.limit({ key: `${slug}|${ip}` })).success) return refuse(429, "Too many requests", { "retry-after": "30" });

  const stub = exports.ShopDO.getByName(slug);
  const found = await stub.shop(slug);
  if (!found) return noShop();
  // Anybody can send this header, so it counts in trial shops only. At a real counter it would pass an order off as a test.
  const source = found.shop.demo && request.headers.get("x-peelstick-source") === "simulator" ? "simulator" : "agent";
  const response = await mcpFetch({ shop: found.shop, stub, origin: url.origin, source }, request);
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(response.body, { status: response.status, headers });
}

/** Live updates: the counter with its session cookie, a customer with the token of their order. */
async function live(request: Request, url: URL, slug: string): Promise<Response> {
  if (request.headers.get("upgrade") !== "websocket") return new Response("websocket only", { status: 426 });
  // Cookies travel with cross-site socket requests, so the Origin has to be checked here.
  if (request.headers.get("origin") !== url.origin) return new Response("origin not allowed", { status: 403 });
  const headers = new Headers({ upgrade: "websocket" });
  const session = /(?:^|;\s*)counter=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1];
  if (session) headers.set("x-session", session);
  return exports.ShopDO.getByName(slug).fetch(new Request("https://shop/live" + url.search, { headers }));
}

function serverCard(shop: Shop, origin: string) {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
    name: serverName(origin, shop.slug),
    version: SERVER_VERSION,
    title: shop.name,
    description: describe(shop),
    websiteUrl: `${origin}/${shop.slug}`,
    remotes: [{ type: "streamable-http", url: `${origin}/${shop.slug}/mcp`, supportedProtocolVersions: PROTOCOLS }],
  };
}

/** Lists the example shops only. An owner's address is theirs to hand out. */
async function catalog(origin: string): Promise<Response> {
  const shops = await Promise.all([PIZZA_SEED, FLOWERS_SEED].map((s) => exports.ShopDO.getByName(s).shop(s)));
  return document(
    {
      specVersion: "1.0",
      host: { displayName: "Peelstick", identifier: new URL(origin).hostname },
      entries: shops.filter((s) => s !== null).map(({ shop }) => ({
        identifier: `urn:air:${new URL(origin).hostname}:mcp:${shop.slug}`,
        displayName: shop.name,
        type: "application/mcp-server-card+json",
        url: `${origin}/${shop.slug}/mcp/server-card`,
      })),
    },
    "application/ai-catalog+json",
  );
}
