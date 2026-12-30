/**
 * Catalogue central des fonctionnalités et des forfaits HairyCut (source de vérité).
 *
 * - `FEATURE_LABELS` : libellés FR de chaque fonctionnalité.
 * - `PLAN_CATALOG` : tarifs initiaux, quotas et fonctionnalités par défaut des
 *   quatre plans (trial / essentiel / pro / reseau). Le SuperAdmin peut ensuite
 *   modifier prix, quotas et fonctionnalités sans toucher au code (les valeurs
 *   persistées dans l'état priment ; le catalogue sert de défaut et de repli).
 * - `resolvePlanFeatures` : adaptateur de compatibilité — les anciens drapeaux
 *   `marketplaceEnabled` / `advancedReportsEnabled` restent interprétés.
 */
import type { FeatureKey, SubscriptionPlan, SubscriptionPlanId } from '../types/domain';

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  'dashboard.basic': 'Tableau de bord quotidien',
  pos: 'Caisse POS & encaissements',
  tickets: 'Tickets & historique des ventes',
  'cash.closing': 'Clôture de caisse',
  'services.management': 'Prestations & tarifs',
  'customers.management': 'Gestion des clients',
  booking: 'Rendez-vous & calendrier',
  queue: 'File d’attente',
  'team.basic': 'Gestion de l’équipe (base)',
  'manager.accounts': 'Compte Gérant indépendant',
  'team.advanced': 'Gestion avancée de l’équipe & performances',
  'planning.advanced': 'Plannings détaillés & affectations',
  commissions: 'Commissions des collaborateurs',
  'inventory.basic': 'Stocks (base)',
  'inventory.advanced': 'Stocks avancés & mouvements',
  'finance.basic': 'Finances opérationnelles',
  'finance.advanced': 'Rapports financiers avancés',
  'reports.advanced': 'Rapports de rentabilité avancés',
  marketplace: 'Boutique marketplace',
  'customer.loyalty': 'Fidélité & fiches clients détaillées',
  'marketing.campaigns': 'Campagnes marketing',
  exports: 'Exports CSV',
  'multi.establishment': 'Multi-établissements',
  'network.analytics': 'Pilotage réseau consolidé',
  'permissions.custom': 'Accès personnalisés du Gérant',
  'audit.advanced': 'Journal d’audit avancé',
  'support.priority': 'Support prioritaire',
  'showcase.gallery': 'Galerie vitrine du salon (réalisations)',
  'showcase.featured': 'Réalisations « à la une » dans la galerie vitrine',
};

export const ALL_FEATURE_KEYS = Object.keys(FEATURE_LABELS) as FeatureKey[];

export interface PlanCatalogEntry {
  id: SubscriptionPlanId;
  name: string;
  description: string;
  monthlyPriceXof: number;
  trialDays: number;
  maxEstablishments: number;
  maxStaff: number;
  maxManagerAccounts: number;
  marketplaceEnabled: boolean;
  advancedReportsEnabled: boolean;
  visible: boolean;
  recommended: boolean;
  sortOrder: number;
  features: FeatureKey[];
}

const BASE_FEATURES: FeatureKey[] = [
  'dashboard.basic',
  'pos',
  'tickets',
  'cash.closing',
  'services.management',
  'customers.management',
  'booking',
  'queue',
  'team.basic',
  'manager.accounts',
  'inventory.basic',
  'finance.basic',
];

const ESSENTIEL_FEATURES: FeatureKey[] = [
  ...BASE_FEATURES,
  'commissions',
  // Décision produit : le contrôle des accès du Gérant par l'owner est une
  // fonction de sécurité de base (dès Essentiel), pas une option réseau.
  'permissions.custom',
];

const PRO_FEATURES: FeatureKey[] = [
  ...ESSENTIEL_FEATURES,
  'team.advanced',
  'planning.advanced',
  'inventory.advanced',
  'finance.advanced',
  'reports.advanced',
  'marketplace',
  'customer.loyalty',
  'exports',
  'multi.establishment',
  'showcase.gallery',
];

export const PLAN_CATALOG: PlanCatalogEntry[] = [
  {
    id: 'trial',
    name: 'Essai gratuit',
    description: 'Découverte complète du logiciel pendant 14 jours, sans engagement.',
    monthlyPriceXof: 0,
    trialDays: 14,
    maxEstablishments: 1,
    maxStaff: 3,
    maxManagerAccounts: 1,
    marketplaceEnabled: false,
    advancedReportsEnabled: false,
    visible: true,
    recommended: false,
    sortOrder: 1,
    features: BASE_FEATURES,
  },
  {
    id: 'essentiel',
    name: 'Essentiel',
    description: 'Idéal pour un salon indépendant : caisse, tickets, calendrier et équipe.',
    monthlyPriceXof: 9900,
    trialDays: 14,
    maxEstablishments: 1,
    maxStaff: 6,
    maxManagerAccounts: 1,
    marketplaceEnabled: false,
    advancedReportsEnabled: false,
    visible: true,
    recommended: false,
    sortOrder: 2,
    features: ESSENTIEL_FEATURES,
  },
  {
    id: 'pro',
    name: 'Pro',
    description: 'Salons structurés : stocks avancés, commissions, marketplace et rapports.',
    monthlyPriceXof: 29900,
    trialDays: 14,
    maxEstablishments: 3,
    maxStaff: 20,
    maxManagerAccounts: 3,
    marketplaceEnabled: true,
    advancedReportsEnabled: true,
    visible: true,
    recommended: true,
    sortOrder: 3,
    features: PRO_FEATURES,
  },
  {
    id: 'reseau',
    name: 'Réseau',
    description: 'Groupes et franchises : pilotage consolidé de plusieurs établissements.',
    monthlyPriceXof: 69900,
    trialDays: 14,
    maxEstablishments: 15,
    maxStaff: 100,
    maxManagerAccounts: 15,
    marketplaceEnabled: true,
    advancedReportsEnabled: true,
    visible: true,
    recommended: false,
    sortOrder: 4,
    features: [
      ...PRO_FEATURES,
      'network.analytics',
      'marketing.campaigns',
      'audit.advanced',
      'support.priority',
      'showcase.featured',
    ],
  },
];

export function getPlanCatalogEntry(planId: string): PlanCatalogEntry | undefined {
  return PLAN_CATALOG.find((entry) => entry.id === planId);
}

/**
 * Fonctionnalités effectives d'un plan persisté :
 * - si `features` est défini (même vide), il fait foi ;
 * - sinon, défauts du catalogue pour cet identifiant ;
 * - les anciens drapeaux restent honorés en union (compatibilité ascendante).
 */
export function resolvePlanFeatures(
  plan: Pick<SubscriptionPlan, 'id' | 'features' | 'marketplaceEnabled' | 'advancedReportsEnabled'>
): FeatureKey[] {
  const resolved = new Set<FeatureKey>(plan.features ?? getPlanCatalogEntry(plan.id)?.features ?? []);
  if (plan.marketplaceEnabled) resolved.add('marketplace');
  if (plan.advancedReportsEnabled) {
    resolved.add('reports.advanced');
    resolved.add('inventory.advanced');
    resolved.add('finance.advanced');
  }
  return ALL_FEATURE_KEYS.filter((feature) => resolved.has(feature));
}

/** Plan le plus bas (ordre commercial) incluant une fonctionnalité, pour les écrans de mise à niveau. */
export function lowestPlanWithFeature(
  feature: FeatureKey,
  plans: SubscriptionPlan[]
): SubscriptionPlan | null {
  const candidates = [...plans]
    .filter((plan) => plan.visible && !plan.archived)
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return candidates.find((plan) => resolvePlanFeatures(plan).includes(feature)) ?? null;
}
