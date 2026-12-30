import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  approveSalonApplication,
  getSalonApplication,
  listMySalonApplications,
  listSalonApplications,
  rejectSalonApplication,
  requestSalonApplicationInformation,
  resubmitSalonApplication,
  startSalonApplicationReview,
  suspendSalonApplication,
  type AdminActor,
} from '../server/salonApplications';
import { loginUser, registerSalonOwnerApplication } from '../server/userAuth';
import type { HairyCutDatabase } from '../src/types/domain';

const ADMIN: AdminActor = { email: 'webmaster@hairycut.ci', role: 'super_admin' };

function minimalPayload(): HairyCutDatabase {
  return {
    users: [],
    organizations: [],
    establishments: [],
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
    plans: [],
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
    cashSessionOpenByEst: {},
  };
}

describe('Validation Webmaster des demandes salon (RoaDV2 §5.2, §5.3)', () => {
  let db: Database;
  let appA = '';
  let ownerA = '';
  let appB = '';
  let ownerB = '';
  let appC = '';

  async function register(email: string, salonName: string, commune: string) {
    const res = await registerSalonOwnerApplication(db, {
      organizationName: `${salonName} Org`,
      salonName,
      ownerFullName: `Propriétaire ${salonName}`,
      email,
      phone: '+225 07 00 00 00 10',
      commune,
      address: `Rue principale, ${commune}`,
      password: 'salon-secret-2026',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('Inscription test impossible');
    return res;
  }

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)`,
      [JSON.stringify(minimalPayload())]
    );
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('liste les demandes en attente avec compteurs et détail historisé', async () => {
    const a = await register('a@studio-a.ci', 'Studio A', 'Cocody');
    appA = a.applicationId;
    ownerA = a.user.id;

    const list = await listSalonApplications(db, { status: 'PENDING_REVIEW', limit: 10, offset: 0 });
    expect(list.total).toBeGreaterThanOrEqual(1);
    expect(list.counts.PENDING_REVIEW).toBeGreaterThanOrEqual(1);
    expect(list.applications.some((x) => x.id === appA)).toBe(true);

    const search = await listSalonApplications(db, { query: 'a@studio-a.ci' });
    expect(search.applications.map((x) => x.id)).toEqual([appA]);

    const detail = await getSalonApplication(db, appA);
    expect(detail?.application.status).toBe('PENDING_REVIEW');
    expect(detail?.events).toHaveLength(1);
    expect(detail?.events[0].toStatus).toBe('PENDING_REVIEW');
    await expect(getSalonApplication(db, 'app_introuvable')).resolves.toBeNull();
  });

  it('approuve atomiquement : org trial, salon non publié, membership owner, onboarding et snapshot hérité', async () => {
    const approved = await approveSalonApplication(db, appA, ADMIN, 'Dossier complet.');
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.application.status).toBe('APPROVED');
    expect(approved.establishmentId).toBeTruthy();
    expect(approved.organizationId).toBeTruthy();

    const orgs = await db.query<{ id: string; subscription_status: string; subscription_renews_at: Date }>(
      `SELECT id, subscription_status, subscription_renews_at FROM hairycut_app.organizations WHERE id = $1`,
      [approved.organizationId]
    );
    expect(orgs.rows).toHaveLength(1);
    expect(orgs.rows[0].subscription_status).toBe('trial');
    expect(new Date(orgs.rows[0].subscription_renews_at).getTime()).toBeGreaterThan(Date.now() + 13 * 86_400_000);

    const ests = await db.query<{ is_published: boolean; approval_status: string; onboarding_status: string }>(
      `SELECT is_published, approval_status, onboarding_status FROM hairycut_app.establishments WHERE id = $1`,
      [approved.establishmentId]
    );
    expect(ests.rows[0]).toEqual({ is_published: false, approval_status: 'APPROVED', onboarding_status: 'IN_PROGRESS' });

    const memberships = await db.query<{ role_code: string; active: boolean }>(
      `SELECT role_code, active FROM hairycut_app.user_tenant_memberships
       WHERE user_id = $1 AND establishment_id = $2`,
      [ownerA, approved.establishmentId]
    );
    expect(memberships.rows).toEqual([{ role_code: 'owner', active: true }]);

    const onboarding = await db.query<{ current_step: number; onboarding_status: string }>(
      `SELECT current_step, onboarding_status FROM hairycut_app.onboarding_progress WHERE establishment_id = $1`,
      [approved.establishmentId]
    );
    expect(onboarding.rows[0].current_step).toBe(1);
    expect(onboarding.rows[0].onboarding_status).toBe('IN_PROGRESS');

    const payloadRes = await db.query<{ payload: HairyCutDatabase }>(
      'SELECT payload FROM hairycut_app.app_state WHERE id = 1'
    );
    const payload = payloadRes.rows[0].payload;
    expect(payload.organizations.some((o) => o.id === approved.organizationId)).toBe(true);
    expect(payload.establishments.some((e) => e.id === approved.establishmentId && !e.isPublished)).toBe(true);
    const legacyUser = payload.users.find((u) => u.id === ownerA);
    expect(legacyUser?.establishmentIds).toContain(approved.establishmentId);
    const ownerStaff = payload.staff.find((s) => s.establishmentId === approved.establishmentId && s.role === 'owner');
    expect(ownerStaff).toBeTruthy();
    expect(ownerStaff?.userId).toBe(ownerA);
    expect(payload.seats.filter((s) => s.establishmentId === approved.establishmentId)).toHaveLength(4);
    expect(payload.auditLogs.some((a) => a.action === 'SALON_APPLICATION_APPROVED')).toBe(true);
    expect(payload.notifications.some((n) => n.target === 'salon' && n.establishmentId === approved.establishmentId)).toBe(true);

    const login = await loginUser(db, 'a@studio-a.ci', 'salon-secret-2026');
    expect('code' in login).toBe(false);
    if (!('code' in login)) {
      expect(login.memberships).toHaveLength(1);
      expect(login.memberships[0].roleCode).toBe('owner');
    }
  });

  it('est idempotent à l’approbation et refuse le rejet d’un salon approuvé', async () => {
    const again = await approveSalonApplication(db, appA, ADMIN);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.alreadyApproved).toBe(true);

    const orgCount = await db.query<{ c: number }>(
      `SELECT COUNT(*)::int AS c FROM hairycut_app.organizations WHERE owner_user_id = $1`,
      [ownerA]
    );
    expect(orgCount.rows[0].c).toBe(1);

    const rejected = await rejectSalonApplication(db, appA, ADMIN, 'Motif de test');
    expect(rejected).toMatchObject({ ok: false, code: 'INVALID_TRANSITION', fromStatus: 'APPROVED', toStatus: 'REJECTED' });

    const missing = await approveSalonApplication(db, 'app_introuvable', ADMIN);
    expect(missing).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('rejette avec motif obligatoire, refuse l’approbation directe, puis accepte la resoumission du propriétaire', async () => {
    const b = await register('b@studio-b.ci', 'Studio B', 'Marcory');
    appB = b.applicationId;
    ownerB = b.user.id;

    await expect(rejectSalonApplication(db, appB, ADMIN, '  ')).resolves.toMatchObject({
      ok: false,
      code: 'REASON_REQUIRED',
    });

    const rejected = await rejectSalonApplication(db, appB, ADMIN, 'Adresse incomplète : repère manquant.');
    expect(rejected.ok).toBe(true);
    if (rejected.ok) {
      expect(rejected.application.status).toBe('REJECTED');
      expect(rejected.application.decisionReason).toContain('Adresse incomplète');
      expect(rejected.establishmentId).toBeNull();
    }

    await expect(approveSalonApplication(db, appB, ADMIN)).resolves.toMatchObject({
      ok: false,
      code: 'INVALID_TRANSITION',
      fromStatus: 'REJECTED',
    });

    await expect(resubmitSalonApplication(db, appB, ownerA, { commune: 'Yopougon' })).resolves.toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });

    const resubmitted = await resubmitSalonApplication(db, appB, ownerB, {
      commune: 'Yopougon',
      address: 'Rue des Jardins, Yopougon, repère pharmacie',
      phone: '+225 07 11 22 33 44',
    });
    expect(resubmitted.ok).toBe(true);
    if (resubmitted.ok) {
      expect(resubmitted.application.status).toBe('PENDING_REVIEW');
      expect(resubmitted.application.commune).toBe('Yopougon');
      expect(resubmitted.application.phone).toContain('11 22 33 44');
      expect(resubmitted.application.decisionReason).toBeNull();
    }

    const detail = await getSalonApplication(db, appB);
    expect(detail?.events.map((e) => e.toStatus)).toEqual(['PENDING_REVIEW', 'REJECTED', 'PENDING_REVIEW']);
  });

  it('enchaîne demande d’informations, examen, suspension puis approbation', async () => {
    const c = await register('c@studio-c.ci', 'Studio C', 'Plateau');
    appC = c.applicationId;

    const info = await requestSalonApplicationInformation(db, appC, ADMIN, 'Merci de préciser le quartier exact.');
    expect(info.ok).toBe(true);
    if (info.ok) expect(info.application.status).toBe('INFORMATION_REQUESTED');

    const review = await startSalonApplicationReview(db, appC, ADMIN);
    expect(review.ok).toBe(true);
    if (review.ok) expect(review.application.status).toBe('UNDER_REVIEW');

    const suspended = await suspendSalonApplication(db, appC, ADMIN, 'Vérification pièces en cours.');
    expect(suspended.ok).toBe(true);
    if (suspended.ok) expect(suspended.application.status).toBe('SUSPENDED');

    const approved = await approveSalonApplication(db, appC, ADMIN);
    expect(approved.ok).toBe(true);
    if (approved.ok) {
      expect(approved.application.status).toBe('APPROVED');
      expect(approved.establishmentId).toBeTruthy();
    }

    const mine = await listMySalonApplications(db, ownerB);
    expect(mine.map((x) => x.id)).toContain(appB);
  });
});
