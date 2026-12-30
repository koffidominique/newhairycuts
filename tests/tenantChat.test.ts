import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db.ts';
import { createPgliteDatabase } from '../server/db.ts';
import { runMigrations } from '../server/migrations.ts';
import {
  createChatConversation,
  fetchChatConversation,
  listAllChatConversationsForAdmin,
  listMyChatConversations,
  postChatMessage,
  setChatConversationStatus,
  unreadChatTotal,
  WEBMASTER_CHAT_ID,
  type ChatActorIdentity,
} from '../server/chat.ts';
import type { HairyCutDatabase } from '../src/types/domain.ts';

const EST_ID = 'est_chat_test';
const ORG_ID = 'org_chat_test';
const OWNER_ID = 'user_owner_chat';
const CUSTOMER_ID = 'user_customer_chat';
const STRANGER_ID = 'user_stranger_chat';

const webmaster: ChatActorIdentity = { userId: WEBMASTER_CHAT_ID, name: 'Webmaster HairyCut' };
const owner: ChatActorIdentity = { userId: OWNER_ID, name: 'Propriétaire Chat' };
const customer: ChatActorIdentity = { userId: CUSTOMER_ID, name: 'Cliente Chat' };
const stranger: ChatActorIdentity = { userId: STRANGER_ID, name: 'Inconnu Chat' };

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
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

describe('Chat interne (RoaDV2 §19)', () => {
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
      VALUES ('${ORG_ID}', 'Salon Chat Test', '${OWNER_ID}', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.establishments (id, organization_id, name, slug, commune, status, created_at)
      VALUES ('${EST_ID}', '${ORG_ID}', 'Salon Chat Test', 'salon-chat-test', 'Treichville', 'active', NOW())
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.users (id, full_name, email, password_hash, global_role, status)
      VALUES
        ('${OWNER_ID}', 'Propriétaire Chat', 'owner@chat.test', '${sha256('chat-password')}', 'customer', 'active'),
        ('${CUSTOMER_ID}', 'Cliente Chat', 'cliente@chat.test', '${sha256('chat-password')}', 'customer', 'active'),
        ('${STRANGER_ID}', 'Inconnu Chat', 'inconnu@chat.test', '${sha256('chat-password')}', 'customer', 'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.user_tenant_memberships (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
      VALUES ('mem_owner_chat', '${OWNER_ID}', '${EST_ID}', '${ORG_ID}', 'owner', '{}', TRUE)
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

  it('ouvre un fil support client→Webmaster, notifie et marque les non-lus', async () => {
    const created = await createChatConversation(db, customer, {
      kind: 'support',
      subject: 'Question sur un abonnement',
      initialMessage: 'Bonjour, je voudrais changer de formule.',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const convId = created.conversation.id;
    expect(created.conversation.kind).toBe('support');
    expect(created.conversation.participants.some((p) => p.userId === WEBMASTER_CHAT_ID)).toBe(true);
    expect(created.conversation.lastMessage?.body).toContain('changer de formule');

    // Le Webmaster voit le fil dans sa file complète avec un non-lu.
    const adminList = await listAllChatConversationsForAdmin(db);
    expect(adminList.ok).toBe(true);
    if (!adminList.ok) return;
    const found = adminList.conversations.find((c) => c.id === convId);
    expect(found).toBeTruthy();
    expect(found?.unreadCount).toBeGreaterThanOrEqual(1);

    // Notification in-app adressée au Superadmin créée pour le message initial.
    const notifRes = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM hairycut_app.notification_logs WHERE channel = 'in_app' AND body LIKE '%changer de formule%'`
    );
    expect(Number(notifRes.rows[0]?.count ?? 0)).toBeGreaterThanOrEqual(1);

    // Lecture par le Webmaster → historique complet + non-lus soldés pour lui.
    const fetched = await fetchChatConversation(db, webmaster, convId);
    expect(fetched.ok).toBe(true);
    if (!fetched.ok) return;
    expect(fetched.messages).toHaveLength(1);
    expect(fetched.messages[0].mine).toBe(false);
    const unread = await unreadChatTotal(db, webmaster);
    expect(unread.ok && unread.total).toBe(0);

    // Réponse Webmaster visible côté cliente.
    const reply = await postChatMessage(db, webmaster, convId, 'Avec plaisir, je vous explique les formules.');
    expect(reply.ok).toBe(true);
    const clienteUnread = await unreadChatTotal(db, customer);
    expect(clienteUnread.ok && clienteUnread.total).toBe(1);
    const clienteView = await fetchChatConversation(db, customer, convId);
    expect(clienteView.ok).toBe(true);
    if (!clienteView.ok) return;
    expect(clienteView.messages).toHaveLength(2);
    expect(clienteView.messages[1].senderRole).toBe('webmaster');
    expect(clienteView.messages[1].mine).toBe(false);
  });

  it('isole les tiers : un non-participant ne peut ni lire ni écrire', async () => {
    const created = await createChatConversation(db, owner, {
      kind: 'support',
      establishmentId: EST_ID,
      subject: 'Facturation',
      initialMessage: 'Je ne retrouve pas ma facture.',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const convId = created.conversation.id;

    const strangerFetch = await fetchChatConversation(db, stranger, convId);
    expect(strangerFetch.ok).toBe(false);
    if (!strangerFetch.ok) expect(strangerFetch.code).toBe('NOT_FOUND');

    const strangerPost = await postChatMessage(db, stranger, convId, 'Intrusion');
    expect(strangerPost.ok).toBe(false);
    if (!strangerPost.ok) expect(strangerPost.code).toBe('NOT_FOUND');

    const strangerList = await listMyChatConversations(db, stranger);
    expect(strangerList.ok).toBe(true);
    if (strangerList.ok) {
      expect(strangerList.conversations.some((c) => c.id === convId)).toBe(false);
    }
  });

  it('crée un fil direct client↔salon avec le propriétaire ajouté automatiquement', async () => {
    const created = await createChatConversation(db, customer, {
      kind: 'direct',
      establishmentId: EST_ID,
      subject: 'Prendre rendez-vous',
      initialMessage: 'Bonjour, vous avez une place samedi ?',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const convId = created.conversation.id;
    expect(created.conversation.participants.some((p) => p.userId === OWNER_ID)).toBe(true);
    expect(created.conversation.participants.some((p) => p.userId === CUSTOMER_ID)).toBe(true);

    const ownerReply = await postChatMessage(db, owner, convId, 'Oui, 10h ou 14h ?');
    expect(ownerReply.ok).toBe(true);

    const clienteView = await fetchChatConversation(db, customer, convId);
    expect(clienteView.ok).toBe(true);
    if (!clienteView.ok) return;
    expect(clienteView.messages).toHaveLength(2);
    expect(clienteView.messages[1].senderUserId).toBe(OWNER_ID);
    expect(clienteView.messages[1].senderRole).toBe('owner');
  });

  it('bloque les messages sur une conversation fermée puis autorise après réouverture', async () => {
    const created = await createChatConversation(db, customer, {
      kind: 'support',
      subject: 'Suivi',
      initialMessage: 'Premier message',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const convId = created.conversation.id;

    const closed = await setChatConversationStatus(db, webmaster, convId, 'CLOSED');
    expect(closed.ok).toBe(true);

    const blocked = await postChatMessage(db, customer, convId, 'Toujours là ?');
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('INVALID_TRANSITION');

    const reopened = await setChatConversationStatus(db, webmaster, convId, 'OPEN');
    expect(reopened.ok).toBe(true);
    const allowed = await postChatMessage(db, customer, convId, 'Merci, je continue ici.');
    expect(allowed.ok).toBe(true);
  });

  it('long-polling : une attente longue retourne dès l’arrivée d’un message', async () => {
    const created = await createChatConversation(db, customer, {
      kind: 'support',
      subject: 'Temps réel',
      initialMessage: 'Base',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const convId = created.conversation.id;

    const base = await fetchChatConversation(db, webmaster, convId);
    expect(base.ok).toBe(true);
    if (!base.ok) return;
    const last = base.messages[base.messages.length - 1];
    expect(last).toBeTruthy();

    const started = Date.now();
    const poster = new Promise<void>((resolve) => {
      setTimeout(() => {
        void postChatMessage(db, owner_or_webmaster(), convId, 'Message temps réel').then(() => resolve());
      }, 350);
    });

    function owner_or_webmaster(): ChatActorIdentity {
      return webmaster;
    }

    const waited = await fetchChatConversation(db, customer, convId, {
      afterTs: last.createdAt,
      afterId: last.id,
      waitMs: 8000,
    });
    await poster;
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(6000);
    expect(waited.ok).toBe(true);
    if (!waited.ok) return;
    expect(waited.messages.some((m) => m.body === 'Message temps réel')).toBe(true);
  });
});
