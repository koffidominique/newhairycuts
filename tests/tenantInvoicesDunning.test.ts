import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db.ts';
import { createPgliteDatabase } from '../server/db.ts';
import { runMigrations } from '../server/migrations.ts';
import { NEON_SCHEMA } from '../server/neonDb.ts';
import {
  createSubscriptionPaymentRequestOnServer,
  reviewSubscriptionPaymentOnServer,
  type TenantActor,
} from '../server/tenantResources.ts';
import {
  listOrganizationInvoices,
  listSubscriptionInvoicesForAdmin,
  runSubscriptionDunningOnServer,
} from '../server/subscriptionInvoices.ts';
import type { HairyCutDatabase } from '../src/types/domain.ts';

const DAY = 86400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString();

const ORGS = [
  { id: 'org_exp', name: 'Salon Expiré', plan: 'pro' as const, status: 'active' as const, renews: iso(-10), owner: 'usr_exp', phone: '+225 07 01 02 03 04' },
  { id: 'org_grace', name: 'Salon Grâce', plan: 'pro' as const, status: 'active' as const, renews: iso(-1), owner: 'usr_grace', phone: '+225 07 05 06 07 08' },
  { id: 'org_soon', name: 'Salon Bientôt', plan: 'pro' as const, status: 'active' as const, renews: iso(2), owner: 'usr_soon', phone: '+225 07 09 10 11 12' },
  { id: 'org_trial', name: 'Salon Essai Expiré', plan: 'trial' as const, status: 'trial' as const, renews: iso(-20), owner: 'usr_trial', phone: '+225 07 13 14 15 16' },
];

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function seedPayload(): HairyCutDatabase {
  const nowIso = new Date().toISOString();
  return {
    organizations: ORGS.map((o) => ({
      id: o.id,
      name: o.name,
      ownerUserId: o.owner,
      subscriptionPlanId: o.plan,
      subscriptionStatus: o.status,
      subscriptionRenewsAt: o.renews,
      gracePeriodDays: 5,
      status: 'active',
      createdAt: nowIso,
    })),
    establishments: ORGS.map((o) => ({
      id: `est_${o.id}`,
      organizationId: o.id,
      name: o.name,
      slug: o.id,
      description: '',
      phone: '',
      email: '',
      address: '',
      commune: 'Cocody',
      city: 'Abidjan',
      country: "Côte d'Ivoire",
      seatCount: 2,
      seatLabels: [],
      isPublished: false,
      status: 'active',
      createdAt: nowIso,
    })),
    plans: [
      { id: 'trial', name: 'Essai', monthlyPriceXof: 0, trialDays: 14, maxEstablishments: 1, maxStaff: 3, marketplaceEnabled: false, advancedReportsEnabled: false, visible: true, sortOrder: 0 },
      { id: 'pro', name: 'Pro', monthlyPriceXof: 35000, trialDays: 14, maxEstablishments: 3, maxStaff: 20, marketplaceEnabled: true, advancedReportsEnabled: true, visible: true, sortOrder: 2 },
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
      supportPhone: '+225 07 00 00 00 00',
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

describe('Factures d’abonnement + relances d’impayés (RoaDV2 §14)', () => {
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
    for (const o of ORGS) {
      await db.query(
        `INSERT INTO hairycut_app.organizations
           (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
         VALUES ($1,$2,$3,$4,$5,$6,5,'active') ON CONFLICT (id) DO NOTHING`,
        [o.id, o.name, o.owner, o.plan, o.status, o.renews]
      );
      await db.query(
        `INSERT INTO hairycut_app.establishments (id, organization_id, name, slug, commune, status, created_at)
         VALUES ($1,$2,$3,$4,'Cocody','active',NOW()) ON CONFLICT (id) DO NOTHING`,
        [`est_${o.id}`, o.id, o.name, o.id]
      );
      await db.query(
        `INSERT INTO hairycut_app.users (id, full_name, email, phone, password_hash, global_role, status)
         VALUES ($1,$2,$3,$4,$5,'customer','active') ON CONFLICT (id) DO NOTHING`,
        [o.owner, `Propriétaire ${o.name}`, `${o.owner}@inv.test`, o.phone, sha256('pw')]
      );
      await db.query(
        `INSERT INTO hairycut_app.user_tenant_memberships
           (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
         VALUES ($1,$2,$3,$4,'owner','{}',TRUE) ON CONFLICT (id) DO NOTHING`,
        [`mem_${o.id}`, o.owner, `est_${o.id}`, o.id]
      );
    }
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload`,
      [JSON.stringify(seedPayload())]
    );
  });

  afterAll(async () => {
    await db.close?.();
  });

  const actorOf = (orgId: string): TenantActor => {
    const org = ORGS.find((o) => o.id === orgId);
    if (!org) throw new Error('org inconnue');
    return { id: org.owner, fullName: `Propriétaire ${org.name}`, email: `${org.owner}@inv.test` };
  };

  it('le balayage suspend les organisations en fin de grâce et crée leurs factures OVERDUE', async () => {
    const res = await runSubscriptionDunningOnServer(db, 'Webmaster Test');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.summary.organizationsChecked).toBe(4);
    expect(res.summary.suspended).toBeGreaterThanOrEqual(2);
    expect(res.summary.remindersSent).toBeGreaterThanOrEqual(2);

    // org_exp : suspendue + facture pro OVERDUE
    const invExp = await listOrganizationInvoices(db, 'org_exp', actorOf('org_exp'));
    expect(invExp.ok).toBe(true);
    if (invExp.ok) {
      expect(invExp.invoices.length).toBeGreaterThanOrEqual(1);
      expect(invExp.invoices[0]?.status).toBe('OVERDUE');
      expect(invExp.invoices[0]?.amountXof).toBe(35000);
    }

    const events = await db.query<{ note: string }>(
      `SELECT note FROM ${NEON_SCHEMA}.subscription_events WHERE organization_id = 'org_exp'`
    );
    expect(events.rows.some((e) => e.note.startsWith('SUSPENSION_AUTO:'))).toBe(true);

    const orgRow = await db.query<{ status: string; subscription_status: string }>(
      `SELECT status, subscription_status FROM ${NEON_SCHEMA}.organizations WHERE id = 'org_exp'`
    );
    expect(orgRow.rows[0]?.status).toBe('suspended');
    expect(orgRow.rows[0]?.subscription_status).toBe('suspended');

    // org_trial : suspendue aussi (essai expiré), sans facture payante
    const invTrial = await listOrganizationInvoices(db, 'org_trial', actorOf('org_trial'));
    expect(invTrial.ok).toBe(true);
    if (invTrial.ok) expect(invTrial.invoices.length).toBe(0);

    // Notification de suspension bien présente dans le snapshot
    const payloadRes = await db.query<{ payload: HairyCutDatabase }>(
      `SELECT payload FROM ${NEON_SCHEMA}.app_state WHERE id = 1`
    );
    const titles = payloadRes.rows[0]?.payload.notifications.map((n) => n.title) ?? [];
    expect(titles.some((t) => t.includes('suspendu'))).toBe(true);
  });

  it('relance J0 (grâce) et J-3 une seule fois par échéance (anti-doublon)', async () => {
    // org_grace (J0) et org_soon (J3) ont déjà été relancées au premier balayage.
    const invGrace = await listOrganizationInvoices(db, 'org_grace', actorOf('org_grace'));
    expect(invGrace.ok).toBe(true);
    if (invGrace.ok) {
      expect(invGrace.invoices[0]?.status).toBe('PENDING');
      expect(invGrace.invoices[0]?.remindersSent).toBe(1);
    }

    const logsBefore = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM ${NEON_SCHEMA}.notification_logs WHERE subject LIKE '%grâce%' OR subject LIKE '%renouvelle%'`
    );

    const second = await runSubscriptionDunningOnServer(db, 'Webmaster Test');
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.summary.remindersSent).toBe(0);
      expect(second.summary.suspended).toBe(0);
    }

    const logsAfter = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM ${NEON_SCHEMA}.notification_logs WHERE subject LIKE '%grâce%' OR subject LIKE '%renouvelle%'`
    );
    // Les sujets contiennent ces fragments (titres relance) : aucun doublon ajouté.
    expect(logsAfter.rows[0]?.count).toBe(logsBefore.rows[0]?.count);
  });

  it('la demande de paiement ouvre une facture PENDING, l’approbation la solde (PAID)', async () => {
    // org_grace a déjà une facture PENDING de relance : la demande la réutilise.
    const created = await createSubscriptionPaymentRequestOnServer(db, 'org_grace', actorOf('org_grace'), {
      requestedPlanId: 'pro',
      provider: 'orange_money',
      paymentReference: 'OM-INV-001',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const before = await listOrganizationInvoices(db, 'org_grace', actorOf('org_grace'));
    expect(before.ok).toBe(true);
    if (before.ok) expect(before.invoices.some((i) => i.status === 'PENDING')).toBe(true);

    const approved = await reviewSubscriptionPaymentOnServer(db, created.request.id, 'approved', '', 'Webmaster Test');
    expect(approved.ok).toBe(true);

    const after = await listOrganizationInvoices(db, 'org_grace', actorOf('org_grace'));
    expect(after.ok).toBe(true);
    if (after.ok) {
      const paid = after.invoices.find((i) => i.status === 'PAID');
      expect(paid?.paymentReference).toBe('OM-INV-001');
      expect(paid?.paymentMethod).toBe('orange_money');
      expect(paid?.paidAt).toBeTruthy();
    }

    const adminList = await listSubscriptionInvoicesForAdmin(db, { organizationId: 'org_grace' });
    expect(adminList.ok).toBe(true);
    if (adminList.ok) expect(adminList.invoices.some((i) => i.status === 'PAID')).toBe(true);
  });

  it('refuse les factures à un non-membre (404)', async () => {
    const outsider = await listOrganizationInvoices(db, 'org_soon', {
      id: 'usr_outsider',
      fullName: 'Outsider',
      email: 'out@inv.test',
    });
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) expect(outsider.code).toBe('NOT_FOUND');
  });
});
