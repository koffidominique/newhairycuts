import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { listAppliedMigrations, runMigrations } from '../server/migrations';

describe('Migrations SQL versionnées & isolation multi-tenant RLS (RoaDV2 §4.1, §22)', () => {
  let db: Database;

  beforeAll(async () => {
    db = await createPgliteDatabase();
    // Reproduit les tables historiques du dépôt pour vérifier le caractère strictement additif.
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS hairycut_app;
      CREATE TABLE hairycut_app.app_state (id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1), payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
      INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, '{"legacy":"conservé"}'::jsonb);
      CREATE TABLE hairycut_app.establishments (
        id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, name TEXT NOT NULL, slug TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
        address TEXT NOT NULL DEFAULT '', commune TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT 'Abidjan',
        country TEXT NOT NULL DEFAULT 'Côte d''Ivoire', seat_count INTEGER NOT NULL DEFAULT 4,
        is_published BOOLEAN NOT NULL DEFAULT FALSE, status TEXT NOT NULL DEFAULT 'active',
        default_commission_rate INTEGER NOT NULL DEFAULT 30, product_commission_rate INTEGER NOT NULL DEFAULT 10,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE hairycut_app.organizations (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_user_id TEXT NOT NULL,
        subscription_plan_id TEXT NOT NULL, subscription_status TEXT NOT NULL,
        subscription_renews_at TIMESTAMPTZ NOT NULL, grace_period_days INTEGER NOT NULL DEFAULT 5,
        status TEXT NOT NULL DEFAULT 'active', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE hairycut_app.users (
        id TEXT PRIMARY KEY, full_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '',
        global_role TEXT NOT NULL DEFAULT 'customer', status TEXT NOT NULL DEFAULT 'active',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE hairycut_app.services (
        id TEXT PRIMARY KEY, establishment_id TEXT NOT NULL, category TEXT NOT NULL, name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '', price_xof INTEGER NOT NULL, duration_min INTEGER NOT NULL,
        active BOOLEAN NOT NULL DEFAULT TRUE, popular BOOLEAN NOT NULL DEFAULT FALSE
      );
      CREATE TABLE hairycut_app.products (
        id TEXT PRIMARY KEY, establishment_id TEXT NOT NULL, name TEXT NOT NULL, slug TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '', category TEXT NOT NULL, price_xof INTEGER NOT NULL,
        promo_price_xof INTEGER, stock_qty INTEGER NOT NULL DEFAULT 0, low_stock_threshold INTEGER NOT NULL DEFAULT 5,
        published_to_marketplace BOOLEAN NOT NULL DEFAULT FALSE, moderation_status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE hairycut_app.bookings (
        id TEXT PRIMARY KEY, reference TEXT NOT NULL, establishment_id TEXT NOT NULL,
        customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL DEFAULT '', service_id TEXT NOT NULL,
        stylist_id TEXT NOT NULL, date TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
        duration_min INTEGER NOT NULL DEFAULT 30, amount_xof INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE hairycut_app.marketplace_orders (
        id TEXT PRIMARY KEY, reference TEXT NOT NULL, customer_user_id TEXT NOT NULL,
        customer_name TEXT NOT NULL, fulfillment_mode TEXT NOT NULL, payment_method TEXT NOT NULL,
        payment_status TEXT NOT NULL, subtotal_xof INTEGER NOT NULL DEFAULT 0,
        delivery_fee_xof INTEGER NOT NULL DEFAULT 0, total_xof INTEGER NOT NULL DEFAULT 0,
        platform_commission_xof INTEGER NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      INSERT INTO hairycut_app.users (id, full_name, email)
        VALUES ('usr_a', 'Propriétaire A', 'a@exemple.ci'), ('usr_b', 'Propriétaire B', 'b@exemple.ci');
      INSERT INTO hairycut_app.organizations (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at)
        VALUES ('org_a', 'Salon A', 'usr_a', 'pro', 'active', NOW() + INTERVAL '30 days');
      INSERT INTO hairycut_app.establishments (id, organization_id, name, slug)
        VALUES ('est_a', 'org_a', 'Salon A', 'salon-a'), ('est_b', 'org_a', 'Salon B', 'salon-b');
      INSERT INTO hairycut_app.products (id, establishment_id, name, slug, category, price_xof)
        VALUES ('prd_a', 'est_a', 'Huile', 'huile', 'Huiles', 5000),
               ('prd_b', 'est_b', 'Cire', 'cire', 'Coiffage', 3000);
    `);
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('applique toutes les migrations de façon idempotente sans altérer les données existantes', async () => {
    const first = await runMigrations(db);
    expect(first.map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    const second = await runMigrations(db);
    expect(second).toEqual([]);
    expect((await listAppliedMigrations(db)).length).toBe(13);

    const legacy = await db.query<{ payload: { legacy: string } }>(
      'SELECT payload FROM hairycut_app.app_state WHERE id = 1'
    );
    expect(legacy.rows[0].payload.legacy).toBe('conservé');
    // Les produits sont protégés par RLS : lecture transverse via contexte de service.
    const products = await db.withTransaction(async (client) => {
      await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
      return client.query<{ id: string; price_rule_version: number }>(
        'SELECT id, price_rule_version FROM hairycut_app.products ORDER BY id'
      );
    });
    expect(products.rows.length).toBe(2);
    expect(products.rows[0].price_rule_version).toBe(1);

    const rules = await db.query<{ version: number; markup_percent: number }>(
      'SELECT version, markup_percent FROM hairycut_app.price_rules'
    );
    expect(rules.rows).toEqual([{ version: 1, markup_percent: 40 }]);
  });

  it('isole les sessions et les données par tenant via RLS', async () => {
    // L'amorçage des memberships est une opération de service (contexte bypass).
    await db.withTransaction(async (client) => {
      await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
      await client.query(`
        INSERT INTO hairycut_app.user_tenant_memberships (id, user_id, establishment_id, organization_id, role_code)
          VALUES ('mem_a', 'usr_a', 'est_a', 'org_a', 'owner'),
                 ('mem_b', 'usr_b', 'est_b', 'org_a', 'owner')
      `);
    });

    // PGlite tourne par défaut en super-utilisateur, qui contourne toujours RLS.
    // On teste donc avec un rôle applicatif non-superuser et sans BYPASSRLS,
    // comme le rôle de connexion de production.
    await db.exec(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hairycut_tester') THEN
          CREATE ROLE hairycut_tester NOSUPERUSER NOBYPASSRLS NOLOGIN;
        END IF;
      END $$;
      GRANT USAGE ON SCHEMA hairycut_app TO hairycut_tester;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA hairycut_app TO hairycut_tester;
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA hairycut_app TO hairycut_tester;
    `);
    const asTester = async (client: { query: Database['query'] }) => {
      await client.query("SET LOCAL ROLE hairycut_tester");
    };

    // Sans contexte tenant : aucune ligne visible sur une table tenant.
    const noContext = await db.withTransaction(async (client) => {
      await asTester(client);
      return client.query<{ id: string }>('SELECT id FROM hairycut_app.workstations');
    });
    expect(noContext.rows).toEqual([]);

    await db.withTenantContext(['est_a'], async (client) => {
      await asTester(client);
      await client.query(
        `INSERT INTO hairycut_app.workstations (id, establishment_id, name)
         VALUES ('ws_a', 'est_a', 'Fauteuil A')`
      );
    });
    // Toute tentative d'écriture hors du tenant courant est bloquée par RLS
    // (WITH CHECK). Transaction séparée : elle est annulée sans emporter ws_a.
    await expect(
      db.withTenantContext(['est_a'], async (client) => {
        await asTester(client);
        await client.query(
          `INSERT INTO hairycut_app.workstations (id, establishment_id, name)
           VALUES ('ws_intrusion', 'est_b', 'Intrusion')`
        );
      })
    ).rejects.toThrow();
    await db.withTenantContext(['est_b'], async (client) => {
      await asTester(client);
      await client.query(
        `INSERT INTO hairycut_app.workstations (id, establishment_id, name)
         VALUES ('ws_b', 'est_b', 'Fauteuil B')`
      );
    });
    const visibleFromA = await db.withTenantContext(['est_a'], async (client) => {
      await asTester(client);
      const res = await client.query<{ id: string }>('SELECT id FROM hairycut_app.workstations');
      return res.rows;
    });
    expect(visibleFromA).toEqual([{ id: 'ws_a' }]);

    const visibleFromB = await db.withTenantContext(['est_b'], async (client) => {
      await asTester(client);
      const res = await client.query<{ id: string }>('SELECT id FROM hairycut_app.workstations');
      return res.rows;
    });
    expect(visibleFromB).toEqual([{ id: 'ws_b' }]);

    const membershipsA = await db.withTenantContext(['est_a'], async (client) => {
      await asTester(client);
      const res = await client.query<{ id: string }>(
        'SELECT id FROM hairycut_app.user_tenant_memberships'
      );
      return res.rows;
    });
    expect(membershipsA).toEqual([{ id: 'mem_a' }]);
  });

  it('permet au contexte de service uniquement les opérations transverses administratives', async () => {
    const rows = await db.withTransaction(async (client) => {
      await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
      const res = await client.query<{ id: string }>('SELECT id FROM hairycut_app.workstations ORDER BY id');
      return res.rows;
    });
    expect(rows).toEqual([{ id: 'ws_a' }, { id: 'ws_b' }]);
  });

  it('rejette la modification d’une migration déjà appliquée (intégrité du versionnage)', async () => {
    const dir = '/tmp/hairycut_bad_migration';
    const fs = await import('fs');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${dir}/001_modified.sql`, 'SELECT 1;');
    await expect(runMigrations(db, { directory: dir })).rejects.toThrow(/modifiée après application/);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
