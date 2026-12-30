/**
 * Compatibilité ascendante : la matrice de permissions est désormais définie
 * dans `src/domain/permissions.ts` et partagée avec le serveur (RoaDV2 §32).
 *
 * Le Gérant (« manager ») dispose par défaut de la matrice de son rôle,
 * **restreinte** si le Propriétaire lui a défini des accès personnalisés
 * (`StaffMember.customPermissions`) : un accès personnalisé ne peut jamais
 * étendre les droits au-delà du rôle (moindre privilège, comme côté serveur).
 */
import type { EstablishmentRole, Permission, SalonNavSection, StaffMember } from '../types/domain';
import { ROLE_PERMISSION_MAP } from '../domain/permissions';

export const ESTABLISHMENT_ROLE_LABELS: Record<EstablishmentRole, string> = {
  owner: 'Propriétaire',
  manager: 'Gérant',
  supervisor: 'Superviseur',
  cashier: 'Caissier',
  stylist: 'Coiffeur',
  inventory_manager: 'Stockiste',
};

export const ROLE_PERMISSION_MATRIX: Record<EstablishmentRole, Permission[]> = {
  owner: ROLE_PERMISSION_MAP.owner,
  manager: ROLE_PERMISSION_MAP.manager,
  supervisor: ROLE_PERMISSION_MAP.supervisor,
  cashier: ROLE_PERMISSION_MAP.cashier,
  stylist: ROLE_PERMISSION_MAP.stylist,
  inventory_manager: ROLE_PERMISSION_MAP.inventory_manager,
};

/**
 * Vérifie une permission pour un rôle, en tenant compte des accès
 * personnalisés du membre quand ils sont définis (cas du Gérant) :
 * le droit effectif est alors l'intersection matrice du rôle ∩ personnalisés.
 */
export function hasPermission(
  role: EstablishmentRole,
  permission: Permission,
  staff?: Pick<StaffMember, 'customPermissions'> | null
): boolean {
  if (!ROLE_PERMISSION_MATRIX[role].includes(permission)) return false;
  if (staff && Array.isArray(staff.customPermissions)) {
    return staff.customPermissions.includes(permission);
  }
  return true;
}

/** Permissions effectivement accordées à un membre (matrice du rôle, restreinte si personnalisée). */
export function getEffectivePermissions(
  role: EstablishmentRole,
  staff?: Pick<StaffMember, 'customPermissions'> | null
): Permission[] {
  return ROLE_PERMISSION_MATRIX[role].filter((permission) => hasPermission(role, permission, staff));
}

/** Catalogue des fonctionnalités accordables au Gérant, libellés FR pour l'écran de configuration. */
export const PERMISSION_CATALOG: { permission: Permission; label: string; group: string }[] = [
  { permission: 'dashboard.view', label: 'Voir le tableau de bord', group: 'Tableau de bord' },
  { permission: 'establishment.view', label: 'Voir les informations du salon', group: 'Établissement' },
  { permission: 'establishment.update', label: 'Modifier le salon', group: 'Établissement' },
  { permission: 'bookings.view', label: 'Voir les rendez-vous', group: 'Réservations' },
  { permission: 'bookings.create', label: 'Créer des rendez-vous', group: 'Réservations' },
  { permission: 'bookings.update', label: 'Modifier les rendez-vous', group: 'Réservations' },
  { permission: 'bookings.cancel', label: 'Annuler des rendez-vous', group: 'Réservations' },
  { permission: 'sales.view', label: 'Voir les ventes et tickets', group: 'Ventes & caisse' },
  { permission: 'sales.create', label: 'Encaisser des ventes', group: 'Ventes & caisse' },
  { permission: 'sales.validate', label: 'Valider les ventes', group: 'Ventes & caisse' },
  { permission: 'sales.refund', label: 'Rembourser des tickets', group: 'Ventes & caisse' },
  { permission: 'sales.discount', label: 'Accorder des remises', group: 'Ventes & caisse' },
  { permission: 'cash.view', label: 'Voir la caisse', group: 'Ventes & caisse' },
  { permission: 'cash.open', label: 'Ouvrir la session de caisse', group: 'Ventes & caisse' },
  { permission: 'cash.close', label: 'Clôturer la caisse', group: 'Ventes & caisse' },
  { permission: 'services.view', label: 'Voir les prestations', group: 'Prestations' },
  { permission: 'services.create', label: 'Créer des prestations', group: 'Prestations' },
  { permission: 'services.update', label: 'Modifier les prestations', group: 'Prestations' },
  { permission: 'services.delete', label: 'Supprimer des prestations', group: 'Prestations' },
  { permission: 'customers.view', label: 'Voir les clients', group: 'Clients' },
  { permission: 'customers.create', label: 'Créer des clients', group: 'Clients' },
  { permission: 'customers.update', label: 'Modifier les clients', group: 'Clients' },
  { permission: 'staff.view', label: 'Voir l’équipe', group: 'Équipe' },
  { permission: 'staff.create', label: 'Ajouter des membres', group: 'Équipe' },
  { permission: 'staff.update', label: 'Modifier les membres', group: 'Équipe' },
  { permission: 'staff.suspend', label: 'Suspendre des membres', group: 'Équipe' },
  { permission: 'staff.manager_invite', label: 'Inviter un gérant (compte utilisateur)', group: 'Équipe' },
  { permission: 'inventory.view', label: 'Voir les stocks', group: 'Stocks' },
  { permission: 'inventory.update', label: 'Ajuster les stocks', group: 'Stocks' },
  { permission: 'finance.view', label: 'Voir les finances', group: 'Finances' },
  { permission: 'finance.expenses.manage', label: 'Gérer les dépenses', group: 'Finances' },
  { permission: 'finance.reports.view', label: 'Voir les rapports financiers', group: 'Finances' },
  { permission: 'finance.reports.advanced', label: 'Rapports de rentabilité avancés', group: 'Finances' },
  { permission: 'subscriptions.view', label: 'Voir l’abonnement', group: 'Abonnement' },
  { permission: 'subscriptions.manage', label: 'Gérer l’abonnement', group: 'Abonnement' },
  { permission: 'marketplace.manage', label: 'Gérer la boutique', group: 'Boutique' },
  { permission: 'permissions.manage', label: 'Gérer les accès des membres', group: 'Administration' },
  { permission: 'audit.view', label: 'Voir le journal d’audit', group: 'Administration' },
];

export const PERMISSION_LABELS: Record<Permission, string> = Object.fromEntries(
  PERMISSION_CATALOG.map((entry) => [entry.permission, entry.label])
) as Record<Permission, string>;

/**
 * Permission requise pour ouvrir chaque section du dashboard salon.
 * `null` = toujours visible (messagerie, tâches & power-ups : ouverts à toute l'équipe).
 */
export const SALON_SECTION_PERMISSIONS: Record<SalonNavSection, Permission | null> = {
  overview: 'dashboard.view',
  pos: 'sales.view',
  tickets: 'sales.view',
  calendar: 'bookings.view',
  queue: 'dashboard.view',
  tasks: null,
  services: 'services.view',
  customers: 'customers.view',
  team: 'staff.view',
  inventory: 'inventory.view',
  finance: 'finance.view',
  boutique: 'marketplace.manage',
  chat: null,
  onboarding: 'establishment.update',
  gallery: 'services.update',
  settings: 'subscriptions.view',
};

/**
 * Le filtrage par accès personnalisés ne concerne que le Gérant : les autres
 * rôles conservent la navigation historique complète de l'application.
 */
export function canAccessSalonSection(
  role: EstablishmentRole,
  section: SalonNavSection,
  staff?: Pick<StaffMember, 'customPermissions'> | null
): boolean {
  if (role !== 'manager') return true;
  const requiredPermission = SALON_SECTION_PERMISSIONS[section];
  return !requiredPermission || hasPermission(role, requiredPermission, staff);
}
