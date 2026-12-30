import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db.ts';
import { createPgliteDatabase } from '../server/db.ts';
import { runMigrations } from '../server/migrations.ts';
import { NEON_SCHEMA } from '../server/neonDb.ts';
import {
  computeEffectiveSubscription,
  createSubscriptionPaymentRequestOnServer,
  getOrganizationSubscription,
  listSubscriptionPaymentRequestsForAdmin,
  reviewSubscriptionPaymentOnServer,
  setOrganizationSuspendedOnServer,
  type TenantActor,
} from '../server/tenantResources.ts';
import type { HairyCutDatabase } from '../src/types/domain.ts';

const EST_ID = 'est_sub_test';
const ORG_ID = 'org_sub_test';
const OWNER_ID = 'user_owner_sub';
const OUTSIDER_ID = 'user_outsider_sub';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function seedPayload(): HairyCutDatabase {
  const past = new Date(Date.now() - 20 * 86400_000).toISOString();
  return {
    organizations: [
      {
        id: ORG_ID,
        name: 'Salon Souscription Test',
        ownerUserId: OWNER_ID,
        subscriptionPlanId: 'trial',
        subscriptionStatus: 'trial',
        subscriptionRenewsAt: past,
        gracePeriodDays: 5,
        status: 'active',
        createdAt: past,
      },
    ],
    establishments: [
      {
        id: EST_ID,
        organizationId: ORG_ID,
        name: 'Salon Souscription Test',
        slug: 'salon-souscription-test',
        description: '',
        phone: '',
        email: '',
        address: '',
        commune: 'Cocody',
        city: 'Abidjan',
        country: "Côte d'Ivoire",
        seatCount: 3,
        seatLabels: [],
        isPublished: false,
        status: 'active',
        createdAt: past,
      },
    ],
    plans: [
      {
        id: 'essentiel',
        name: 'Essentiel',
        monthlyPriceXof: 15000,
        trialDays: 14,
        maxEstablishments: 1,
        maxStaff: 5,
        marketplaceEnabled: false,
        advancedReportsEnabled: false,
        visible: true,
        sortOrder: 1,
      },
      {
        id: 'pro',
        name: 'Pro',
        monthlyPriceXof: 35000,
        trialDays: 14,
        maxEstablishments: 3,
        maxStaff: 20,
        marketplaceEnabled: true,
        advancedReportsEnabled: true,
        visible: true,
        sortOrder: 2,
      },
    ],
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

describe('Abonnements SaaS : cycle de vie essai → grâce → expiration (RoaDV2 §14)', () => {
  let db: Database;
  const ownerActor: TenantActor = { id: OWNER_ID, fullName: 'Propriétaire Test', email: 'owner@sub.test' };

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
      INSERT INTO hairycut_app.organizations
        (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
      VALUES ('${ORG_ID}', 'Salon Souscription Test', '${OWNER_ID}', 'trial', 'trial', NOW() - INTERVAL '20 days', 5, 'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.establishments
        (id, organization_id, name, slug, commune, status, created_at)
      VALUES ('${EST_ID}', '${ORG_ID}', 'Salon Souscription Test', 'salon-souscription-test', 'Cocody', 'active', NOW())
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.users (id, full_name, email, password_hash, global_role, status)
      VALUES
        ('${OWNER_ID}', 'Propriétaire Test', 'owner@sub.test', '${sha256('owner-password')}', 'customer', 'active'),
        ('${OUTSIDER_ID}', 'Outsider Test', 'outsider@sub.test', '${sha256('outsider-password')}', 'customer', 'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.user_tenant_memberships (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
      VALUES ('mem_owner_sub', '${OWNER_ID}', '${EST_ID}', '${ORG_ID}', 'owner', '{}', TRUE)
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

  it('calcule le statut effectif : grâce (past_due) puis expiré (bloqué)', () => {
    const now = new Date('2026-01-15T12:00:00.000Z');
    const inGrace = computeEffectiveSubscription(
      { subscriptionStatus: 'trial', subscriptionRenewsAt: '2026-01-13T12:00:00.000Z', gracePeriodDays: 5, status: 'active' },
      now
    );
    expect(inGrace.effectiveStatus).toBe('past_due');
    expect(inGrace.isBlocked).toBe(false);
    expect(inGrace.daysRemaining).toBe(-2);

    const expired = computeEffectiveSubscription(
      { subscriptionStatus: 'trial', subscriptionRenewsAt: '2026-01-08T12:00:00.000Z', gracePeriodDays: 5, status: 'active' },
      now
    );
    expect(expired.effectiveStatus).toBe('expired');
    expect(expired.isBlocked).toBe(true);

    const active = computeEffectiveSubscription(
      { subscriptionStatus: 'active', subscriptionRenewsAt: '2026-02-01T12:00:00.000Z', gracePeriodDays: 5, status: 'active' },
      now
    );
    expect(active.effectiveStatus).toBe('active');
    expect(active.isBlocked).toBe(false);

    const suspended = computeEffectiveSubscription(
      { subscriptionStatus: 'active', subscriptionRenewsAt: '2026-02-01T12:00:00.000Z', gracePeriodDays: 5, status: 'suspended' },
      now
    );
    expect(suspended.effectiveStatus).toBe('suspended');
    expect(suspended.isBlocked).toBe(true);
  });

  it('retourne l’abonnement effectif au membre propriétaire et refuse un outsider', async () => {
    const ok = await getOrganizationSubscription(db, ORG_ID, ownerActor);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.subscription.effectiveStatus).toBe('expired');
      expect(ok.subscription.isBlocked).toBe(true);
    }

    const outsider = await getOrganizationSubscription(db, ORG_ID, { id: OUTSIDER_ID, fullName: 'Outsider', email: 'o@test.ci' });
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) expect(outsider.code).toBe('NOT_FOUND');
  });

  it('crée une demande de paiement manuelle et bloque les doublons pending', async () => {
    const created = await createSubscriptionPaymentRequestOnServer(db, ORG_ID, ownerActor, {
      requestedPlanId: 'pro',
      provider: 'wave',
      paymentReference: 'WAVE-TEST-001',
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.request.status).toBe('pending');
      expect(created.request.amountXof).toBe(35000);
    }

    const duplicate = await createSubscriptionPaymentRequestOnServer(db, ORG_ID, ownerActor, {
      requestedPlanId: 'pro',
      provider: 'wave',
      paymentReference: 'WAVE-TEST-002',
    });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.code).toBe('INVALID_TRANSITION');

    const listed = await listSubscriptionPaymentRequestsForAdmin(db);
    expect(listed.ok).toBe(true);
    if (listed.ok) expect(listed.requests.some((r) => r.paymentReference === 'WAVE-TEST-001')).toBe(true);
  });

  it('approuve le paiement : plan + statut active + échéance +30 jours + événement', async () => {
    const listed = await listSubscriptionPaymentRequestsForAdmin(db);
    if (!listed.ok) throw new Error('liste indisponible');
    const target = listed.requests.find((r) => r.paymentReference === 'WAVE-TEST-001');
    if (!target) throw new Error('demande introuvable');

    const approved = await reviewSubscriptionPaymentOnServer(db, target.id, 'approved', '', 'Webmaster Test');
    expect(approved.ok).toBe(true);
    if (approved.ok) {
      expect(approved.request.status).toBe('approved');
      expect(approved.request.reviewedAt).toBeTruthy();
    }

    const sub = await getOrganizationSubscription(db, ORG_ID, ownerActor);
    expect(sub.ok).toBe(true);
    if (sub.ok) {
      expect(sub.subscription.planId).toBe('pro');
      expect(sub.subscription.effectiveStatus).toBe('active');
      expect(sub.subscription.isBlocked).toBe(false);
      const renews = new Date(sub.subscription.renewsAt).getTime();
      expect(renews).toBeGreaterThan(Date.now() + 28 * 86400_000);
      expect(renews).toBeLessThan(Date.now() + 32 * 86400_000);
    }

    const again = await reviewSubscriptionPaymentOnServer(db, target.id, 'approved', '', 'Webmaster Test');
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.code).toBe('INVALID_TRANSITION');

    const events = await db.query<{ to_status: string; plan_id: string }>(
      `SELECT to_status, plan_id FROM ${NEON_SCHEMA}.subscription_events WHERE organization_id = $1`,
      [ORG_ID]
    );
    expect(events.rows.some((e) => e.to_status === 'active' && e.plan_id === 'pro')).toBe(true);
  });

  it('suspend puis réactive une organisation (motif requis, événement tracé)', async () => {
    const noReason = await setOrganizationSuspendedOnServer(db, ORG_ID, true, '', 'Webmaster Test');
    expect(noReason.ok).toBe(false);

    const suspended = await setOrganizationSuspendedOnServer(db, ORG_ID, true, 'Paiement impayé répété', 'Webmaster Test');
    expect(suspended.ok).toBe(true);
    if (suspended.ok) {
      expect(suspended.subscription.effectiveStatus).toBe('suspended');
      expect(suspended.subscription.isBlocked).toBe(true);
    }

    const reactivated = await setOrganizationSuspendedOnServer(db, ORG_ID, false, '', 'Webmaster Test');
    expect(reactivated.ok).toBe(true);
    if (reactivated.ok) {
      expect(reactivated.subscription.effectiveStatus).toBe('active');
      expect(reactivated.subscription.isBlocked).toBe(false);
    }
  });
});
