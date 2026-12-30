/**
 * API CMS / blog / notifications (RoaDV2 §18, §19) — lecture publique du
 * contenu éditorial et administration réservée au Superadmin.
 *
 * Sources de vérité pendant la migration progressive :
 * - le contenu CMS complet (SiteCmsContent) est persisté dans
 *   `cms_sections` (section_key = 'site_content', JSONB) avec révisions
 *   dans `cms_revisions`, et miré dans `platformSettings.cms` du snapshot
 *   pour les écrans hérités ;
 * - les articles vivent dans `blog_posts` (statuts éditoriaux) et sont
 *   mirés dans `cms.articles` du snapshot ; à défaut de lignes
 *   relationnelles publiées, la lecture publique retombe sur les articles
 *   publiés du snapshot (données seed historiques) ;
 * - les notifications in-app restent dans le snapshot (écran salon), avec
 *   journal d'envoi réel dans `notification_logs`.
 */
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA } from './neonDb.ts';
import {
  appendLegacyAudit,
  fail,
  insertRelationalAudit,
  legacyArray,
  loadPayload,
  loadPayloadForUpdate,
  membershipFor,
  newId,
  savePayload,
  type TenantResourceResult,
} from './tenantResources.ts';
import { createDefaultCms } from '../src/data/seedData.ts';
import {
  normalizePhone,
  phoneKey,
  sendSms,
  type ParsedInboundSms,
  type ParsedSmsDelivery,
} from './sms.ts';
import type { CmsArticle, HairyCutDatabase, SiteCmsContent } from '../src/types/domain.ts';

type SnapshotNotification = HairyCutDatabase['notifications'][number];

function withAdminTx<T>(db: Database, fn: (client: DbClient) => Promise<T>): Promise<T> {
  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    return fn(client);
  });
}

function effectiveCmsFromSnapshot(payload: HairyCutDatabase | null): SiteCmsContent {
  const defaults = createDefaultCms();
  const snapshotCms = payload?.cms as Partial<SiteCmsContent> | undefined;
  if (!snapshotCms) return defaults;
  return { ...defaults, ...snapshotCms };
}

async function readRelationalCms(client: DbClient): Promise<SiteCmsContent | null> {
  const res = await client.query<{ content: SiteCmsContent }>(
    `SELECT content FROM ${NEON_SCHEMA}.cms_sections
     WHERE section_key = 'site_content' AND editorial_status = 'PUBLISHED' LIMIT 1`
  );
  return res.rows[0]?.content ?? null;
}

export async function getPublicCmsContent(
  db: Database
): Promise<TenantResourceResult<{ cms: SiteCmsContent }>> {
  const relational = await withAdminTx(db, (client) => readRelationalCms(client)).catch(() => null);
  if (relational) return { ok: true, cms: relational };
  const payload = await loadPayload(db).catch(() => null);
  return { ok: true, cms: effectiveCmsFromSnapshot(payload) };
}

export async function saveCmsContent(
  db: Database,
  actorName: string,
  content: Record<string, unknown>
): Promise<TenantResourceResult<{ cms: SiteCmsContent }>> {
  return withAdminTx(db, async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

    const relational = await readRelationalCms(client);
    const current = relational ?? effectiveCmsFromSnapshot(payload);
    const merged: SiteCmsContent = {
      ...current,
      ...(content as Partial<SiteCmsContent>),
      updatedAt: new Date().toISOString(),
    };

    const existing = await client.query<{ id: string; version: number }>(
      `SELECT id, version FROM ${NEON_SCHEMA}.cms_sections WHERE section_key = 'site_content' LIMIT 1`
    );
    const version = (existing.rows[0]?.version ?? 0) + 1;
    const sectionId = existing.rows[0]?.id ?? newId('cmssec');
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.cms_sections
         (id, section_key, title, content, editorial_status, version, updated_by, published_at, updated_at)
       VALUES ($1,'site_content','Contenu du site public',$2::jsonb,'PUBLISHED',$3,$4,NOW(),NOW())
       ON CONFLICT (section_key) DO UPDATE SET
         content = EXCLUDED.content, editorial_status = 'PUBLISHED', version = EXCLUDED.version,
         updated_by = EXCLUDED.updated_by, published_at = NOW(), updated_at = NOW()`,
      [sectionId, JSON.stringify(merged), version, actorName]
    );
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.cms_revisions (id, section_id, entity_type, entity_id, version, snapshot, author, created_at)
       VALUES ($1,$2,'cms_content','site_content',$3,$4::jsonb,$5,NOW())
       ON CONFLICT (id) DO NOTHING`,
      [newId('cmsrev'), sectionId, version, JSON.stringify(merged), actorName]
    );

    payload.cms = merged;
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName,
      actorRole: 'super_admin',
      action: 'CMS_UPDATED',
      entityType: 'cms',
      entityId: 'site_content',
      details: `Contenu CMS publié (version ${version}) par ${actorName} via API serveur.`,
      createdAt: merged.updatedAt,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName,
      actorRole: 'super_admin',
      action: 'CMS_UPDATED',
      entityType: 'cms',
      entityId: 'site_content',
      details: `Contenu CMS publié (version ${version}).`,
      establishmentId: '',
    });
    return { ok: true, cms: merged };
  });
}

// ---------------------------------------------------------------------------
// Blog
// ---------------------------------------------------------------------------

export interface BlogPostDto {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  coverImageUrl: string;
  category: string;
  authorName: string;
  status: 'DRAFT' | 'PUBLISHED';
  publishedAt: string | null;
}

export interface CreateBlogPostInput {
  title: string;
  summary?: string;
  body?: string;
  tag?: string;
  coverImageUrl?: string;
  authorName?: string;
  publish?: boolean;
}

export interface UpdateBlogPostInput {
  title?: string;
  summary?: string;
  body?: string;
  tag?: string;
  coverImageUrl?: string;
  authorName?: string;
  publish?: boolean;
}

function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'article';
}

function articleToDto(a: CmsArticle): BlogPostDto {
  return {
    id: a.id,
    slug: slugify(a.title),
    title: a.title,
    summary: a.summary,
    body: a.body ?? '',
    coverImageUrl: a.imageUrl ?? '',
    category: a.tag,
    authorName: a.authorName ?? 'Rédaction HairyCut',
    status: a.published ? 'PUBLISHED' : 'DRAFT',
    publishedAt: a.publishedAt,
  };
}

interface BlogPostRow {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  cover_image_url: string | null;
  author_name: string;
  editorial_status: string;
  published_at: Date | string | null;
}

const BLOG_POST_COLUMNS = `
  id, slug, title, summary, body, cover_image_url, author_name, editorial_status, published_at`;

function blogRowToDto(row: BlogPostRow, category: string): BlogPostDto {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary,
    body: row.body,
    coverImageUrl: row.cover_image_url ?? '',
    category,
    authorName: row.author_name,
    status: row.editorial_status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
    publishedAt: row.published_at ? (row.published_at instanceof Date ? row.published_at.toISOString() : new Date(row.published_at).toISOString()) : null,
  };
}

async function categoryNameFor(client: DbClient, postId: string): Promise<string> {
  const res = await client.query<{ name: string }>(
    `SELECT c.name FROM ${NEON_SCHEMA}.blog_post_tags pt
     JOIN ${NEON_SCHEMA}.blog_tags c ON c.id = pt.tag_id
     WHERE pt.post_id = $1 LIMIT 1`,
    [postId]
  );
  return res.rows[0]?.name ?? '';
}

async function setBlogTag(client: DbClient, postId: string, tag: string): Promise<void> {
  await client.query(`DELETE FROM ${NEON_SCHEMA}.blog_post_tags WHERE post_id = $1`, [postId]);
  if (!tag) return;
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM ${NEON_SCHEMA}.blog_tags WHERE name = $1 LIMIT 1`,
    [tag]
  );
  const tagId = existing.rows[0]?.id ?? newId('blogtag');
  if (!existing.rows[0]) {
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.blog_tags (id, name, slug) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`,
      [tagId, tag, slugify(tag)]
    );
  }
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.blog_post_tags (post_id, tag_id) VALUES ($1,$2)
     ON CONFLICT (post_id, tag_id) DO NOTHING`,
    [postId, tagId]
  );
}

export async function listPublicBlogPosts(
  db: Database,
  limit = 20
): Promise<TenantResourceResult<{ posts: BlogPostDto[] }>> {
  const safeLimit = Math.max(1, Math.min(100, Math.round(limit) || 20));
  const relational = await withAdminTx(db, async (client) => {
    const res = await client.query<BlogPostRow>(
      `SELECT ${BLOG_POST_COLUMNS} FROM ${NEON_SCHEMA}.blog_posts
       WHERE editorial_status = 'PUBLISHED'
       ORDER BY COALESCE(published_at, created_at) DESC
       LIMIT $1`,
      [safeLimit]
    );
    const posts: BlogPostDto[] = [];
    for (const row of res.rows) {
      posts.push(blogRowToDto(row, await categoryNameFor(client, row.id)));
    }
    return posts;
  }).catch(() => [] as BlogPostDto[]);

  if (relational.length > 0) return { ok: true, posts: relational };

  const payload = await loadPayload(db).catch(() => null);
  const cms = effectiveCmsFromSnapshot(payload);
  const posts = cms.articles.filter((a) => a.published).slice(0, safeLimit).map(articleToDto);
  return { ok: true, posts };
}

function mirrorBlogToSnapshot(
  payload: HairyCutDatabase,
  post: { id: string; title: string; summary: string; body: string; tag: string; authorName: string; coverImageUrl: string; published: boolean; publishedAt: string }
): void {
  const current = effectiveCmsFromSnapshot(payload);
  const article: CmsArticle = {
    id: post.id,
    title: post.title,
    summary: post.summary,
    body: post.body,
    tag: post.tag,
    authorName: post.authorName,
    publishedAt: post.publishedAt,
    imageUrl: post.coverImageUrl || undefined,
    published: post.published,
  };
  const exists = current.articles.some((a) => a.id === post.id);
  const articles = exists
    ? current.articles.map((a) => (a.id === post.id ? article : a))
    : [article, ...current.articles];
  payload.cms = { ...current, articles, updatedAt: new Date().toISOString() };
}

export async function createBlogPost(
  db: Database,
  actorName: string,
  input: CreateBlogPostInput
): Promise<TenantResourceResult<{ post: BlogPostDto }>> {
  const title = input.title?.trim() ?? '';
  if (title.length < 3) return fail('INVALID_PAYLOAD', 'Titre d’article requis (min. 3 caractères).');

  return withAdminTx(db, async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

    let slug = slugify(title);
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const dup = await client.query<{ id: string }>(
        `SELECT id FROM ${NEON_SCHEMA}.blog_posts WHERE slug = $1 LIMIT 1`,
        [slug]
      );
      if (dup.rows.length === 0) break;
      slug = `${slugify(title)}-${attempt + 2}`;
    }

    const nowIso = new Date().toISOString();
    const postId = newId('post');
    const status = input.publish ? 'PUBLISHED' : 'DRAFT';
    const tag = input.tag?.trim() ?? '';
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.blog_posts
         (id, slug, title, summary, body, cover_image_url, author_name, editorial_status, published_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),NOW())`,
      [
        postId,
        slug,
        title,
        input.summary?.trim() ?? '',
        input.body?.trim() ?? '',
        input.coverImageUrl?.trim() || null,
        input.authorName?.trim() || 'Rédaction HairyCut',
        status,
        input.publish ? nowIso : null,
      ]
    );
    if (tag) {
      await setBlogTag(client, postId, tag);
    }

    mirrorBlogToSnapshot(payload, {
      id: postId,
      title,
      summary: input.summary?.trim() ?? '',
      body: input.body?.trim() ?? '',
      tag,
      authorName: input.authorName?.trim() || 'Rédaction HairyCut',
      coverImageUrl: input.coverImageUrl?.trim() ?? '',
      published: Boolean(input.publish),
      publishedAt: nowIso,
    });
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName,
      actorRole: 'super_admin',
      action: 'BLOG_POST_CREATED',
      entityType: 'blog_post',
      entityId: postId,
      details: `Article « ${title} » créé (${status === 'PUBLISHED' ? 'publié' : 'brouillon'}) via API serveur.`,
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName,
      actorRole: 'super_admin',
      action: 'BLOG_POST_CREATED',
      entityType: 'blog_post',
      entityId: postId,
      details: `Article « ${title} » créé (${status}).`,
      establishmentId: '',
    });

    return {
      ok: true,
      post: {
        id: postId,
        slug,
        title,
        summary: input.summary?.trim() ?? '',
        body: input.body?.trim() ?? '',
        coverImageUrl: input.coverImageUrl?.trim() ?? '',
        category: tag,
        authorName: input.authorName?.trim() || 'Rédaction HairyCut',
        status: status as BlogPostDto['status'],
        publishedAt: input.publish ? nowIso : null,
      },
    };
  });
}

export async function updateBlogPost(
  db: Database,
  actorName: string,
  postId: string,
  patch: UpdateBlogPostInput
): Promise<TenantResourceResult<{ post: BlogPostDto }>> {
  return withAdminTx(db, async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

    const existing = await client.query<BlogPostRow>(
      `SELECT ${BLOG_POST_COLUMNS} FROM ${NEON_SCHEMA}.blog_posts WHERE id = $1 LIMIT 1`,
      [postId]
    );
    const row = existing.rows[0];
    if (!row) return fail('NOT_FOUND', 'Article introuvable.');

    const title = patch.title?.trim() ? patch.title.trim() : row.title;
    const summary = patch.summary !== undefined ? patch.summary.trim() : row.summary;
    const body = patch.body !== undefined ? patch.body.trim() : row.body;
    const coverImageUrl = patch.coverImageUrl !== undefined ? patch.coverImageUrl.trim() : row.cover_image_url ?? '';
    const authorName = patch.authorName?.trim() ? patch.authorName.trim() : row.author_name;
    const publish = patch.publish;
    const status = publish === undefined ? row.editorial_status : publish ? 'PUBLISHED' : 'DRAFT';
    const nowIso = new Date().toISOString();
    const publishedAt = row.published_at ? (row.published_at instanceof Date ? row.published_at.toISOString() : new Date(row.published_at).toISOString()) : null;

    await client.query(
      `UPDATE ${NEON_SCHEMA}.blog_posts
       SET title = $2, summary = $3, body = $4, cover_image_url = $5, author_name = $6,
           editorial_status = $7, published_at = CASE WHEN $7 = 'PUBLISHED' THEN COALESCE(published_at, NOW()) ELSE published_at END,
           version = version + 1, updated_at = NOW()
       WHERE id = $1`,
      [postId, title, summary, body, coverImageUrl || null, authorName, status]
    );

    let tag = await categoryNameFor(client, postId);
    if (patch.tag !== undefined) {
      const nextTag = patch.tag.trim();
      await setBlogTag(client, postId, nextTag);
      tag = nextTag;
    }

    mirrorBlogToSnapshot(payload, {
      id: postId,
      title,
      summary,
      body,
      tag,
      authorName,
      coverImageUrl,
      published: status === 'PUBLISHED',
      publishedAt: publishedAt ?? nowIso,
    });
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName,
      actorRole: 'super_admin',
      action: 'BLOG_POST_UPDATED',
      entityType: 'blog_post',
      entityId: postId,
      details: `Article « ${title} » mis à jour (${status}).`,
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName,
      actorRole: 'super_admin',
      action: 'BLOG_POST_UPDATED',
      entityType: 'blog_post',
      entityId: postId,
      details: `Article « ${title} » mis à jour (${status}).`,
      establishmentId: '',
    });

    return {
      ok: true,
      post: {
        id: postId,
        slug: row.slug,
        title,
        summary,
        body,
        coverImageUrl,
        category: tag,
        authorName,
        status: status as BlogPostDto['status'],
        publishedAt: status === 'PUBLISHED' ? publishedAt ?? nowIso : publishedAt,
      },
    };
  });
}

export async function deleteBlogPost(
  db: Database,
  actorName: string,
  postId: string
): Promise<TenantResourceResult<{ postId: string }>> {
  return withAdminTx(db, async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

    const existing = await client.query<{ id: string; title: string }>(
      `SELECT id, title FROM ${NEON_SCHEMA}.blog_posts WHERE id = $1 LIMIT 1`,
      [postId]
    );
    const row = existing.rows[0];
    if (!row) return fail('NOT_FOUND', 'Article introuvable.');

    await client.query(`DELETE FROM ${NEON_SCHEMA}.blog_posts WHERE id = $1`, [postId]);
    const current = effectiveCmsFromSnapshot(payload);
    payload.cms = {
      ...current,
      articles: current.articles.filter((a) => a.id !== postId),
      updatedAt: new Date().toISOString(),
    };
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName,
      actorRole: 'super_admin',
      action: 'BLOG_POST_DELETED',
      entityType: 'blog_post',
      entityId: postId,
      details: `Article « ${row.title} » supprimé via API serveur.`,
      createdAt: new Date().toISOString(),
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName,
      actorRole: 'super_admin',
      action: 'BLOG_POST_DELETED',
      entityType: 'blog_post',
      entityId: postId,
      details: `Article « ${row.title} » supprimé.`,
      establishmentId: '',
    });
    return { ok: true, postId };
  });
}

// ---------------------------------------------------------------------------
// Notifications (journal réel + boîte de réception salon)
// ---------------------------------------------------------------------------

export interface CreateNotificationInput {
  title: string;
  message: string;
  channel?: SnapshotNotification['channel'];
  target?: SnapshotNotification['target'];
  establishmentId?: string;
  userId?: string;
  /** Numéro destinataire explicite (canal SMS) ; sinon résolu depuis userId/establishmentId. */
  phone?: string;
  senderUserId?: string;
  senderName?: string;
}

async function resolveRecipientPhone(
  db: Database,
  input: CreateNotificationInput
): Promise<string | null> {
  const direct = normalizePhone(input.phone);
  if (direct) return direct;
  try {
    if (input.userId) {
      const res = await db.query<{ phone: string }>(
        `SELECT phone FROM ${NEON_SCHEMA}.users WHERE id = $1 LIMIT 1`,
        [input.userId]
      );
      const fromUser = normalizePhone(res.rows[0]?.phone);
      if (fromUser) return fromUser;
    }
    if (input.establishmentId) {
      const res = await db.query<{ phone: string }>(
        `SELECT u.phone FROM ${NEON_SCHEMA}.establishments e
         JOIN ${NEON_SCHEMA}.organizations o ON o.id = e.organization_id
         JOIN ${NEON_SCHEMA}.users u ON u.id = o.owner_user_id
         WHERE e.id = $1 LIMIT 1`,
        [input.establishmentId]
      );
      return normalizePhone(res.rows[0]?.phone);
    }
  } catch {
    return null;
  }
  return null;
}

async function updateNotificationLog(
  db: Database,
  logId: string,
  patch: { status: string; attempts: number; providerResponse?: string; sentAt?: string | null }
): Promise<void> {
  await withAdminTx(db, async (client) => {
    await client.query(
      `UPDATE ${NEON_SCHEMA}.notification_logs
       SET status = $2, attempts = $3,
           provider_response = COALESCE($4, provider_response),
           sent_at = CASE WHEN $2 = 'SENT' THEN COALESCE($5::timestamptz, NOW()) ELSE sent_at END
       WHERE id = $1`,
      [logId, patch.status, patch.attempts, patch.providerResponse ?? null, patch.sentAt ?? null]
    );
  });
}

export async function createNotificationOnServer(
  db: Database,
  actorName: string,
  input: CreateNotificationInput
): Promise<TenantResourceResult<{ notification: SnapshotNotification }>> {
  const title = input.title?.trim() ?? '';
  const message = input.message?.trim() ?? '';
  if (title.length < 2 || message.length < 2) {
    return fail('INVALID_PAYLOAD', 'Titre et message de notification requis.');
  }
  const channel = input.channel ?? 'in_app';
  const target = input.target ?? 'salon';

  // Résolution du téléphone destinataire pour le canal SMS (hors transaction).
  const recipientPhone = channel === 'sms' ? await resolveRecipientPhone(db, input) : null;

  const created: TenantResourceResult<{ notification: SnapshotNotification; logId: string }> =
    await withAdminTx(db, async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

    const nowIso = new Date().toISOString();
    const notification: SnapshotNotification = {
      id: newId('ntf'),
      title,
      message,
      channel,
      status: 'unread',
      target,
      establishmentId: input.establishmentId || undefined,
      userId: input.userId || undefined,
      senderUserId: input.senderUserId || undefined,
      senderName: input.senderName || undefined,
      createdAt: nowIso,
    };
    const notifications = legacyArray<SnapshotNotification>(payload, 'notifications');
    payload.notifications = [notification, ...notifications];

    const logId = newId('ntflog');
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.notification_logs
         (id, idempotency_key, user_id, establishment_id, notification_type, channel, recipient, subject, body, status, attempts, provider_response, created_at, sent_at)
       VALUES ($1,$2,$3,$4,'manual',$5,$6,$7,$8,$9,$10,'',NOW(),$11)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        logId,
        `notif-${notification.id}`,
        input.userId ?? null,
        input.establishmentId ?? null,
        channel,
        channel === 'sms' ? recipientPhone ?? '' : input.userId ?? '',
        title,
        message,
        channel === 'in_app' ? 'SENT' : 'QUEUED',
        channel === 'in_app' ? 1 : 0,
        channel === 'in_app' ? nowIso : null,
      ]
    );

    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName,
      actorRole: 'super_admin',
      action: 'NOTIFICATION_CREATED',
      entityType: 'notification',
      entityId: notification.id,
      details: `Notification « ${title} » créée (${channel}, cible ${target}).`,
      establishmentId: input.establishmentId ?? '',
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName,
      actorRole: 'super_admin',
      action: 'NOTIFICATION_CREATED',
      entityType: 'notification',
      entityId: notification.id,
      details: `Notification « ${title} » (${channel}).`,
      establishmentId: input.establishmentId ?? '',
    });
    return { ok: true as const, notification: structuredClone(notification), logId };
  });

  if (!created.ok) return created;

  // Envoi SMS réel après commit : la ligne de journal est mise à jour avec
  // le statut du prestataire (SENT/FAILED) ou SKIPPED_NO_PROVIDER.
  if (channel === 'sms') {
    if (!recipientPhone) {
      await updateNotificationLog(db, created.logId, {
        status: 'SKIPPED_NO_PROVIDER',
        attempts: 0,
        providerResponse: 'Aucun numéro joignable pour ce destinataire.',
      }).catch(() => undefined);
    } else {
      const result = await sendSms({ to: recipientPhone, message: `${title} — ${message}`.slice(0, 320) });
      await updateNotificationLog(db, created.logId, {
        status: result.ok ? 'SENT' : 'FAILED',
        attempts: 1,
        providerResponse: result.ok
          ? `${result.provider}:${result.providerMessageId ?? ''}`
          : `${result.provider}: Échec — ${(result.error ?? '').slice(0, 300)}`,
        sentAt: result.ok ? new Date().toISOString() : null,
      }).catch(() => undefined);
    }
  }

  return { ok: true, notification: created.notification };
}

function salonNotificationsInScope(payload: HairyCutDatabase, establishmentId: string): SnapshotNotification[] {
  return (payload.notifications ?? [])
    .filter((n) => n.target === 'salon' && (!n.establishmentId || n.establishmentId === establishmentId))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listEstablishmentNotifications(
  db: Database,
  establishmentId: string,
  userId: string
): Promise<TenantResourceResult<{ establishmentId: string; notifications: SnapshotNotification[] }>> {
  const membership = await membershipFor(db, userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  const payload = await loadPayload(db);
  const notifications = payload ? salonNotificationsInScope(payload, establishmentId).slice(0, 50).map((n) => structuredClone(n)) : [];
  return { ok: true, establishmentId, notifications };
}

export async function markNotificationReadOnServer(
  db: Database,
  establishmentId: string,
  notificationId: string,
  userId: string
): Promise<TenantResourceResult<{ notification: SnapshotNotification }>> {
  return db.withTenantContext([establishmentId], async (client) => {
    const membership = await membershipFor(db, userId, establishmentId);
    if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const notifications = legacyArray<SnapshotNotification>(payload, 'notifications');
    const target = notifications.find(
      (n) => n.id === notificationId && n.target === 'salon' && (!n.establishmentId || n.establishmentId === establishmentId)
    );
    if (!target) return fail('NOT_FOUND', 'Notification introuvable.');
    target.status = 'read';
    payload.notifications = notifications;
    await savePayload(client, payload);
    return { ok: true, notification: structuredClone(target) };
  });
}

export async function markAllNotificationsReadOnServer(
  db: Database,
  establishmentId: string,
  userId: string
): Promise<TenantResourceResult<{ establishmentId: string; updatedCount: number }>> {
  return db.withTenantContext([establishmentId], async (client) => {
    const membership = await membershipFor(db, userId, establishmentId);
    if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const notifications = legacyArray<SnapshotNotification>(payload, 'notifications');
    let updatedCount = 0;
    for (const n of notifications) {
      if (n.target === 'salon' && (!n.establishmentId || n.establishmentId === establishmentId) && n.status === 'unread') {
        n.status = 'read';
        updatedCount += 1;
      }
    }
    payload.notifications = notifications;
    await savePayload(client, payload);
    return { ok: true, establishmentId, updatedCount };
  });
}

// ---------------------------------------------------------------------------
// Messagerie interne client ↔ Webmaster + journal SMS (RoaDV2 §19)
// Un utilisateur connecté écrit au Webmaster ; le message arrive dans la
// boîte Superadmin (in-app) et déclenche un SMS au téléphone du Webmaster.
// En réponse, le Webmaster notifie le salon (in-app) et/ou envoie un SMS au
// numéro du compte (résolu depuis `users`).
// ---------------------------------------------------------------------------

export interface NotificationLogDto {
  id: string;
  channel: string;
  recipient: string;
  subject: string;
  body: string;
  status: string;
  attempts: number;
  providerResponse: string;
  userId: string | null;
  establishmentId: string | null;
  createdAt: string | null;
  sentAt: string | null;
}

interface NotificationLogRow {
  id: string;
  channel: string;
  recipient: string;
  subject: string;
  body: string;
  status: string;
  attempts: number;
  provider_response: string;
  user_id: string | null;
  establishment_id: string | null;
  created_at: Date | string | null;
  sent_at: Date | string | null;
}

function toLogDto(row: NotificationLogRow): NotificationLogDto {
  const toIso = (v: Date | string | null): string | null =>
    v ? (v instanceof Date ? v.toISOString() : new Date(v).toISOString()) : null;
  return {
    id: row.id,
    channel: row.channel,
    recipient: row.recipient,
    subject: row.subject,
    body: row.body,
    status: row.status,
    attempts: Number(row.attempts ?? 0),
    providerResponse: row.provider_response ?? '',
    userId: row.user_id ?? null,
    establishmentId: row.establishment_id ?? null,
    createdAt: toIso(row.created_at),
    sentAt: toIso(row.sent_at),
  };
}

const NOTIFICATION_LOG_COLUMNS = `
  id, channel, recipient, subject, body, status, attempts, provider_response,
  user_id, establishment_id, created_at, sent_at`;

export async function listNotificationLogsForAdmin(
  db: Database,
  filters: { channel?: string; status?: string; limit?: number } = {}
): Promise<TenantResourceResult<{ logs: NotificationLogDto[] }>> {
  const limit = Math.max(1, Math.min(200, Math.round(filters.limit ?? 50) || 50));
  return withAdminTx(db, async (client) => {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.channel) {
      params.push(filters.channel);
      conditions.push(`channel = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`status = $${params.length}`);
    }
    params.push(limit);
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await client.query<NotificationLogRow>(
      `SELECT ${NOTIFICATION_LOG_COLUMNS} FROM ${NEON_SCHEMA}.notification_logs
       ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return { ok: true as const, logs: res.rows.map(toLogDto) };
  });
}

export interface UserMessageInput {
  subject?: string;
  message: string;
  establishmentId?: string;
}

export interface UserMessageSender {
  id: string;
  fullName: string;
}

export async function createUserMessageOnServer(
  db: Database,
  sender: UserMessageSender,
  input: UserMessageInput
): Promise<TenantResourceResult<{ notification: SnapshotNotification }>> {
  const message = input.message?.trim() ?? '';
  if (message.length < 3) {
    return fail('INVALID_PAYLOAD', 'Votre message est trop court (min. 3 caractères).');
  }
  const title = input.subject?.trim() ? input.subject.trim().slice(0, 120) : 'Message au Webmaster';

  const created: TenantResourceResult<{ notification: SnapshotNotification }> = await withAdminTx(db, async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

    const nowIso = new Date().toISOString();
    const notification: SnapshotNotification = {
      id: newId('ntf'),
      title,
      message,
      channel: 'in_app',
      status: 'unread',
      target: 'superadmin',
      establishmentId: input.establishmentId || undefined,
      senderUserId: sender.id,
      senderName: sender.fullName,
      createdAt: nowIso,
    };
    const notifications = legacyArray<SnapshotNotification>(payload, 'notifications');
    payload.notifications = [notification, ...notifications];

    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.notification_logs
         (id, idempotency_key, user_id, establishment_id, notification_type, channel, recipient, subject, body, status, attempts, provider_response, created_at, sent_at)
       VALUES ($1,$2,$3,$4,'user_message','in_app',$5,$6,$7,'SENT',1,'in_app:inbox',NOW(),$8)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        newId('ntflog'),
        `usermsg-${notification.id}`,
        sender.id,
        input.establishmentId ?? null,
        sender.id,
        title,
        message,
        nowIso,
      ]
    );

    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: sender.fullName,
      actorRole: 'user',
      action: 'USER_MESSAGE_CREATED',
      entityType: 'notification',
      entityId: notification.id,
      details: `Message entrant de ${sender.fullName} : « ${title} ».`,
      establishmentId: input.establishmentId ?? '',
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: sender.fullName,
      actorRole: 'user',
      action: 'USER_MESSAGE_CREATED',
      entityType: 'notification',
      entityId: notification.id,
      details: `Message entrant : « ${title} ».`,
      establishmentId: input.establishmentId ?? '',
    });
    return { ok: true as const, notification: structuredClone(notification) };
  });

  if (!created.ok) return created;

  // SMS d'alerte au Webmaster (numéro dédié ou téléphone de support).
  const payload = await loadPayload(db).catch(() => null);
  const webmasterPhone =
    normalizePhone(process.env.WEBMASTER_SMS_PHONE) ??
    normalizePhone(payload?.platformSettings?.supportPhone);
  const logId = newId('ntflog');
  if (webmasterPhone) {
    const result = await sendSms({
      to: webmasterPhone,
      message: `HairyCut — nouveau message de ${sender.fullName} : ${title}. ${message}`.slice(0, 320),
    });
    await withAdminTx(db, async (client) => {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.notification_logs
           (id, idempotency_key, user_id, establishment_id, notification_type, channel, recipient, subject, body, status, attempts, provider_response, created_at, sent_at)
         VALUES ($1,$2,$3,$4,'user_message_alert','sms',$5,$6,$7,$8,1,$9,NOW(),$10)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          logId,
          `usermsg-${created.notification.id}-sms`,
          sender.id,
          input.establishmentId ?? null,
          webmasterPhone,
          title,
          message,
          result.ok ? 'SENT' : 'FAILED',
          result.ok ? `${result.provider}:${result.providerMessageId ?? ''}` : `${result.provider}: Échec — ${(result.error ?? '').slice(0, 300)}`,
          result.ok ? new Date().toISOString() : null,
        ]
      );
    }).catch(() => undefined);
  } else {
    await withAdminTx(db, async (client) => {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.notification_logs
           (id, idempotency_key, user_id, establishment_id, notification_type, channel, recipient, subject, body, status, attempts, provider_response, created_at, sent_at)
         VALUES ($1,$2,$3,$4,'user_message_alert','sms','',$5,$6,'SKIPPED_NO_PROVIDER',0,'Aucun numéro Webmaster configuré (WEBMASTER_SMS_PHONE).',NOW(),NULL)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [
          logId,
          `usermsg-${created.notification.id}-sms`,
          sender.id,
          input.establishmentId ?? null,
          title,
          message,
        ]
      );
    }).catch(() => undefined);
  }

  return { ok: true, notification: created.notification };
}

export async function listMyNotifications(
  db: Database,
  userId: string
): Promise<TenantResourceResult<{ notifications: SnapshotNotification[] }>> {
  const payload = await loadPayload(db);
  const notifications = (payload?.notifications ?? [])
    .filter((n) => n.userId === userId || n.senderUserId === userId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 50)
    .map((n) => structuredClone(n));
  return { ok: true, notifications };
}

export async function markMyNotificationReadOnServer(
  db: Database,
  userId: string,
  notificationId: string
): Promise<TenantResourceResult<{ notification: SnapshotNotification }>> {
  return withAdminTx(db, async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const notifications = legacyArray<SnapshotNotification>(payload, 'notifications');
    const target = notifications.find(
      (n) => n.id === notificationId && (n.userId === userId || n.senderUserId === userId)
    );
    if (!target) return fail('NOT_FOUND', 'Notification introuvable.');
    target.status = 'read';
    payload.notifications = notifications;
    await savePayload(client, payload);
    return { ok: true as const, notification: structuredClone(target) };
  });
}

/**
 * Webhook SMS entrant : journalise le message, rattache l'expéditeur à un
 * compte utilisateur (comparaison des 10 derniers chiffres) et, si un
 * compte correspond, dépose le message dans la boîte Superadmin.
 */
export async function handleInboundSms(
  db: Database,
  parsed: ParsedInboundSms
): Promise<{ ok: true; matchedUserId: string | null; messageId: string }> {
  const fromNormalized = normalizePhone(parsed.from) ?? parsed.from;
  const toNormalized = normalizePhone(parsed.to) ?? parsed.to;
  const key = phoneKey(parsed.from);

  let matchedUserId: string | null = null;
  let matchedName: string | null = null;
  if (key.length >= 8) {
    try {
      const res = await db.query<{ id: string; full_name: string }>(
        `SELECT id, full_name FROM ${NEON_SCHEMA}.users
         WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = $1
         ORDER BY created_at ASC LIMIT 1`,
        [key]
      );
      matchedUserId = res.rows[0]?.id ?? null;
      matchedName = res.rows[0]?.full_name ?? null;
    } catch {
      matchedUserId = null;
    }
  }

  const messageId = newId('smsin');
  await withAdminTx(db, async (client) => {
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.sms_inbound_messages
         (id, from_phone, to_phone, body, provider, provider_message_id, matched_user_id, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
       ON CONFLICT (id) DO NOTHING`,
      [messageId, fromNormalized, toNormalized, parsed.body, parsed.provider, parsed.providerMessageId, matchedUserId]
    );
  });

  if (matchedUserId) {
    await createNotificationOnServer(db, 'Webmaster (SMS entrant)', {
      title: 'SMS entrant',
      message: `${matchedName ?? fromNormalized} — ${parsed.body}`,
      channel: 'in_app',
      target: 'superadmin',
      senderUserId: matchedUserId,
      senderName: matchedName ?? undefined,
    }).catch(() => undefined);
  }

  return { ok: true, matchedUserId, messageId };
}

/** Accusé de livraison d'un prestataire : met à jour le journal par identifiant. */
export async function handleSmsDelivery(
  db: Database,
  delivery: ParsedSmsDelivery
): Promise<{ ok: true; updated: number }> {
  if (!delivery.providerMessageId || delivery.status === 'unknown') {
    return { ok: true, updated: 0 };
  }
  const status = delivery.status === 'failed' ? 'FAILED' : 'SENT';
  const updated = await withAdminTx(db, async (client) => {
    const res = await client.query<{ id: string }>(
      `UPDATE ${NEON_SCHEMA}.notification_logs
       SET status = $1, sent_at = CASE WHEN $1 = 'SENT' THEN COALESCE(sent_at, NOW()) ELSE sent_at END
       WHERE channel = 'sms' AND provider_response LIKE $2
       RETURNING id`,
      [status, `%${delivery.providerMessageId}%`]
    );
    return res.rows.length;
  });
  return { ok: true, updated };
}

/** Réessaie les SMS en échec (journal), jusqu'à 5 tentatives par ligne. */
export async function retryFailedSmsNotifications(
  db: Database,
  limit = 20
): Promise<TenantResourceResult<{ retried: number; sent: number; failed: number }>> {
  const safeLimit = Math.max(1, Math.min(100, Math.round(limit) || 20));
  const rows = await withAdminTx(db, async (client) => {
    const res = await client.query<{ id: string; recipient: string; subject: string; body: string; attempts: number }>(
      `SELECT id, recipient, subject, body, attempts FROM ${NEON_SCHEMA}.notification_logs
       WHERE channel = 'sms' AND status = 'FAILED' AND attempts < 5
       ORDER BY created_at ASC LIMIT $1`,
      [safeLimit]
    );
    return res.rows;
  });

  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const result = await sendSms({
      to: row.recipient,
      message: `${row.subject} — ${row.body}`.slice(0, 320),
    });
    if (result.ok) sent += 1;
    else failed += 1;
    await updateNotificationLog(db, row.id, {
      status: result.ok ? 'SENT' : 'FAILED',
      attempts: Number(row.attempts ?? 0) + 1,
      providerResponse: result.ok
        ? `${result.provider}:${result.providerMessageId ?? ''}`
        : `${result.provider}: Échec — ${(result.error ?? '').slice(0, 300)}`,
      sentAt: result.ok ? new Date().toISOString() : null,
    }).catch(() => undefined);
  }
  return { ok: true, retried: rows.length, sent, failed };
}
