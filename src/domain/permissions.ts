/**
 * Matrice de permissions centralisée (RoaDV2 §7.3, §15.5, §23).
 * Conservée compatible avec `src/config/permissions.ts` pour ne pas casser l'existant.
 */
import type { EstablishmentRole, Permission } from '../types/domain';

/** Rôles supplémentaires demandés par RoaDV2 §7.3, ajoutés sans altérer les rôles existants. */
export type AdditionalEstablishmentRole = 'receptionist' | 'hairdresser';
export type AnyEstablishmentRole = EstablishmentRole | AdditionalEstablishmentRole;

export type AdminRole =
  | 'super_admin'
  | 'salons_manager'
  | 'subscriptions_manager'
  | 'orders_manager'
  | 'logistics_manager'
  | 'finance_manager'
  | 'product_moderator'
  | 'cms_editor'
  | 'support_agent';

export type AdminPermission =
  | 'admin.salons.review'
  | 'admin.salons.suspend'
  | 'admin.salons.impersonate'
  | 'admin.subscriptions.manage'
  | 'admin.plans.manage'
  | 'admin.products.moderate'
  | 'admin.orders.manage'
  | 'admin.deliveries.manage'
  | 'admin.payments.record'
  | 'admin.settlements.manage'
  | 'admin.cms.manage'
  | 'admin.blog.manage'
  | 'admin.users.manage'
  | 'admin.audit.view'
  | 'admin.settings.manage'
  | 'admin.commercial.manage'
  | 'admin.support.manage';

export const ALL_ADMIN_PERMISSIONS: AdminPermission[] = [
  'admin.salons.review',
  'admin.salons.suspend',
  'admin.salons.impersonate',
  'admin.subscriptions.manage',
  'admin.plans.manage',
  'admin.products.moderate',
  'admin.orders.manage',
  'admin.deliveries.manage',
  'admin.payments.record',
  'admin.settlements.manage',
  'admin.cms.manage',
  'admin.blog.manage',
  'admin.users.manage',
  'admin.audit.view',
  'admin.settings.manage',
  'admin.commercial.manage',
  'admin.support.manage',
];

/** Permissions explicitement attribuées à chaque rôle administratif limité (§15.5). */
export const ADMIN_ROLE_PERMISSIONS: Record<AdminRole, AdminPermission[]> = {
  super_admin: ALL_ADMIN_PERMISSIONS,
  salons_manager: ['admin.salons.review', 'admin.salons.suspend', 'admin.audit.view'],
  subscriptions_manager: ['admin.subscriptions.manage', 'admin.plans.manage', 'admin.audit.view'],
  orders_manager: ['admin.orders.manage', 'admin.support.manage', 'admin.audit.view'],
  logistics_manager: ['admin.deliveries.manage', 'admin.orders.manage', 'admin.audit.view'],
  finance_manager: [
    'admin.payments.record',
    'admin.settlements.manage',
    'admin.orders.manage',
    'admin.audit.view',
  ],
  product_moderator: ['admin.products.moderate', 'admin.audit.view'],
  cms_editor: ['admin.cms.manage', 'admin.blog.manage'],
  support_agent: ['admin.support.manage', 'admin.orders.manage'],
};

export const ADMIN_ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: 'SuperAdmin',
  salons_manager: 'Responsable des salons',
  subscriptions_manager: 'Responsable des abonnements',
  orders_manager: 'Responsable des commandes',
  logistics_manager: 'Responsable logistique',
  finance_manager: 'Responsable financier',
  product_moderator: 'Modérateur produits',
  cms_editor: 'Éditeur CMS',
  support_agent: 'Support client',
};

export function hasAdminPermission(role: AdminRole, permission: AdminPermission): boolean {
  return ADMIN_ROLE_PERMISSIONS[role].includes(permission);
}

/** Normalise les libellés RoaDV2 en majuscules vers les valeurs historiques du dépôt. */
export function normalizeEstablishmentRole(raw: string): AnyEstablishmentRole {
  switch (raw.trim().toLowerCase()) {
    case 'owner':
    case 'proprietaire':
      return 'owner';
    case 'manager':
    case 'gerant':
      return 'manager';
    case 'receptionist':
    case 'receptionniste':
      return 'receptionist';
    case 'supervisor':
    case 'superviseur':
      return 'supervisor';
    case 'hairdresser':
    case 'coiffeur':
    case 'stylist':
      return 'stylist';
    case 'cashier':
    case 'caissier':
      return 'cashier';
    case 'inventory_manager':
    case 'stockiste':
      return 'inventory_manager';
    default:
      throw new Error(`Rôle établissement inconnu: ${raw}`);
  }
}

const BASE_ROLE_PERMISSIONS: Record<AnyEstablishmentRole, Permission[]> = {
  owner: [
    'dashboard.view', 'establishment.view', 'establishment.update',
    'bookings.view', 'bookings.create', 'bookings.update', 'bookings.cancel',
    'sales.view', 'sales.create', 'sales.validate', 'sales.refund', 'sales.discount',
    'cash.view', 'cash.open', 'cash.close',
    'services.view', 'services.create', 'services.update', 'services.delete',
    'customers.view', 'customers.create', 'customers.update',
    'staff.view', 'staff.create', 'staff.update', 'staff.suspend',
    'inventory.view', 'inventory.update',
    'finance.view', 'finance.expenses.manage', 'finance.reports.view',
    'subscriptions.view', 'subscriptions.manage', 'marketplace.manage',
    'staff.manager_invite', 'finance.reports.advanced', 'permissions.manage', 'audit.view',
  ],
  manager: [
    'dashboard.view', 'establishment.view', 'establishment.update',
    'bookings.view', 'bookings.create', 'bookings.update', 'bookings.cancel',
    'sales.view', 'sales.create', 'sales.validate', 'sales.refund', 'sales.discount',
    'cash.view', 'cash.open', 'cash.close',
    'services.view', 'services.create', 'services.update', 'services.delete',
    'customers.view', 'customers.create', 'customers.update',
    'staff.view', 'staff.create', 'staff.update', 'staff.suspend',
    'inventory.view', 'inventory.update',
    'finance.view', 'finance.expenses.manage', 'finance.reports.view',
    'subscriptions.view', 'marketplace.manage',
  ],
  supervisor: [
    'dashboard.view', 'establishment.view',
    'bookings.view', 'bookings.create', 'bookings.update', 'bookings.cancel',
    'sales.view', 'sales.create', 'sales.validate', 'sales.discount',
    'cash.view', 'cash.open', 'cash.close',
    'services.view',
    'customers.view', 'customers.create', 'customers.update',
    'staff.view', 'inventory.view', 'inventory.update', 'finance.view',
  ],
  receptionist: [
    'dashboard.view',
    'bookings.view', 'bookings.create', 'bookings.update', 'bookings.cancel',
    'sales.view', 'sales.create', 'sales.validate',
    'cash.view', 'cash.open', 'cash.close',
    'services.view',
    'customers.view', 'customers.create', 'customers.update',
    'inventory.view',
  ],
  cashier: [
    'dashboard.view',
    'bookings.view', 'bookings.create', 'bookings.update',
    'sales.view', 'sales.create', 'sales.validate',
    'cash.view', 'cash.open', 'cash.close',
    'services.view',
    'customers.view', 'customers.create',
    'inventory.view',
  ],
  stylist: [
    'dashboard.view',
    'bookings.view', 'services.view', 'customers.view', 'sales.create',
  ],
  hairdresser: [
    'dashboard.view',
    'bookings.view', 'services.view', 'customers.view', 'sales.create',
  ],
  inventory_manager: [
    'dashboard.view', 'inventory.view', 'inventory.update',
    'marketplace.manage', 'services.view',
  ],
};

export const ROLE_PERMISSION_MAP: Record<AnyEstablishmentRole, Permission[]> = BASE_ROLE_PERMISSIONS;

export function hasEstablishmentPermission(role: AnyEstablishmentRole, permission: Permission): boolean {
  return BASE_ROLE_PERMISSIONS[role].includes(permission);
}

export interface TenantMembership {
  establishmentId: string;
  organizationId: string;
  role: AnyEstablishmentRole;
  customPermissions?: Permission[];
  active: boolean;
}

export interface AccessContext {
  userId: string;
  adminRole?: AdminRole;
  memberships: TenantMembership[];
}

/**
 * Vérifie l'appartenance au tenant ET la permission demandée.
 * Une permission personnalisée ne peut jamais étendre les droits au-delà du rôle
 * dans les limites du plan ; elle ne peut que restreindre (principe du moindre privilège).
 */
export function canAccessEstablishment(
  context: AccessContext,
  establishmentId: string,
  permission?: Permission
): boolean {
  const membership = context.memberships.find(
    (m) => m.establishmentId === establishmentId && m.active
  );
  if (!membership) return false;
  if (!permission) return true;
  const roleAllows = hasEstablishmentPermission(membership.role, permission);
  if (membership.customPermissions && membership.customPermissions.length > 0) {
    return roleAllows && membership.customPermissions.includes(permission);
  }
  return roleAllows;
}

export function assertAccessToEstablishment(
  context: AccessContext,
  establishmentId: string,
  permission?: Permission
): TenantMembership {
  const membership = context.memberships.find(
    (m) => m.establishmentId === establishmentId && m.active
  );
  if (!membership) {
    throw new AuthorizationError('Accès refusé : établissement hors périmètre du compte.');
  }
  if (permission && !canAccessEstablishment(context, establishmentId, permission)) {
    throw new AuthorizationError(`Accès refusé : permission « ${permission} » manquante.`);
  }
  return membership;
}

export class AuthorizationError extends Error {
  readonly status = 403;
  constructor(message: string) {
    super(message);
    this.name = 'AuthorizationError';
  }
}
