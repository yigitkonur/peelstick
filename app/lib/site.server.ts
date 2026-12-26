import { env, exports } from "cloudflare:workers";
import { data } from "react-router";
import { validSlug } from "~/domain/slug";
import type { Shop } from "~/domain/types";
import { modelKey } from "../../workers/agent";
import { sha256 } from "../../workers/crypto";

export const shopObject = (slug: string) => exports.ShopDO.getByName(slug);
export const directory = () => exports.DirectoryDO.getByName("site");

export async function findShop(slug: string): Promise<{ shop: Shop; expiresAt: number | null } | null> {
  return validSlug(slug) ? ((await shopObject(slug).shop(slug)) as { shop: Shop; expiresAt: number | null } | null) : null;
}

export async function loadShop(slug: string): Promise<{ shop: Shop; expiresAt: number | null }> {
  const found = await findShop(slug);
  if (!found) throw data(null, { status: 404 });
  return found;
}

const COOKIE = "counter";

/** Scoped to the shop's own path, so one browser can hold several shops and never mix them. */
export function sessionCookie(slug: string, session: string): string {
  return `${COOKIE}=${session}; Path=/${slug}; HttpOnly; Secure; SameSite=Lax; Max-Age=${90 * 86400}`;
}
export const clearCookie = (slug: string) => `${COOKIE}=; Path=/${slug}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function sessionOf(request: Request): string | null {
  return new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(request.headers.get("cookie") ?? "")?.[1] ?? null;
}

/** Forms are accepted only from our own pages. Browsers always send Origin with a POST. */
export function sameOrigin(request: Request): boolean {
  return request.headers.get("origin") === new URL(request.url).origin;
}

/** One visitor, one day, without keeping the address itself. */
export function visitor(request: Request): string {
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  return sha256(`${ip}|${new Date().toISOString().slice(0, 10)}|peelstick`).slice(0, 16);
}

export async function formAllowed(request: Request, what: string): Promise<boolean> {
  const { success } = await env.FORM_LIMIT.limit({ key: `${what}|${visitor(request)}` });
  return success;
}

export const originOf = (request: Request) => new URL(request.url).origin;
export const llmReady = () => Boolean(modelKey());
