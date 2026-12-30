/**
 * Couche d'accès à la base de données (RoaDV2 §22, §25).
 *
 * - Production : PostgreSQL (Neon / Supabase) via `pg`, défini par DATABASE_URL / NEON_DATABASE_URL.
 * - Développement local sans base externe : PostgreSQL embarqué PGlite persisté dans
 *   `.local/hairycut-db` (réel moteur SQL, pas une simulation JSON).
 * - Tests : PGlite en mémoire.
 */
import fs from 'fs';
import path from 'path';
import pg from 'pg';

const { Pool } = pg;

export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount?: number;
}

export interface DbClient {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  exec?(sql: string): Promise<void>;
}

export interface Database extends DbClient {
  readonly kind: 'postgres' | 'pglite';
  exec(sql: string): Promise<void>;
  withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T>;
  withTenantContext<T>(tenantIds: string[], fn: (client: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function getDatabaseUrl(): string {
  return (process.env.NEON_DATABASE_URL || process.env.DATABASE_URL || '').trim();
}

export function isExternalDatabaseConfigured(): boolean {
  const url = getDatabaseUrl();
  return url.startsWith('postgres://') || url.startsWith('postgresql://');
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function assertSafeTenantIds(tenantIds: string[]): void {
  for (const id of tenantIds) {
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(id)) {
      throw new Error(`Identifiant de tenant invalide: ${id}`);
    }
  }
}

/** Adaptateur PostgreSQL réseau (Neon, Supabase, serveur PostgreSQL). */
export function createPgDatabase(connectionString: string): Database {
  const isLocal = connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
  const pool = new Pool({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: true },
    max: 8,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', (err) => console.error('[db] erreur pool inattendue:', err.message));

  const database: Database = {
    kind: 'postgres',
    async query<T>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
      const res = await pool.query(sql, params);
      return { rows: res.rows as T[], rowCount: res.rowCount ?? undefined };
    },
    async exec(sql: string): Promise<void> {
      await pool.query(sql);
    },
    async withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({
          async query<R>(sql: string, params?: unknown[]) {
            const res = await client.query(sql, params);
            return { rows: res.rows as R[], rowCount: res.rowCount ?? undefined };
          },
          async exec(sql: string) {
            await client.query(sql);
          },
        });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async withTenantContext<T>(tenantIds: string[], fn: (client: DbClient) => Promise<T>): Promise<T> {
      assertSafeTenantIds(tenantIds);
      return this.withTransaction(async (client) => {
        await client.query('SELECT set_config($1, $2, true)', [
          'hairycut_app.tenant_ids',
          tenantIds.join(','),
        ]);
        return fn(client);
      });
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
  return database;
}

/** Adaptateur PostgreSQL embarqué (développement hors ligne / tests). */
export async function createPgliteDatabase(dataDir?: string): Promise<Database> {
  // Import dynamique : PGlite est un outil de développement uniquement. Les
  // installations de production (`npm ci --omit=dev`) et les fonctions
  // serverless ne le contiennent pas — et la base externe (Neon/Supabase)
  // ne l'utilise jamais.
  // Valider d'abord le répertoire de données (fs uniquement) AVANT de
  // charger PGlite : sur un système de fichiers en lecture seule (fonction
  // serverless sans base externe), l'échec est immédiat et l'appelant
  // bascule en mode dégradé — jamais de chargement WASM inutile.
  if (dataDir) {
    fs.mkdirSync(path.dirname(dataDir), { recursive: true });
  }
  const { PGlite } = await import('@electric-sql/pglite');
  let pgInstance: InstanceType<typeof PGlite>;
  if (dataDir) {
    pgInstance = new PGlite(dataDir);
  } else {
    pgInstance = new PGlite();
  }
  await pgInstance.waitReady;
  let depth = 0;

  const database: Database = {
    kind: 'pglite',
    async query<T>(sql: string, params?: unknown[]): Promise<QueryResult<T>> {
      const res = await pgInstance.query<T>(sql, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    async exec(sql: string): Promise<void> {
      await pgInstance.exec(sql);
    },
    async withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
      const savepoint = `sp_hc_${depth}`;
      if (depth === 0) {
        await pgInstance.exec('BEGIN');
      } else {
        await pgInstance.exec(`SAVEPOINT ${savepoint}`);
      }
      depth += 1;
      try {
        const result = await fn({
          async query<R>(sql: string, params?: unknown[]) {
            const res = await pgInstance.query<R>(sql, params);
            return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
          },
          async exec(sql: string) {
            await pgInstance.exec(sql);
          },
        });
        depth -= 1;
        if (depth === 0) {
          await pgInstance.exec('COMMIT');
        } else {
          await pgInstance.exec(`RELEASE SAVEPOINT ${savepoint}`);
        }
        return result;
      } catch (err) {
        depth -= 1;
        if (depth === 0) {
          await pgInstance.exec('ROLLBACK');
        } else {
          await pgInstance.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        }
        throw err;
      }
    },
    async withTenantContext<T>(tenantIds: string[], fn: (client: DbClient) => Promise<T>): Promise<T> {
      assertSafeTenantIds(tenantIds);
      return this.withTransaction(async (client) => {
        await client.query('SELECT set_config($1, $2, true)', [
          'hairycut_app.tenant_ids',
          tenantIds.join(','),
        ]);
        return fn(client);
      });
    },
    async close(): Promise<void> {
      await pgInstance.close();
    },
  };
  return database;
}

/** Ancien helper conservé pourcompatibilité avec server/auth.ts et server/neonDb.ts. */
export function createPoolFromEnv(): pg.Pool | null {
  if (!isExternalDatabaseConfigured()) return null;
  const url = getDatabaseUrl();
  const isLocal = url.includes('localhost') || url.includes('127.0.0.1');
  return new Pool({
    connectionString: url,
    ssl: isLocal ? false : { rejectUnauthorized: true },
    max: 8,
  });
}

export function sqlLiteral(value: string): string {
  return quoteLiteral(value);
}
