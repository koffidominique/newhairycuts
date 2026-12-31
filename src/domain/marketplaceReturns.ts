/**
 * Retours marketplace : éligibilité (sous-commande livrée), lecture des
 * demandes et libellés. La création et la décision passent par le store
 * (`requestSubOrderReturn` / `decideSubOrderReturn`) — mêmes conventions
 * que les avis et l'annulation client (mutations persistées via l'état).
 */
import type { HairyCutDatabase, MarketplaceReturnRequest, OrderStatus } from '../types/domain';

/** Statuts de sous-commande pouvant faire l'objet d'une demande de retour. */
export const RETURN_REQUESTABLE_STATUSES: OrderStatus[] = ['delivered'];

export function canRequestSubOrderReturn(status: OrderStatus): boolean {
  return RETURN_REQUESTABLE_STATUSES.includes(status);
}

export const RETURN_REQUEST_STATUS_LABELS_FR: Record<MarketplaceReturnRequest['status'], string> = {
  pending: 'En attente du salon',
  approved: 'Retour accepté',
  rejected: 'Retour refusé',
};

/** Demande la plus récente pour une sous-commande, le cas échéant. */
export function getSubOrderReturn(
  db: HairyCutDatabase,
  subOrderId: string
): MarketplaceReturnRequest | null {
  const found = (db.marketplaceReturns ?? [])
    .filter((request) => request.subOrderId === subOrderId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return found[0] ?? null;
}

export function hasPendingReturn(db: HairyCutDatabase, subOrderId: string): boolean {
  return (db.marketplaceReturns ?? []).some(
    (request) => request.subOrderId === subOrderId && request.status === 'pending'
  );
}

/** Demandes d'un salon (vendeur), les plus récentes d'abord. */
export function listEstablishmentReturns(
  db: HairyCutDatabase,
  establishmentId: string,
  status?: MarketplaceReturnRequest['status']
): MarketplaceReturnRequest[] {
  return (db.marketplaceReturns ?? [])
    .filter(
      (request) =>
        request.establishmentId === establishmentId && (!status || request.status === status)
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
