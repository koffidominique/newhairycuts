/**
 * Ajout au panier marketplace en quantité (fiche produit) : plafonne la
 * quantité demandée au stock disponible, en tenant compte de ce qui est
 * déjà dans le panier. Fonction pure, testée — l'UI ne fait qu'appliquer
 * le résultat et notifier le client.
 */

export interface CartAdditionResult {
  /** Quantité demandée (sanitisée : entier ≥ 0). */
  requestedQty: number;
  /** Quantité réellement ajoutable avant d'atteindre le stock (0 si le stock est déjà épuisé dans le panier). */
  addedQty: number;
  /** Quantité finale de l'article dans le panier. */
  cartQty: number;
  /** Vrai si la demande a dû être réduite (stock insuffisant). */
  capped: boolean;
}

export function resolveCartAddition(
  currentQty: number,
  stockQty: number,
  requestedQty: number
): CartAdditionResult {
  const stock = Math.max(0, Math.floor(stockQty));
  const current = Math.max(0, Math.floor(currentQty));
  const requested = Math.max(0, Math.floor(requestedQty));
  const addedQty = Math.max(0, Math.min(requested, stock - current));
  return {
    requestedQty: requested,
    addedQty,
    cartQty: current + addedQty,
    capped: addedQty < requested,
  };
}
