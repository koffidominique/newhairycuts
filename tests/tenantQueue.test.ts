import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db.ts';
import { createPgliteDatabase } from '../server/db.ts';
import { runMigrations } from '../server/migrations.ts';
import {
  abidjanDay,
  callNextQueueTicket,
  cancelPublicQueueTicket,
  checkInQueueTicket,
  createPublicQueueTicket,
  createQueueTicket,
  getPublicQueueBoard,
  getPublicQueueTicket,
  getQueueSettings,
  getQueueStats,
  listQueueTickets,
  transitionQueueTicket,
  updateQueueSettings,
  type QueueActor,
} from '../server/queue.ts';
import type { HairyCutDatabase } from '../src/types/domain.ts';

const EST_ID = 'est_queue_test';
const ORG_ID = 'org_queue_test';
const OWNER_ID = 'user_owner_queue';
const STRANGER_ID = 'user_stranger_queue';
const STYLIST_A = 'staff_reserved_a';
const STYLIST_B = 'staff_reserved_b';

const owner: QueueActor = { userId: OWNER_ID, name: 'Propriétaire Queue' };
const stranger: QueueActor = { userId: STRANGER_ID, name: 'Inconnu Queue' };

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Créneau Abidjan (UTC+0) décalé de `deltaMinutes` par rapport à maintenant. */
function slot(deltaMinutes: number): { date: string; startTime: string } {
  const base = new Date(Date.now() + deltaMinutes * 60000);
  const hh = String(base.getUTCHours()).padStart(2, '0');
  const mm = String(base.getUTCMinutes()).padStart(2, '0');
  return { date: abidjanDay(base), startTime: `${hh}:${mm}` };
}

function bookingRow(
  id: string,
  customerName: string,
  customerPhone: string,
  stylistId: string,
  stylistName: string,
  deltaMinutes: number,
  status: 'confirmed' | 'cancelled'
) {
  const { date, startTime } = slot(deltaMinutes);
  return {
    id,
    reference: `BK-${id}`,
    establishmentId: EST_ID,
    customerName,
    customerPhone,
    serviceId: 'svc_queue',
    serviceName: 'Coupe',
    stylistId,
    stylistName,
    date,
    startTime,
    endTime: startTime,
    durationMin: 30,
    amountXof: 5000,
    depositXof: 0,
    status,
    createdAt: new Date().toISOString(),
  };
}

function seedPayload(): HairyCutDatabase {
  const nowIso = new Date().toISOString();
  return {
    organizations: [],
    establishments: [],
    plans: [],
    paymentRequests: [],
    auditLogs: [],
    notifications: [],
    users: [],
    memberships: [],
    staff: [
      { id: STYLIST_A, establishmentId: EST_ID, fullName: 'Coiffeur Awa', role: 'stylist', active: true },
      { id: STYLIST_B, establishmentId: EST_ID, fullName: 'Coiffeur Bruno', role: 'stylist', active: true },
    ],
    services: [],
    products: [],
    inventoryMovements: [],
    customers: [],
    seats: [],
    tickets: [],
    // A : absent depuis 45 min (grâce 15 → libéré) ; B : RDV il y a 5 min (dans la grâce) ;
    // C : RDV dans 90 min réservé chez Bruno ; D : annulé (ignoré) ; E : RDV il y a 10 min.
    bookings: [
      bookingRow('bk_absent', 'Absente Awa', '+2250700000001', STYLIST_A, 'Coiffeur Awa', -45, 'confirmed'),
      bookingRow('bk_ontime', 'Ponctuelle Bibie', '+2250700000002', STYLIST_A, 'Coiffeur Awa', -5, 'confirmed'),
      bookingRow('bk_future', 'Future Clara', '+2250700000003', STYLIST_B, 'Coiffeur Bruno', 90, 'confirmed'),
      bookingRow('bk_cancelled', 'Annulée Dora', '+2250700000004', STYLIST_A, 'Coiffeur Awa', -5, 'cancelled'),
      bookingRow('bk_edge', 'Limite Emma', '+2250700000005', STYLIST_A, 'Coiffeur Awa', -10, 'confirmed'),
    ],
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
    cms: {
      announcementEnabled: false,
      announcementText: '',
      announcementCta: '',
      heroEyebrow: '',
      heroTitle: '',
      heroSubtitle: '',
      heroImageUrl: '',
      heroPrimaryCta: '',
      heroSecondaryCta: '',
      visionTitle: '',
      visionBody: '',
      features: [],
      testimonialsTitle: '',
      testimonials: [],
      newsTitle: '',
      articles: [],
      updatedAt: nowIso,
    },
  } as unknown as HairyCutDatabase;
}

describe('File d’attente fusionnée — présents + rendez-vous (RoaDV2 §19)', () => {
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
    `);
    await runMigrations(db);
    await db.exec(`
      INSERT INTO hairycut_app.organizations (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
      VALUES ('${ORG_ID}', 'Salon Queue Test', '${OWNER_ID}', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.establishments (id, organization_id, name, slug, commune, status, is_published, created_at)
      VALUES ('${EST_ID}', '${ORG_ID}', 'Salon Queue Test', 'salon-queue-test', 'Treichville', 'active', TRUE, NOW())
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.users (id, full_name, email, password_hash, global_role, status)
      VALUES
        ('${OWNER_ID}', 'Propriétaire Queue', 'owner@queue.test', '${sha256('queue-password')}', 'customer', 'active'),
        ('${STRANGER_ID}', 'Inconnu Queue', 'inconnu@queue.test', '${sha256('queue-password')}', 'customer', 'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.user_tenant_memberships (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
      VALUES ('mem_owner_queue', '${OWNER_ID}', '${EST_ID}', '${ORG_ID}', 'owner', '{}', TRUE)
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

  it('matérialise les RDV confirmés du jour et libère les absents après la grâce', async () => {
    const list = await listQueueTickets(db, OWNER_ID, EST_ID);
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    const byBooking = new Map(
      list.tickets.filter((t) => t.bookingId).map((t) => [t.bookingId as string, t])
    );

    // Annulé : jamais matérialisé. Absent de 45 min (grâce 15) : libéré.
    expect(byBooking.has('bk_cancelled')).toBe(false);
    const absent = byBooking.get('bk_absent');
    expect(absent?.status).toBe('EXPIRED');
    expect(absent?.kind).toBe('booking');
    expect(absent?.label).toMatch(/^R\d{3}$/);

    // Dans la grâce ou à venir : encore attendus, avec coiffeur réservé.
    expect(byBooking.get('bk_ontime')?.status).toBe('EXPECTED');
    expect(byBooking.get('bk_ontime')?.reservedStylistId).toBe(STYLIST_A);
    expect(byBooking.get('bk_future')?.status).toBe('EXPECTED');
    expect(byBooking.get('bk_future')?.reservedStylistId).toBe(STYLIST_B);
    expect(byBooking.get('bk_edge')?.status).toBe('EXPECTED');

    const stats = await getQueueStats(db, OWNER_ID, EST_ID);
    expect(stats.ok).toBe(true);
    if (!stats.ok) return;
    expect(stats.expected).toBe(3);
    expect(stats.expired).toBe(1);
  });

  it('classe les présents par temps effectif : le RDV à l’heure passe devant l’arrivée récente', async () => {
    const walkin = await createQueueTicket(db, owner, EST_ID, { customerName: 'Cliente Passante' });
    expect(walkin.ok).toBe(true);
    if (!walkin.ok) return;
    expect(walkin.ticket.label).toBe('A001');
    expect(walkin.ticket.position).toBe(1);

    const list = await listQueueTickets(db, OWNER_ID, EST_ID);
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    const ontime = list.tickets.find((t) => t.bookingId === 'bk_ontime');
    expect(ontime).toBeTruthy();
    if (!ontime) return;

    const checked = await checkInQueueTicket(db, owner, EST_ID, ontime.id);
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.ticket.status).toBe('WAITING');
    expect(checked.ticket.checkedInAt).toBeTruthy();
    // Heure réservée (-5 min) < arrivée de la passante (maintenant) → tête de file.
    expect(checked.ticket.position).toBe(1);

    const called = await callNextQueueTicket(db, owner, EST_ID);
    expect(called.ok).toBe(true);
    if (!called.ok) return;
    expect(called.ticket.bookingId).toBe('bk_ontime');
    expect(called.ticket.stylistName).toBe('Coiffeur Awa');
  });

  it('respecte le coiffeur réservé : un RDV n’est appelé que par son coiffeur', async () => {
    const list = await listQueueTickets(db, OWNER_ID, EST_ID);
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    const future = list.tickets.find((t) => t.bookingId === 'bk_future');
    expect(future).toBeTruthy();
    if (!future) return;

    const checkedFuture = await checkInQueueTicket(db, owner, EST_ID, future.id);
    expect(checkedFuture.ok).toBe(true);

    // Awa (autre coiffeur) appelle : elle prend la passante, pas le RDV de Bruno.
    const byAwa = await callNextQueueTicket(db, owner, EST_ID, { stylistId: STYLIST_A });
    expect(byAwa.ok).toBe(true);
    if (!byAwa.ok) return;
    expect(byAwa.ticket.label).toBe('A001');

    // Bruno appelle : son rendez-vous réservé, même présenté en avance.
    const byBruno = await callNextQueueTicket(db, owner, EST_ID, { stylistId: STYLIST_B, seatLabel: 'Siège 2' });
    expect(byBruno.ok).toBe(true);
    if (!byBruno.ok) return;
    expect(byBruno.ticket.bookingId).toBe('bk_future');
    expect(byBruno.ticket.seatLabel).toBe('Siège 2');
    expect(byBruno.ticket.stylistName).toBe('Coiffeur Bruno');
  });

  it('réintègre un client de RDV libéré puis présenté, en fin de file effective', async () => {
    const list = await listQueueTickets(db, OWNER_ID, EST_ID);
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    const absent = list.tickets.find((t) => t.bookingId === 'bk_absent');
    expect(absent?.status).toBe('EXPIRED');
    if (!absent) return;

    const late = await checkInQueueTicket(db, owner, EST_ID, absent.id);
    expect(late.ok).toBe(true);
    if (!late.ok) return;
    expect(late.ticket.status).toBe('WAITING');
    expect(late.ticket.id).toBe(absent.id);
    // Temps effectif = arrivée réelle (maintenant), pas l’ancienne heure réservée.
    expect(new Date(late.ticket.effectiveAt ?? '').getTime()).toBeGreaterThan(
      new Date(late.ticket.bookingStartAt ?? '').getTime()
    );

    // Transition invalide : terminer un ticket encore en attente.
    const invalid = await transitionQueueTicket(db, owner, EST_ID, late.ticket.id, 'done');
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.code).toBe('INVALID_TRANSITION');

    // Appel avec siège : visible au tableau public, sans données personnelles.
    const called = await callNextQueueTicket(db, owner, EST_ID, { seatLabel: 'Siège 1' });
    expect(called.ok).toBe(true);
    if (!called.ok) return;
    expect(called.ticket.id).toBe(late.ticket.id);
    expect(called.ticket.seatLabel).toBe('Siège 1');

    const board = await getPublicQueueBoard(db, EST_ID);
    expect(board.ok).toBe(true);
    if (!board.ok) return;
    const entry = board.nowServing.find((n) => n.label === late.ticket.label);
    expect(entry?.seatLabel).toBe('Siège 1');
    if (entry) expect(Object.keys(entry).sort()).toEqual(['label', 'seatLabel', 'status', 'stylistName']);
  });

  it('applique les réglages de grâce : un RDV limite est libéré quand la grâce se resserre', async () => {
    const before = await getQueueSettings(db, OWNER_ID, EST_ID);
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    expect(before.graceMinutes).toBe(15);

    const strangerUpdate = await updateQueueSettings(db, stranger, EST_ID, { graceMinutes: 5 });
    expect(strangerUpdate.ok).toBe(false);

    const updated = await updateQueueSettings(db, owner, EST_ID, { graceMinutes: 5 });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.graceMinutes).toBe(5);

    // bk_edge est à -10 min : avec une grâce de 5 min, il est libéré à la lecture suivante.
    const list = await listQueueTickets(db, OWNER_ID, EST_ID);
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    const edge = list.tickets.find((t) => t.bookingId === 'bk_edge');
    expect(edge?.status).toBe('EXPIRED');

    // Bornes : 999 min ramené à 120.
    const clamped = await updateQueueSettings(db, owner, EST_ID, { graceMinutes: 999 });
    expect(clamped.ok).toBe(true);
    if (clamped.ok) expect(clamped.graceMinutes).toBe(120);
  });

  it('conserve le flux en ligne (B) : prise de numéro, suivi, annulation par téléphone', async () => {
    const online = await createPublicQueueTicket(db, EST_ID, {
      customerName: 'En Ligne Léa',
      customerPhone: '+2250102030405',
    }, null);
    expect(online.ok).toBe(true);
    if (!online.ok) return;
    expect(online.ticket.label).toBe('B001');
    expect(online.ticket.kind).toBe('walkin');

    const suivi = await getPublicQueueTicket(db, online.ticket.id);
    expect(suivi.ok).toBe(true);
    if (!suivi.ok) return;
    expect(suivi.status).toBe('WAITING');
    expect(suivi.position).toBeGreaterThanOrEqual(1);

    const wrongPhone = await cancelPublicQueueTicket(db, online.ticket.id, '+2259999999999');
    expect(wrongPhone.ok).toBe(false);
    if (!wrongPhone.ok) expect(wrongPhone.code).toBe('FORBIDDEN');

    const cancelled = await cancelPublicQueueTicket(db, online.ticket.id, '+2250102030405');
    expect(cancelled.ok).toBe(true);

    const reCancel = await cancelPublicQueueTicket(db, online.ticket.id, '+2250102030405');
    expect(reCancel.ok).toBe(false);
    if (!reCancel.ok) expect(reCancel.code).toBe('INVALID_TRANSITION');
  });

  it('client de passage : ticket créé sans nom ni téléphone (numéro seul)', async () => {
    const anon = await createQueueTicket(db, owner, EST_ID, {});
    expect(anon.ok).toBe(true);
    if (!anon.ok) return;
    expect(anon.ticket.label).toMatch(/^A\d+$/);
    expect(anon.ticket.customerName).toBe('');
    expect(anon.ticket.customerPhone).toBe('');
    expect(anon.ticket.status).toBe('WAITING');
  });

  it('isole les tiers : création, lecture et réglages refusés (404)', async () => {
    const strangerCreate = await createQueueTicket(db, stranger, EST_ID, { customerName: 'Intrus' });
    expect(strangerCreate.ok).toBe(false);
    if (!strangerCreate.ok) expect(strangerCreate.code).toBe('NOT_FOUND');

    const strangerList = await listQueueTickets(db, STRANGER_ID, EST_ID);
    expect(strangerList.ok).toBe(false);
    if (!strangerList.ok) expect(strangerList.code).toBe('NOT_FOUND');

    const strangerSettings = await getQueueSettings(db, STRANGER_ID, EST_ID);
    expect(strangerSettings.ok).toBe(false);

    const strangerCheckIn = await checkInQueueTicket(db, stranger, EST_ID, 'qticket_inconnu');
    expect(strangerCheckIn.ok).toBe(false);
  });
});
