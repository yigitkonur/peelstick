// Walks the site the way its three users do and photographs every step.
// usage: node scripts/shots.mjs <base url> <output folder>       (needs a running server)
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:5173";
const out = process.argv[3] ?? "screens";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const problems = [];

async function open(viewport, storageState) {
  const context = await browser.newContext({ viewport, locale: "en-US", timezoneId: "America/New_York", baseURL: base, ...(storageState ? { storageState } : {}) });
  const page = await context.newPage();
  page.on("console", (m) => m.type() === "error" && problems.push(`${page.url()}: ${m.text().slice(0, /hydrat/.test(m.text()) ? 3000 : 300)}`));
  page.on("pageerror", (e) => problems.push(`${page.url()}: ${e.message.slice(0, 300)}`));
  return page;
}
async function shot(page, name, fullPage = false) {
  await page.evaluate(() => document.fonts.ready);
  if (fullPage) {
    // Lazy pictures load only when they come near the window.
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < height; y += 700) { await page.evaluate((v) => window.scrollTo(0, v), y); await page.waitForTimeout(60); }
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${out}/${name}.png`, fullPage });
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (wide > 1) problems.push(`${name}: page is ${wide}px wider than the window`);
}
let id = 0;
async function mcp(slug, name, args) {
  const r = await fetch(`${base}/${slug}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "claude-ai", title: "Claude", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } }),
  });
  const body = await r.json();
  if (!body.result?.structuredContent) throw new Error(name + " " + JSON.stringify(body).slice(0, 400));
  return body.result.structuredContent;
}
async function step(name, run) {
  try {
    await run();
    console.log("ok", name);
  } catch (e) {
    problems.push(`${name}: ${String(e.message).slice(0, 500)}`);
    console.log("FAILED", name);
  }
}

for (const [size, viewport] of [["wide", WIDE], ["phone", PHONE]]) {
  await step("public pages, " + size, async () => {
    const page = await open(viewport);
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await shot(page, `01-home-top-${size}`);
    await shot(page, `02-home-${size}`, true);
    await page.goto("/tuesday-pizza");
    await shot(page, `03-shop-${size}`, true);
    await page.goto("/fern-street-flowers/sticker?format=counter");
    await page.waitForLoadState("networkidle");
    await shot(page, `04-sticker-${size}`);
    await page.goto("/try");
    await shot(page, `05-try-${size}`);
    await page.goto("/new?name=Corner+Bakery&trade=bakery");
    await page.getByLabel("We deliver").check({ force: true });
    await page.getByLabel("Where do you deliver?").fill("Park Slope, 11215,");
    await page.getByRole("button", { name: "Edit Croissant" }).click();
    await shot(page, `06-new-${size}`, true);
    await page.context().close();
  });
}

await step("print formats", async () => {
  const page = await open(WIDE);
  for (const f of ["window", "card", "sheet", "round"]) {
    await page.goto(`/tuesday-pizza/sticker?format=${f}`);
    await page.waitForLoadState("networkidle");
    await shot(page, `07-sticker-${f}`);
  }
  await page.context().close();
});

let slug = "";
let state;
const ACCEPT = / min$|^Accept, /;
await step("simulator", async () => {
  const page = await open({ width: 1500, height: 940 });
  await page.goto("/try");
  await page.getByRole("button", { name: "Try the pizzeria" }).click();
  await page.waitForURL(/try-.*\/try/);
  slug = new URL(page.url()).pathname.split("/")[1];
  state = await page.context().storageState();
  await page.waitForTimeout(800);
  await shot(page, "10-simulator-start");
  await page.getByRole("button", { name: "Two slices, one with hot honey" }).click();
  await page.getByRole("button", { name: "Yes, go ahead" }).waitFor();
  await shot(page, "11-simulator-cart");
  await page.getByRole("button", { name: "Yes, go ahead" }).click();
  const phone = page.frameLocator('iframe[title="The customer\'s order page"]');
  await phone.getByLabel("Your name").fill("Dana Reyes");
  await phone.getByLabel("Your phone number").fill("(212) 555-0177");
  await phone.getByLabel(/^Your address/).fill("7 Example Avenue, apartment 5");
  await shot(page, "12-simulator-confirm");
  await phone.getByRole("button", { name: /Send the order/ }).click();
  const counter = page.frameLocator('iframe[title="The shop\'s counter"]');
  await counter.getByRole("article").waitFor();
  await page.waitForTimeout(900);
  await shot(page, "13-simulator-slip");
  await counter.getByRole("button", { name: ACCEPT }).first().click();
  await page.getByText("The shop accepted.").first().waitFor();
  await shot(page, "14-simulator-accepted", true);
  await page.context().close();
});

await step("an assistant that cheats", async () => {
  const page = await open({ width: 1500, height: 940 }, state);
  await page.goto(`/${slug}/try`);
  await page.getByRole("button", { name: "The assistant tries to order without you" }).click();
  await page.getByText("Refused as well").waitFor();
  await page.waitForTimeout(900);
  await shot(page, "15-simulator-cheat");
  await page.context().close();
});

await step("counter", async () => {
  const people = [
    ["Zoe Lindqvist", "(212) 555-0133", "41 Example Street, bell: Lindqvist", "The bell is broken, please knock", { fulfillment: "delivery", area: "Williamsburg", items: [{ product_id: "margherita-pie", quantity: 2, choices: ["thin"] }, { product_id: "cannoli", quantity: 1 }, { product_id: "lemonade", quantity: 3 }] }],
    ["Marcus Bell", "(212) 555-0155", "", "", { fulfillment: "pickup", items: [{ product_id: "pepperoni-pie", quantity: 1, choices: ["18-inch", "hot-honey", "mushrooms"], note: "well done, please" }] }],
    ["Priya Raman", "(212) 555-0166", "3 Example Court, apartment 9", "", { fulfillment: "delivery", area: "Bushwick", items: [{ product_id: "white-pie", quantity: 1 }, { product_id: "garlic-knots", quantity: 2 }, { product_id: "soda", quantity: 2, choices: ["cola"] }] }],
  ];
  for (const [name, tel, address, note, cart] of people) {
    const { cart_id } = await mcp(slug, "build_cart", cart);
    const { confirmation_url } = await mcp(slug, "request_order_confirmation", { cart_id });
    const page = await open(PHONE);
    await page.goto(confirmation_url);
    if (name === people[0][0]) {
      await shot(page, "20-confirm-phone", true);
      await page.getByRole("button", { name: /Send the order/ }).click();
      await page.getByText("Type your name").waitFor();
      await shot(page, "21-confirm-missing", true);
    }
    await page.getByLabel("Your name").fill(name);
    await page.getByLabel("Your phone number").fill(tel);
    if (address) await page.getByLabel(/^Your address/).fill(address);
    if (note) await page.getByLabel("A note for the shop").fill(note);
    await page.getByRole("button", { name: /Send the order/ }).click();
    await page.getByText("The shop has your order").first().waitFor();
    if (name === people[0][0]) await shot(page, "22-confirm-sent", true);
    await page.context().close();
  }
  const page = await open(WIDE, state);
  await page.goto(`/${slug}/counter`);
  await page.getByRole("article", { name: "Order 2" }).getByRole("button", { name: ACCEPT }).first().click();
  await page.getByRole("article", { name: "Order 1" }).getByRole("button", { name: "Out for delivery" }).click();
  await page.getByLabel("Cannoli").uncheck();
  await page.waitForTimeout(900);
  await shot(page, "23-counter-wide", true);
  await page.setViewportSize({ width: 1024, height: 768 });
  await shot(page, "24-counter-tablet");
  await page.setViewportSize(PHONE);
  await shot(page, "25-counter-phone", true);
  await page.setViewportSize(WIDE);
  await page.goto(`/${slug}/settings`);
  await page.waitForTimeout(700);
  await shot(page, "26-settings", true);
  await page.setViewportSize(PHONE);
  await page.goto(`/${slug}/try`);
  await page.waitForTimeout(700);
  await shot(page, "27-simulator-phone");
  await page.context().close();
});

await step("edges", async () => {
  const page = await open(WIDE);
  await page.goto("/tuesday-pizza/login");
  await shot(page, "30-example-counter-closed");
  await page.goto(`/${slug}/login`);
  await shot(page, "31-login");
  await page.goto("/try-0000000000");
  await shot(page, "32-gone");
  await page.context().close();
});

await browser.close();
console.log(problems.length ? "PROBLEMS\n" + problems.join("\n") : "no console errors, no overflow");
