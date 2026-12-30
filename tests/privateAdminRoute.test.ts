import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  ensurePrivateAdminRoute,
  getAdminRouteSource,
  rotatePrivateAdminPath,
  verifyPrivateAdminRoute,
  verifyPrivateAdminRouteWithDb,
} from '../server/auth.ts';
import { createPgliteDatabase, type Database } from '../server/db.ts';
import { runMigrations } from '../server/migrations.ts';

describe('private Webmaster route', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('refuse tout accès lorsque aucun chemin secret n’est configuré', () => {
    vi.stubEnv('SUPER_ADMIN_PATH', '');
    expect(verifyPrivateAdminRoute('/anything')).toBe(false);
  });

  it('autorise uniquement le chemin personnel configuré', () => {
    vi.stubEnv('SUPER_ADMIN_PATH', '/wm-private-example-long-token');
    expect(verifyPrivateAdminRoute('/wm-private-example-long-token')).toBe(true);
    expect(verifyPrivateAdminRoute('/webmaster')).toBe(false);
    expect(verifyPrivateAdminRoute('/wm-private-example-long-token/')).toBe(true);
  });
});

describe('chemin privé en base (génération automatique)', () => {
  let db: Database;

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);
  });

  afterAll(async () => {
    await db.close();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('génère un chemin au premier démarrage, le réutilise, puis le régénère à chaque rotation', async () => {
    vi.stubEnv('SUPER_ADMIN_PATH', '');
    const first = await ensurePrivateAdminRoute(db);
    expect(first.source).toBe('generated');
    expect(first.path).toMatch(/^\/wm-[A-Za-z0-9_-]{40,}$/);
    const generatedPath = first.path as string;
    await expect(verifyPrivateAdminRouteWithDb(db, generatedPath)).resolves.toBe(true);
    await expect(verifyPrivateAdminRouteWithDb(db, '/wm-mauvais-chemin')).resolves.toBe(false);

    const second = await ensurePrivateAdminRoute(db);
    expect(second.source).toBe('db');
    expect(second.path).toBeNull();

    // Rotation automatique (celle opérée à chaque connexion) : l'ancien chemin meurt.
    const rotated = await rotatePrivateAdminPath(db, 'admin@exemple.com');
    expect(rotated).not.toBe(generatedPath);
    await expect(verifyPrivateAdminRouteWithDb(db, generatedPath)).resolves.toBe(false);
    await expect(verifyPrivateAdminRouteWithDb(db, rotated)).resolves.toBe(true);
    await expect(getAdminRouteSource(db)).resolves.toBe('db');
  });

  it('la variable SUPER_ADMIN_PATH prime sur le chemin en base', async () => {
    vi.stubEnv('SUPER_ADMIN_PATH', '/wm-env-prioritaire');
    await expect(verifyPrivateAdminRouteWithDb(db, '/wm-env-prioritaire')).resolves.toBe(true);
    await expect(getAdminRouteSource(db)).resolves.toBe('env');
  });
});
