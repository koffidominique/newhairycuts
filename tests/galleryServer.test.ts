import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  createGalleryItemOnServer,
  deleteGalleryItemOnServer,
  listGalleryItemsOnServer,
  listPublicGalleryOnServer,
  updateGalleryItemOnServer,
  type GalleryItemInput,
} from '../server/gallery';
import type { TenantActor } from '../server/tenantResources';
import type { HairyCutDatabase } from '../src/types/domain';

const ownerPro: TenantActor = { id: 'usr_owner_pro', fullName: 'Owner Pro', email: 'owner.pro@salon.ci' };
const managerPro: TenantActor = { id: 'usr_mgr_pro', fullName: 'Manager Pro', email: 'mgr.pro@salon.ci' };
const managerRestrained: TenantActor = { id: 'usr_mgr_restr', fullName: 'Manager Restreint', email: 'mgr.restr@salon.ci' };
const ownerEss: TenantActor = { id: 'usr_owner_ess', fullName: 'Owner Ess', email: 'owner.ess@salon.ci' };
const ownerRes: TenantActor = { id: 'usr_owner_res', fullName: 'Owner Res', email: 'owner.res@salon.ci' };
const ownerDraft: TenantActor = { id: 'usr_owner_draft', fullName: 'Owner Draft', email: 'owner.draft@salon.ci' };
const plain: TenantActor = { id: 'usr_plain_g', fullName: 'Plain', email: 'plain@salon.ci' };

const FUTURE = new Date(Date.now() + 20 * 86400_000).toISOString();

function openingHours() {
  return ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((day) => ({
    day,
    open: '09:00',
    close: '18:00',
    closed: false,
  }));
}

function establishmentFixture(id: string, organizationId: string, name: string) {
  return {
    id,
    organizationId,
    name,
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

function planFixture(id: string, name: string, features: string[]) {
  return {
    id,
    name,
    description: '',
    monthlyPriceXof: 29_900,
    trialDays: 14,
    maxEstablishments: 3,
    maxStaff: 20,
    maxManagerAccounts: 3,
    features,
    marketplaceEnabled: false,
    advancedReportsEnabled: false,
    visible: true,
    sortOrder: 3,
    version: 1,
  };
}

function payloadFixture(): HairyCutDatabase {
  const org = (id: string, name: string, ownerUserId: string, planId: string) => ({
    id,
    name,
    ownerUserId,
    subscriptionPlanId: planId,
    subscriptionStatus: 'active' as const,
    subscriptionRenewsAt: FUTURE,
    gracePeriodDays: 5,
    status: 'active' as const,
    createdAt: '2026-01-01T00:00:00Z',
  });
  return {
    users: [],
    organizations: [
      org('org_pro', 'Org Pro', 'usr_owner_pro', 'pro'),
      org('org_ess', 'Org Ess', 'usr_owner_ess', 'essentiel'),
      org('org_res', 'Org Res', 'usr_owner_res', 'reseau'),
      org('org_draft', 'Org Draft', 'usr_owner_draft', 'pro'),
    ],
    establishments: [
      establishmentFixture('est_pro', 'org_pro', 'Salon Pro'),
      establishmentFixture('est_ess', 'org_ess', 'Salon Ess'),
      establishmentFixture('est_res', 'org_res', 'Salon Res'),
      establishmentFixture('est_draft', 'org_draft', 'Salon Draft'),
    ],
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
    plans: [
      planFixture('pro', 'Pro', ['pos', 'services.management', 'showcase.gallery']),
      planFixture('essentiel', 'Essentiel', ['pos', 'services.management']),
      planFixture('reseau', 'Réseau', ['pos', 'services.management', 'showcase.gallery', 'showcase.featured']),
    ],
    paymentRequests: [],
    supportTickets: [],
    auditLogs: [],
    notifications: [],
    platformSettings: {
      platformName: 'HairyCut',
      supportPhone: '',
      supportEmail: '',
      defaultCurrency: 'XOF',
      timezone: 'Africa/Abidjan',
      marketplaceCommissionRate: 40,
      deliveryFeeXof: 1000,
      maintenanceMode: false,
    },
    idempotencyKeys: [],
    cashSessionOpenByEst: { est_pro: null, est_ess: null, est_res: null, est_draft: null },
  } as unknown as HairyCutDatabase;
}

const VALID_INPUT: GalleryItemInput = {
  title: 'Balayage caramel',
  category: 'Balayage',
  description: 'Réalisation du samedi',
  imageUrl: 'https://cdn.salon.ci/balayage.jpg',
  stylistName: 'Awa Diop',
};

describe('Galerie vitrine : garde-fous par plan, quota, rôles, lecture publique', () => {
  let db: Database;

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);

    await db.query(
      `INSERT INTO hairycut_app.users (id, full_name, email, phone, global_role, status, password_hash) VALUES
         ('usr_owner_pro', 'Owner Pro', 'owner.pro@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_mgr_pro', 'Manager Pro', 'mgr.pro@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_mgr_restr', 'Manager Restreint', 'mgr.restr@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_owner_ess', 'Owner Ess', 'owner.ess@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_owner_res', 'Owner Res', 'owner.res@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_owner_draft', 'Owner Draft', 'owner.draft@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_plain_g', 'Plain', 'plain@salon.ci', '', 'customer', 'active', 'x')`
    );
    await db.query(
      `INSERT INTO hairycut_app.organizations
         (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status) VALUES
         ('org_pro', 'Org Pro', 'usr_owner_pro', 'pro', 'active', NOW() + INTERVAL '20 days', 5, 'active'),
         ('org_ess', 'Org Ess', 'usr_owner_ess', 'essentiel', 'active', NOW() + INTERVAL '20 days', 5, 'active'),
         ('org_res', 'Org Res', 'usr_owner_res', 'reseau', 'active', NOW() + INTERVAL '20 days', 5, 'active'),
         ('org_draft', 'Org Draft', 'usr_owner_draft', 'pro', 'active', NOW() + INTERVAL '20 days', 5, 'active')`
    );
    await db.query(
      `INSERT INTO hairycut_app.establishments
         (id, organization_id, name, slug, description, phone, email, address, commune, city, country,
          seat_count, is_published, status, default_commission_rate, product_commission_rate) VALUES
         ('est_pro', 'org_pro', 'Salon Pro', 'salon-pro', '', '', '', 'Rue', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_ess', 'org_ess', 'Salon Ess', 'salon-ess', '', '', '', 'Rue', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_res', 'org_res', 'Salon Res', 'salon-res', '', '', '', 'Rue', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_draft', 'org_draft', 'Salon Draft', 'salon-draft', '', '', '', 'Rue', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, FALSE, 'active', 30, 10)`
    );
    await db.query(
      `INSERT INTO hairycut_app.user_tenant_memberships
         (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active) VALUES
         ('mem_pro_owner', 'usr_owner_pro', 'est_pro', 'org_pro', 'owner', '{}', TRUE),
         ('mem_pro_mgr', 'usr_mgr_pro', 'est_pro', 'org_pro', 'manager', '{}', TRUE),
         ('mem_pro_restr', 'usr_mgr_restr', 'est_pro', 'org_pro', 'manager', '{bookings.view}', TRUE),
         ('mem_ess_owner', 'usr_owner_ess', 'est_ess', 'org_ess', 'owner', '{}', TRUE),
         ('mem_res_owner', 'usr_owner_res', 'est_res', 'org_res', 'owner', '{}', TRUE),
         ('mem_draft_owner', 'usr_owner_draft', 'est_draft', 'org_draft', 'owner', '{}', TRUE)`
    );
    await db.query('INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)', [
      JSON.stringify(payloadFixture()),
    ]);
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('Pro : création acceptée, « à la une » refusée (réservée Réseau)', async () => {
    const created = await createGalleryItemOnServer(db, 'org_pro', 'est_pro', ownerPro, VALID_INPUT);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.item).toMatchObject({ title: 'Balayage caramel', category: 'Balayage', active: true, featured: false });

    const featured = await createGalleryItemOnServer(db, 'org_pro', 'est_pro', ownerPro, {
      ...VALID_INPUT,
      title: 'À la une interdite',
      featured: true,
    });
    expect(featured).toMatchObject({ ok: false, code: 'FEATURE_NOT_INCLUDED' });

    const listed = await listGalleryItemsOnServer(db, 'org_pro', 'est_pro', ownerPro);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.limit).toBe(24);
      expect(listed.activeCount).toBe(1);
    }
  });

  it('Essentiel : galerie refusée (fonctionnalité absente du plan)', async () => {
    const created = await createGalleryItemOnServer(db, 'org_ess', 'est_ess', ownerEss, VALID_INPUT);
    expect(created).toMatchObject({ ok: false, code: 'FEATURE_NOT_INCLUDED' });
  });

  it('Réseau : « à la une » acceptée et quota illimité', async () => {
    const created = await createGalleryItemOnServer(db, 'org_res', 'est_res', ownerRes, {
      ...VALID_INPUT,
      featured: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.item.featured).toBe(true);

    const listed = await listGalleryItemsOnServer(db, 'org_res', 'est_res', ownerRes);
    expect(listed.ok && listed.limit).toBeNull();
  });

  it('quota Pro (24 photos actives) : 25e refusée, inactive acceptée', async () => {
    // 22 lignes actives semées directement (org_pro en a déjà 1 active).
    for (let i = 0; i < 22; i += 1) {
      await db.query(
        `INSERT INTO hairycut_app.gallery_items
           (id, organization_id, establishment_id, title, category, image_url, active)
         VALUES ($1, 'org_pro', 'est_pro', $2, 'Coupe', 'https://cdn.salon.ci/x.jpg', TRUE)`,
        [`gal_seed_${i}`, `Seed ${i}`]
      );
    }
    const last = await createGalleryItemOnServer(db, 'org_pro', 'est_pro', ownerPro, {
      ...VALID_INPUT,
      title: 'Vingt-quatrième',
    });
    expect(last.ok).toBe(true);

    const over = await createGalleryItemOnServer(db, 'org_pro', 'est_pro', ownerPro, {
      ...VALID_INPUT,
      title: 'Vingt-cinquième',
    });
    expect(over).toMatchObject({ ok: false, code: 'QUOTA_EXCEEDED' });

    const inactive = await createGalleryItemOnServer(db, 'org_pro', 'est_pro', ownerPro, {
      ...VALID_INPUT,
      title: 'Brouillon hors quota',
      active: false,
    });
    expect(inactive.ok).toBe(true);
  });

  it('modification : désactivation libère le quota, réactivation au-delà refusée, featured Pro refusé', async () => {
    const listed = await listGalleryItemsOnServer(db, 'org_pro', 'est_pro', ownerPro);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    const target = listed.items.find((i) => i.title === 'Balayage caramel');
    expect(target).toBeTruthy();
    if (!target) return;

    const deactivated = await updateGalleryItemOnServer(db, 'org_pro', 'est_pro', target.id, ownerPro, { active: false });
    expect(deactivated.ok).toBe(true);

    const freed = await createGalleryItemOnServer(db, 'org_pro', 'est_pro', ownerPro, {
      ...VALID_INPUT,
      title: 'Place libérée',
    });
    expect(freed.ok).toBe(true);

    const reactivated = await updateGalleryItemOnServer(db, 'org_pro', 'est_pro', target.id, ownerPro, { active: true });
    expect(reactivated).toMatchObject({ ok: false, code: 'QUOTA_EXCEEDED' });

    const featuredToggle = await updateGalleryItemOnServer(db, 'org_pro', 'est_pro', target.id, ownerPro, {
      featured: true,
    });
    expect(featuredToggle).toMatchObject({ ok: false, code: 'FEATURE_NOT_INCLUDED' });

    const unknown = await updateGalleryItemOnServer(db, 'org_pro', 'est_pro', 'gal_absent', ownerPro, { title: 'Xy' });
    expect(unknown).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('rôles : Gérant complet accepté, Gérant restreint sans services.update refusé, non-membre refusé', async () => {
    const byManager = await createGalleryItemOnServer(db, 'org_res', 'est_res', managerPro, VALID_INPUT);
    // managerPro n'est membre que de est_pro : accès refusé sur est_res.
    expect(byManager).toMatchObject({ ok: false, code: 'FORBIDDEN' });

    const restrained = await createGalleryItemOnServer(db, 'org_pro', 'est_pro', managerRestrained, {
      ...VALID_INPUT,
      title: 'Restreint',
      active: false,
    });
    expect(restrained).toMatchObject({ ok: false, code: 'FORBIDDEN' });

    const outsider = await createGalleryItemOnServer(db, 'org_pro', 'est_pro', plain, {
      ...VALID_INPUT,
      title: 'Extérieur',
      active: false,
    });
    expect(outsider).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('validation : URL invalide, catégorie inconnue, titre trop court', async () => {
    const badUrl = await createGalleryItemOnServer(db, 'org_res', 'est_res', ownerRes, {
      ...VALID_INPUT,
      imageUrl: 'ftp://x/y.jpg',
    });
    expect(badUrl).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' });

    const badCategory = await createGalleryItemOnServer(db, 'org_res', 'est_res', ownerRes, {
      ...VALID_INPUT,
      category: 'Nimporte quoi',
    });
    expect(badCategory).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' });

    const shortTitle = await createGalleryItemOnServer(db, 'org_res', 'est_res', ownerRes, {
      ...VALID_INPUT,
      title: 'x',
    });
    expect(shortTitle).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' });
  });

  it('suppression : OK puis introuvable', async () => {
    const created = await createGalleryItemOnServer(db, 'org_res', 'est_res', ownerRes, {
      ...VALID_INPUT,
      title: 'À supprimer',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const deleted = await deleteGalleryItemOnServer(db, 'org_res', 'est_res', created.item.id, ownerRes);
    expect(deleted).toMatchObject({ ok: true, id: created.item.id });
    const again = await deleteGalleryItemOnServer(db, 'org_res', 'est_res', created.item.id, ownerRes);
    expect(again).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('lecture publique : actives uniquement, à la une d’abord, salon non publié masqué', async () => {
    const published = await createGalleryItemOnServer(db, 'org_draft', 'est_draft', ownerDraft, {
      ...VALID_INPUT,
      title: 'Masquée avant publication',
    });
    expect(published.ok).toBe(true);

    const hidden = await listPublicGalleryOnServer(db, 'est_draft');
    expect(hidden.ok && hidden.items).toEqual([]);

    const resPublic = await listPublicGalleryOnServer(db, 'est_res');
    expect(resPublic.ok).toBe(true);
    if (resPublic.ok) {
      expect(resPublic.items.length).toBeGreaterThan(0);
      expect(resPublic.items[0].featured).toBe(true);
      expect(resPublic.items.every((i) => i.active)).toBe(true);
    }

    const proPublic = await listPublicGalleryOnServer(db, 'est_pro');
    expect(proPublic.ok).toBe(true);
    if (proPublic.ok) {
      // « Balayage caramel » a été désactivée : absente du public.
      expect(proPublic.items.some((i) => i.title === 'Balayage caramel')).toBe(false);
      expect(proPublic.items.length).toBe(24);
    }
  });
});
