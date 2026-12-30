import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  createStaffMemberOnServer,
  createSubscriptionPaymentRequestOnServer,
  getOrganizationEntitlementsOnServer,
  getOrganizationSubscription,
  listSubscriptionPaymentRequestsForAdmin,
  reviewSubscriptionPaymentOnServer,
  saveOnboardingStep,
  type TenantActor,
} from '../server/tenantResources';
import type { HairyCutDatabase, StaffMember } from '../src/types/domain';

const ownerQ: TenantActor = { id: 'usr_owner_q', fullName: 'Owner Q', email: 'owner.q@salon.ci' };
const managerRestricted: TenantActor = { id: 'usr_mgr_r', fullName: 'Gérante Restreinte', email: 'mgr.r@salon.ci' };
const managerFull: TenantActor = { id: 'usr_mgr_f', fullName: 'Gérant Complet', email: 'mgr.f@salon.ci' };
const outsider: TenantActor = { id: 'usr_out', fullName: 'Outsider', email: 'out@salon.ci' };
const ownerSub: TenantActor = { id: 'usr_owner_s', fullName: 'Owner S', email: 'owner.s@salon.ci' };
const ownerOnb: TenantActor = { id: 'usr_owner_o', fullName: 'Owner O', email: 'owner.o@salon.ci' };

function openingHours() {
  return ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((day) => ({
    day,
    open: '09:00',
    close: '18:00',
    closed: false,
  }));
}

function establishmentFixture(id: string, organizationId: string) {
  return {
    id,
    organizationId,
    name: `Salon ${id}`,
    slug: id,
    description: '',
    phone: '',
    email: '',
    address: 'Rue Test',
    commune: 'Cocody',
    city: 'Abidjan',
    country: "Côte d'Ivoire",
    rating: 5,
    reviewCount: 1,
    seatCount: 3,
    isPublished: true,
    status: 'active' as const,
    openingHours: openingHours(),
    onboarding: { infoCompleted: true, servicesCompleted: true, teamCompleted: true, hoursCompleted: true, cashCompleted: true, published: true },
    defaultCommissionRate: 30,
    productCommissionRate: 10,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

function staffFixture(id: string, establishmentId: string, active = true): StaffMember {
  return {
    id,
    establishmentId,
    fullName: `Membre ${id}`,
    role: 'stylist',
    specialty: '',
    phone: '',
    pinHash: '',
    failedPinAttempts: 0,
    pinLocked: true,
    serviceCommissionRate: 0,
    productCommissionRate: 0,
    active,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

const FUTURE_20D = new Date(Date.now() + 20 * 86400_000).toISOString();

function payloadFixture(): HairyCutDatabase {
  return {
    users: [],
    organizations: [
      {
        id: 'org_q', name: 'Org Quota', ownerUserId: 'usr_owner_q', subscriptionPlanId: 'pro',
        subscriptionStatus: 'active', subscriptionRenewsAt: FUTURE_20D, gracePeriodDays: 5,
        status: 'active', createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'org_sub', name: 'Org Souscription', ownerUserId: 'usr_owner_s', subscriptionPlanId: 'pro',
        subscriptionStatus: 'active', subscriptionRenewsAt: FUTURE_20D, gracePeriodDays: 5,
        status: 'active', createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'org_onb', name: 'Org Onboarding', ownerUserId: 'usr_owner_o', subscriptionPlanId: 'essentiel',
        subscriptionStatus: 'active', subscriptionRenewsAt: FUTURE_20D, gracePeriodDays: 5,
        status: 'active', createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    establishments: [
      establishmentFixture('est_q', 'org_q'),
      establishmentFixture('est_sub', 'org_sub'),
      establishmentFixture('est_onb', 'org_onb'),
    ],
    staff: [
      staffFixture('stf_q1', 'est_q'),
      staffFixture('stf_q2', 'est_q'),
      staffFixture('stf_q3_suspended', 'est_q', false),
    ],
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
    plans: [
      {
        id: 'pro', name: 'Pro', description: '', monthlyPriceXof: 29_900, trialDays: 14,
        maxEstablishments: 3, maxStaff: 2, maxManagerAccounts: 3,
        features: ['pos', 'team.basic', 'marketplace'],
        marketplaceEnabled: true, advancedReportsEnabled: false,
        visible: true, recommended: true, sortOrder: 3, version: 3,
      },
      {
        id: 'essentiel', name: 'Essentiel', description: '', monthlyPriceXof: 9_900, trialDays: 14,
        maxEstablishments: 1, maxStaff: 6, maxManagerAccounts: 1,
        features: ['pos', 'team.basic'],
        marketplaceEnabled: false, advancedReportsEnabled: false,
        visible: true, sortOrder: 2, version: 1,
      },
    ],
    paymentRequests: [],
    supportTickets: [],
    auditLogs: [],
    notifications: [],
    platformSettings: {
      platformName: 'HairyCut', supportPhone: '', supportEmail: '', defaultCurrency: 'XOF',
      timezone: 'Africa/Abidjan', marketplaceCommissionRate: 40, deliveryFeeXof: 1000, maintenanceMode: false,
    },
    idempotencyKeys: [],
    cashSessionOpenByEst: { est_q: null, est_sub: null, est_onb: null },
  } as unknown as HairyCutDatabase;
}

describe('Entitlements serveur : quotas, prix serveur, downgrade programmé (Phase 2)', () => {
  let db: Database;
  let downgradeRequestId = '';

  async function readPayload(): Promise<HairyCutDatabase> {
    const res = await db.query<{ payload: HairyCutDatabase }>(
      'SELECT payload FROM hairycut_app.app_state WHERE id = 1'
    );
    return res.rows[0].payload;
  }

  async function writePayload(mutator: (payload: HairyCutDatabase) => void): Promise<void> {
    const payload = await readPayload();
    mutator(payload);
    await db.query('UPDATE hairycut_app.app_state SET payload = $1::jsonb WHERE id = 1', [
      JSON.stringify(payload),
    ]);
  }

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);

    await db.query(
      `INSERT INTO hairycut_app.users (id, full_name, email, phone, global_role, status, password_hash)
       VALUES
         ('usr_owner_q', 'Owner Q', 'owner.q@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_mgr_r', 'Gérante Restreinte', 'mgr.r@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_mgr_f', 'Gérant Complet', 'mgr.f@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_out', 'Outsider', 'out@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_owner_s', 'Owner S', 'owner.s@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_owner_o', 'Owner O', 'owner.o@salon.ci', '', 'customer', 'active', 'x')`
    );
    await db.query(
      `INSERT INTO hairycut_app.organizations
         (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
       VALUES
         ('org_q', 'Org Quota', 'usr_owner_q', 'pro', 'active', NOW() + INTERVAL '20 days', 5, 'active'),
         ('org_sub', 'Org Souscription', 'usr_owner_s', 'pro', 'active', NOW() + INTERVAL '20 days', 5, 'active'),
         ('org_onb', 'Org Onboarding', 'usr_owner_o', 'essentiel', 'active', NOW() + INTERVAL '20 days', 5, 'active')`
    );
    await db.query(
      `INSERT INTO hairycut_app.establishments
         (id, organization_id, name, slug, description, phone, email, address, commune, city, country,
          seat_count, is_published, status, default_commission_rate, product_commission_rate)
       VALUES
         ('est_q', 'org_q', 'Salon Q', 'salon-q', '', '', '', 'Rue Q', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_sub', 'org_sub', 'Salon S', 'salon-s', '', '', '', 'Rue S', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_onb', 'org_onb', 'Salon O', 'salon-o', '', '', '', 'Rue O', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10)`
    );
    await db.query(
      `INSERT INTO hairycut_app.user_tenant_memberships
         (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
       VALUES
         ('mem_q_owner', 'usr_owner_q', 'est_q', 'org_q', 'owner', '{}', TRUE),
         ('mem_q_mgr_r', 'usr_mgr_r', 'est_q', 'org_q', 'manager', ARRAY['bookings.view'], TRUE),
         ('mem_q_mgr_f', 'usr_mgr_f', 'est_q', 'org_q', 'manager', '{}', TRUE),
         ('mem_s_owner', 'usr_owner_s', 'est_sub', 'org_sub', 'owner', '{}', TRUE),
         ('mem_o_owner', 'usr_owner_o', 'est_onb', 'org_onb', 'owner', '{}', TRUE)`
    );
    await db.query('INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)', [
      JSON.stringify(payloadFixture()),
    ]);
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('quota staff : création refusée au-delà de maxStaff (suspendus exclus du compteur)', async () => {
    // 2 collaborateurs actifs + 1 suspendu existent ; maxStaff = 2.
    const result = await createStaffMemberOnServer(db, 'est_q', ownerQ, {
      fullName: 'Trop Plein',
      role: 'stylist',
      pin: '9999',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('QUOTA_EXCEEDED');
      expect(result.message).toContain('Quota d’équipe');
    }
  });

  it('customPermissions : gérant restreint refusé, gérant complet passe la porte puis bute sur le quota', async () => {
    const restricted = await createStaffMemberOnServer(db, 'est_q', managerRestricted, {
      fullName: 'Via Restreinte',
      role: 'stylist',
      pin: '8888',
    });
    expect(restricted).toMatchObject({ ok: false, code: 'FORBIDDEN' });

    const full = await createStaffMemberOnServer(db, 'est_q', managerFull, {
      fullName: 'Via Complète',
      role: 'stylist',
      pin: '8888',
    });
    expect(full).toMatchObject({ ok: false, code: 'QUOTA_EXCEEDED' });
  });

  it('entitlements serveur : compteurs et fonctionnalités calculés côté serveur, outsider refusé', async () => {
    const result = await getOrganizationEntitlementsOnServer(db, 'org_q', ownerQ);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entitlements.quotas.staff).toEqual({ used: 2, limit: 2 });
      expect(result.entitlements.quotas.managers.limit).toBe(3);
      expect(result.entitlements.features).toContain('marketplace');
      expect(result.entitlements.planName).toBe('Pro');
    }
    const denied = await getOrganizationEntitlementsOnServer(db, 'org_q', outsider);
    expect(denied).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('demande de paiement : montant client ignoré, prix serveur + instantané du plan', async () => {
    const created = await createSubscriptionPaymentRequestOnServer(db, 'org_sub', ownerSub, {
      requestedPlanId: 'essentiel',
      provider: 'wave',
      paymentReference: 'WAVE-DOWNGRADE-001',
      amountXof: 1, // tentative de prix client : doit être ignoré
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      downgradeRequestId = created.request.id;
      expect(created.request.amountXof).toBe(9_900);
      expect(created.request.planName).toBe('Essentiel');
      expect(created.request.planVersion).toBe(1);
    }
  });

  it('downgrade : plan programmé à la fin de période, appliqué une fois l’échéance passée', async () => {
    const approved = await reviewSubscriptionPaymentOnServer(
      db,
      downgradeRequestId,
      'approved',
      '',
      'Webmaster Test'
    );
    expect(approved.ok).toBe(true);

    const during = await getOrganizationSubscription(db, 'org_sub', ownerSub);
    expect(during.ok).toBe(true);
    if (during.ok) {
      // Toujours sur Pro, downgrade programmé à l'échéance existante.
      expect(during.subscription.planId).toBe('pro');
      expect(during.subscription.pendingPlanId).toBe('essentiel');
      expect(during.subscription.pendingEffectiveAt).toBe(FUTURE_20D);
      expect(during.subscription.entitlements.pendingPlanId).toBe('essentiel');
    }

    // Le temps passe : échéance et date d'effet hier → application à la lecture.
    const yesterday = new Date(Date.now() - 86400_000).toISOString();
    await writePayload((payload) => {
      const org = payload.organizations.find((o) => o.id === 'org_sub');
      if (org) {
        org.subscriptionRenewsAt = yesterday;
        org.subscriptionPendingEffectiveAt = yesterday;
      }
    });

    const after = await getOrganizationSubscription(db, 'org_sub', ownerSub);
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect(after.subscription.planId).toBe('essentiel');
      expect(after.subscription.pendingPlanId).toBeNull();
      expect(after.subscription.effectiveStatus).toBe('active');
    }
  });

  it('onboarding marketplace : non publié sans le plan, publié avec le plan Pro', async () => {
    const essentielStep = await saveOnboardingStep(db, 'est_onb', ownerOnb, 3, {
      products: [
        {
          name: 'Huile précieuse',
          description: 'Soin',
          category: 'Soins',
          priceXof: 5000,
          stockQty: 3,
          publishedToMarketplace: true,
        },
      ],
    }, false);
    expect(essentielStep.ok).toBe(true);

    const proStep = await saveOnboardingStep(db, 'est_q', ownerQ, 3, {
      products: [
        {
          name: 'Huile Pro',
          description: 'Soin',
          category: 'Soins',
          priceXof: 7000,
          stockQty: 2,
          publishedToMarketplace: true,
        },
      ],
    }, false);
    expect(proStep.ok).toBe(true);

    const payload = await readPayload();
    const essentielProduct = payload.products.find((p) => p.name === 'Huile précieuse');
    const proProduct = payload.products.find((p) => p.name === 'Huile Pro');
    expect(essentielProduct?.publishedToMarketplace).toBe(false);
    expect(proProduct?.publishedToMarketplace).toBe(true);

    // La demande de downgrade approuvée est bien visible côté administration.
    const listed = await listSubscriptionPaymentRequestsForAdmin(db);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.requests.some((r) => r.paymentReference === 'WAVE-DOWNGRADE-001')).toBe(true);
    }
  });
});
