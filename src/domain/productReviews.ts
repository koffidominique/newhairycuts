/**
 * Avis produits marketplace : éligibilité « achat vérifié » (le produit a
 * été expédié/livré au client), unicité par client et agrégation de la
 * note du produit. Fonctions pures — la persistance passe par le store
 * (`addProductReview`) comme les autres mutations client.
 */
import type {
  HairyCutDatabase,
  MarketplaceOrder,
  OrderStatus,
  ProductReview,
  VendorSubOrder,
} from '../types/domain';

/** Statuts de sous-commande qui ouvrent le droit de laisser un avis. */
export const REVIEWABLE_SUBORDER_STATUSES: OrderStatus[] = ['shipped', 'delivered'];

export interface ReviewCustomerIdentity {
  customerName?: string;
  customerPhone?: string;
  customerUserId?: string;
}

function phoneDigits(phone: string | undefined): string {
  return (phone ?? '').replace(/\D/g, '');
}

/** Clé stable d'unicité d'un avis par client (compte > téléphone > nom). */
export function reviewCustomerKey(identity: ReviewCustomerIdentity): string {
  if (identity.customerUserId) return `user:${identity.customerUserId}`;
  const digits = phoneDigits(identity.customerPhone);
  if (digits.length >= 8) return `tel:${digits}`;
  return `name:${(identity.customerName ?? '').trim().toLowerCase()}`;
}

export function orderMatchesCustomer(order: MarketplaceOrder, identity: ReviewCustomerIdentity): boolean {
  if (identity.customerUserId && order.customerUserId === identity.customerUserId) return true;
  const wanted = phoneDigits(identity.customerPhone);
  const orderPhone = phoneDigits(order.customerPhone);
  if (wanted.length >= 8 && orderPhone.length >= 8 && wanted.slice(-10) === orderPhone.slice(-10)) {
    return true;
  }
  const name = (identity.customerName ?? '').trim().toLowerCase();
  return name.length > 0 && order.customerName.trim().toLowerCase() === name;
}

export interface ReviewablePurchase {
  order: MarketplaceOrder;
  subOrder: VendorSubOrder;
}

/** Achat vérifié le plus récent autorisant un avis sur ce produit, le cas échéant. */
export function findReviewablePurchase(
  db: HairyCutDatabase,
  productId: string,
  identity: ReviewCustomerIdentity
): ReviewablePurchase | null {
  const candidates: ReviewablePurchase[] = [];
  for (const order of db.orders) {
    if (!orderMatchesCustomer(order, identity)) continue;
    for (const subOrder of order.subOrders) {
      if (!REVIEWABLE_SUBORDER_STATUSES.includes(subOrder.status)) continue;
      if (!subOrder.items.some((item) => item.productId === productId)) continue;
      candidates.push({ order, subOrder });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.order.createdAt.localeCompare(a.order.createdAt));
  return candidates[0];
}

export function getProductReviews(db: HairyCutDatabase, productId: string): ProductReview[] {
  return (db.productReviews ?? [])
    .filter((review) => review.productId === productId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function hasCustomerReviewed(
  db: HairyCutDatabase,
  productId: string,
  identity: ReviewCustomerIdentity
): boolean {
  const key = reviewCustomerKey(identity);
  return (db.productReviews ?? []).some(
    (review) => review.productId === productId && review.customerKey === key
  );
}

/** Moyenne des avis déposés sur le produit (null si aucun) — affichage fiche produit. */
export function productReviewsAverage(db: HairyCutDatabase, productId: string): number | null {
  const reviews = getProductReviews(db, productId);
  if (reviews.length === 0) return null;
  return Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length) * 10) / 10;
}

/**
 * Incorpore une nouvelle note à l'agrégat affiché du produit
 * (`rating`/`reviewCount`), qui inclut l'historique antérieur au système
 * d'avis : la moyenne pondérée préserve cette base sans la connaître.
 */
export function aggregateProductRating(
  currentRating: number,
  currentReviewCount: number,
  newRating: number
): { rating: number; reviewCount: number } {
  const count = Math.max(0, Math.floor(currentReviewCount));
  const rating = Math.max(0, Math.min(5, currentRating));
  const total = rating * count + newRating;
  return {
    rating: Math.round((total / (count + 1)) * 10) / 10,
    reviewCount: count + 1,
  };
}
