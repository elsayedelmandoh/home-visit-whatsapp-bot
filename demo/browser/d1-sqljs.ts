/**
 * A D1-compatible shim over sql.js (SQLite compiled to WebAssembly), so the
 * Worker's own code can run inside a browser page with no server behind it.
 *
 * It implements only the surface the bot uses - prepare / bind / first / all /
 * run / batch - with the same result shapes as D1 (results, meta.last_row_id).
 */

type SqlDatabase = {
  prepare: (sql: string) => any;
  run: (sql: string, params?: unknown[]) => void;
  exec: (sql: string) => { columns: string[]; values: unknown[][] }[];
  getRowsModified: () => number;
};

class Statement {
  private db: SqlDatabase;
  private sql: string;
  private params: unknown[];

  constructor(db: SqlDatabase, sql: string, params: unknown[] = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...params: unknown[]) {
    return new Statement(
      this.db,
      this.sql,
      params.map((value) => (value === undefined ? null : value)),
    );
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const rows = this.rows<T>();
    return rows[0] ?? null;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean; meta: Record<string, unknown> }> {
    return { results: this.rows<T>(), success: true, meta: {} };
  }

  async run(): Promise<{ results: never[]; success: boolean; meta: { last_row_id: number; changes: number } }> {
    this.db.run(this.sql, this.params);
    const inserted = this.db.exec('SELECT last_insert_rowid() AS id');
    const lastId = inserted.length && inserted[0].values.length ? Number(inserted[0].values[0][0]) : 0;
    return {
      results: [],
      success: true,
      meta: { last_row_id: lastId, changes: this.db.getRowsModified() },
    };
  }

  private rows<T>(): T[] {
    const stmt = this.db.prepare(this.sql);
    try {
      if (this.params.length) stmt.bind(this.params);
      const out: T[] = [];
      while (stmt.step()) out.push(stmt.getAsObject() as T);
      return out;
    } finally {
      stmt.free();
    }
  }
}

export class SqlJsD1 {
  private db: SqlDatabase;

  constructor(db: SqlDatabase) {
    this.db = db;
  }

  prepare(sql: string) {
    return new Statement(this.db, sql);
  }

  async batch(statements: { run: () => Promise<unknown> }[]) {
    const out = [];
    for (const statement of statements) out.push(await statement.run());
    return out;
  }

  exec(sql: string) {
    this.db.exec(sql);
  }
}
