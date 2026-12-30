/**
 * Portes d'accès UI (Phase 4) — états explicites et identiques partout :
 * - disponible : le contenu est rendu ;
 * - verrouillé pour le Owner : carte de mise à niveau (plan requis nommé) ;
 * - masqué pour le Gérant : rien n'est rendu (pas d'aperçu commercial) ;
 * - permission insuffisante : rien (sauf repli explicite fourni).
 *
 * Ces portes sont un confort d'interface : l'autorité reste le serveur
 * (moteur d'entitlements Phase 2), qui rejette toute action hors droits.
 */
import type { ReactNode } from 'react';
import { Lock, ShieldAlert } from 'lucide-react';
import type {
  EstablishmentRole,
  FeatureKey,
  Permission,
  StaffMember,
  SubscriptionPlan,
} from '../../types/domain';
import {
  isFeatureEnabled,
  isQuotaAvailable,
  type OrganizationEntitlements,
  type QuotaKey,
} from '../../domain/entitlements';
import { FEATURE_LABELS, lowestPlanWithFeature } from '../../domain/featureCatalog';
import { hasPermission } from '../../config/permissions';
import { ElevatedCard, MotionButton } from '../ui/MotionPrimitives';

interface FeatureGateProps {
  feature: FeatureKey;
  entitlements: OrganizationEntitlements;
  role: EstablishmentRole;
  plans?: SubscriptionPlan[];
  /** Navigation vers l'écran d'abonnement (Paramètres) — Owner uniquement. */
  onUpgrade?: () => void;
  children: ReactNode;
}

export function FeatureGate({ feature, entitlements, role, plans, onUpgrade, children }: FeatureGateProps) {
  if (isFeatureEnabled(entitlements, feature)) return <>{children}</>;
  if (role !== 'owner') return null; // Masqué pour les non-propriétaires.

  const requiredPlan = plans ? lowestPlanWithFeature(feature, plans) : null;
  return (
    <ElevatedCard interactive={false} className="p-6 text-center space-y-3 border-dashed">
      <div className="mx-auto w-11 h-11 rounded-full bg-surface-2 flex items-center justify-center">
        <Lock className="w-5 h-5 text-ink" />
      </div>
      <h3 className="text-base font-bold">{FEATURE_LABELS[feature]}</h3>
      <p className="text-sm text-ink max-w-md mx-auto">
        Cette fonctionnalité est incluse dans le plan{' '}
        <strong>{requiredPlan ? requiredPlan.name : 'supérieur'}</strong>
        {requiredPlan ? ` (${requiredPlan.monthlyPriceXof > 0 ? `${requiredPlan.monthlyPriceXof.toLocaleString('fr-FR')} FCFA/mois` : 'offre supérieure'})` : ''}
        {' '}de votre organisation. Passez au plan supérieur pour l’activer — vos données existantes sont conservées.
      </p>
      {onUpgrade && (
        <MotionButton variant="accent" size="sm" onClick={onUpgrade}>
          Voir les plans
        </MotionButton>
      )}
    </ElevatedCard>
  );
}

interface PermissionGateProps {
  permission: Permission;
  role: EstablishmentRole;
  staff?: Pick<StaffMember, 'customPermissions'> | StaffMember | null;
  /** Rendu quand la permission manque (par défaut : rien). */
  fallback?: ReactNode;
  children: ReactNode;
}

export function PermissionGate({ permission, role, staff, fallback = null, children }: PermissionGateProps) {
  if (hasPermission(role, permission, staff ?? undefined)) return <>{children}</>;
  return <>{fallback}</>;
}

const QUOTA_LABELS: Record<QuotaKey, string> = {
  maxEstablishments: 'Établissements',
  maxStaff: 'Équipe',
  maxManagerAccounts: 'Comptes Gérants',
};

function quotaUsed(entitlements: OrganizationEntitlements, quota: QuotaKey): number {
  if (!entitlements.quotas) return 0;
  if (quota === 'maxEstablishments') return entitlements.quotas.usedEstablishments;
  if (quota === 'maxStaff') return entitlements.quotas.usedStaff;
  return entitlements.quotas.usedManagers;
}

function quotaLimit(entitlements: OrganizationEntitlements, quota: QuotaKey): number {
  if (!entitlements.quotas) return Number.POSITIVE_INFINITY;
  if (quota === 'maxEstablishments') return entitlements.quotas.maxEstablishments;
  if (quota === 'maxStaff') return entitlements.quotas.maxStaff;
  return entitlements.quotas.maxManagerAccounts;
}

export interface PlanQuotaGateState {
  available: boolean;
  /** Raison lisible quand le quota est plein (sinon null). */
  reason: string | null;
}

interface PlanQuotaGateProps {
  entitlements: OrganizationEntitlements;
  quota: QuotaKey;
  /** Places déjà réservées hors compteur (invitations en attente…). */
  pending?: number;
  children: (state: PlanQuotaGateState) => ReactNode;
}

/** Porte de quota : l'appelant rend son action avec `available` (ex. bouton désactivé + raison). */
export function PlanQuotaGate({ entitlements, quota, pending = 0, children }: PlanQuotaGateProps) {
  const available = isQuotaAvailable(entitlements, quota, pending);
  const reason = available
    ? null
    : `Quota ${QUOTA_LABELS[quota].toLowerCase()} atteint (${quotaUsed(entitlements, quota)}/${quotaLimit(entitlements, quota)}) — passez à un plan supérieur.`;
  return <>{children({ available, reason })}</>;
}

interface InsufficientPermissionNoticeProps {
  label?: string;
}

/** Avis générique quand le rôle courant n'a pas la permission requise. */
export function InsufficientPermissionNotice({ label }: InsufficientPermissionNoticeProps) {
  return (
    <ElevatedCard interactive={false} className="p-5 flex items-start gap-3">
      <ShieldAlert className="w-5 h-5 text-warning shrink-0 mt-0.5" />
      <div>
        <h3 className="text-sm font-bold">Accès restreint</h3>
        <p className="text-xs text-ink mt-1">
          {label ??
            'Votre rôle ne dispose pas de la permission nécessaire pour cette action. Contactez le propriétaire si vous pensez qu’il s’agit d’une erreur.'}
        </p>
      </div>
    </ElevatedCard>
  );
}
