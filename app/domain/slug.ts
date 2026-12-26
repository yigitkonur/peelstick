import { fold } from "./area";

/** Top-level paths that belong to the site itself and can never be a shop. */
const RESERVED = new Set([
  "new", "try", "api", "assets", "products", "fonts", "mcp", "admin", "login", "logout", "counter", "confirm", "sticker",
  "settings", "simulator", "live", "about", "privacy", "terms", "health", "docs", "blog", "help", "www", "shop", "shops", "images",
]);

export function slugify(name: string): string {
  return fold(name)
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
}

/** Private copies of the example shops live under names no owner's shop can get. */
export const isSandboxSlug = (slug: string) => /^try-[0-9a-z]{10}$/.test(slug);

export function validSlug(slug: string): boolean {
  return /^[a-z0-9](?:[a-z0-9]|-(?!-)){1,38}[a-z0-9]$/.test(slug) && !RESERVED.has(slug);
}
