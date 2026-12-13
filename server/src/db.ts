import { Injectable, OnModuleDestroy } from '@nestjs/common';
import fs from 'node:fs';
import path from 'node:path';
import { config, SERVER_ROOT } from './config.js';

export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
}

/**
 * Database access. Uses a real PostgreSQL server when DATABASE_URL is set,
 * otherwise an embedded PostgreSQL (PGlite) persisted under ./data/pglite so the
 * MVP runs with zero setup. Both speak the same SQL dialect.
 */
@Injectable()
export class Db implements Queryable, OnModuleDestroy {
  private pglite: any;
  private pool: any;
  private ready: Promise<void> | null = null;
  driver: 'postgres' | 'pglite' = 'pglite';

  init(): Promise<void> {
    if (!this.ready) this.ready = this.connect();
    return this.ready;
  }

  private async connect() {
    if (config.databaseUrl) {
      const pg = await import('pg');
      this.pool = new pg.default.Pool({ connectionString: config.databaseUrl, max: 10 });
      // NUMERIC and BIGINT as JS numbers
      pg.default.types.setTypeParser(1700, (v: string) => parseFloat(v));
      pg.default.types.setTypeParser(20, (v: string) => parseInt(v, 10));
      pg.default.types.setTypeParser(1082, (v: string) => v); // DATE stays 'YYYY-MM-DD'
      this.driver = 'postgres';
    } else {
      const { PGlite, types } = await import('@electric-sql/pglite');
      const dir = path.join(config.dataDir, 'pglite');
      fs.mkdirSync(dir, { recursive: true });
      this.pglite = new PGlite(dir, {
        parsers: {
          [types.NUMERIC]: (v: string) => parseFloat(v),
          [types.INT8]: (v: string) => parseInt(v, 10),
          [types.DATE]: (v: string) => v,
        },
      });
      await this.pglite.waitReady;
      this.driver = 'pglite';
    }
    await this.migrate();
  }

  private async migrate() {
    const dir = path.join(SERVER_ROOT, 'migrations');
    await this.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const done = new Set((await this.query<{ name: string }>('SELECT name FROM schema_migrations')).map((r) => r.name));
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(file)) continue;
      await this.exec(fs.readFileSync(path.join(dir, file), 'utf8'));
      await this.query('INSERT INTO schema_migrations(name) VALUES ($1)', [file]);
      console.log(`[db] applied migration ${file}`);
    }
  }

  async exec(sql: string) {
    if (this.pool) await this.pool.query(sql);
    else await this.pglite.exec(sql);
  }

  async query<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    if (!this.pool && !this.pglite) await this.init();
    if (this.pool) return (await this.pool.query(sql, params)).rows;
    return (await this.pglite.query(sql, params)).rows as T[];
  }

  async one<T = any>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.query<T>(sql, params))[0];
  }

  /** Run fn inside a transaction. */
  async tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T> {
    if (!this.pool && !this.pglite) await this.init();
    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const res = await fn({ query: async (s, p) => (await client.query(s, p)).rows });
        await client.query('COMMIT');
        return res;
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    }
    return this.pglite.transaction((t: any) => fn({ query: async (s, p) => (await t.query(s, p)).rows }));
  }

  async onModuleDestroy() {
    if (this.pool) await this.pool.end();
    if (this.pglite) await this.pglite.close();
  }
}
