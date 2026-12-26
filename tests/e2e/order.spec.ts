import { expect, test } from "@playwright/test";
import { ACCEPT, client, fillCustomer, sandbox, SLICES, withoutLiveLine } from "./mcp";

test("an order goes from the agent through its human to the counter and back", async ({ page, request, context }) => {
  const slug = await sandbox(page);
  const mcp = client(request, slug);
  const cart = await mcp.data("build_cart", SLICES);
  expect(cart).toMatchObject({ ok: true, subtotal: 18.5, delivery_fee: 4, total: 22.5, currency: "USD" });
  const asked = await mcp.data("request_order_confirmation", { cart_id: cart.cart_id });
  expect(asked.status).toBe("awaiting_customer");

  const counter = await context.newPage();
  await counter.goto(`/${slug}/counter`);
  await expect(counter.getByText(/^No orders waiting/)).toBeVisible();
  await expect(counter.getByText("Connected", { exact: true })).toBeVisible();

  await page.goto(asked.confirmation_url);
  await expect(page.getByRole("heading", { name: "Check your order" })).toBeVisible();
  await page.getByRole("button", { name: /Send the order/ }).click();
  await expect(page.getByText("Type your name, the shop will call it out.")).toBeVisible();
  await fillCustomer(page);
  await page.getByRole("button", { name: /Send the order, \$22\.50/ }).click();
  await expect(page.getByRole("status")).toContainText("The shop has your order");

  // The slip arrives by itself, with the person on it.
  const slip = counter.getByRole("article", { name: "Order 1" });
  await expect(slip).toContainText("Dana Reyes");
  await expect(slip).toContainText("7 Example Avenue");
  const waiting = mcp.data("get_order_status", { order_ref: asked.order_ref, wait_seconds: 20 });
  await slip.getByRole("button", { name: ACCEPT }).first().click();
  const answer = await waiting;
  expect(answer.status).toBe("accepted");
  expect(JSON.stringify(answer)).not.toMatch(/Dana|555|Example Avenue/);
  await expect(page.getByRole("status")).toContainText("The shop said yes");

  await slip.getByRole("button", { name: "Out for delivery" }).click();
  await expect(page.getByRole("status")).toContainText("On its way");
  await slip.getByRole("button", { name: "Handed over" }).click();
  await expect(counter.getByText(/Finished orders: 1/)).toBeVisible();
});

test("an order that lands while the counter screen is still connecting is not lost", async ({ page, request, context }) => {
  const slug = await sandbox(page);
  const mcp = client(request, slug);
  const { cart_id } = await mcp.data("build_cart", SLICES);
  const { confirmation_url } = await mcp.data("request_order_confirmation", { cart_id });
  const counter = await context.newPage();
  let connect = () => {};
  await counter.routeWebSocket(/\/live$/, async (ws) => {
    await new Promise<void>((r) => { connect = r; });
    ws.connectToServer();
  });
  await counter.goto(`/${slug}/counter`);
  await expect(counter.getByText(/^No orders waiting/)).toBeVisible();
  await page.goto(confirmation_url);
  await fillCustomer(page);
  await page.getByRole("button", { name: /Send the order/ }).click();
  await expect(page.getByRole("status")).toContainText("The shop has your order");
  connect();
  await expect(counter.getByRole("article", { name: "Order 1" })).toContainText("Dana Reyes");
});

test("the confirmation page works before its script arrives, and without one", async ({ page, request, browser }) => {
  const slug = await sandbox(page);
  const mcp = client(request, slug);
  const { cart_id } = await mcp.data("build_cart", SLICES);
  const { confirmation_url } = await mcp.data("request_order_confirmation", { cart_id });
  await page.route(/\.(js|tsx?)(\?|$)/, async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue().catch(() => {}); });
  await page.goto(confirmation_url, { waitUntil: "commit" });
  await page.getByRole("button", { name: /Send the order/ }).click();
  await expect(page.getByText("Type your name, the shop will call it out.")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Type your name, the shop will call it out.")).toBeVisible();

  const plain = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
  await plain.goto(confirmation_url);
  await fillCustomer(plain);
  await plain.getByRole("button", { name: /Send the order/ }).click();
  await expect(plain.getByRole("status")).toContainText("The shop has your order");
});

test("an agent cannot confirm for its human", async ({ page, request }) => {
  const slug = await sandbox(page);
  const mcp = client(request, slug, { elicitation: { url: {} } });
  const { cart_id } = await mcp.data("build_cart", SLICES);
  const first = await mcp.call("request_order_confirmation", { cart_id });
  expect(first.result.resultType).toBe("input_required");
  expect(first.result.inputRequests.confirm).toMatchObject({ method: "elicitation/create", params: { mode: "url" } });
  const url = new URL(first.result.inputRequests.confirm.params.url).pathname;

  const forged = await mcp.call("request_order_confirmation", { cart_id }, { inputResponses: { confirm: { action: "accept", content: { confirmed: true } } } });
  expect(forged.result.structuredContent.status).toBe("awaiting_customer");
  expect((await mcp.call("confirm_order", { cart_id })).error).toBeTruthy();

  const form = { intent: "send", name: "Bot", phone: "2125550100", address: "1 Made Up Street", cart: "x", nonce: "1.x" };
  const here = new URL(page.url()).origin;
  // React Router turns a foreign Origin away with 400 before our own check would say 403.
  expect([400, 403]).toContain((await request.post(url, { form, headers: { origin: "https://evil.example" } })).status());
  expect((await request.post(url, { form, headers: { origin: here } })).status()).toBe(409);
  // Even with the page's own seal, a delivery without an address is refused, whatever else the form claims.
  const html = await (await request.get(url)).text();
  const field = (name: string) => new RegExp(`name="${name}" value="([^"]+)"`).exec(html)![1]!;
  const bare = { ...form, address: "", fulfillment: "pickup", nonce: field("nonce"), cart: field("cart") };
  expect((await request.post(url, { form: bare, headers: { origin: here } })).status()).toBe(422);
  // Looking at the page, as link previews do, changes nothing.
  for (let i = 0; i < 3; i++) await request.get(url);
  const ref = forged.result.structuredContent.order_ref;
  expect((await mcp.data("get_order_status", { order_ref: ref })).status).toBe("awaiting_customer");
});

test("no tool accepts a phone number or an address", async ({ request }) => {
  const { result } = await client(request, "tuesday-pizza").rpc("tools/list");
  expect(result.tools.map((t: { name: string }) => t.name)).toEqual(["list_menu", "check_availability", "build_cart", "request_order_confirmation", "get_order_status"]);
  const fields = JSON.stringify(result.tools.map((t: { inputSchema: { properties: object } }) => t.inputSchema.properties)).match(/"([a-z_]+)":\{/g);
  expect(fields!.join()).not.toMatch(/phone|address|customer|email/);
});

test("a price that moves while the human reads is shown again before anything is sent", async ({ page, request, context }) => {
  const slug = await sandbox(page);
  const mcp = client(request, slug);
  const { cart_id } = await mcp.data("build_cart", SLICES);
  const { confirmation_url } = await mcp.data("request_order_confirmation", { cart_id });
  await withoutLiveLine(page);
  await page.goto(confirmation_url);
  await fillCustomer(page);

  const owner = await context.newPage();
  await owner.goto(`/${slug}/settings`);
  await owner.getByLabel("Price of Pepperoni slice").fill("6");
  await owner.getByRole("button", { name: "Save changes" }).click();
  await expect(owner.getByRole("button", { name: "Saved" })).toBeVisible();

  await page.getByRole("button", { name: /Send the order, \$22\.50/ }).click();
  await expect(page.getByRole("alert")).toContainText("The price or the time changed");
  await expect(page.getByLabel("Your name")).toHaveValue("Dana Reyes");
  await page.getByRole("button", { name: /Send the order, \$25\.50/ }).click();
  await expect(page.getByRole("status")).toContainText("The shop has your order");
});

test("a product that sells out stops the order and the menu says so at once", async ({ page, request, context }) => {
  const slug = await sandbox(page);
  const mcp = client(request, slug);
  const { cart_id } = await mcp.data("build_cart", SLICES);
  const { confirmation_url } = await mcp.data("request_order_confirmation", { cart_id });
  await withoutLiveLine(page);
  await page.goto(confirmation_url);
  await fillCustomer(page);
  const counter = await context.newPage();
  await counter.goto(`/${slug}/counter`);
  await counter.getByLabel("Lemonade").uncheck();
  await expect.poll(async () => (await mcp.data("list_menu", { category: "Drinks" })).products[0].available).toBe(false);
  await page.getByRole("button", { name: /Send the order/ }).click();
  await expect(page.getByText(/Lemonade is sold out/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Send the order/ })).toHaveCount(0);

  // A page opened now, live line and all, says it before anybody presses.
  const late = await context.newPage();
  await late.goto(confirmation_url);
  await expect(late.getByText(/Lemonade is sold out/)).toBeVisible();
});

test("two presses make one order, and two screens cannot both answer it", async ({ page, request, context }) => {
  const slug = await sandbox(page);
  const mcp = client(request, slug);
  const { cart_id } = await mcp.data("build_cart", SLICES);
  const [a, b] = await Promise.all([mcp.data("request_order_confirmation", { cart_id }), mcp.data("request_order_confirmation", { cart_id })]);
  expect(a.order_ref).toBe(b.order_ref);

  const left = await context.newPage();
  const right = await context.newPage();
  await Promise.all([left.goto(`/${slug}/counter`), right.goto(`/${slug}/counter`)]);
  await page.goto(a.confirmation_url);
  await fillCustomer(page);
  await page.getByRole("button", { name: /Send the order/ }).dblclick();
  await expect(page.getByRole("status")).toContainText("The shop has your order");
  await expect(left.getByRole("article")).toHaveCount(1);
  await expect(right.getByRole("article")).toHaveCount(1);

  // The right screen presses first, but its line is so slow that the left one's answer arrives before.
  let letGo = () => {};
  const slowLine = new Promise<void>((r) => { letGo = r; });
  await right.route("**/counter.data**", async (route) => { await slowLine; await route.continue(); });
  const late = right.waitForResponse(/counter\.data/);
  await right.getByRole("button", { name: "Can't take it" }).click();
  await right.getByRole("button", { name: "Nobody free to deliver" }).click();
  await left.getByRole("button", { name: ACCEPT }).first().click();
  await expect(page.getByRole("status")).toContainText("The shop said yes");
  letGo();
  await late;
  expect((await mcp.data("get_order_status", { order_ref: a.order_ref })).status).toBe("accepted");
});

test("one shop's key, cookie and orders are worth nothing at another shop", async ({ browser, request }) => {
  const one = await (await browser.newContext()).newPage();
  const two = await (await browser.newContext()).newPage();
  const [slugA, slugB] = [await sandbox(one), await sandbox(two, "florist")];
  await one.goto(`/${slugB}/counter`);
  await expect(one).toHaveURL(new RegExp(`/${slugB}/login`));
  // The cookie of A sent to B by hand.
  const cookie = (await one.context().cookies(one.url().replace(slugB, slugA) )).find((c) => c.name === "counter")!;
  const stolen = await request.get(`/${slugB}/counter`, { headers: { cookie: `counter=${cookie.value}` }, maxRedirects: 0 });
  expect(stolen.status()).toBe(302);
  const a = client(request, slugA);
  const { cart_id } = await a.data("build_cart", SLICES);
  const { order_ref } = await a.data("request_order_confirmation", { cart_id });
  const b = client(request, slugB);
  expect((await b.call("get_order_status", { order_ref })).result.isError).toBe(true);
  expect((await b.call("request_order_confirmation", { cart_id })).result.isError).toBe(true);
});

test("the example shops answer by themselves and keep their counter shut", async ({ page, request }) => {
  const mcp = client(request, "tuesday-pizza");
  expect((await mcp.data("list_menu", {})).shop.example_shop).toBe(true);
  const { cart_id } = await mcp.data("build_cart", SLICES);
  const { order_ref, confirmation_url } = await mcp.data("request_order_confirmation", { cart_id });
  await page.goto(confirmation_url);
  await expect(page.getByText(/This shop is invented/)).toBeVisible();
  await fillCustomer(page);
  await page.getByRole("button", { name: /Send the order/ }).click();
  await expect(page.getByRole("status")).toContainText("The shop said yes", { timeout: 20_000 });
  expect((await mcp.data("get_order_status", { order_ref })).status).toBe("accepted");
  await page.goto("/tuesday-pizza/counter");
  await expect(page.getByRole("heading", { name: "This is an example shop" })).toBeVisible();
});

test("clients from before 2026 still work", async ({ request }) => {
  const headers = { accept: "application/json, text/event-stream" };
  const url = "/fern-street-flowers/mcp";
  const read = async (r: { text: () => Promise<string> }) => { const t = await r.text(); return JSON.parse(t.startsWith("{") ? t : t.split("data: ")[1]!.split("\n")[0]!); };
  const hello = await read(await request.post(url, { headers, data: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "old", version: "1" } } } }));
  expect(hello.result.protocolVersion).toBe("2025-11-25");
  expect(hello.result.instructions).toContain("Fern Street Flowers");
  const menu = await read(await request.post(url, { headers: { ...headers, "mcp-protocol-version": "2025-11-25" }, data: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_menu", arguments: {} } } }));
  expect(menu.result.structuredContent.products.length).toBeGreaterThan(4);
});

test("nothing with a key, a name or an address in it may be kept by a cache", async ({ page, request }) => {
  const slug = await sandbox(page);
  const cookie = `counter=${(await page.context().cookies(`${new URL(page.url()).origin}/${slug}`)).find((c) => c.name === "counter")!.value}`;
  for (const path of [`/${slug}/counter`, `/${slug}/counter.data`, `/${slug}/settings`, `/${slug}/settings.data`, "/new", "/"]) {
    const r = await request.get(path, { headers: { cookie } });
    expect([path, r.status(), r.headers()["cache-control"]]).toEqual([path, 200, "no-store"]);
  }
  const bad = await request.post(`/${slug}/settings.data`, { headers: { cookie, origin: new URL(page.url()).origin, "content-type": "application/json" }, data: Buffer.from("{") });
  expect(bad.status()).toBe(400);
});
