import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../server/db.ts';
import { createPgliteDatabase } from '../server/db.ts';
import { runMigrations } from '../server/migrations.ts';
import {
  createBlogPost,
  createNotificationOnServer,
  deleteBlogPost,
  getPublicCmsContent,
  listEstablishmentNotifications,
  listPublicBlogPosts,
  saveCmsContent,
  updateBlogPost,
} from '../server/cmsBlog.ts';
import type { HairyCutDatabase } from '../src/types/domain.ts';

const EST_ID = 'est_cms_test';
const ORG_ID = 'org_cms_test';
const OWNER_ID = 'user_owner_cms';

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function seedPayload(): HairyCutDatabase {
  const nowIso = new Date().toISOString();
  return {
    organizations: [
      {
        id: ORG_ID,
        name: 'Salon CMS Test',
        ownerUserId: OWNER_ID,
        subscriptionPlanId: 'trial',
        subscriptionStatus: 'trial',
        subscriptionRenewsAt: nowIso,
        gracePeriodDays: 5,
        status: 'active',
        createdAt: nowIso,
      },
    ],
    establishments: [
      {
        id: EST_ID,
        organizationId: ORG_ID,
        name: 'Salon CMS Test',
        slug: 'salon-cms-test',
        description: '',
        phone: '',
        email: '',
        address: '',
        commune: 'Treichville',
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
      heroEyebrow: 'Test',
      heroTitle: 'Titre initial du snapshot',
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
      articles: [
        {
          id: 'art_seed',
          title: 'Article seed publié',
          summary: 'Résumé seed',
          tag: 'Conseils',
          publishedAt: nowIso,
          published: true,
        },
      ],
      updatedAt: nowIso,
    },
  } as unknown as HairyCutDatabase;
}

describe('CMS / blog / notifications via API serveur (RoaDV2 §18-19)', () => {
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
    await db.exec(`
      INSERT INTO hairycut_app.organizations (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
      VALUES ('${ORG_ID}', 'Salon CMS Test', '${OWNER_ID}', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.establishments (id, organization_id, name, slug, commune, status, created_at)
      VALUES ('${EST_ID}', '${ORG_ID}', 'Salon CMS Test', 'salon-cms-test', 'Treichville', 'active', NOW())
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.users (id, full_name, email, password_hash, global_role, status)
      VALUES ('${OWNER_ID}', 'Propriétaire CMS', 'owner@cms.test', '${sha256('cms-password')}', 'customer', 'active')
      ON CONFLICT (id) DO NOTHING;
      INSERT INTO hairycut_app.user_tenant_memberships (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
      VALUES ('mem_owner_cms', '${OWNER_ID}', '${EST_ID}', '${ORG_ID}', 'owner', '{}', TRUE)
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

  it('publie le contenu CMS (relationnel + snapshot) et le relit en public', async () => {
    const saved = await saveCmsContent(db, 'Webmaster Test', {
      heroTitle: 'Nouveau titre hero API',
      announcementEnabled: true,
      announcementText: 'Offre de lancement',
    });
    expect(saved.ok).toBe(true);
    if (saved.ok) {
      expect(saved.cms.heroTitle).toBe('Nouveau titre hero API');
      expect(saved.cms.announcementText).toBe('Offre de lancement');
    }

    const publicCms = await getPublicCmsContent(db);
    expect(publicCms.ok).toBe(true);
    if (publicCms.ok) {
      expect(publicCms.cms.heroTitle).toBe('Nouveau titre hero API');
    }

    const revisions = await db.query<{ version: number }>(
      `SELECT version FROM hairycut_app.cms_revisions ORDER BY version DESC LIMIT 1`
    );
    expect(revisions.rows[0]?.version).toBe(1);
  });

  it('crée un article publié, le met à jour, le supprime ; les brouillons restent privés', async () => {
    const draft = await createBlogPost(db, 'Webmaster Test', {
      title: 'Article brouillon API',
      summary: 'À publier plus tard',
      publish: false,
    });
    expect(draft.ok).toBe(true);
    let draftId = '';
    if (draft.ok) {
      draftId = draft.post.id;
      expect(draft.post.status).toBe('DRAFT');
    }

    const published = await createBlogPost(db, 'Webmaster Test', {
      title: 'Article publié API',
      summary: 'Visible sur le site',
      body: 'Corps de l’article publié.',
      tag: 'Actualités',
      publish: true,
    });
    expect(published.ok).toBe(true);
    if (published.ok) {
      expect(published.post.status).toBe('PUBLISHED');
      expect(published.post.slug).toBe('article-publie-api');
      expect(published.post.category).toBe('Actualités');
    }

    const publicList = await listPublicBlogPosts(db);
    expect(publicList.ok).toBe(true);
    if (publicList.ok) {
      expect(publicList.posts.some((p) => p.title === 'Article publié API')).toBe(true);
      expect(publicList.posts.some((p) => p.title === 'Article brouillon API')).toBe(false);
    }
    if (!draftId) throw new Error('draftId manquant');

    const updated = await updateBlogPost(db, 'Webmaster Test', draftId, { publish: true });
    expect(updated.ok).toBe(true);
    if (updated.ok) expect(updated.post.status).toBe('PUBLISHED');

    const afterPublish = await listPublicBlogPosts(db);
    if (afterPublish.ok) {
      expect(afterPublish.posts.some((p) => p.title === 'Article brouillon API')).toBe(true);
    }

    const removed = await deleteBlogPost(db, 'Webmaster Test', draftId);
    expect(removed.ok).toBe(true);

    const afterDelete = await listPublicBlogPosts(db);
    if (afterDelete.ok) {
      expect(afterDelete.posts.some((p) => p.title === 'Article brouillon API')).toBe(false);
    }
  });

  it('crée une notification salon, la liste et la marque comme lue (réel)', async () => {
    const created = await createNotificationOnServer(db, 'Webmaster Test', {
      title: 'Bienvenue sur HairyCut',
      message: 'Votre salon est bien configuré.',
      channel: 'in_app',
      target: 'salon',
      establishmentId: EST_ID,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const notifId = created.notification.id;

    const logs = await db.query<{ subject: string }>(
      `SELECT subject FROM hairycut_app.notification_logs WHERE idempotency_key = $1`,
      [`notif-${notifId}`]
    );
    expect(logs.rows[0]?.subject).toBe('Bienvenue sur HairyCut');

    const list = await listEstablishmentNotifications(db, EST_ID, OWNER_ID);
    expect(list.ok).toBe(true);
    if (list.ok) expect(list.notifications.some((n) => n.id === notifId)).toBe(true);

    const { markNotificationReadOnServer } = await import('../server/cmsBlog.ts');
    const read = await markNotificationReadOnServer(db, EST_ID, notifId, OWNER_ID);
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.notification.status).toBe('read');
  });
});
