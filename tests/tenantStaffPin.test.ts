import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  createStaffMemberOnServer,
  listEstablishmentStaff,
  setStaffPinOnServer,
  unlockStaffPinOnServer,
  verifyStaffPin,
  type TenantActor,
} from '../server/tenantResources';
import { verifyPinHash } from '../server/passwords';
import { hashPinLocal } from '../src/utils/format';
import type { HairyCutDatabase } from '../src/types/domain';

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

function payloadFixture(): HairyCutDatabase {
  return {
    users: [],
    organizations: [],
    establishments: [
      {
        id: 'est_a', organizationId: 'org_a', name: 'Salon A', slug: 'est_a', description: '',
        phone: '+225 07 00 00 00 01', email: '', address: 'Rue A', commune: 'Cocody', city: 'Abidjan',
        country: "Côte d'Ivoire", rating: 5, reviewCount: 1, seatCount: 3, isPublished: true, status: 'active',
        openingHours: openingHours(),
        onboarding: { infoCompleted: true, servicesCompleted: true, teamCompleted: true, hoursCompleted: true, cashCompleted: true, published: true },
        defaultCommissionRate: 30, productCommissionRate: 10, createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    staff: [
      { id: 'stf_a1', establishmentId: 'est_a', fullName: 'Coiffeuse A', role: 'stylist', specialty: '', phone: '', pinHash: hashPinLocal('2222'), failedPinAttempts: 0, pinLocked: false, serviceCommissionRate: 10, productCommissionRate: 5, active: true, createdAt: '2026-01-01T00:00:00Z' },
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
    cashSessionOpenByEst: { est_a: null },
  };
}

describe('Équipe serveur : création opérateur, PIN scrypt, déblocage (RoaDV2 §7, §13.2)', () => {
  let db: Database;
  let createdStaffId = '';
  let noPinStaffId = '';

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
       VALUES ('org_a', 'Org A', 'usr_a', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active')`
    );
    await db.query(
      `INSERT INTO hairycut_app.establishments
         (id, organization_id, name, slug, description, phone, email, address, commune, city, country,
          seat_count, is_published, status, default_commission_rate, product_commission_rate)
       VALUES ('est_a', 'org_a', 'Salon A', 'salon-a', '', '+225 07 00 00 00 01', '', 'Rue A', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10)`
    );
    await db.query(
      `INSERT INTO hairycut_app.user_tenant_memberships
         (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
       VALUES
         ('mem_a', 'usr_a', 'est_a', 'org_a', 'owner', '{}', TRUE),
         ('mem_c', 'usr_c', 'est_a', 'org_a', 'cashier', '{}', TRUE)`
    );
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)`,
      [JSON.stringify(payloadFixture())]
    );
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('crée un opérateur avec PIN scrypt (snapshot + relationnel), vérifiable immédiatement', async () => {
    const created = await createStaffMemberOnServer(db, 'est_a', actorA, {
      fullName: 'Coiffeur New', role: 'stylist', pin: '4444', serviceCommissionRate: 10, productCommissionRate: 5,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    createdStaffId = created.staff.id;
    expect((created.staff as unknown as Record<string, unknown>).pinHash).toBeUndefined();

    const payload = await readPayload();
    const member = payload.staff.find((s) => s.id === createdStaffId);
    expect(member?.pinHash.startsWith('pin_v2_')).toBe(true);
    expect(verifyPinHash('4444', member?.pinHash ?? '')).toBe(true);
    expect(member?.pinLocked).toBe(false);

    const rel = await db.query<{ pin_hash: string }>(
      'SELECT pin_hash FROM hairycut_app.staff WHERE id = $1',
      [createdStaffId]
    );
    expect(rel.rows[0]?.pin_hash.startsWith('pin_v2_')).toBe(true);

    const verified = await verifyStaffPin(db, 'est_a', actorA, createdStaffId, '4444');
    expect(verified.ok).toBe(true);

    const list = await listEstablishmentStaff(db, 'est_a', 'usr_a');
    expect(list.ok).toBe(true);
    if (list.ok) {
      const found = list.staff.find((s) => s.id === createdStaffId);
      expect(found).toBeDefined();
      expect((found as unknown as Record<string, unknown>).pinHash).toBeUndefined();
    }
  });

  it('refuse la création aux rôles sans staff.create et aux non-membres', async () => {
    await expect(
      createStaffMemberOnServer(db, 'est_a', actorC, { fullName: 'Nope', role: 'stylist', pin: '5555' })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' });
    await expect(
      createStaffMemberOnServer(db, 'est_a', actorB, { fullName: 'Nope', role: 'stylist', pin: '5555' })
    ).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('crée un opérateur sans PIN : verrouillé d’origine, vérification → PIN_NOT_SET', async () => {
    const created = await createStaffMemberOnServer(db, 'est_a', actorA, {
      fullName: 'Sans Pin', role: 'cashier',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    noPinStaffId = created.staff.id;
    expect(created.staff.pinLocked).toBe(true);
    await expect(verifyStaffPin(db, 'est_a', actorA, noPinStaffId, '1234')).resolves.toMatchObject({
      ok: false, code: 'PIN_NOT_SET',
    });
  });

  it('verrouille après 3 échecs, débloque côté propriétaire (pas la caissière), migre le hash v1 → v2', async () => {
    for (let i = 0; i < 3; i += 1) {
      await verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '9999');
    }
    await expect(verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '2222')).resolves.toMatchObject({
      ok: false, code: 'PIN_LOCKED',
    });

    await expect(unlockStaffPinOnServer(db, 'est_a', 'stf_a1', actorC)).resolves.toMatchObject({
      ok: false, code: 'FORBIDDEN',
    });

    const unlocked = await unlockStaffPinOnServer(db, 'est_a', 'stf_a1', actorA);
    expect(unlocked.ok).toBe(true);
    if (unlocked.ok) {
      expect(unlocked.staff.pinLocked).toBe(false);
      expect(unlocked.staff.failedPinAttempts).toBe(0);
    }

    // Avant migration : empreinte historique toujours en place après échecs/déblocage.
    let payload = await readPayload();
    expect(payload.staff.find((s) => s.id === 'stf_a1')?.pinHash).toBe(hashPinLocal('2222'));

    const verified = await verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '2222');
    expect(verified.ok).toBe(true);

    payload = await readPayload();
    const member = payload.staff.find((s) => s.id === 'stf_a1');
    expect(member?.pinHash.startsWith('pin_v2_')).toBe(true);
    expect(verifyPinHash('2222', member?.pinHash ?? '')).toBe(true);
    expect(payload.auditLogs.some((a) => a.action === 'PIN_UPGRADED' && a.entityId === 'stf_a1')).toBe(true);
    expect(payload.auditLogs.some((a) => a.action === 'PIN_UNLOCKED' && a.entityId === 'stf_a1')).toBe(true);

    // La seconde vérification passe par le chemin scrypt.
    await expect(verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '2222')).resolves.toMatchObject({ ok: true });
  });

  it('réinitialise le PIN côté propriétaire (scrypt), refusé aux autres rôles', async () => {
    await expect(setStaffPinOnServer(db, 'est_a', 'stf_a1', actorC, '7777')).resolves.toMatchObject({
      ok: false, code: 'FORBIDDEN',
    });
    const set = await setStaffPinOnServer(db, 'est_a', 'stf_a1', actorA, '7777');
    expect(set.ok).toBe(true);

    await expect(verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '2222')).resolves.toMatchObject({
      ok: false, code: 'PIN_INVALID',
    });
    await expect(verifyStaffPin(db, 'est_a', actorA, 'stf_a1', '7777')).resolves.toMatchObject({ ok: true });

    const payload = await readPayload();
    expect(payload.staff.find((s) => s.id === 'stf_a1')?.pinHash.startsWith('pin_v2_')).toBe(true);
  });
});
