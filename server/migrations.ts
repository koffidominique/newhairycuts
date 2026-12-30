/**
 * Exécuteur de migrations versionnées, transactionnel et idempotent (RoaDV2 §22, §28).
 * Les fichiers SQL sont exécutés dans l'ordre lexicographique ; une migration
 * déjà appliquée n'est jamais rejouée. Les données existantes sont préservées.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Database } from './db.ts';
import { BOOTSTRAP_STATEMENTS } from './neonDb.ts';

export interface MigrationRecord {
  version: number;
  name: string;
  checksum: string;
  appliedAt: string;
}

// Plusieurs dispositions possibles selon le mode d'exécution : sources tsx
// (server/..), bundle compilé (dist-server/..), fonction serverless bundlée
// ailleurs (/var/task/...). Le premier répertoire existant gagne ; à défaut,
// le chemin historique (comportement inchangé en dev et en bundle Node).
const MIGRATIONS_DIR_CANDIDATES = [
  path.resolve(import.meta.dirname, '../docs/deployment/migrations'),
  path.resolve(import.meta.dirname, '../../docs/deployment/migrations'),
  path.resolve(process.cwd(), 'docs/deployment/migrations'),
  '/var/task/docs/deployment/migrations',
];
const MIGRATIONS_DIR =
  MIGRATIONS_DIR_CANDIDATES.find((candidate) => fs.existsSync(candidate)) ?? MIGRATIONS_DIR_CANDIDATES[0];

function parseMigrationFile(fileName: string): { version: number; name: string } | null {
  const match = /^(\d{3,})_(.+)\.sql$/.exec(fileName);
  if (!match) return null;
  return { version: Number(match[1]), name: match[2] };
}

export async function runMigrations(
  db: Database,
  options: { directory?: string; bypassRls?: boolean } = {}
): Promise<MigrationRecord[]> {
  const dir = options.directory ?? MIGRATIONS_DIR;
  const bypassRls = options.bypassRls ?? true;

  // Schéma historique (tables miroirs existantes) : strictement idempotent.
  await db.withTransaction(async (client) => {
    for (const stmt of BOOTSTRAP_STATEMENTS) {
      await client.query(stmt);
    }
  });
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS hairycut_app;
    CREATE TABLE IF NOT EXISTS hairycut_app.schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const existing = await db.query<{ version: number; name: string; checksum: string; applied_at: Date }>(
    'SELECT version, name, checksum, applied_at FROM hairycut_app.schema_migrations ORDER BY version'
  );
  const applied = new Map(existing.rows.map((r) => [r.version, r]));
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied: MigrationRecord[] = [];

  for (const file of files) {
    const parsed = parseMigrationFile(file);
    if (!parsed) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');
    const previous = applied.get(parsed.version);
    if (previous) {
      if (previous.checksum !== checksum) {
        throw new Error(
          `Migration ${parsed.version} (${previous.name}) a été modifiée après application. Créez une nouvelle migration corrective.`
        );
      }
      continue;
    }
    await db.withTransaction(async (client) => {
      if (bypassRls) {
        await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
      }
      if (client.exec) {
        await client.exec(sql);
      } else {
        await client.query(sql);
      }
      await client.query(
        `INSERT INTO hairycut_app.schema_migrations (version, name, checksum)
         VALUES ($1, $2, $3)`,
        [parsed.version, parsed.name.replace(/_/g, ' '), checksum]
      );
    });
    newlyApplied.push({
      version: parsed.version,
      name: parsed.name.replace(/_/g, ' '),
      checksum,
      appliedAt: new Date().toISOString(),
    });
  }
  return newlyApplied;
}

export async function listAppliedMigrations(db: Database): Promise<MigrationRecord[]> {
  const res = await db.query<{ version: number; name: string; checksum: string; applied_at: Date }>(
    'SELECT version, name, checksum, applied_at FROM hairycut_app.schema_migrations ORDER BY version'
  );
  return res.rows.map((r) => ({
    version: r.version,
    name: r.name,
    checksum: r.checksum,
    appliedAt: r.applied_at.toISOString(),
  }));
}
