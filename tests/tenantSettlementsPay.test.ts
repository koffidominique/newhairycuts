import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db.ts';
import { createPgliteDatabase } from '../server/db.ts';
import { runMigrations } from '../server/migrations.ts';
import { NEON_SCHEMA } from '../server/neonDb.ts';
import { listAllSettlementsForAdmin, paySettlementOnServer } from '../server/tenantResources.ts';
import type { HairyCutDatabase } from '../src/types/domain.ts';

const EST_ID = 'est_settle_pay';
const ORG_ID = 'org_settle_pay';
const SETTLE_ID = 'settle_pay_1';

function seedPayload(): HairyCutDatabase {
  const nowIso = new Date().toISOString();
  return {
    organizations: [
      {
        id: ORG_ID,
        name: 'Salon Règlement Test',
        ownerUserId: 'user_owner_settle',
        subscriptionPlanId: 'pro',
        subscriptionStatus: 'active',
        subscriptionRenewsAt: nowIso,
        gracePeriodDays: 5,
        status: 'active',
        createdAt: nowIso,
      },
    ],
    establishments: [
      {
        id: EST_ID,
        organizationId: ORG_ID,
        name: 'Salon Règlement Test',
        slug: 'salon-reglement-test',
        description: '',
        phone: '',
        email: '',
        address: '',
        commune: 'Plateau',
        city: 'Abidjan',
        country: "Côte d'Ivoire",
        seatCount: 4,
        seatLabels: [],
        isPublished: true,
        status: 'active',
        createdAt: nowIso,
      },
    ],
    plans: [],
    paymentRequests: [],
    auditLogs: [],
    notifications: [],
    users: [],
    memberships: [],
    staff: [],
    services: [],
    products: [],
    inventoryMovements: [],
    customers: [],
    seats: [],
    tickets: [],
    bookings: [],
    expenses: [],
    commissions: [],
    cashClosings: [],
    orders: [],
    supportTickets: [],
    platformSettings: {
      platformName: 'HairyCut',
      supportPhone: '',
      supportEmail: '',
      defaultCurrency: 'XOF',
      timezone: 'Africa/Abidjan',
      marketplaceCommissionRate: 40,
      deliveryFeeXof: 1500,
      maintenanceMode: false,
    },
    idempotencyKeys: [],
    cashSessionOpenByEst: {},
  } as unknown as HairyCutDatabase;
}

describe('Rapprochement des règlements vendeur (RoaDV2 §13.4)', () => {
  let db: Database;

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await db.exec(`
      CREATE SCHEMA IF NOT EXISTS hairycut_app;
      CREATE TABLE hairycut_app.app_state (id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1), payload JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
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
        status TEXT NOT NULL DEFAULT 'active', suspension_reason TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
    `);
    await runMigrations(db);
    await db.exec(`
      INSERT INTO hairycut_app.organizations (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
      VALUES ('${ORG_ID}', 'Salon Règlement Test', 'user_owner_settle', 'pro', 'active', NOW() + INTERVAL '30 days', 5, 'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.establishments (id, organization_id, name, slug, commune, status, created_at)
      VALUES ('${EST_ID}', '${ORG_ID}', 'Salon Règlement Test', 'salon-reglement-test', 'Plateau', 'active', NOW())
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.settlements
        (id, reference, establishment_id, status, vendor_reference_total_xof, platform_markup_total_xof, net_payable_xof, already_settled_xof)
      VALUES ('${SETTLE_ID}', 'STL-2026-0001', '${EST_ID}', 'READY_FOR_SETTLEMENT', 10000, 4000, 10000, 0)
      ON CONFLICT (id) DO NOTHING;
    `);
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload`,
      [JSON.stringify(seedPayload())]
    );
  });

  afterAll(async () => {
    await db.close?.();
  });

  it('verse un paiement partiel puis le solde : PARTIALLY_SETTLED → SETTLED + grand livre', async () => {
    const partial = await paySettlementOnServer(db, SETTLE_ID, 'Webmaster Test', {
      method: 'wave',
      reference: 'WAVE-PAY-001',
      amountXof: 4000,
    });
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.settlement.status).toBe('PARTIALLY_SETTLED');
      expect(partial.settlement.alreadySettledXof).toBe(4000);
      expect(partial.settlement.proofReference).toBe('WAVE-PAY-001');
      expect(partial.settlement.paidMethod).toBe('wave');
      expect(partial.settlement.settledAt).toBeNull();
    }

    const overpay = await paySettlementOnServer(db, SETTLE_ID, 'Webmaster Test', {
      method: 'wave',
      reference: 'WAVE-PAY-002',
      amountXof: 7000,
    });
    expect(overpay.ok).toBe(false);
    if (!overpay.ok) expect(overpay.code).toBe('INVALID_PAYLOAD');

    const final = await paySettlementOnServer(db, SETTLE_ID, 'Webmaster Test', {
      method: 'orange_money',
      reference: 'OM-PAY-003',
    });
    expect(final.ok).toBe(true);
    if (final.ok) {
      expect(final.settlement.status).toBe('SETTLED');
      expect(final.settlement.alreadySettledXof).toBe(10000);
      expect(final.settlement.settledAt).toBeTruthy();
    }

    const again = await paySettlementOnServer(db, SETTLE_ID, 'Webmaster Test', {
      method: 'wave',
      reference: 'WAVE-PAY-004',
    });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('INVALID_TRANSITION');

    const ledger = await db.query<{ amount_xof: number; entry_kind: string }>(
      `SELECT amount_xof, entry_kind FROM ${NEON_SCHEMA}.financial_ledger_entries
       WHERE settlement_id = $1 ORDER BY created_at ASC`,
      [SETTLE_ID]
    );
    expect(ledger.rows.map((r) => Number(r.amount_xof))).toEqual([4000, 6000]);
    expect(ledger.rows.every((r) => r.entry_kind === 'SETTLEMENT_PAYOUT')).toBe(true);

    const listed = await listAllSettlementsForAdmin(db, { establishmentId: EST_ID });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      const found = listed.settlements.find((s) => s.id === SETTLE_ID);
      expect(found?.status).toBe('SETTLED');
      expect(found?.alreadySettledXof).toBe(10000);
    }
  });

  it('refuse un règlement inconnu (404)', async () => {
    const missing = await paySettlementOnServer(db, 'settle_inconnu', 'Webmaster Test', {
      method: 'wave',
      reference: 'WAVE-PAY-404',
    });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.code).toBe('NOT_FOUND');
  });
});
