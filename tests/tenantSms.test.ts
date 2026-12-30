import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db.ts';
import { createPgliteDatabase } from '../server/db.ts';
import { runMigrations } from '../server/migrations.ts';
import { normalizePhone, phoneKey, sendSms } from '../server/sms.ts';
import {
  createNotificationOnServer,
  createUserMessageOnServer,
  handleInboundSms,
  handleSmsDelivery,
  listNotificationLogsForAdmin,
  retryFailedSmsNotifications,
} from '../server/cmsBlog.ts';
import type { HairyCutDatabase } from '../src/types/domain.ts';

const OWNER_ID = 'usr_sms_owner';
const OWNER_PHONE = '+225 07 08 09 10 11';
const WEBMASTER_PHONE = '+2250102030405';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function seedPayload(): HairyCutDatabase {
  const nowIso = new Date().toISOString();
  return {
    organizations: [
      {
        id: 'org_sms',
        name: 'Salon SMS Test',
        ownerUserId: OWNER_ID,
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
        id: 'est_sms',
        organizationId: 'org_sms',
        name: 'Salon SMS Test',
        slug: 'salon-sms-test',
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

describe('SMS réel + messagerie client ↔ Webmaster (RoaDV2 §19)', () => {
  let db: Database;
  const previousProvider = process.env.SMS_PROVIDER;
  const previousWebmasterPhone = process.env.WEBMASTER_SMS_PHONE;

  beforeAll(async () => {
    process.env.SMS_PROVIDER = 'console';
    process.env.WEBMASTER_SMS_PHONE = WEBMASTER_PHONE;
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
    await db.query(
      `INSERT INTO hairycut_app.organizations
         (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
       VALUES ('org_sms','Salon SMS Test',$1,'pro','active',NOW() + INTERVAL '30 days',5,'active') ON CONFLICT (id) DO NOTHING`,
      [OWNER_ID]
    );
    await db.query(
      `INSERT INTO hairycut_app.establishments (id, organization_id, name, slug, commune, status, created_at)
       VALUES ('est_sms','org_sms','Salon SMS Test','salon-sms-test','Cocody','active',NOW()) ON CONFLICT (id) DO NOTHING`
    );
    await db.query(
      `INSERT INTO hairycut_app.users (id, full_name, email, phone, password_hash, global_role, status)
       VALUES ($1,'Propriétaire SMS','owner@sms.test',$2,$3,'customer','active') ON CONFLICT (id) DO NOTHING`,
      [OWNER_ID, OWNER_PHONE, sha256('sms-password')]
    );
    await db.query(
      `INSERT INTO hairycut_app.user_tenant_memberships
         (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
       VALUES ('mem_sms',$1,'est_sms','org_sms','owner','{}',TRUE) ON CONFLICT (id) DO NOTHING`,
      [OWNER_ID]
    );
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)
       ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload`,
      [JSON.stringify(seedPayload())]
    );
  });

  afterAll(async () => {
    if (previousProvider === undefined) delete process.env.SMS_PROVIDER;
    else process.env.SMS_PROVIDER = previousProvider;
    if (previousWebmasterPhone === undefined) delete process.env.WEBMASTER_SMS_PHONE;
    else process.env.WEBMASTER_SMS_PHONE = previousWebmasterPhone;
    await db.close?.();
  });

  it('normalise les numéros ivoiriens', () => {
    expect(normalizePhone('+225 07 08 09 10 11')).toBe('+2250708091011');
    expect(normalizePhone('0708091011')).toBe('+2250708091011');
    expect(normalizePhone('00225 07 08 09 10 11')).toBe('+2250708091011');
    expect(normalizePhone('+2250708091011')).toBe('+2250708091011');
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('')).toBeNull();
    expect(phoneKey('+225 07 08 09 10 11')).toBe('0708091011');
    expect(phoneKey('0708091011')).toBe('0708091011');
  });

  it('envoie via le prestataire console (simulé) et refuse un numéro invalide', async () => {
    const ok = await sendSms({ to: OWNER_PHONE, message: 'Bonjour test' });
    expect(ok.ok).toBe(true);
    expect(ok.provider).toBe('console');
    expect(ok.simulated).toBe(true);
    expect(ok.providerMessageId).toBeTruthy();

    const bad = await sendSms({ to: '12', message: 'Bonjour' });
    expect(bad.ok).toBe(false);
  });

  it('crée une notification SMS : journal SENT avec la référence prestataire', async () => {
    const created = await createNotificationOnServer(db, 'Webmaster Test', {
      title: 'Relance abonnement',
      message: 'Votre abonnement arrive à échéance.',
      channel: 'sms',
      target: 'salon',
      phone: OWNER_PHONE,
    });
    expect(created.ok).toBe(true);

    const logs = await listNotificationLogsForAdmin(db, { channel: 'sms', limit: 10 });
    expect(logs.ok).toBe(true);
    if (!logs.ok) return;
    const row = logs.logs.find((l) => l.subject === 'Relance abonnement');
    expect(row?.status).toBe('SENT');
    expect(row?.recipient).toBe('+2250708091011');
    expect(row?.providerResponse.startsWith('console:')).toBe(true);
    expect(row?.attempts).toBe(1);
  });

  it('résout le téléphone du destinataire depuis le compte utilisateur', async () => {
    const created = await createNotificationOnServer(db, 'Webmaster Test', {
      title: 'SMS au propriétaire',
      message: 'Pensez à renouveler votre abonnement.',
      channel: 'sms',
      target: 'salon',
      userId: OWNER_ID,
    });
    expect(created.ok).toBe(true);

    const logs = await listNotificationLogsForAdmin(db, { channel: 'sms', limit: 10 });
    if (!logs.ok) throw new Error('logs indisponibles');
    const row = logs.logs.find((l) => l.subject === 'SMS au propriétaire');
    expect(row?.recipient).toBe('+2250708091011');
    expect(row?.status).toBe('SENT');
  });

  it('un message client part au Webmaster (in-app) et déclenche un SMS d’alerte', async () => {
    const sent = await createUserMessageOnServer(
      db,
      { id: OWNER_ID, fullName: 'Propriétaire SMS' },
      { subject: 'Question facturation', message: 'Quand dois-je renouveler ?', establishmentId: 'est_sms' }
    );
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.notification.target).toBe('superadmin');
    expect(sent.notification.senderUserId).toBe(OWNER_ID);

    const logs = await listNotificationLogsForAdmin(db, { channel: 'sms', limit: 10 });
    if (!logs.ok) throw new Error('logs indisponibles');
    const alert = logs.logs.find((l) => l.subject === 'Question facturation' && l.recipient === WEBMASTER_PHONE);
    expect(alert?.status).toBe('SENT');
  });

  it('un SMS entrant est rattaché au compte et déposé dans la boîte Webmaster', async () => {
    const result = await handleInboundSms(db, {
      from: '2250708091011',
      to: '+2250102030405',
      body: 'Bonjour, je veux renouveler.',
      providerMessageId: 'AT-IN-001',
      provider: 'africastalking',
    });
    expect(result.matchedUserId).toBe(OWNER_ID);

    const inbound = await db.query<{ matched_user_id: string }>(
      `SELECT matched_user_id FROM hairycut_app.sms_inbound_messages ORDER BY created_at DESC LIMIT 1`
    );
    expect(inbound.rows[0]?.matched_user_id).toBe(OWNER_ID);

    const payloadRes = await db.query<{ payload: HairyCutDatabase }>(
      `SELECT payload FROM hairycut_app.app_state WHERE id = 1`
    );
    const notifs = payloadRes.rows[0]?.payload.notifications ?? [];
    expect(notifs.some((n) => n.title === 'SMS entrant' && n.senderUserId === OWNER_ID)).toBe(true);
  });

  it('un accusé de livraison met à jour le journal ; aucun échec à réessayer', async () => {
    const logs = await listNotificationLogsForAdmin(db, { channel: 'sms', limit: 5 });
    if (!logs.ok) throw new Error('logs indisponibles');
    const providerId = logs.logs[0]?.providerResponse.replace(/^[^:]*:/, '') ?? '';
    expect(providerId.length).toBeGreaterThan(0);

    const delivery = await handleSmsDelivery(db, {
      providerMessageId: providerId,
      status: 'delivered',
      provider: 'console',
    });
    expect(delivery.updated).toBeGreaterThanOrEqual(1);

    const retry = await retryFailedSmsNotifications(db, 5);
    expect(retry.ok).toBe(true);
    if (retry.ok) expect(retry.retried).toBe(0);
  });
});
