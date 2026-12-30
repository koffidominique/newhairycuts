/**
 * Moteur d'entitlements SERVEUR — source de vérité des droits d'une
 * organisation : abonnement effectif × fonctionnalités du plan × quotas
 * organisation (jamais par établissement).
 *
 * Aucune décision commerciale ne vient du navigateur : le plan est relu
 * depuis l'état serveur (persisté, éditable par le SuperAdmin) avec repli
 * sur le catalogue central ; le prix d'une demande de paiement est déterminé
 * ici ; les quotas bloquent les créations côté serveur.
 *
 * Règles de comptage (identiques au client, src/domain/entitlements.ts) :
 * - le Owner (rôle `owner`) est exclu de `maxStaff` ;
 * - les Gérants et collaborateurs actifs comptent dans `maxStaff` ;
 * - les comptes Gérants actifs (memberships) comptent dans
 *   `maxManagerAccounts` — fourni par l'appelant via une requête SQL
 *   distincte, repli sur les opérateurs locaux rôle `manager` sinon ;
 * - un collaborateur suspendu n'est jamais supprimé : il sort du compteur,
 *   l'historique reste consultable après un downgrade.
 */
import type {
  FeatureKey,
  HairyCutDatabase,
  Organization,
  SubscriptionPlan,
  SubscriptionPlanId,
  SubscriptionStatus,
} from '../src/types/domain.ts';
import { getPlanCatalogEntry, resolvePlanFeatures } from '../src/domain/featureCatalog.ts';

export type EffectiveSubscriptionStatus = SubscriptionStatus;

export interface PlanQuotaDimension {
  used: number;
  limit: number;
}

export interface ServerEntitlements {
  organizationId: string;
  planId: SubscriptionPlanId;
  plan: SubscriptionPlan | null;
  effectiveStatus: EffectiveSubscriptionStatus;
  graceEndsAt: string;
  daysRemaining: number;
  isBlocked: boolean;
  /** Fonctionnalités du plan si l'abonnement n'est pas bloqué, sinon aucune. */
  features: FeatureKey[];
  quotas: {
    establishments: PlanQuotaDimension;
    staff: PlanQuotaDimension;
    managers: PlanQuotaDimension;
  };
  pendingPlanId: SubscriptionPlanId | null;
  pendingEffectiveAt: string | null;
  /** True quand organisation/plan inconnus : aucun contrôle (compatibilité données historiques). */
  unlimited: boolean;
}

/**
 * Statut effectif d'un abonnement : statut stocké + échéance + délai de
 * grâce + suspension organisation. Source unique (DOMAINE §3) — partagée par
 * les routes abonnement, le dunning et le moteur d'entitlements.
 */
export function computeEffectiveSubscription(
  org: Pick<Organization, 'subscriptionStatus' | 'subscriptionRenewsAt' | 'gracePeriodDays' | 'status'>,
  now: Date = new Date()
): { effectiveStatus: EffectiveSubscriptionStatus; graceEndsAt: string; daysRemaining: number; isBlocked: boolean } {
  const renewsAt = new Date(org.subscriptionRenewsAt);
  const graceEndsAt = new Date(renewsAt.getTime() + (org.gracePeriodDays || 0) * 86400_000);
  const daysRemaining = Math.ceil((renewsAt.getTime() - now.getTime()) / 86400_000);

  let effectiveStatus: EffectiveSubscriptionStatus = org.subscriptionStatus;
  if (org.status === 'suspended' || org.subscriptionStatus === 'suspended') {
    effectiveStatus = 'suspended';
  } else if (org.subscriptionStatus === 'cancelled') {
    effectiveStatus = 'cancelled';
  } else if (org.subscriptionStatus === 'trial' || org.subscriptionStatus === 'active' || org.subscriptionStatus === 'past_due') {
    if (now.getTime() > graceEndsAt.getTime()) {
      effectiveStatus = 'expired';
    } else if (now.getTime() > renewsAt.getTime()) {
      effectiveStatus = 'past_due';
    } else {
      effectiveStatus = org.subscriptionStatus;
    }
  }

  return {
    effectiveStatus,
    graceEndsAt: graceEndsAt.toISOString(),
    daysRemaining,
    isBlocked: effectiveStatus === 'expired' || effectiveStatus === 'suspended' || effectiveStatus === 'cancelled',
  };
}

/**
 * Plan effectif d'une organisation : la version persistée (SuperAdmin) prime ;
 * repli sur le catalogue central pour les identifiants absents de l'état
 * (données historiques) ; null si inconnu des deux côtés.
 */
export function resolveServerPlan(
  payload: Pick<HairyCutDatabase, 'plans'>,
  planId: string
): SubscriptionPlan | null {
  const persisted = payload.plans.find((p) => p.id === planId);
  if (persisted) return persisted;
  const entry = getPlanCatalogEntry(planId);
  if (!entry) return null;
  return {
    id: entry.id,
    name: entry.name,
    description: entry.description,
    monthlyPriceXof: entry.monthlyPriceXof,
    trialDays: entry.trialDays,
    maxEstablishments: entry.maxEstablishments,
    maxStaff: entry.maxStaff,
    maxManagerAccounts: entry.maxManagerAccounts,
    features: [...entry.features],
    marketplaceEnabled: entry.marketplaceEnabled,
    advancedReportsEnabled: entry.advancedReportsEnabled,
    visible: entry.visible,
    recommended: entry.recommended,
    sortOrder: entry.sortOrder,
    version: 1,
  };
}

function organizationEstablishmentIds(payload: HairyCutDatabase, organizationId: string): Set<string> {
  return new Set(
    payload.establishments.filter((e) => e.organizationId === organizationId).map((e) => e.id)
  );
}

export function countServerEstablishments(payload: HairyCutDatabase, organizationId: string): number {
  return payload.establishments.filter(
    (e) => e.organizationId === organizationId && e.status === 'active'
  ).length;
}

export function countServerStaff(payload: HairyCutDatabase, organizationId: string): number {
  const establishmentIds = organizationEstablishmentIds(payload, organizationId);
  return payload.staff.filter(
    (m) => establishmentIds.has(m.establishmentId) && m.active && m.role !== 'owner'
  ).length;
}

export function countServerLocalManagers(payload: HairyCutDatabase, organizationId: string): number {
  const establishmentIds = organizationEstablishmentIds(payload, organizationId);
  return payload.staff.filter(
    (m) => establishmentIds.has(m.establishmentId) && m.active && m.role === 'manager'
  ).length;
}

/**
 * Entitlements complets d'une organisation. `managerAccountsUsed` est le
 * nombre de comptes Gérants actifs (memberships SQL) quand l'appelant l'a
 * calculé ; sinon repli sur les opérateurs locaux rôle `manager`.
 */
export function resolveServerEntitlements(
  payload: HairyCutDatabase,
  org: Organization,
  options?: { managerAccountsUsed?: number; now?: Date }
): ServerEntitlements {
  const plan = resolveServerPlan(payload, org.subscriptionPlanId);
  const computed = computeEffectiveSubscription(org, options?.now);

  if (!plan) {
    return {
      organizationId: org.id,
      planId: org.subscriptionPlanId,
      plan: null,
      effectiveStatus: computed.effectiveStatus,
      graceEndsAt: computed.graceEndsAt,
      daysRemaining: computed.daysRemaining,
      isBlocked: computed.isBlocked,
      features: [],
      quotas: {
        establishments: { used: countServerEstablishments(payload, org.id), limit: Number.POSITIVE_INFINITY },
        staff: { used: countServerStaff(payload, org.id), limit: Number.POSITIVE_INFINITY },
        managers: { used: options?.managerAccountsUsed ?? countServerLocalManagers(payload, org.id), limit: Number.POSITIVE_INFINITY },
      },
      pendingPlanId: org.subscriptionPendingPlanId ?? null,
      pendingEffectiveAt: org.subscriptionPendingEffectiveAt ?? null,
      unlimited: true,
    };
  }

  return {
    organizationId: org.id,
    planId: plan.id,
    plan,
    effectiveStatus: computed.effectiveStatus,
    graceEndsAt: computed.graceEndsAt,
    daysRemaining: computed.daysRemaining,
    isBlocked: computed.isBlocked,
    features: computed.isBlocked ? [] : resolvePlanFeatures(plan),
    quotas: {
      establishments: {
        used: countServerEstablishments(payload, org.id),
        limit: plan.maxEstablishments,
      },
      staff: { used: countServerStaff(payload, org.id), limit: plan.maxStaff },
      managers: {
        used: options?.managerAccountsUsed ?? countServerLocalManagers(payload, org.id),
        limit: plan.maxManagerAccounts ?? getPlanCatalogEntry(plan.id)?.maxManagerAccounts ?? 1,
      },
    },
    pendingPlanId: org.subscriptionPendingPlanId ?? null,
    pendingEffectiveAt: org.subscriptionPendingEffectiveAt ?? null,
    unlimited: false,
  };
}

/** Ordre commercial d'un plan (persisté prioritaire, catalogue en repli). */
export function planSortOrder(payload: Pick<HairyCutDatabase, 'plans'>, planId: string): number {
  const plan = resolveServerPlan(payload, planId);
  return plan ? plan.sortOrder : Number.POSITIVE_INFINITY;
}

/** Vrai si le plan cible est inférieur au plan courant (downgrade). */
export function isPlanDowngrade(
  payload: Pick<HairyCutDatabase, 'plans'>,
  fromPlanId: string,
  toPlanId: string
): boolean {
  return planSortOrder(payload, toPlanId) < planSortOrder(payload, fromPlanId);
}

/**
 * Applique un downgrade programmé échu (mutation pure de l'organisation).
 * La nouvelle période court à partir de la date d'effet prévue (30 jours),
 * déjà payée par la demande validée. Retourne les identifiants de plans
 * pour le journal d'événements, ou null si rien à appliquer.
 * L'appelant persiste (snapshot + SQL) et journalise.
 */
export function applyDuePendingPlan(
  org: Organization,
  now: Date = new Date()
): { fromPlanId: SubscriptionPlanId; toPlanId: SubscriptionPlanId; effectiveAt: string } | null {
  const pendingPlanId = org.subscriptionPendingPlanId;
  const effectiveAt = org.subscriptionPendingEffectiveAt;
  if (!pendingPlanId || !effectiveAt) return null;
  const effectiveTime = new Date(effectiveAt).getTime();
  if (Number.isNaN(effectiveTime) || now.getTime() < effectiveTime) return null;

  const fromPlanId = org.subscriptionPlanId;
  org.subscriptionPlanId = pendingPlanId;
  org.subscriptionStatus = 'active';
  org.subscriptionRenewsAt = new Date(effectiveTime + 30 * 86400_000).toISOString();
  if (org.status === 'suspended') org.status = 'active';
  delete org.subscriptionPendingPlanId;
  delete org.subscriptionPendingEffectiveAt;
  return { fromPlanId, toPlanId: pendingPlanId, effectiveAt };
}

/**
 * Garde anti-contournement pour la synchronisation d'état legacy
 * (PUT /api/state fusionné par périmètre) : une croissance au-delà des
 * quotas du plan est rejetée (établissements / équipe active). Les données
 * existantes au-delà du quota (après downgrade) restent acceptées tant
 * qu'elles ne croissent pas — jamais de suppression forcée.
 */
export function findScopedStateQuotaViolation(
  current: HairyCutDatabase,
  merged: HairyCutDatabase,
  organizationIds: string[]
): { code: 'QUOTA_EXCEEDED'; message: string } | null {
  for (const organizationId of organizationIds) {
    const org = merged.organizations.find((o) => o.id === organizationId);
    if (!org) continue;
    const plan = resolveServerPlan(current, org.subscriptionPlanId);
    if (!plan) continue;

    const establishmentsMerged = countServerEstablishments(merged, organizationId);
    const establishmentsCurrent = countServerEstablishments(current, organizationId);
    if (establishmentsMerged > plan.maxEstablishments && establishmentsMerged > establishmentsCurrent) {
      return {
        code: 'QUOTA_EXCEEDED',
        message: `Quota d’établissements atteint pour le plan ${plan.name} (${plan.maxEstablishments} maximum). Passez à un plan supérieur.`,
      };
    }

    const staffMerged = countServerStaff(merged, organizationId);
    const staffCurrent = countServerStaff(current, organizationId);
    if (staffMerged > plan.maxStaff && staffMerged > staffCurrent) {
      return {
        code: 'QUOTA_EXCEEDED',
        message: `Quota d’équipe atteint pour le plan ${plan.name} (${plan.maxStaff} collaborateurs actifs maximum). Passez à un plan supérieur.`,
      };
    }
  }
  return null;
}

/**
 * Défense en profondeur marketplace : les produits des organisations dont
 * le plan n'inclut pas la boutique sont republiés `publishedToMarketplace =
 * false` dans l'état fusionné (les écrans filtrent en amont ; le serveur
 * reste l'autorité). Basé sur les fonctionnalités DU PLAN (pas du statut
 * d'abonnement) pour ne pas effacer un choix de publication pendant une
 * période de grâce.
 */
export function clampMarketplacePublication(payload: HairyCutDatabase): void {
  const establishmentOrganization = new Map(payload.establishments.map((e) => [e.id, e.organizationId]));
  const marketplaceByOrganization = new Map<string, boolean>();
  for (const org of payload.organizations) {
    const plan = resolveServerPlan(payload, org.subscriptionPlanId);
    marketplaceByOrganization.set(
      org.id,
      plan ? resolvePlanFeatures(plan).includes('marketplace') : false
    );
  }
  for (const product of payload.products) {
    if (!product.publishedToMarketplace) continue;
    const organizationId = establishmentOrganization.get(product.establishmentId);
    if (organizationId && marketplaceByOrganization.get(organizationId) === false) {
      product.publishedToMarketplace = false;
    }
  }
}
