/**
 * Compatibilité ascendante : la matrice de permissions est désormais définie
 * dans `src/domain/permissions.ts` et partagée avec le serveur (RoaDV2 §32).
 */
import type { EstablishmentRole, Permission } from '../types/domain';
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

export function hasPermission(role: EstablishmentRole, permission: Permission): boolean {
  return ROLE_PERMISSION_MATRIX[role].includes(permission);
}
