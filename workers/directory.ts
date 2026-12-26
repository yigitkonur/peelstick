import { DurableObject } from "cloudflare:workers";

/** Counters that protect the site, and the list of shops. Holds no customer, no order and no key. */
export class DirectoryDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS shops (slug TEXT PRIMARY KEY, name TEXT NOT NULL, trade TEXT NOT NULL, demo TEXT, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, until INTEGER NOT NULL, n INTEGER NOT NULL);
    `);
  }

  async register(shop: { slug: string; name: string; trade: string; demo: string | null }): Promise<void> {
    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM shops WHERE demo = 'sandbox' AND created < ?", now - 2 * 86_400_000);
    this.ctx.storage.sql.exec(
      "INSERT OR REPLACE INTO shops (slug, name, trade, demo, created) VALUES (?, ?, ?, ?, ?)",
      shop.slug, shop.name, shop.trade, shop.demo, now,
    );
  }

  async forget(slug: string): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM shops WHERE slug = ?", slug);
  }

  /**
   * Counts one use of every key and says whether all are still within their limit.
   * Either all are counted or none, so a full daily budget does not eat a visitor's own.
   */
  async allow(rules: { key: string; limit: number; windowMs: number }[]): Promise<{ ok: true } | { ok: false; key: string; retryAt: number }> {
    const now = Date.now();
    const sql = this.ctx.storage.sql;
    sql.exec("DELETE FROM hits WHERE until <= ?", now);
    for (const r of rules) {
      const row = sql.exec<{ n: number; until: number }>("SELECT n, until FROM hits WHERE k = ?", r.key).toArray()[0];
      if (row && row.n >= r.limit) return { ok: false, key: r.key, retryAt: row.until };
    }
    for (const r of rules) {
      sql.exec("INSERT INTO hits (k, until, n) VALUES (?, ?, 1) ON CONFLICT (k) DO UPDATE SET n = n + 1", r.key, now + r.windowMs);
    }
    return { ok: true };
  }
}
