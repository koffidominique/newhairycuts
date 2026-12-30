/**
 * Moteur d'entitlements pur (client) — calcul des droits effectifs d'une
 * organisation à partir de son abonnement, de son plan (fonctionnalités +
 * quotas) et de ses consommations réelles dans le snapshot applicatif.
 *
 * Le serveur applique les mêmes règles (server/tenantResources.ts) avec
 * `computeEffectiveSubscription` comme source unique des échéances ;
 * le statut effectif calculé serveur (DTO d'abonnement) peut être passé en
 * option pour rester parfaitement cohérent frontend/backend.
 *
 * Règles de comptage des quotas (organisation, jamais par établissement) :
 * - le Owner est exclu de `maxStaff` ;
 * - les Gérants et collaborateurs actifs sont inclus dans `maxStaff` ;
 * - les Gérants actifs comptent dans `maxManagerAccounts` ;
 * - les collaborateurs suspendus ne sont jamais supprimés (ils sortent du
 *   compteur, mais l'historique reste consultable après un downgrade).
 */
import type {
  FeatureKey,
  HairyCutDatabase,
  Organization,
  SubscriptionPlan,
} from '../types/domain';
import { getPlanCatalogEntry, resolvePlanFeatures } from './featureCatalog';

export type EffectiveSubscriptionStatus =
  | 'trial'
  | 'active'
  | 'past_due'
  | 'expired'
  | 'suspended'
  | 'cancelled';

export interface PlanQuotaUsage {
  maxEstablishments: number;
  usedEstablishments: number;
  maxStaff: number;
  usedStaff: number;
  maxManagerAccounts: number;
  usedManagers: number;
}

export interface OrganizationEntitlements {
  organizationId: string | null;
  plan: SubscriptionPlan | null;
  effectiveStatus: EffectiveSubscriptionStatus;
  isBlocked: boolean;
  /** Fonctionnalités du plan si l'abonnement n'est pas bloqué, sinon aucune. */
  features: FeatureKey[];
  quotas: PlanQuotaUsage | null;
  /** True quand organisation/plan inconnus : aucun contrôle (compatibilité données historiques). */
  unlimited: boolean;
}

function organizationEstablishmentIds(db: HairyCutDatabase, organizationId: string): Set<string> {
  return new Set(
    db.establishments.filter((e) => e.organizationId === organizationId).map((e) => e.id)
  );
}

export function countOrganizationEstablishments(db: HairyCutDatabase, organizationId: string): number {
  return db.establishments.filter(
    (e) => e.organizationId === organizationId && e.status === 'active'
  ).length;
}

export function countOrganizationStaff(db: HairyCutDatabase, organizationId: string): number {
  const establishmentIds = organizationEstablishmentIds(db, organizationId);
  return db.staff.filter(
    (m) => establishmentIds.has(m.establishmentId) && m.active && m.role !== 'owner'
  ).length;
}

export function countOrganizationManagers(db: HairyCutDatabase, organizationId: string): number {
  const establishmentIds = organizationEstablishmentIds(db, organizationId);
  return db.staff.filter(
    (m) => establishmentIds.has(m.establishmentId) && m.active && m.role === 'manager'
  ).length;
}

/**
 * Miroir client de computeEffectiveSubscription (serveur) : utilisé seulement
 * quand le statut effectif serveur n'est pas disponible (mode démo local).
 */
export function computeClientEffectiveStatus(
  organization: Pick<Organization, 'subscriptionStatus' | 'subscriptionRenewsAt' | 'gracePeriodDays' | 'status'>,
  now: Date = new Date()
): EffectiveSubscriptionStatus {
  if (organization.status === 'suspended' || organization.subscriptionStatus === 'suspended') {
    return 'suspended';
  }
  if (organization.subscriptionStatus === 'cancelled') return 'cancelled';
  const renewsAt = new Date(organization.subscriptionRenewsAt);
  const graceEndsAt = renewsAt.getTime() + (organization.gracePeriodDays || 0) * 86400_000;
  if (now.getTime() > graceEndsAt) return 'expired';
  if (now.getTime() > renewsAt.getTime()) return 'past_due';
  return organization.subscriptionStatus;
}

export function getOrganizationEntitlements(
  db: HairyCutDatabase,
  organizationId: string | null | undefined,
  options?: { effectiveStatus?: string; now?: Date }
): OrganizationEntitlements {
  const organization = organizationId
    ? db.organizations.find((o) => o.id === organizationId)
    : undefined;
  const plan = organization
    ? (db.plans.find((p) => p.id === organization.subscriptionPlanId) ?? null)
    : null;

  if (!organization || !plan) {
    return {
      organizationId: organization?.id ?? null,
      plan: null,
      effectiveStatus: 'active',
      isBlocked: false,
      features: [],
      quotas: null,
      unlimited: true,
    };
  }

  const rawStatus = options?.effectiveStatus ?? computeClientEffectiveStatus(organization, options?.now);
  const effectiveStatus = (
    ['trial', 'active', 'past_due', 'expired', 'suspended', 'cancelled'].includes(rawStatus)
      ? rawStatus
      : 'active'
  ) as EffectiveSubscriptionStatus;
  const isBlocked =
    effectiveStatus === 'expired' || effectiveStatus === 'suspended' || effectiveStatus === 'cancelled';
  const catalogEntry = getPlanCatalogEntry(plan.id);

  return {
    organizationId: organization.id,
    plan,
    effectiveStatus,
    isBlocked,
    features: isBlocked ? [] : resolvePlanFeatures(plan),
    quotas: {
      maxEstablishments: plan.maxEstablishments,
      usedEstablishments: countOrganizationEstablishments(db, organization.id),
      maxStaff: plan.maxStaff,
      usedStaff: countOrganizationStaff(db, organization.id),
      maxManagerAccounts: plan.maxManagerAccounts ?? catalogEntry?.maxManagerAccounts ?? 1,
      usedManagers: countOrganizationManagers(db, organization.id),
    },
    unlimited: false,
  };
}

export function isFeatureEnabled(entitlements: OrganizationEntitlements, feature: FeatureKey): boolean {
  if (entitlements.unlimited) return true;
  return entitlements.features.includes(feature);
}

export type QuotaKey = 'maxEstablishments' | 'maxStaff' | 'maxManagerAccounts';

export function isQuotaAvailable(
  entitlements: OrganizationEntitlements,
  quota: QuotaKey,
  extraPending = 0
): boolean {
  if (entitlements.unlimited || !entitlements.quotas) return true;
  const quotas = entitlements.quotas;
  if (quota === 'maxEstablishments') return quotas.usedEstablishments + extraPending < quotas.maxEstablishments;
  if (quota === 'maxStaff') return quotas.usedStaff + extraPending < quotas.maxStaff;
  return quotas.usedManagers + extraPending < quotas.maxManagerAccounts;
}
