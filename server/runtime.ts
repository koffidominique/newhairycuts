/**
 * Sélection et initialisation de la base de données du serveur.
 *
 * - Si NEON_DATABASE_URL / DATABASE_URL est défini : PostgreSQL externe (Neon, Supabase…).
 * - Sinon : PostgreSQL embarqué PGlite persisté dans `.local/hairycut-db`
 *   (vrai moteur SQL local, développement hors ligne, aucun secret requis).
 *
 * Les migrations versionnées sont appliquées au démarrage de façon idempotente.
 */
import path from 'path';
import {
  createPgDatabase,
  createPgliteDatabase,
  getDatabaseUrl,
  isExternalDatabaseConfigured,
  type Database,
} from './db.ts';

let runtimeDb: Database | null = null;
let initPromise: Promise<Database> | null = null;

export async function initRuntimeDatabase(): Promise<Database> {
  if (runtimeDb) return runtimeDb;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const url = getDatabaseUrl();
    const db = isExternalDatabaseConfigured()
      ? createPgDatabase(url)
      : await createPgliteDatabase(path.resolve(import.meta.dirname, '../.local/hairycut-db'));
    const { runMigrations } = await import('./migrations.ts');
    await runMigrations(db);
    runtimeDb = db;
    console.log(`[db] runtime prêt (${db.kind}${isExternalDatabaseConfigured() ? ', externe' : ', PGlite local'})`);
    return db;
  })();
  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

export function getRuntimeDatabase(): Database | null {
  return runtimeDb;
}

export async function closeRuntimeDatabase(): Promise<void> {
  if (runtimeDb) {
    await runtimeDb.close().catch(() => undefined);
    runtimeDb = null;
  }
  initPromise = null;
}

export { isExternalDatabaseConfigured };
