import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  getEstablishmentAvailability,
  getEstablishmentResource,
  getOnboardingProgress,
  listEstablishmentProducts,
  listEstablishmentServices,
  listEstablishmentStaff,
  listPublicEstablishments,
  saveOnboardingStep,
  verifyStaffPin,
  type TenantActor,
} from '../server/tenantResources';
import { hashPinLocal } from '../src/utils/format';
import { verifyPinHash } from '../server/passwords';
import type { HairyCutDatabase } from '../src/types/domain';

const MONDAY = '2027-01-04';
const actorA: TenantActor = { id: 'usr_a', fullName: 'Owner A', email: 'a@salon.ci' };
const actorB: TenantActor = { id: 'usr_b', fullName: 'Owner B', email: 'b@salon.ci' };
const actorC: TenantActor = { id: 'usr_c', fullName: 'Caissière A', email: 'c@salon.ci' };

function openingHours() {
  return ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((day) => ({
    day,
    open: '09:00',
    close: '18:00',
    closed: false,
  }));
}

function establishmentFixture(
  id: string,
  orgId: string,
  name: string,
  published: boolean,
  onboardingComplete: boolean
): HairyCutDatabase['establishments'][number] {
  return {
    id,
    organizationId: orgId,
    name,
    slug: id,
    description: '',
    phone: published ? '+225 07 00 00 00 01' : '',
    email: '',
    address: published ? 'Rue A, Cocody' : '',
    commune: 'Cocody',
    city: 'Abidjan',
    country: "Côte d'Ivoire",
    rating: 5,
    reviewCount: 1,
    seatCount: 3,
    isPublished: published,
    status: 'active',
    openingHours: openingHours(),
    onboarding: onboardingComplete
      ? { infoCompleted: true, servicesCompleted: true, teamCompleted: true, hoursCompleted: true, cashCompleted: true, published: true }
      : { infoCompleted: false, servicesCompleted: false, teamCompleted: false, hoursCompleted: false, cashCompleted: false, published: false },
    defaultCommissionRate: 30,
    productCommissionRate: 10,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

function payloadFixture(): HairyCutDatabase {
  return {
    users: [],
    organizations: [],
    establishments: [
      establishmentFixture('est_a', 'org_a', 'Salon A', true, true),
      establishmentFixture('est_b', 'org_b', 'Salon B', false, false),
    ],
    staff: [
      { id: 'stf_a1', establishmentId: 'est_a', fullName: 'Coiffeuse A', role: 'stylist', specialty: '', phone: '', pinHash: hashPinLocal('2222'), failedPinAttempts: 0, pinLocked: false, serviceCommissionRate: 0, productCommissionRate: 0, active: true, createdAt: '2026-01-01T00:00:00Z' },
      { id: 'stf_a_owner', establishmentId: 'est_a', userId: 'usr_a', fullName: 'Owner A', role: 'owner', specialty: 'Direction', phone: '', pinHash: '', failedPinAttempts: 0, pinLocked: true, serviceCommissionRate: 0, productCommissionRate: 0, active: true, createdAt: '2026-01-01T00:00:00Z' },
      { id: 'stf_b1', establishmentId: 'est_b', fullName: 'Coiffeur B', role: 'stylist', specialty: '', phone: '', pinHash: hashPinLocal('3333'), failedPinAttempts: 0, pinLocked: false, serviceCommissionRate: 0, productCommissionRate: 0, active: true, createdAt: '2026-01-01T00:00:00Z' },
    ],
    services: [
      { id: 'srv_a', establishmentId: 'est_a', category: 'Coupe', name: 'Coupe A', description: '', priceXof: 5000, durationMin: 30, active: true },
      { id: 'srv_b', establishmentId: 'est_b', category: 'Coupe', name: 'Coupe B', description: '', priceXof: 6000, durationMin: 45, active: true },
    ],
    products: [
      { id: 'prd_a', establishmentId: 'est_a', name: 'Huile A', slug: 'huile-a', description: '', category: 'Soins', priceXof: 1000, stockQty: 5, lowStockThreshold: 1, publishedToMarketplace: true, moderationStatus: 'approved', rating: 0, reviewCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
      { id: 'prd_pending', establishmentId: 'est_a', name: 'Huile en attente', slug: 'huile-pending', description: '', category: 'Soins', priceXof: 2000, stockQty: 5, lowStockThreshold: 1, publishedToMarketplace: true, moderationStatus: 'pending', rating: 0, reviewCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    ],
    inventoryMovements: [],
    customers: [],
    seats: [
      { id: 'seat_a1', establishmentId: 'est_a', number: 1, label: 'Chaise 01', status: 'free' },
    ],
    tickets: [],
    bookings: [
      {
        id: 'bk_a', reference: 'BK-A', establishmentId: 'est_a',
        customerName: 'Cliente A', customerPhone: '0700',
        serviceId: 'srv_a', serviceName: 'Coupe A',
        stylistId: 'stf_a1', stylistName: 'Coiffeuse A',
        date: MONDAY, startTime: '09:00', endTime: '09:30', durationMin: 30,
        amountXof: 5000, depositXof: 0, status: 'confirmed', createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    expenses: [],
    commissions: [],
    cashClosings: [],
    orders: [],
    plans: [],
    paymentRequests: [],
    supportTickets: [],
    auditLogs: [],
    notifications: [],
    platformSettings: {
      platformName: 'HairyCut', supportPhone: '', supportEmail: '', defaultCurrency: 'XOF',
      timezone: 'Africa/Abidjan', marketplaceCommissionRate: 40, deliveryFeeXof: 1000, maintenanceMode: false,
    },
    idempotencyKeys: [],
    cashSessionOpenByEst: { est_a: null, est_b: null },
  };
}

describe('API relationnelles tenant /api/v1 (RoaDV2 §4.1, §6, §7.3, §8, §11.3)', () => {
  let db: Database;

  async function readPayload(): Promise<HairyCutDatabase> {
    const res = await db.query<{ payload: HairyCutDatabase }>(
      'SELECT payload FROM hairycut_app.app_state WHERE id = 1'
    );
    return res.rows[0].payload;
  }

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);

    await db.query(
      `INSERT INTO hairycut_app.users (id, full_name, email, phone, global_role, status, password_hash)
       VALUES
         ('usr_a', 'Owner A', 'a@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_b', 'Owner B', 'b@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_c', 'Caissière A', 'c@salon.ci', '', 'customer', 'active', 'x')`
    );
    await db.query(
      `INSERT INTO hairycut_app.organizations
         (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
       VALUES
         ('org_a', 'Org A', 'usr_a', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active'),
         ('org_b', 'Org B', 'usr_b', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active')`
    );
    await db.query(
      `INSERT INTO hairycut_app.establishments
         (id, organization_id, name, slug, description, phone, email, address, commune, city, country,
          seat_count, is_published, status, default_commission_rate, product_commission_rate)
       VALUES
         ('est_a', 'org_a', 'Salon A', 'salon-a', '', '+225 07 00 00 00 01', '', 'Rue A, Cocody', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_b', 'org_b', 'Salon B', 'salon-b', '', '', '', '', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, FALSE, 'active', 30, 10)`
    );
    await db.query(
      `INSERT INTO hairycut_app.user_tenant_memberships
         (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
       VALUES
         ('mem_a', 'usr_a', 'est_a', 'org_a', 'owner', '{}', TRUE),
         ('mem_b', 'usr_b', 'est_b', 'org_b', 'owner', '{}', TRUE),
         ('mem_c', 'usr_c', 'est_a', 'org_a', 'cashier', '{}', TRUE)`
    );
    await db.query(
      `INSERT INTO hairycut_app.staff
         (id, establishment_id, full_name, role, specialty, phone, pin_hash, failed_pin_attempts, pin_locked,
          service_commission_rate, product_commission_rate, active)
       VALUES
         ('rstf_a', 'est_a', 'Rel Staff A', 'stylist', '', '', 'x', 0, FALSE, 0, 0, TRUE),
         ('rstf_b', 'est_b', 'Rel Staff B', 'stylist', '', '', 'x', 0, FALSE, 0, 0, TRUE)`
    );
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)`,
      [JSON.stringify(payloadFixture())]
    );
    // Rôle applicatif non privilégié pour le test RLS (même patron que migrations.rls).
    await db.query(`CREATE ROLE hairycut_tester NOSUPERUSER NOBYPASSRLS NOLOGIN`);
    await db.query(`GRANT USAGE ON SCHEMA hairycut_app TO hairycut_tester`);
    await db.query(`GRANT SELECT ON ALL TABLES IN SCHEMA hairycut_app TO hairycut_tester`);
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('expose le catalogue public publié uniquement, et le détail privé aux membres', async () => {
    const pub = await listPublicEstablishments(db);
    expect(pub.ok).toBe(true);
    if (pub.ok) expect(pub.establishments.map((e) => e.id)).toEqual(['est_a']);

    await expect(getEstablishmentResource(db, 'est_b', null)).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
    await expect(getEstablishmentResource(db, 'est_b', 'usr_a')).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });

    const memberView = await getEstablishmentResource(db, 'est_b', 'usr_b');
    expect(memberView).toMatchObject({ ok: true, access: 'member', roleCode: 'owner' });

    const services = await listEstablishmentServices(db, 'est_a', null);
    expect(services.ok).toBe(true);
    if (services.ok) expect(services.services.map((s) => s.id)).toEqual(['srv_a']);
    await expect(listEstablishmentServices(db, 'est_b', null)).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('applique la majoration serveur +40 % aux produits publiés approuvés uniquement', async () => {
    const res = await listEstablishmentProducts(db, 'est_a', null);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.markupPercent).toBe(40);
    expect(res.products.map((p) => p.id)).toEqual(['prd_a']);
    expect(res.products[0].publicPriceXof).toBe(1400);
    await expect(listEstablishmentProducts(db, 'est_b', null)).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('ne livre le staff qu’aux membres et ne renvoie jamais les hash PIN', async () => {
    const res = await listEstablishmentStaff(db, 'est_a', 'usr_a');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.staff.map((s) => s.id)).toContain('stf_a1');
    for (const member of res.staff) {
      expect((member as unknown as Record<string, unknown>).pinHash).toBeUndefined();
    }
    await expect(listEstablishmentStaff(db, 'est_a', 'usr_b')).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('vérifie le PIN côté serveur : succès, échecs comptés, verrouillage après 3 échecs', async () => {
    // Hors périmètre et opérateur sans PIN : refus sans toucher aux compteurs.
    await expect(verifyStaffPin(db, 'est_a', actorB, 'stf_a1', '2222')).resolves.toMatchObject({
      ok: false, code: 'FORBIDDEN',
    });
    await expect(verifyStaffPin(db, 'est_a', actorA, 'stf_a_owner', '1234')).resolves.toMatchObject({
      ok: false, code: 'PIN_NOT_SET',
    });
    await expect(verifyStaffPin(db, 'est_a', actorA, 'stf_inconnu', '2222')).resolves.toMatchObject({
      ok: false, code: 'NOT_FOUND',
    });

    const bad1 = await verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '9999');
    expect(bad1).toMatchObject({ ok: false, code: 'PIN_INVALID', attemptsRemaining: 2 });
    const bad2 = await verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '9999');
    expect(bad2).toMatchObject({ ok: false, code: 'PIN_INVALID', attemptsRemaining: 1 });

    const good = await verifyStaffPin(db, 'est_a', actorC, 'stf_a1', '2222');
    expect(good.ok).toBe(true);
    if (good.ok) {
      expect(good.staff.id).toBe('stf_a1');
      expect((good.staff as unknown as Record<string, unknown>).pinHash).toBeUndefined();
      expect(good.attemptsRemaining).toBe(3);
    }
    let payload = await readPayload();
    expect(payload.staff.find((s) => s.id === 'stf_a1')?.failedPinAttempts).toBe(0);

    const audits = await db.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM hairycut_app.audit_logs WHERE action = 'STAFF_PIN_VERIFIED' AND establishment_id = 'est_a'`
    );
    expect(audits.rows[0].c).toBeGreaterThanOrEqual(1);
    expect(payload.auditLogs.some((a) => a.action === 'STAFF_PIN_VERIFIED')).toBe(true);

    await verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '0000');
    await verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '0000');
    const bad3 = await verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '0000');
    expect(bad3).toMatchObject({ ok: false, code: 'PIN_LOCKED', attemptsRemaining: 0 });

    await expect(verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '2222')).resolves.toMatchObject({
      ok: false, code: 'PIN_LOCKED',
    });
    payload = await readPayload();
    const locked = payload.staff.find((s) => s.id === 'stf_a1');
    expect(locked?.pinLocked).toBe(true);
    expect(locked?.failedPinAttempts).toBe(3);
    // La vérification réussie précédente a migré l'empreinte vers scrypt (pin_v2) :
    // le PIN reste vérifiable, le déblocage propriétaire reste possible.
    expect(locked?.pinHash.startsWith('pin_v2_')).toBe(true);
    expect(verifyPinHash('2222', locked?.pinHash ?? '')).toBe(true);
  });

  it('calcule les disponibilités côté serveur en tenant compte des réservations existantes', async () => {
    const res = await getEstablishmentAvailability(db, 'est_a', null, MONDAY, 'srv_a');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.weekday).toBe('Lundi');
    const stylistSlots = res.slots.filter((s) => s.staffId === 'stf_a1').map((s) => s.startTime);
    expect(stylistSlots).not.toContain('09:00');
    expect(stylistSlots).toContain('09:30');
    // Le propriétaire (autre opérateur) reste disponible à 09:00.
    expect(res.slots.some((s) => s.staffId === 'stf_a_owner' && s.startTime === '09:00')).toBe(true);

    const filtered = await getEstablishmentAvailability(db, 'est_a', null, MONDAY, 'srv_a', 'stf_a1');
    expect(filtered.ok).toBe(true);
    if (filtered.ok) {
      expect(filtered.slots.every((s) => s.staffId === 'stf_a1')).toBe(true);
      expect(filtered.slots.map((s) => s.startTime)).not.toContain('09:00');
    }

    await expect(getEstablishmentAvailability(db, 'est_a', null, MONDAY, 'srv_inconnu')).resolves.toMatchObject({
      ok: false, code: 'NOT_FOUND',
    });
    await expect(getEstablishmentAvailability(db, 'est_b', null, MONDAY, 'srv_b')).resolves.toMatchObject({
      ok: false, code: 'NOT_FOUND',
    });
    const memberSlots = await getEstablishmentAvailability(db, 'est_b', 'usr_b', MONDAY, 'srv_b');
    expect(memberSlots.ok).toBe(true);
  });

  it('persiste l’onboarding 3 étapes en base (reprenable) avec miroir snapshot et publication finale', async () => {
    const before = await getOnboardingProgress(db, 'est_b', actorB);
    expect(before).toMatchObject({
      ok: true,
      progress: { currentStep: 1, status: 'IN_PROGRESS', step1Completed: false },
    });

    // Rôle sans permission de configuration : refus.
    await expect(getOnboardingProgress(db, 'est_a', actorC)).resolves.toMatchObject({
      ok: false, code: 'FORBIDDEN',
    });
    await expect(
      saveOnboardingStep(db, 'est_a', actorC, 1, { name: 'Piratage' }, true)
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' });

    // Étape 1 incomplète (téléphone/adresse vides pour est_b) : refus sans mutation.
    await expect(saveOnboardingStep(db, 'est_b', actorB, 1, {}, true)).resolves.toMatchObject({
      ok: false, code: 'INVALID_PAYLOAD',
    });

    const step1 = await saveOnboardingStep(
      db,
      'est_b',
      actorB,
      1,
      {
        name: 'Salon B Studio',
        phone: '+225 07 11 22 33 44',
        address: 'Rue des Jardins, Marcory',
        commune: 'Marcory',
        audiences: ['dame'],
        seatCount: 2,
        seatLabels: ['Poste Accueil', 'Poste Vitrine'],
        serviceCategories: ['Coiffure Dame'],
      },
      true
    );
    expect(step1.ok).toBe(true);
    if (step1.ok) {
      expect(step1.progress.step1Completed).toBe(true);
      expect(step1.progress.currentStep).toBe(2);
      expect(step1.establishment.name).toBe('Salon B Studio');
      expect(step1.establishment.isPublished).toBe(false);
    }

    const rel1 = await db.query<{ step1_completed: boolean; current_step: number }>(
      `SELECT step1_completed, current_step FROM hairycut_app.onboarding_progress WHERE establishment_id = 'est_b'`
    );
    expect(rel1.rows[0]).toEqual({ step1_completed: true, current_step: 2 });

    let payload = await readPayload();
    const estB1 = payload.establishments.find((e) => e.id === 'est_b');
    expect(estB1?.name).toBe('Salon B Studio');
    expect(estB1?.onboarding.infoCompleted).toBe(true);
    expect(payload.seats.filter((s) => s.establishmentId === 'est_b').map((s) => s.label)).toEqual([
      'Poste Accueil',
      'Poste Vitrine',
    ]);

    // Ajout prestation sans valider l'étape, puis validation.
    const added = await saveOnboardingStep(
      db,
      'est_b',
      actorB,
      2,
      {
        services: [
          { name: 'Tresses B', category: 'Coiffure Dame', priceXof: 15000, durationMin: 90, active: true },
        ],
      },
      false
    );
    expect(added.ok).toBe(true);
    if (added.ok) expect(added.progress.step2Completed).toBe(false);

    const step2 = await saveOnboardingStep(db, 'est_b', actorB, 2, { serviceCategories: ['Coiffure Dame'] }, true);
    expect(step2.ok).toBe(true);
    if (step2.ok) {
      expect(step2.progress.step2Completed).toBe(true);
      expect(step2.progress.currentStep).toBe(3);
    }

    payload = await readPayload();
    expect(payload.services.some((s) => s.establishmentId === 'est_b' && s.name === 'Tresses B')).toBe(true);
    const relServices = await db.query<{ name: string }>(
      `SELECT name FROM hairycut_app.services WHERE establishment_id = 'est_b'`
    );
    expect(relServices.rows.map((r) => r.name)).toContain('Tresses B');

    const step3 = await saveOnboardingStep(
      db,
      'est_b',
      actorB,
      3,
      {
        products: [
          { name: 'Huile B', description: 'Huile de karité', category: 'Soins', priceXof: 3000, stockQty: 4, publishedToMarketplace: true },
        ],
      },
      true
    );
    expect(step3.ok).toBe(true);
    if (step3.ok) {
      expect(step3.progress.status).toBe('COMPLETED');
      expect(step3.progress.step3Completed).toBe(true);
      expect(step3.establishment.isPublished).toBe(true);
    }

    const relEst = await db.query<{ is_published: boolean; onboarding_status: string }>(
      `SELECT is_published, onboarding_status FROM hairycut_app.establishments WHERE id = 'est_b'`
    );
    expect(relEst.rows[0]).toEqual({ is_published: true, onboarding_status: 'COMPLETED' });
    const relProgress = await db.query<{ onboarding_status: string; completed_at: Date | null }>(
      `SELECT onboarding_status, completed_at FROM hairycut_app.onboarding_progress WHERE establishment_id = 'est_b'`
    );
    expect(relProgress.rows[0].onboarding_status).toBe('COMPLETED');
    expect(relProgress.rows[0].completed_at).toBeTruthy();

    payload = await readPayload();
    const estBFinal = payload.establishments.find((e) => e.id === 'est_b');
    expect(estBFinal?.isPublished).toBe(true);
    expect(estBFinal?.onboarding.published).toBe(true);
    expect(payload.products.some((p) => p.establishmentId === 'est_b' && p.name === 'Huile B' && p.moderationStatus === 'pending')).toBe(true);

    const resumed = await getOnboardingProgress(db, 'est_b', actorB);
    expect(resumed).toMatchObject({ ok: true, progress: { status: 'COMPLETED', currentStep: 3 } });

    // Désormais publié : visible publiquement.
    const pubAfter = await listPublicEstablishments(db);
    expect(pubAfter.ok).toBe(true);
    if (pubAfter.ok) expect(pubAfter.establishments.map((e) => e.id)).toContain('est_b');
  });

  it('applique le contexte RLS tenant sur les tables relationnelles (rôle non privilégié)', async () => {
    const rows = await db.withTenantContext(['est_a'], async (client) => {
      await client.query(`SET LOCAL ROLE hairycut_tester`);
      const res = await client.query<{ id: string; establishment_id: string }>(
        `SELECT id, establishment_id FROM hairycut_app.staff ORDER BY id`
      );
      return res.rows;
    });
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.every((r) => r.establishment_id === 'est_a')).toBe(true);
  });
});
