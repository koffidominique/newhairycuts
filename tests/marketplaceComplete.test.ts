import { describe, expect, it } from 'vitest';
import {
  canCustomerCancelSubOrder,
  canTransitionSubOrder,
  subOrderProgressIndex,
} from '../src/domain/marketplaceOrders';
import {
  aggregateProductRating,
  findReviewablePurchase,
  hasCustomerReviewed,
} from '../src/domain/productReviews';
import {
  addProductReview,
  cancelSubOrderByCustomer,
  updateVendorSubOrderStatus,
  webmasterUpdateOrderStatus,
} from '../src/services/hairycutStore';
import type { HairyCutDatabase } from '../src/types/domain';

const CUSTOMER = { customerName: 'Jean Test', customerPhone: '+225 07 79 44 12 05' };

function makeDb(overrides: Record<string, unknown> = {}): HairyCutDatabase {
  const product = {
    id: 'prd_1',
    establishmentId: 'est_1',
    name: 'Huile Barbe',
    slug: 'huile-barbe',
    description: 'Desc',
    category: 'Soins',
    priceXof: 10_000,
    stockQty: 10,
    lowStockThreshold: 2,
    publishedToMarketplace: true,
    moderationStatus: 'approved',
    rating: 4,
    reviewCount: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const item = {
    productId: 'prd_1',
    productName: 'Huile Barbe',
    establishmentId: 'est_1',
    establishmentName: 'Salon Un',
    unitPriceXof: 10_000,
    qty: 2,
    lineTotalXof: 20_000,
    commissionRatePercent: 10,
    platformCommissionXof: 1_000,
  };
  const subOrder = (id: string, status: string, items = [item]) => ({
    id,
    parentOrderId: 'ord_1',
    reference: `CMD-1-${id}`,
    establishmentId: 'est_1',
    establishmentName: 'Salon Un',
    items,
    subtotalXof: 20_000,
    platformCommissionXof: 1_000,
    vendorNetXof: 19_000,
    status,
    fulfillmentMode: 'pickup',
    updatedAt: '2026-01-02T00:00:00.000Z',
  });
  const order = {
    id: 'ord_1',
    reference: 'CMD-1',
    customerUserId: 'usr_client_1',
    customerName: CUSTOMER.customerName,
    customerPhone: CUSTOMER.customerPhone,
    deliveryAddress: 'Cocody',
    fulfillmentMode: 'pickup',
    paymentMethod: 'cash',
    paymentStatus: 'pending_verification',
    subtotalXof: 20_000,
    deliveryFeeXof: 0,
    totalXof: 20_000,
    platformCommissionXof: 1_000,
    subOrders: [subOrder('sub_delivered', 'delivered'), subOrder('sub_pending', 'pending')],
    createdAt: '2026-01-02T00:00:00.000Z',
  };
  return {
    products: [product],
    orders: [order],
    productReviews: [],
    inventoryMovements: [],
    auditLogs: [],
    notifications: [],
    establishments: [],
    platformSettings: { deliveryFeeXof: 1500, marketplaceCommissionRate: 10 },
    idempotencyKeys: [],
    ...overrides,
  } as unknown as HairyCutDatabase;
}

describe('Cycle de vie des sous-commandes (domaine)', () => {
  it('transitions autorisées alignées sur le serveur', () => {
    expect(canTransitionSubOrder('pending', 'confirmed')).toBe(true);
    expect(canTransitionSubOrder('pending', 'delivered')).toBe(false);
    expect(canTransitionSubOrder('ready', 'delivered')).toBe(true);
    expect(canTransitionSubOrder('shipped', 'delivered')).toBe(true);
    expect(canTransitionSubOrder('delivered', 'cancelled')).toBe(false);
    expect(canTransitionSubOrder('cancelled', 'confirmed')).toBe(false);
  });

  it('annulation client uniquement avant préparation', () => {
    expect(canCustomerCancelSubOrder('pending')).toBe(true);
    expect(canCustomerCancelSubOrder('confirmed')).toBe(true);
    expect(canCustomerCancelSubOrder('preparing')).toBe(false);
    expect(canCustomerCancelSubOrder('delivered')).toBe(false);
  });

  it('progression du suivi', () => {
    expect(subOrderProgressIndex('pending')).toBe(0);
    expect(subOrderProgressIndex('delivered')).toBe(5);
    expect(subOrderProgressIndex('cancelled')).toBe(-1);
  });
});

describe('Avis produits vérifiés (domaine)', () => {
  it('achats éligibles : expédié/livré uniquement, correspondance téléphone tolérante au format', () => {
    const db = makeDb();
    expect(findReviewablePurchase(db, 'prd_1', CUSTOMER)?.subOrder.id).toBe('sub_delivered');
    expect(findReviewablePurchase(db, 'prd_1', { customerPhone: '0779441205' })?.order.id).toBe('ord_1');
    expect(findReviewablePurchase(db, 'prd_inconnu', CUSTOMER)).toBeNull();
    expect(findReviewablePurchase(db, 'prd_1', { customerPhone: '+225 05 00 00 00 00' })).toBeNull();
  });

  it('agrégation pondérée de la note', () => {
    expect(aggregateProductRating(4, 2, 5)).toEqual({ rating: 4.3, reviewCount: 3 });
    expect(aggregateProductRating(0, 0, 4)).toEqual({ rating: 4, reviewCount: 1 });
  });
});

describe('Avis produits (store)', () => {
  it('dépose l’avis, met à jour la note et refuse le doublon', () => {
    const db = makeDb();
    const { db: next, review } = addProductReview(db, {
      productId: 'prd_1',
      rating: 5,
      comment: 'Excellent produit.',
      ...CUSTOMER,
    });
    expect(review.rating).toBe(5);
    expect(review.orderId).toBe('ord_1');
    const product = next.products[0];
    expect(product.rating).toBe(4.3);
    expect(product.reviewCount).toBe(3);
    expect(hasCustomerReviewed(next, 'prd_1', CUSTOMER)).toBe(true);
    expect(() =>
      addProductReview(next, { productId: 'prd_1', rating: 4, comment: 'Encore.', ...CUSTOMER })
    ).toThrow(/déjà/);
    expect(next.auditLogs.some((a) => a.action === 'PRODUCT_REVIEW_CREATED')).toBe(true);
  });

  it('refuse les clients sans achat vérifié et les notes invalides', () => {
    const db = makeDb();
    expect(() =>
      addProductReview(db, {
        productId: 'prd_1',
        rating: 5,
        comment: 'Avis inventé.',
        customerName: 'Inconnu',
        customerPhone: '+225 01 02 03 04 05',
      })
    ).toThrow(/Seuls les clients/);
    expect(() => addProductReview(db, { productId: 'prd_1', rating: 7, ...CUSTOMER })).toThrow(/entre 1 et 5/);
  });
});

describe('Annulations et restitution de stock (store)', () => {
  it('le client annule une sous-commande en attente : stock restitué, salon notifié', () => {
    const db = makeDb();
    const next = cancelSubOrderByCustomer(db, 'ord_1', 'sub_pending', CUSTOMER);
    const sub = next.orders[0].subOrders.find((candidate) => candidate.id === 'sub_pending');
    expect(sub?.status).toBe('cancelled');
    expect(next.products[0].stockQty).toBe(12);
    const movement = next.inventoryMovements[0];
    expect(movement?.type).toBe('return');
    expect(movement?.deltaQty).toBe(2);
    expect(movement?.resultingQty).toBe(12);
    expect(next.notifications.some((n) => n.target === 'salon' && n.title === 'Annulation client')).toBe(true);
    expect(next.auditLogs.some((a) => a.action === 'SUBORDER_CANCELLED_BY_CUSTOMER')).toBe(true);
  });

  it('un autre client ne peut pas annuler, et une commande livrée est inannulable', () => {
    const db = makeDb();
    expect(() =>
      cancelSubOrderByCustomer(db, 'ord_1', 'sub_pending', { customerPhone: '+225 05 11 22 33 44' })
    ).toThrow(/appartient pas/);
    expect(() => cancelSubOrderByCustomer(db, 'ord_1', 'sub_delivered', CUSTOMER)).toThrow(/ne peut plus/);
  });

  it('le vendeur ne peut pas sauter d’étape, mais peut annuler (stock restitué, client notifié)', () => {
    const db = makeDb();
    expect(() => updateVendorSubOrderStatus(db, 'ord_1', 'sub_pending', 'est_1', 'delivered', 'Vendeur')).toThrow(
      /Transition impossible/
    );
    const confirmed = updateVendorSubOrderStatus(db, 'ord_1', 'sub_pending', 'est_1', 'confirmed', 'Vendeur');
    expect(
      confirmed.notifications.some(
        (n) => n.target === 'customer' && n.status === 'unread' && n.message.includes('Confirmée')
      )
    ).toBe(true);
    const cancelled = updateVendorSubOrderStatus(confirmed, 'ord_1', 'sub_pending', 'est_1', 'cancelled', 'Vendeur');
    expect(cancelled.products[0].stockQty).toBe(12);
    expect(cancelled.orders[0].subOrders.find((candidate) => candidate.id === 'sub_pending')?.status).toBe('cancelled');
  });

  it('l’annulation webmaster restitue le stock de toutes les sous-commandes non annulées', () => {
    const db = makeDb();
    const next = webmasterUpdateOrderStatus(db, 'ord_1', 'cancelled');
    // 2 sous-commandes × 2 unités restituées sur un stock initial de 10.
    expect(next.products[0].stockQty).toBe(14);
    expect(next.orders[0].subOrders.every((sub) => sub.status === 'cancelled')).toBe(true);
  });
});
