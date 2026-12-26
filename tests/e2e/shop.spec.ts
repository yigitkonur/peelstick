import { expect, test } from "@playwright/test";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { ACCEPT, client, fillCustomer, sandbox } from "./mcp";

test("a merchant opens a shop, prints its code, loses the browser and comes back with the key", async ({ page, request, browser }) => {
  const name = `Test Bakery ${Date.now().toString(36)}`;
  await page.goto("/");
  await page.getByLabel("What is your shop called?").fill(name);
  await page.getByRole("radio", { name: "Bakery" }).check({ force: true });
  await page.getByRole("button", { name: "Make my sticker" }).click();
  await expect(page.getByLabel("Shop name")).toHaveValue(name);
  await expect(page.getByRole("textbox", { name: "Product name" }).first()).toHaveValue("Sourdough loaf");

  // A bakery starts with pickup only.
  await page.getByLabel("We deliver").check({ force: true });
  await page.getByRole("button", { name: "Open the shop" }).click();
  await expect(page.getByRole("alert")).toContainText("Name at least one area you deliver to");
  const areas = page.getByLabel("Where do you deliver?");
  await areas.fill("Park Slope, 11215,");
  await areas.fill("Gowanus");
  await page.getByLabel("Price of Sourdough loaf").fill("9.50");
  await page.getByRole("button", { name: "Edit Sourdough loaf" }).click();
  await page.getByLabel("Allergens in it").fill("sesame");
  await page.getByRole("button", { name: "Open the shop" }).click();
  await expect(page.getByRole("heading", { name: "Your shop is open" })).toBeVisible();
  const key = await page.locator("code").filter({ hasText: /^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/ }).innerText();
  const slug = (await page.locator("code").first().innerText()).split("/").pop()!;

  const menu = await client(request, slug).data("list_menu", {});
  expect(menu.shop).toMatchObject({ name, example_shop: false, currency: "USD", timezone: "America/New_York", delivery: { areas: ["Park Slope", "11215", "Gowanus"] } });
  expect(menu.products[0]).toMatchObject({ id: "sourdough", price: 9.5, allergens: ["gluten", "sesame"] });

  // The printed sticker, rasterised by a real browser, leads to the shop.
  const origin = new URL(page.url()).origin;
  // Like a camera coming closer, at several sizes: jsQR is a weak reader and misses some.
  const read = await Promise.all([1, 1.5, 2, 3].map(async (deviceScaleFactor) => {
    const print = await browser.newPage({ viewport: { width: 900, height: 900 }, deviceScaleFactor });
    await print.goto(`/${slug}/sticker/window.svg`);
    const png = PNG.sync.read(await print.screenshot());
    return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data;
  }));
  expect([...new Set(read.filter(Boolean))]).toEqual([`${origin}/${slug}`]);
  const pdf = await request.get(`/${slug}/sticker/card.pdf`);
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

  // Another device: wrong key, then the right one typed carelessly, then the link.
  const phone = await (await browser.newContext()).newPage();
  await phone.goto(`/${slug}/counter`);
  await phone.getByLabel("Shop key").fill("AAAA-BBBB");
  await phone.getByRole("button", { name: "Open the counter" }).click();
  await expect(phone.getByRole("alert")).toContainText("not the key of this shop");
  await phone.getByLabel("Shop key").fill(key.toLowerCase().replaceAll("-", " "));
  await phone.getByRole("button", { name: "Open the counter" }).click();
  await expect(phone).toHaveURL(new RegExp(`/${slug}/counter`));

  const tablet = await (await browser.newContext()).newPage();
  await tablet.goto(`/${slug}/login#${key}`);
  await expect(tablet).toHaveURL(new RegExp(`/${slug}/counter$`));

  // A new key throws the other devices out.
  await phone.goto(`/${slug}/settings`);
  await phone.getByText("Shop key", { exact: true }).click();
  await phone.getByRole("button", { name: "Make a new key" }).click();
  await expect(phone.getByText("Your new key.")).toBeVisible();
  await expect(tablet.getByText("The shop's key was changed.")).toBeVisible();
  await tablet.reload();
  await expect(tablet).toHaveURL(/login/);
  await phone.reload();
  await expect(phone).toHaveURL(/settings/);

  // The shop leaves nothing behind, and nobody can take its printed address.
  await phone.getByText("Delete the shop", { exact: true }).click();
  await expect(phone.getByRole("button", { name: "Delete the shop for good" })).toBeDisabled();
  await phone.getByLabel(`Type ${name} to confirm`).fill(name);
  await phone.getByRole("button", { name: "Delete the shop for good" }).click();
  await expect(phone).toHaveURL(origin + "/");
  expect((await client(request, slug).rpc("tools/list")).httpStatus).toBe(404);
  expect((await request.get(`/${slug}`)).status()).toBe(404);
});

for (const [kind, scenario] of [["pizzeria", "Two slices, one with hot honey"], ["florist", "Red roses for Mum"]] as const) {
  test(`the simulator plays "${scenario}" to the end`, async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 950 });
    await sandbox(page, kind);
    await page.getByRole("button", { name: scenario }).click();
    if (kind === "florist") await page.getByRole("button", { name: "12 roses" }).click();
    await page.getByRole("button", { name: "Yes, go ahead" }).click();
    const phone = page.frameLocator('iframe[title="The customer\'s order page"]');
    await phone.getByLabel("Your name").fill("Dana Reyes");
    await phone.getByLabel("Your phone number").fill("(212) 555-0177");
    await phone.getByLabel(/^Your address/).fill("7 Example Avenue, apartment 5");
    await phone.getByRole("button", { name: /Send the order/ }).click();
    const counter = page.frameLocator('iframe[title="The shop\'s counter"]');
    await counter.getByRole("button", { name: ACCEPT }).first().click();
    await expect(page.locator(".flow")).toContainText("The shop accepted.");
    await expect(page.locator(".wire li")).not.toHaveCount(0);
  });
}

test("the simulator shows an assistant failing to skip its human", async ({ page }) => {
  await sandbox(page);
  await page.getByRole("button", { name: "The assistant tries to order without you" }).click();
  await expect(page.locator(".flow")).toContainText("Refused as well, with status 409");
  await expect(page.locator(".flow")).toContainText("the counter has seen nothing");
});

test("a trial shop says so when its owner has gone, and the customer learns it too", async ({ page, request, context }) => {
  const slug = await sandbox(page);
  const mcp = client(request, slug);
  const { cart_id } = await mcp.data("build_cart", { fulfillment: "pickup", items: [{ product_id: "margherita-pie", quantity: 1 }] });
  const { confirmation_url } = await mcp.data("request_order_confirmation", { cart_id });
  const customer = await context.newPage();
  await customer.goto(confirmation_url);
  await fillCustomer(customer);
  await customer.getByRole("button", { name: /Send the order, \$22\.00/ }).click();
  await expect(customer.getByRole("status")).toContainText("The shop has your order");
  await page.goto(`/${slug}/settings`);
  await page.getByText("Delete the shop", { exact: true }).click();
  await page.getByLabel(/to confirm$/).fill("Tuesday Pizza");
  await page.getByRole("button", { name: "Delete the shop for good" }).click();
  await expect(customer.getByText(/This trial shop has closed|This shop has closed|This shop is gone/)).toBeVisible();
});

test("discovery documents lead from the domain to the endpoint", async ({ request }) => {
  const catalog = await (await request.get("/.well-known/ai-catalog.json")).json();
  expect(catalog.entries).toHaveLength(2);
  const card = await (await request.get(new URL(catalog.entries[0].url).pathname)).json();
  const name = (await client(request, "tuesday-pizza").rpc("server/discover")).result._meta["io.modelcontextprotocol/serverInfo"].name;
  expect(card.name).toBe(name);
  expect(card.remotes[0]).toMatchObject({ type: "streamable-http", url: expect.stringMatching(/tuesday-pizza\/mcp$/) });
});

test("a wrong address is a clear page, not a crash", async ({ page, request }) => {
  await page.goto("/there-is-no-such-shop");
  await expect(page.getByRole("heading", { name: "No shop at this address" })).toBeVisible();
  await page.goto("/try-0000000000/counter");
  await expect(page.getByRole("heading", { name: "This trial shop has closed" })).toBeVisible();
  expect((await request.post("/there-is-no-such-shop/mcp", { data: {} })).status()).toBe(404);
});
