/**
 * Galerie vitrine du salon — réalisations publiées par l'établissement
 * (coupes, coiffures, modèles…) visibles sur sa page publique.
 *
 * Garde-fous par plan de souscription (le serveur est l'autorité) :
 * - fonctionnalité `showcase.gallery` requise pour créer/modifier
 *   (inclus dès le plan Pro dans le catalogue) — sinon
 *   `FEATURE_NOT_INCLUDED` avec le nom du plan requis ;
 * - quota de photos ACTIVES par établissement selon le plan
 *   (`galleryLimitForPlan` : Pro 24, Réseau illimité, plan sur mesure
 *   avec la fonctionnalité 24) — sinon `QUOTA_EXCEEDED` ;
 * - réalisations « à la une » (`featured`) réservées à la fonctionnalité
 *   `showcase.featured` (plan Réseau) ;
 * - abonnement bloqué : toute écriture refusée.
 *
 * Gestion réservée aux memberships Owner/Gérant de l'établissement
 * (le Gérant doit avoir `services.update` quand ses accès sont
 * restreints). La suppression reste possible même après un downgrade
 * (nettoyage), la lecture publique ne montre que les éléments actifs
 * d'un établissement publié.
 */
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA } from './neonDb.ts';
import {
  galleryLimitForPlan,
  galleryLimitOrNull,
  isGalleryCategory,
  isValidGalleryImageUrl,
  type GalleryItem,
} from '../src/domain/gallery.ts';
import {
  fail,
  insertRelationalAudit,
  loadPayload,
  membershipFor,
  newId,
  type TenantActor,
  type TenantResourceResult,
} from './tenantResources.ts';
import { resolveServerEntitlements, type ServerEntitlements } from './entitlements.ts';
import type { SessionMembership } from './userAuth.ts';
import type { Establishment, FeatureKey, Organization } from '../src/types/domain.ts';

export type GalleryItemDto = GalleryItem;

interface GalleryRow {
  id: string;
  organization_id: string;
  establishment_id: string;
  title: string;
  category: string;
  description: string;
  image_url: string;
  stylist_id: string | null;
  stylist_name: string;
  featured: boolean;
  active: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}

const GALLERY_COLUMNS = `
  id, organization_id, establishment_id, title, category, description,
  image_url, stylist_id, stylist_name, featured, active, sort_order,
  created_at, updated_at`;

function withBypassTx<T>(db: Database, fn: (client: DbClient) => Promise<T>): Promise<T> {
  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    return fn(client);
  });
}

function rowToDto(row: GalleryRow): GalleryItemDto {
  return {
    id: row.id,
    organizationId: row.organization_id,
    establishmentId: row.establishment_id,
    title: row.title,
    category: row.category,
    description: row.description,
    imageUrl: row.image_url,
    stylistId: row.stylist_id ?? null,
    stylistName: row.stylist_name ?? '',
    featured: row.featured === true,
    active: row.active === true,
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

const FORBIDDEN_MESSAGE =
  'Accès refusé : seuls le propriétaire et les Gérants autorisés gèrent la galerie vitrine.';

function canManageGallery(membership: SessionMembership): boolean {
  if (membership.roleCode === 'owner') return true;
  if (membership.roleCode !== 'manager') return false;
  const customs = membership.customPermissions ?? [];
  return customs.length === 0 || customs.includes('services.update');
}

type GalleryManagerResult =
  | { ok: true; membership: SessionMembership }
  | { ok: false; failure: TenantResourceResult<never> };

async function requireGalleryManager(
  db: Database,
  actor: TenantActor,
  establishmentId: string
): Promise<GalleryManagerResult> {
  const membership = await membershipFor(db, actor.id, establishmentId);
  if (!membership || !canManageGallery(membership)) {
    return { ok: false, failure: fail('FORBIDDEN', FORBIDDEN_MESSAGE) };
  }
  return { ok: true, membership };
}

interface GalleryContext {
  organization: Organization;
  establishment: Establishment;
  entitlements: ServerEntitlements;
  planFeatures: string[];
  planId: string | null;
  planName: string;
}

type GalleryContextResult =
  | { ok: true; context: GalleryContext }
  | { ok: false; failure: TenantResourceResult<never> };

async function loadGalleryContext(
  db: Database,
  organizationId: string,
  establishmentId: string
): Promise<GalleryContextResult> {
  const payload = await loadPayload(db);
  if (!payload) return { ok: false, failure: fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.') };
  const organization = payload.organizations.find((o) => o.id === organizationId);
  if (!organization) return { ok: false, failure: fail('NOT_FOUND', 'Organisation introuvable.') };
  const establishment = payload.establishments.find((e) => e.id === establishmentId);
  if (!establishment || establishment.organizationId !== organizationId) {
    return { ok: false, failure: fail('NOT_FOUND', 'Établissement introuvable dans cette organisation.') };
  }
  const entitlements = resolveServerEntitlements(payload, organization);
  return {
    ok: true,
    context: {
      organization,
      establishment,
      entitlements,
      planFeatures: entitlements.features,
      planId: entitlements.planId ?? null,
      planName: entitlements.plan?.name ?? organization.subscriptionPlanId,
    },
  };
}

function requireGalleryFeature(
  context: GalleryContext,
  feature: FeatureKey
): TenantResourceResult<never> | null {
  if (context.entitlements.isBlocked) {
    return fail(
      'INVALID_TRANSITION',
      'Abonnement bloqué : galerie indisponible tant que l’abonnement n’est pas régularisé.'
    );
  }
  if (!context.entitlements.features.includes(feature)) {
    return fail(
      'FEATURE_NOT_INCLUDED',
      feature === 'showcase.featured'
        ? 'Les réalisations « à la une » sont incluses dans un plan supérieur (voir Paramètres & Plan).'
        : 'La galerie vitrine du salon est incluse dans un plan supérieur (voir Paramètres & Plan).'
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Validation des entrées
// ---------------------------------------------------------------------------

export interface GalleryItemInput {
  title: string;
  category: string;
  description?: string;
  imageUrl: string;
  stylistId?: string | null;
  stylistName?: string;
  featured?: boolean;
  active?: boolean;
  sortOrder?: number;
}

type ValidatedGalleryInput = {
  title?: string;
  category?: string;
  description?: string;
  imageUrl?: string;
  stylistId?: string | null;
  stylistName?: string;
  featured?: boolean;
  active?: boolean;
  sortOrder?: number;
};

function validateGalleryInput(
  input: GalleryItemInput,
  partial: boolean
): { ok: true; value: ValidatedGalleryInput } | { ok: false; message: string } {
  const value: ValidatedGalleryInput = {};
  const failMsg = (message: string) => ({ ok: false as const, message });

  if (!partial || input.title !== undefined) {
    const title = (input.title ?? '').trim();
    if (title.length < 2 || title.length > 80) return failMsg('Le titre doit contenir entre 2 et 80 caractères.');
    value.title = title;
  }
  if (!partial || input.category !== undefined) {
    const category = (input.category ?? '').trim();
    if (!isGalleryCategory(category)) return failMsg('Catégorie de réalisation invalide.');
    value.category = category;
  }
  if (!partial || input.imageUrl !== undefined) {
    const imageUrl = (input.imageUrl ?? '').trim();
    if (imageUrl.length > 500 || !isValidGalleryImageUrl(imageUrl)) {
      return failMsg('URL d’image invalide (adresse http(s) requise).');
    }
    value.imageUrl = imageUrl;
  }
  if (input.description !== undefined) {
    const description = input.description.trim();
    if (description.length > 300) return failMsg('La description dépasse 300 caractères.');
    value.description = description;
  } else if (!partial) {
    value.description = '';
  }
  if (input.stylistId !== undefined) {
    const stylistId = input.stylistId?.trim() ?? '';
    value.stylistId = stylistId ? stylistId.slice(0, 64) : null;
  } else if (!partial) {
    value.stylistId = null;
  }
  if (input.stylistName !== undefined) {
    value.stylistName = input.stylistName.trim().slice(0, 80);
  } else if (!partial) {
    value.stylistName = '';
  }
  if (input.featured !== undefined) value.featured = input.featured === true;
  else if (!partial) value.featured = false;
  if (input.active !== undefined) value.active = input.active === true;
  else if (!partial) value.active = true;
  if (input.sortOrder !== undefined) {
    const sortOrder = Math.trunc(Number(input.sortOrder));
    if (!Number.isFinite(sortOrder) || sortOrder < 0 || sortOrder > 999) {
      return failMsg('Ordre d’affichage invalide (0 à 999).');
    }
    value.sortOrder = sortOrder;
  } else if (!partial) {
    value.sortOrder = 0;
  }
  return { ok: true, value };
}

// ---------------------------------------------------------------------------
// Lecture (gestion)
// ---------------------------------------------------------------------------

export interface GalleryListResult {
  items: GalleryItemDto[];
  /** Plafond de photos actives du plan (null = illimité). */
  limit: number | null;
  activeCount: number;
}

export async function listGalleryItemsOnServer(
  db: Database,
  organizationId: string,
  establishmentId: string,
  actor: TenantActor
): Promise<TenantResourceResult<GalleryListResult>> {
  const manager = await requireGalleryManager(db, actor, establishmentId);
  if (!manager.ok) return manager.failure;
  const loaded = await loadGalleryContext(db, organizationId, establishmentId);
  if (!loaded.ok) return loaded.failure;
  const { context } = loaded;

  return withBypassTx(db, async (client) => {
    const res = await client.query<GalleryRow>(
      `SELECT ${GALLERY_COLUMNS} FROM ${NEON_SCHEMA}.gallery_items
       WHERE organization_id = $1 AND establishment_id = $2
       ORDER BY featured DESC, sort_order ASC, created_at DESC`,
      [organizationId, establishmentId]
    );
    const items = res.rows.map(rowToDto);
    return {
      ok: true as const,
      items,
      limit: galleryLimitOrNull(context.planId, context.planFeatures),
      activeCount: items.filter((i) => i.active).length,
    };
  });
}

// ---------------------------------------------------------------------------
// Création / modification / suppression
// ---------------------------------------------------------------------------

async function countActiveGalleryItems(client: DbClient, establishmentId: string): Promise<number> {
  const res = await client.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM ${NEON_SCHEMA}.gallery_items
     WHERE establishment_id = $1 AND active = TRUE`,
    [establishmentId]
  );
  return Number(res.rows[0]?.c ?? 0);
}

export async function createGalleryItemOnServer(
  db: Database,
  organizationId: string,
  establishmentId: string,
  actor: TenantActor,
  input: GalleryItemInput
): Promise<TenantResourceResult<{ item: GalleryItemDto }>> {
  const manager = await requireGalleryManager(db, actor, establishmentId);
  if (!manager.ok) return manager.failure;
  const loaded = await loadGalleryContext(db, organizationId, establishmentId);
  if (!loaded.ok) return loaded.failure;
  const { context } = loaded;

  const featureFailure = requireGalleryFeature(context, 'showcase.gallery');
  if (featureFailure) return featureFailure;
  if (input.featured === true) {
    const featuredFailure = requireGalleryFeature(context, 'showcase.featured');
    if (featuredFailure) return featuredFailure;
  }

  const validated = validateGalleryInput(input, false);
  if (!validated.ok) return fail('INVALID_PAYLOAD', validated.message);
  const v = validated.value;

  const limit = galleryLimitForPlan(context.planId, context.planFeatures);

  return withBypassTx(db, async (client) => {
    if (v.active === true && Number.isFinite(limit)) {
      const activeCount = await countActiveGalleryItems(client, establishmentId);
      if (activeCount >= limit) {
        return fail(
          'QUOTA_EXCEEDED',
          `Quota de galerie atteint pour le plan ${context.planName} (${activeCount}/${limit} photos actives). ` +
            'Désactivez ou supprimez une réalisation, ou passez à un plan supérieur.'
        );
      }
    }
    const res = await client.query<GalleryRow>(
      `INSERT INTO ${NEON_SCHEMA}.gallery_items
         (id, organization_id, establishment_id, title, category, description,
          image_url, stylist_id, stylist_name, featured, active, sort_order,
          created_by_user_id, created_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING ${GALLERY_COLUMNS}`,
      [
        newId('gal'),
        organizationId,
        establishmentId,
        v.title,
        v.category,
        v.description ?? '',
        v.imageUrl,
        v.stylistId ?? null,
        v.stylistName ?? '',
        v.featured === true,
        v.active !== false,
        v.sortOrder ?? 0,
        actor.id,
        actor.fullName,
      ]
    );
    const item = rowToDto(res.rows[0]);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: manager.membership.roleCode === 'owner' ? 'owner' : 'manager',
      action: 'GALLERY_ITEM_CREATED',
      entityType: 'gallery_item',
      entityId: item.id,
      details: `Réalisation ajoutée à la galerie : « ${item.title} » (${item.category})${item.featured ? ', à la une' : ''}.`,
      establishmentId,
    });
    return { ok: true as const, item };
  });
}

export async function updateGalleryItemOnServer(
  db: Database,
  organizationId: string,
  establishmentId: string,
  itemId: string,
  actor: TenantActor,
  input: Partial<GalleryItemInput>
): Promise<TenantResourceResult<{ item: GalleryItemDto }>> {
  const manager = await requireGalleryManager(db, actor, establishmentId);
  if (!manager.ok) return manager.failure;
  const loaded = await loadGalleryContext(db, organizationId, establishmentId);
  if (!loaded.ok) return loaded.failure;
  const { context } = loaded;

  const featureFailure = requireGalleryFeature(context, 'showcase.gallery');
  if (featureFailure) return featureFailure;

  const validated = validateGalleryInput(input as GalleryItemInput, true);
  if (!validated.ok) return fail('INVALID_PAYLOAD', validated.message);
  const v = validated.value;

  const limit = galleryLimitForPlan(context.planId, context.planFeatures);

  return withBypassTx(db, async (client) => {
    const existingRes = await client.query<GalleryRow>(
      `SELECT ${GALLERY_COLUMNS} FROM ${NEON_SCHEMA}.gallery_items
       WHERE id = $1 AND organization_id = $2 AND establishment_id = $3 FOR UPDATE`,
      [itemId, organizationId, establishmentId]
    );
    const existing = existingRes.rows[0];
    if (!existing) return fail('NOT_FOUND', 'Réalisation introuvable dans cet établissement.');

    const nextFeatured = v.featured ?? existing.featured === true;
    if (nextFeatured && existing.featured !== true) {
      const featuredFailure = requireGalleryFeature(context, 'showcase.featured');
      if (featuredFailure) return featuredFailure;
    }

    const nextActive = v.active ?? existing.active === true;
    if (nextActive && existing.active !== true && Number.isFinite(limit)) {
      const activeCount = await countActiveGalleryItems(client, establishmentId);
      if (activeCount >= limit) {
        return fail(
          'QUOTA_EXCEEDED',
          `Quota de galerie atteint pour le plan ${context.planName} (${activeCount}/${limit} photos actives). ` +
            'Désactivez ou supprimez une réalisation, ou passez à un plan supérieur.'
        );
      }
    }

    const res = await client.query<GalleryRow>(
      `UPDATE ${NEON_SCHEMA}.gallery_items SET
         title = $4, category = $5, description = $6, image_url = $7,
         stylist_id = $8, stylist_name = $9, featured = $10, active = $11,
         sort_order = $12, updated_at = NOW()
       WHERE id = $1 AND organization_id = $2 AND establishment_id = $3
       RETURNING ${GALLERY_COLUMNS}`,
      [
        itemId,
        organizationId,
        establishmentId,
        v.title ?? existing.title,
        v.category ?? existing.category,
        v.description ?? existing.description,
        v.imageUrl ?? existing.image_url,
        v.stylistId !== undefined ? v.stylistId : existing.stylist_id,
        v.stylistName ?? existing.stylist_name,
        nextFeatured,
        nextActive,
        v.sortOrder ?? Number(existing.sort_order ?? 0),
      ]
    );
    const item = rowToDto(res.rows[0]);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: manager.membership.roleCode === 'owner' ? 'owner' : 'manager',
      action: 'GALLERY_ITEM_UPDATED',
      entityType: 'gallery_item',
      entityId: item.id,
      details: `Réalisation modifiée dans la galerie : « ${item.title} » (${item.category})${item.active ? '' : ', désactivée'}.`,
      establishmentId,
    });
    return { ok: true as const, item };
  });
}

export async function deleteGalleryItemOnServer(
  db: Database,
  organizationId: string,
  establishmentId: string,
  itemId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ id: string }>> {
  const manager = await requireGalleryManager(db, actor, establishmentId);
  if (!manager.ok) return manager.failure;

  return withBypassTx(db, async (client) => {
    const existingRes = await client.query<{ title: string }>(
      `SELECT title FROM ${NEON_SCHEMA}.gallery_items
        WHERE id = $1 AND organization_id = $2 AND establishment_id = $3`,
      [itemId, organizationId, establishmentId]
    );
    const existing = existingRes.rows[0];
    if (!existing) return fail('NOT_FOUND', 'Réalisation introuvable dans cet établissement.');
    await client.query(
      `DELETE FROM ${NEON_SCHEMA}.gallery_items
        WHERE id = $1 AND organization_id = $2 AND establishment_id = $3`,
      [itemId, organizationId, establishmentId]
    );
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: manager.membership.roleCode === 'owner' ? 'owner' : 'manager',
      action: 'GALLERY_ITEM_DELETED',
      entityType: 'gallery_item',
      entityId: itemId,
      details: `Réalisation retirée de la galerie : « ${existing.title} ».`,
      establishmentId,
    });
    return { ok: true as const, id: itemId };
  });
}

// ---------------------------------------------------------------------------
// Lecture publique (page salon, sans authentification)
// ---------------------------------------------------------------------------

/**
 * Galerie publique d'un établissement : uniquement les éléments actifs
 * d'un établissement publié. Aucune donnée de gestion n'est exposée.
 */
export async function listPublicGalleryOnServer(
  db: Database,
  establishmentId: string
): Promise<TenantResourceResult<{ items: GalleryItemDto[] }>> {
  return withBypassTx(db, async (client) => {
    const estRes = await client.query<{ is_published: boolean }>(
      `SELECT is_published FROM ${NEON_SCHEMA}.establishments WHERE id = $1`,
      [establishmentId]
    );
    const establishment = estRes.rows[0];
    if (!establishment || establishment.is_published !== true) {
      return { ok: true as const, items: [] };
    }
    const res = await client.query<GalleryRow>(
      `SELECT ${GALLERY_COLUMNS} FROM ${NEON_SCHEMA}.gallery_items
       WHERE establishment_id = $1 AND active = TRUE
       ORDER BY featured DESC, sort_order ASC, created_at DESC
       LIMIT 100`,
      [establishmentId]
    );
    return { ok: true as const, items: res.rows.map(rowToDto) };
  });
}
