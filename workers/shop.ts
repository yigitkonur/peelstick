import { DurableObject } from "cloudflare:workers";
import { agreement, priceCart } from "../app/domain/cart";
import { atMinute, DAY, dayOf, MINUTE, openState } from "../app/domain/hours";
import { MOVES, OPEN_STATUSES, publicOrder, type PublicOrder } from "../app/domain/status";
import { SEEDS } from "../app/domain/trades";
import type {
  CartInput, Order, OrderSource, OrderStatus, PricedCart, Problem, Shop,
} from "../app/domain/types";
import { readCustomer, shopInput, type CustomerErrors, type ShopInput } from "../app/domain/validate";
import { newOwnerKey, normalizeKey, randomToken, readable, same, sha256, sign } from "./crypto";

const CART_TTL = 2 * 60 * MINUTE;
/** Above these the oldest make room. Refusing new ones would let one visitor close a shop to everybody else. */
const MAX_CARTS = 3000;
const MAX_WAITING = 1000;
/** How long the customer has to open the link and decide. */
export const CONFIRM_TTL = 30 * MINUTE;
/** How long the shop has to answer, counted from the moment it is open. */
const ANSWER_TTL = 15 * MINUTE;
const SESSION_TTL = 90 * DAY;
const NONCE_TTL = 60 * MINUTE;
/** After this the customer's name, phone and address are erased; the rest of the order goes a day later. */
const PRIVACY_TTL = 30 * DAY;
const SEED_PRIVACY_TTL = 60 * MINUTE;
export const SANDBOX_TTL = DAY;
/** Bump when the example shops change, so the live ones pick up the new menu. */
const SEED_VERSION = 1;

type Fail<R extends string> = { ok: false; reason: R };

export type BuildResult = { cartId: string | null; cart: PricedCart };
export type StartResult =
  | { ok: true; order: PublicOrder; token: string }
  | (Fail<"not_found" | "changed"> & { problems?: Problem[] });
export type ConfirmPage =
  | { state: "gone" }
  | { state: "decide"; order: PublicOrder; cart: PricedCart; agreement: string; nonce: string }
  | { state: "track"; order: PublicOrder; nonce: string };
export type ConfirmResult =
  | { ok: true }
  | Fail<"gone" | "expired" | "stale_page" | "changed" | "problems">
  | (Fail<"details"> & { errors: CustomerErrors });
export type MoveResult = { ok: true; order: Order } | (Fail<"auth" | "not_found" | "stale" | "refused"> & { order?: Order });
export type SaveResult = { ok: true; shop: Shop } | (Fail<"auth" | "stale" | "invalid"> & { message?: string });

export type PanelEvent =
  | { type: "order"; order: Order }
  | { type: "shop"; shop: Shop }
  | { type: "gone" };

/** Everything one shop owns. Two shops never share an object, so they cannot see each other's customers. */
export class ShopDO extends DurableObject<Env> {
  private shopCache: Shop | null = null;
  /** false until a shop is created here. A stranger's guess at an address must not leave a database behind. */
  private ready = false;
  private waiters = new Map<string, Set<() => void>>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ready = this.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'meta'").toArray().length > 0;
    if (this.ready) this.migrate();
    this.shopCache = this.read<Shop>("shop");
    // Answered by the platform, so an open counter screen does not keep the shop awake.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  private get sql() {
    return this.ctx.storage.sql;
  }

  private migrate() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS carts (id TEXT PRIMARY KEY, created INTEGER NOT NULL, order_ref TEXT, body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS carts_order ON carts (order_ref);
      CREATE INDEX IF NOT EXISTS carts_created ON carts (created);
      CREATE TABLE IF NOT EXISTS orders (
        ref TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, status TEXT NOT NULL, created INTEGER NOT NULL,
        deadline INTEGER, purge_at INTEGER, body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS orders_status ON orders (status, created);
      CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, body TEXT NOT NULL);
    `);
    this.ready = true;
  }

  private read<T>(k: string): T | null {
    if (!this.ready) return null;
    const row = this.sql.exec<{ v: string }>("SELECT v FROM meta WHERE k = ?", k).toArray()[0];
    return row ? (JSON.parse(row.v) as T) : null;
  }

  private put(k: string, v: unknown) {
    this.sql.exec("INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, JSON.stringify(v));
  }

  private secret(): string {
    let s = this.read<string>("secret");
    if (!s) this.put("secret", (s = randomToken(32)));
    return s;
  }

  // ── The shop ─────────────────────────────────────────────────────────────

  /** null = no such shop. The two example shops create themselves on first sight. */
  async shop(slug: string): Promise<{ shop: Shop; expiresAt: number | null } | null> {
    const seed = SEEDS[slug];
    if (seed && this.read<number>("seedVersion") !== SEED_VERSION) {
      this.migrate();
      this.write({ ...seed(), createdAt: Date.now() });
      this.put("seedVersion", SEED_VERSION);
    }
    const expiresAt = this.read<number>("expiresAt");
    if (expiresAt && Date.now() >= expiresAt) await this.vanish();
    return this.shopCache ? { shop: this.shopCache, expiresAt } : null;
  }

  private write(shop: Shop) {
    this.shopCache = shop;
    this.put("shop", shop);
  }

  async create(shop: Shop): Promise<{ ok: true; key: string; session: string } | Fail<"taken">> {
    if (this.shopCache || SEEDS[shop.slug] || this.read("closed")) return { ok: false, reason: "taken" };
    this.migrate();
    this.write(shop);
    if (shop.demo === "sandbox") {
      this.put("expiresAt", Date.now() + SANDBOX_TTL);
      await this.arm();
    }
    const key = this.newKey();
    return { ok: true, key, session: this.newSession() };
  }

  private newKey(): string {
    const key = newOwnerKey();
    const salt = randomToken(16);
    const hash = sha256(salt + normalizeKey(key));
    this.put("key", { salt, hash, version: (this.read<{ version: number }>("key")?.version ?? 0) + 1 });
    return key;
  }

  private newSession(): string {
    const body = `${this.read<{ version: number }>("key")!.version}.${Date.now() + SESSION_TTL}`;
    return `${body}.${sign(this.secret(), "session|" + body)}`;
  }

  async authorized(session: string | null): Promise<boolean> {
    const [version, exp, mac] = (session ?? "").split(".");
    const key = this.read<{ version: number }>("key");
    if (!key || !mac || !same(mac, sign(this.secret(), `session|${version}.${exp}`))) return false;
    return Number(version) === key.version && Number(exp) > Date.now();
  }

  /** No lock after wrong tries: 120 random bits cannot be guessed, and a lock would let anyone shut a owner out. */
  async login(key: string): Promise<{ ok: true; session: string } | Fail<"wrong">> {
    const stored = this.read<{ salt: string; hash: string }>("key");
    if (!stored || !same(sha256(stored.salt + normalizeKey(key)), stored.hash)) {
      return { ok: false, reason: "wrong" };
    }
    return { ok: true, session: this.newSession() };
  }

  /** A new key ends every session on every device, except the one that asked. */
  async rotateKey(session: string | null): Promise<{ ok: true; key: string; session: string } | Fail<"auth">> {
    if (!(await this.authorized(session))) return { ok: false, reason: "auth" };
    const key = this.newKey();
    for (const ws of this.ctx.getWebSockets("panel")) ws.close(4001, "key rotated");
    return { ok: true, key, session: this.newSession() };
  }

  /**
   * The owner's own delete. Menu, orders and customers go at once; the address stays taken,
   * because its codes are printed and must not lead to a stranger's shop one day.
   */
  async close(session: string | null): Promise<{ ok: boolean }> {
    if (!(await this.authorized(session))) return { ok: false };
    await this.vanish();
    this.migrate();
    this.put("closed", true);
    return { ok: true };
  }

  async save(session: string | null, input: ShopInput, revision: number): Promise<SaveResult> {
    if (!(await this.authorized(session))) return { ok: false, reason: "auth" };
    const shop = this.shopCache!;
    if (shop.revision !== revision) return { ok: false, reason: "stale" };
    const parsed = shopInput.safeParse(input);
    if (!parsed.success) return { ok: false, reason: "invalid", message: parsed.error.issues[0]?.message ?? "Something is not filled in right." };
    return { ok: true, shop: this.change(parsed.data) };
  }

  private change(patch: Partial<Shop>): Shop {
    const shop = { ...this.shopCache!, ...patch, revision: this.shopCache!.revision + 1 };
    this.write(shop);
    this.toPanel({ type: "shop", shop });
    return shop;
  }

  async setSoldOut(session: string | null, productId: string, choiceId: string | null, soldOut: boolean): Promise<SaveResult> {
    if (!(await this.authorized(session))) return { ok: false, reason: "auth" };
    const products = this.shopCache!.products.map((p) => {
      if (p.id !== productId) return p;
      if (!choiceId) return { ...p, soldOut };
      return { ...p, groups: p.groups.map((g) => ({ ...g, choices: g.choices.map((c) => (c.id === choiceId ? { ...c, soldOut } : c)) })) };
    });
    return { ok: true, shop: this.change({ products }) };
  }

  async pause(session: string | null, minutes: number | null): Promise<SaveResult> {
    if (!(await this.authorized(session))) return { ok: false, reason: "auth" };
    const pausedUntil = minutes ? Date.now() + Math.min(Math.max(minutes, 5), 24 * 60) * MINUTE : null;
    return { ok: true, shop: this.change({ pausedUntil }) };
  }

  // ── Carts, built by an agent ─────────────────────────────────────────────

  /** null = the shop is gone, which happens to a sandbox after its day. */
  async buildCart(input: CartInput, by: { agent: string; source: OrderSource }): Promise<BuildResult | null> {
    if (!this.shopCache) return null;
    const cart = priceCart(this.shopCache, input, Date.now());
    if (cart.problems.length) return { cartId: null, cart };
    const cartId = "cart_" + randomToken(12);
    this.sql.exec("DELETE FROM carts WHERE order_ref IS NULL AND rowid <= (SELECT MAX(rowid) FROM carts) - ?", MAX_CARTS);
    this.sql.exec(
      "INSERT INTO carts (id, created, body) VALUES (?, ?, ?)",
      cartId, Date.now(), JSON.stringify({ input, ...by } satisfies StoredCart),
    );
    return { cartId, cart };
  }

  private reprice(cart: StoredCart): PricedCart {
    return priceCart(this.shopCache!, cart.input, Date.now());
  }

  /**
   * Puts the cart in front of its human. This is the furthest an agent can go: the order
   * exists, but only the page behind the returned token can turn it into a real one.
   * Asking twice for the same cart returns the same order.
   */
  async startConfirmation(cartId: string): Promise<StartResult> {
    await this.sweep();
    if (!this.ready) return { ok: false, reason: "not_found" };
    const now = Date.now();
    const row = this.sql.exec<{ order_ref: string | null; body: string }>(
      "SELECT order_ref, body FROM carts WHERE id = ? AND (created > ? OR order_ref IS NOT NULL)", cartId, now - CART_TTL,
    ).toArray()[0];
    if (!row) return { ok: false, reason: "not_found" };
    if (row.order_ref) {
      const found = this.byRef(row.order_ref);
      return found ? { ok: true, order: publicOrder(found.order), token: found.token } : { ok: false, reason: "not_found" };
    }
    const stored = JSON.parse(row.body) as StoredCart;
    const cart = this.reprice(stored);
    if (cart.problems.length) return { ok: false, reason: "changed", problems: cart.problems };
    const oldest = this.sql.exec<{ body: string }>(
      "SELECT body FROM orders WHERE status = 'awaiting_customer' ORDER BY created DESC LIMIT -1 OFFSET ?", MAX_WAITING - 1,
    ).toArray();
    for (const { body } of oldest) this.step({ ...(JSON.parse(body) as Order), deadline: null }, "expired", "system");

    const order: Order = {
      ref: readable(8), no: 0, status: "awaiting_customer", cart, customer: null,
      source: stored.source, agentName: stored.agent, createdAt: now, confirmedAt: null,
      deadline: now + CONFIRM_TTL, promisedAt: null, reason: "",
      events: [{ at: now, status: "awaiting_customer", by: "agent" }],
    };
    const token = randomToken(16);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(
        "INSERT INTO orders (ref, token, status, created, deadline, body) VALUES (?, ?, ?, ?, ?, ?)",
        order.ref, token, order.status, now, order.deadline, JSON.stringify(order),
      );
      this.sql.exec("UPDATE carts SET order_ref = ? WHERE id = ?", order.ref, cartId);
    });
    await this.arm();
    return { ok: true, order: publicOrder(order), token };
  }

  // ── The customer's page ──────────────────────────────────────────────────

  private byToken(token: string): { order: Order; token: string } | null {
    if (!this.ready) return null;
    const row = this.sql.exec<{ body: string }>("SELECT body FROM orders WHERE token = ?", token).toArray()[0];
    return row ? { order: JSON.parse(row.body) as Order, token } : null;
  }

  private byRef(ref: string): { order: Order; token: string } | null {
    if (!this.ready) return null;
    const row = this.sql.exec<{ body: string; token: string }>("SELECT body, token FROM orders WHERE ref = ?", ref).toArray()[0];
    return row ? { order: JSON.parse(row.body) as Order, token: row.token } : null;
  }

  private storedCartOf(ref: string): StoredCart | null {
    const row = this.sql.exec<{ body: string }>("SELECT body FROM carts WHERE order_ref = ?", ref).toArray()[0];
    return row ? (JSON.parse(row.body) as StoredCart) : null;
  }

  private nonce(token: string, issued = Date.now()): string {
    return `${issued}.${sign(this.secret(), `page|${token}|${issued}`)}`;
  }

  private nonceValid(token: string, nonce: string): boolean {
    const issued = Number(nonce.split(".")[0]);
    if (!Number.isFinite(issued) || Date.now() - issued > NONCE_TTL) return false;
    return same(nonce, this.nonce(token, issued));
  }

  /** Reading the page changes nothing: chat apps open links by themselves to draw previews. */
  async confirmPage(token: string): Promise<ConfirmPage> {
    await this.sweep();
    const found = this.byToken(token);
    if (!found) return { state: "gone" };
    const nonce = this.nonce(token);
    const order = publicOrder(found.order);
    const stored = found.order.status === "awaiting_customer" ? this.storedCartOf(found.order.ref) : null;
    if (!stored) return { state: "track", order, nonce };
    const cart = this.reprice(stored);
    return { state: "decide", order, cart, agreement: sha256(agreement(cart)), nonce };
  }

  /**
   * The only way an order becomes real. `agreed` is the fingerprint of the cart the human
   * was looking at: if a price moved since the page was drawn, nothing is sent and the
   * page shows the new amount instead. Whether an address is needed is read from the
   * stored order, not from the form.
   */
  async confirm(token: string, nonce: string, agreed: string, form: Record<string, unknown>): Promise<ConfirmResult> {
    await this.sweep();
    const found = this.byToken(token);
    if (!found) return { ok: false, reason: "gone" };
    if (!this.nonceValid(token, nonce)) return { ok: false, reason: "stale_page" };
    const { order } = found;
    // The second tap of a double tap, or a reload of the sent form.
    if (order.confirmedAt) return { ok: true };
    const stored = this.storedCartOf(order.ref);
    if (order.status !== "awaiting_customer" || !stored) return { ok: false, reason: "expired" };
    const cart = this.reprice(stored);
    const { customer, errors } = readCustomer(form, cart.fulfillment === "delivery");
    if (errors) return { ok: false, reason: "details", errors };
    if (cart.problems.length) return { ok: false, reason: "problems" };
    if (!same(sha256(agreement(cart)), agreed)) return { ok: false, reason: "changed" };

    const now = Date.now();
    const seed = this.shopCache!.demo === "seed";
    order.cart = cart;
    order.customer = customer;
    order.confirmedAt = now;
    order.no = this.nextNumber(now);
    order.promisedAt = cart.readyAt;
    order.deadline = seed ? now + 6_000 : this.answerBy(cart, now);
    this.step(order, "new", "customer", now + (seed ? SEED_PRIVACY_TTL : PRIVACY_TTL));
    await this.arm();
    return { ok: true };
  }

  async decline(token: string, nonce: string): Promise<{ ok: boolean }> {
    return this.customerSays(token, nonce, "awaiting_customer", "declined");
  }

  async cancel(token: string, nonce: string): Promise<{ ok: boolean }> {
    return this.customerSays(token, nonce, "new", "cancelled");
  }

  private async customerSays(token: string, nonce: string, from: OrderStatus, to: OrderStatus): Promise<{ ok: boolean }> {
    await this.sweep();
    const order = this.byToken(token)?.order;
    if (order?.status !== from || !this.nonceValid(token, nonce)) return { ok: false };
    order.deadline = null;
    this.step(order, to, "customer");
    return { ok: true };
  }

  /**
   * The shop's clock runs while it is open. An order made at night waits for the morning,
   * and so does one made minutes before closing if its work belongs to the next day.
   */
  private answerBy(cart: PricedCart, now: number): number {
    const shop = this.shopCache!;
    const from = Math.max(now, shop.pausedUntil ?? 0);
    let state = openState(shop, from);
    const atCounter = (cart.readyAt ?? now) - (cart.fulfillment === "delivery" ? shop.delivery.minutes * MINUTE : 0);
    if (state.open && from + ANSWER_TTL > state.closesAt! && atCounter > state.closesAt!) state = openState(shop, state.closesAt!);
    return (state.open ? from : (state.opensAt ?? now)) + ANSWER_TTL;
  }

  /** Order numbers start at 1 every day, because that is how a counter calls them out. */
  private nextNumber(now: number): number {
    const day = dayOf(now, this.shopCache!.timezone);
    const last = this.read<{ day: number; n: number }>("counter");
    const n = last?.day === day ? last.n + 1 : 1;
    this.put("counter", { day, n });
    return n;
  }

  // ── What the agent may ask afterwards ────────────────────────────────────

  /** Waits up to `seconds` for something to happen, so an agent need not ask every second. */
  async status(ref: string, seconds = 0): Promise<PublicOrder | null> {
    await this.sweep();
    const before = this.byRef(ref)?.order;
    if (!before) return null;
    if (seconds > 0 && (before.status === "awaiting_customer" || before.status === "new")) {
      await new Promise<void>((resolve) => {
        const set = this.waiters.get(ref) ?? new Set();
        this.waiters.set(ref, set.add(resolve));
        setTimeout(() => {
          set.delete(resolve);
          resolve();
        }, Math.min(seconds, 25) * 1000);
      });
    }
    const after = this.byRef(ref)?.order;
    return after ? publicOrder(after) : null;
  }

  // ── The counter ──────────────────────────────────────────────────────────

  async panel(session: string | null): Promise<{ orders: Order[]; waiting: number } | null> {
    if (!(await this.authorized(session))) return null;
    await this.sweep();
    if (!this.ready) return null;
    const open = OPEN_STATUSES.map((s) => `'${s}'`).join(",");
    const rows = this.sql.exec<{ body: string }>(
      `SELECT body FROM orders WHERE status IN (${open}) OR (status NOT IN ('awaiting_customer','declined','expired') AND created > ?)
       ORDER BY created DESC LIMIT 200`, atMinute(dayOf(Date.now(), this.shopCache!.timezone) - 1, 0, this.shopCache!.timezone),
    ).toArray();
    const waiting = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM orders WHERE status = 'awaiting_customer'").one().n;
    return { orders: rows.map((r) => JSON.parse(r.body) as Order), waiting };
  }

  /** `seen` is the status the button was drawn for. If a second screen was faster, the caller gets the truth back. */
  async move(session: string | null, ref: string, seen: OrderStatus, to: OrderStatus, detail: { minutes?: number; reason?: string }): Promise<MoveResult> {
    if (!(await this.authorized(session))) return { ok: false, reason: "auth" };
    await this.sweep();
    const order = this.byRef(ref)?.order;
    if (!order) return { ok: false, reason: "not_found" };
    if (order.status !== seen) return { ok: false, reason: "stale", order };
    if (!MOVES[order.status].includes(to) || !["accepted", "rejected", "ready", "completed"].includes(to)) {
      return { ok: false, reason: "refused", order };
    }
    const now = Date.now();
    if (to === "accepted" && detail.minutes) order.promisedAt = now + Math.min(Math.max(detail.minutes, 1), 7 * 24 * 60) * MINUTE;
    if (to === "rejected") order.reason = (detail.reason ?? "").trim().slice(0, 140);
    order.deadline = null;
    this.step(order, to, "shop");
    return { ok: true, order };
  }

  /** Every change of an order ends here: stored, then told to everyone who is looking. */
  private step(order: Order, to: OrderStatus, by: Order["events"][number]["by"], purgeAt?: number) {
    order.status = to;
    order.events.push({ at: Date.now(), status: to, by });
    this.sql.exec(
      "UPDATE orders SET status = ?, deadline = ?, purge_at = COALESCE(?, purge_at), body = ? WHERE ref = ?",
      to, order.deadline, purgeAt ?? null, JSON.stringify(order), order.ref,
    );
    if (order.confirmedAt) this.toPanel({ type: "order", order });
    const token = this.byRef(order.ref)?.token;
    if (token) for (const ws of this.ctx.getWebSockets("t:" + token)) ws.send(JSON.stringify({ type: "changed" }));
    for (const wake of this.waiters.get(order.ref) ?? []) wake();
    this.waiters.delete(order.ref);
  }

  private toPanel(event: PanelEvent) {
    const text = JSON.stringify(event);
    for (const ws of this.ctx.getWebSockets("panel")) ws.send(text);
  }

  // ── Live connections ─────────────────────────────────────────────────────

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade") !== "websocket") return new Response("websocket only", { status: 426 });
    const url = new URL(request.url);
    const token = url.searchParams.get("t");
    let tag: string;
    if (token) {
      if (!this.byToken(token)) return new Response("not found", { status: 404 });
      tag = "t:" + token;
    } else {
      if (!(await this.authorized(request.headers.get("x-session")))) return new Response("unauthorized", { status: 401 });
      tag = "panel";
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [tag]);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Pages only listen. */
  override webSocketMessage() {}

  override webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      // Already closed from the other side.
    }
  }

  // ── Time ─────────────────────────────────────────────────────────────────

  override async alarm() {
    await this.sweep();
    await this.arm();
  }

  /** Applies everything that time has decided. Runs on the alarm and before any read, so a late alarm shows nowhere. */
  private async sweep() {
    if (!this.ready) return;
    const now = Date.now();
    const expiresAt = this.read<number>("expiresAt");
    if (expiresAt && now >= expiresAt) return this.vanish();
    const due = this.sql.exec<{ body: string }>("SELECT body FROM orders WHERE deadline IS NOT NULL AND deadline <= ?", now).toArray();
    for (const { body } of due) {
      const order = JSON.parse(body) as Order;
      order.deadline = null;
      if (order.status === "awaiting_customer") this.step(order, "expired", "system");
      else if (this.shopCache?.demo === "seed") this.playShop(order);
      else if (order.status === "new") this.step(order, "unanswered", "system");
    }
    const purge = this.sql.exec<{ body: string }>("SELECT body FROM orders WHERE purge_at IS NOT NULL AND purge_at <= ?", now).toArray();
    for (const { body } of purge) {
      const order = JSON.parse(body) as Order;
      if (order.customer) {
        this.sql.exec("UPDATE orders SET purge_at = ?, body = ? WHERE ref = ?", now + DAY, JSON.stringify({ ...order, customer: null }), order.ref);
      } else this.sql.exec("DELETE FROM orders WHERE ref = ?", order.ref);
    }
    this.sql.exec("DELETE FROM chats WHERE updated < ?", now - 6 * 60 * MINUTE);
    // Carts nobody confirmed are of no use to anyone after a day.
    this.sql.exec("DELETE FROM orders WHERE status IN ('expired', 'declined') AND created < ?", now - DAY);
    this.sql.exec("DELETE FROM carts WHERE created < CASE WHEN order_ref IS NULL THEN ? ELSE ? END", now - CART_TTL, now - DAY);
  }

  /** Nobody stands in the example shops, so they answer by themselves and an agent sees a whole order through. */
  private playShop(order: Order) {
    if (order.status === "new") {
      order.deadline = Math.max(Date.now() + MINUTE, order.promisedAt ?? 0);
      this.step(order, "accepted", "system");
    } else if (order.status === "accepted") {
      order.deadline = Date.now() + 5 * MINUTE;
      this.step(order, "ready", "system");
    } else if (order.status === "ready") {
      this.step(order, "completed", "system");
    }
  }

  private async arm() {
    if (!this.ready) return;
    const next = this.sql.exec<{ t: number | null }>(
      "SELECT MIN(t) AS t FROM (SELECT MIN(deadline) AS t FROM orders UNION ALL SELECT MIN(purge_at) FROM orders)",
    ).one().t;
    const at = Math.min(next ?? Infinity, this.read<number>("expiresAt") ?? Infinity);
    if (Number.isFinite(at)) await this.ctx.storage.setAlarm(Math.max(at, Date.now() + 500));
  }

  private async vanish() {
    // Said before the line is cut, to the counter and to customers following an order: a browser can take
    // ten seconds to notice the cut by itself.
    for (const ws of this.ctx.getWebSockets()) {
      ws.send(JSON.stringify({ type: "gone" } satisfies PanelEvent));
      ws.close(4100, "shop gone");
    }
    this.shopCache = null;
    this.ready = false;
    for (const set of this.waiters.values()) for (const wake of set) wake();
    this.waiters.clear();
    await this.ctx.storage.deleteAll();
  }

  // ── The simulator's conversations ────────────────────────────────────────

  async chat(id: string): Promise<string | null> {
    if (!this.ready) return null;
    return this.sql.exec<{ body: string }>("SELECT body FROM chats WHERE id = ?", id).toArray()[0]?.body ?? null;
  }

  async saveChat(id: string, body: string): Promise<void> {
    if (!this.ready) return;
    this.sql.exec(
      "INSERT INTO chats (id, updated, body) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET updated = excluded.updated, body = excluded.body",
      id, Date.now(), body,
    );
  }
}

interface StoredCart {
  input: CartInput;
  agent: string;
  source: OrderSource;
}

