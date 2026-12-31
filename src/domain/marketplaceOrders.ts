/**
 * Cycle de vie des sous-commandes marketplace : libellés FR, transitions
 * autorisées et progression de suivi. La table de transitions est
 * **identique** à celle du serveur (`server/tenantResources.ts`) afin que
 * les parcours local (démo) et API convergent — une transition hors table
 * est refusée des deux côtés.
 */
import type { OrderStatus, VendorSubOrder } from '../types/domain';

export const ORDER_STATUS_LABELS_FR: Record<OrderStatus, string> = {
  pending: 'En attente',
  confirmed: 'Confirmée',
  preparing: 'En préparation',
  ready: 'Prête',
  shipped: 'Expédiée',
  delivered: 'Livrée',
  return_requested: 'Retour demandé',
  cancelled: 'Annulée',
  refunded: 'Remboursée',
};

/** Chaîne nominale de traitement d'une sous-commande (suivi client). */
export const SUBORDER_FLOW: OrderStatus[] = [
  'pending',
  'confirmed',
  'preparing',
  'ready',
  'shipped',
  'delivered',
];

export const SUBORDER_FLOW_LABELS_FR: string[] = [
  'Reçue',
  'Confirmée',
  'En préparation',
  'Prête',
  'Expédiée',
  'Livrée',
];

/** Transitions autorisées (miroir exact de `SUBORDER_TRANSITIONS` serveur). */
export const SUBORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready', 'shipped', 'cancelled'],
  ready: ['shipped', 'delivered', 'cancelled'],
  shipped: ['delivered'],
  delivered: ['return_requested', 'refunded'],
  return_requested: ['refunded', 'delivered'],
  cancelled: [],
  refunded: [],
};

export function canTransitionSubOrder(from: OrderStatus, to: OrderStatus): boolean {
  return (SUBORDER_TRANSITIONS[from] ?? []).includes(to);
}

/** Le client peut annuler sa sous-commande tant qu'elle n'est pas en préparation avancée. */
export const CUSTOMER_CANCELLABLE_STATUSES: OrderStatus[] = ['pending', 'confirmed'];

export function canCustomerCancelSubOrder(status: OrderStatus): boolean {
  return CUSTOMER_CANCELLABLE_STATUSES.includes(status);
}

/** Disponibilité confirmée (webmaster ou confirmation du salon) : préparation autorisée. */
export function isSubOrderAvailabilityVerified(
  sub: Pick<VendorSubOrder, 'availabilityOutcome'>
): boolean {
  return sub.availabilityOutcome === 'available';
}

export const AVAILABILITY_OUTCOME_LABELS_FR: Record<'available' | 'unavailable', string> = {
  available: 'Disponibilité vérifiée',
  unavailable: 'Produit indisponible',
};

/** Index dans la chaîne nominale (0..5), -1 pour les statuts terminaux hors chaîne. */
export function subOrderProgressIndex(status: OrderStatus): number {
  return SUBORDER_FLOW.indexOf(status);
}
