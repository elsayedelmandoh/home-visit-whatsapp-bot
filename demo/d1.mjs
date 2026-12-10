/**
 * A D1-compatible shim over node:sqlite, so the Worker can run outside
 * Cloudflare with no account, no wrangler and no network.
 *
 * It implements only the surface the bot actually uses: prepare / bind /
 * first / all / run / batch, with the same result shapes (results, meta.last_row_id).
 */

import { DatabaseSync } from 'node:sqlite';

class Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new Statement(
      this.db,
      this.sql,
      params.map((value) => (value === undefined ? null : value)),
    );
  }

  async first() {
    return this.db.prepare(this.sql).get(...this.params) ?? null;
  }

  async all() {
    return { results: this.db.prepare(this.sql).all(...this.params), success: true, meta: {} };
  }

  async run(...args) {
    const params = args.length ? args.map((value) => (value === undefined ? null : value)) : this.params;
    const result = this.db.prepare(this.sql).run(...params);
    return {
      results: [],
      success: true,
      meta: { last_row_id: Number(result.lastInsertRowid), changes: Number(result.changes) },
    };
  }
}

export class DemoD1 {
  constructor(file = ':memory:') {
    this.db = new DatabaseSync(file);
  }

  prepare(sql) {
    return new Statement(this.db, sql);
  }

  async batch(statements) {
    const out = [];
    for (const statement of statements) out.push(await statement.run());
    return out;
  }

  exec(sql) {
    this.db.exec(sql);
  }
}
