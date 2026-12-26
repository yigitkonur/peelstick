import { env } from "cloudflare:workers";
import type { Shop } from "~/domain/types";
import type { FontLoader, PrintInput } from "~/print";

/** One function for the life of the isolate: the print module keeps parsed fonts per loader. */
export const loadFont: FontLoader = async (file) => {
  const res = await env.ASSETS.fetch(new Request(`http://localhost/fonts/${file.replace(/\.ttf$/, "")}.ttf`));
  if (!res.ok) throw new Error(`font ${file}: ${res.status}`);
  return res.arrayBuffer();
};

export const printInput = (shop: Shop, origin: string): PrintInput => ({
  name: shop.name, sign: shop.sign, phone: shop.phone, hours: shop.hours, address: shop.address,
  url: `${origin}/${shop.slug}`, demo: shop.demo !== null,
});
