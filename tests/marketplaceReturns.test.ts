import { describe, expect, it } from 'vitest';
import {
  canRequestSubOrderReturn,
  getSubOrderReturn,
  hasPendingReturn,
} from '../src/domain/marketplaceReturns';
import { decideSubOrderReturn, requestSubOrderReturn } from '../src/services/hairycutStore';
import type { HairyCutDatabase } from '../src/types/domain';

const CUSTOMER = { customerName: 'Jean Test', customerPhone: '+225 07 79 44 12 05' };

function makeDb(overrides: Record<string, unknown> = {}): HairyCutDatabase {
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
  const subOrder = (id: string, status: string) => ({
    id,
    parentOrderId: 'ord_1',
    reference: `CMD-1-${id}`,
    establishmentId: 'est_1',
    establishmentName: 'Salon Un',
    items: [item],
    subtotalXof: 20_000,
    platformCommissionXof: 1_000,
    vendorNetXof: 19_000,
    status,
    fulfillmentMode: 'pickup',
    updatedAt: '2026-01-02T00:00:00.000Z',
  });
  return {
    products: [
      {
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
      },
    ],
    orders: [
      {
        id: 'ord_1',
        reference: 'CMD-1',
        customerUserId: 'usr_client_1',
        customerName: CUSTOMER.customerName,
        customerPhone: CUSTOMER.customerPhone,
        deliveryAddress: 'Cocody',
        fulfillmentMode: 'pickup',
        paymentMethod: 'cash',
        paymentStatus: 'confirmed',
        subtotalXof: 20_000,
        deliveryFeeXof: 0,
        totalXof: 20_000,
        platformCommissionXof: 1_000,
        subOrders: [subOrder('sub_delivered', 'delivered'), subOrder('sub_pending', 'pending')],
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ],
    marketplaceReturns: [],
    inventoryMovements: [],
    auditLogs: [],
    notifications: [],
    establishments: [],
    platformSettings: { deliveryFeeXof: 1500, marketplaceCommissionRate: 10 },
    idempotencyKeys: [],
    ...overrides,
  } as unknown as HairyCutDatabase;
}

function requestDelivered(db: HairyCutDatabase, reason?: string) {
  return requestSubOrderReturn(db, {
    orderId: 'ord_1',
    subOrderId: 'sub_delivered',
    reason,
    ...CUSTOMER,
  });
}

describe('Éligibilité retour (domaine)', () => {
  it('seules les sous-commandes livrées sont retournables', () => {
    expect(canRequestSubOrderReturn('delivered')).toBe(true);
    expect(canRequestSubOrderReturn('shipped')).toBe(false);
    expect(canRequestSubOrderReturn('return_requested')).toBe(false);
    expect(canRequestSubOrderReturn('pending')).toBe(false);
  });
});

describe('Demande de retour (store)', () => {
  it('crée la demande, passe la sous-commande en « retour demandé » et notifie le salon', () => {
    const { db: next, returnRequest } = requestDelivered(makeDb(), 'Flacon fissuré à la livraison');
    expect(returnRequest.status).toBe('pending');
    expect(returnRequest.reference).toMatch(/^RET-/);
    expect(returnRequest.reason).toContain('fissuré');
    const sub = next.orders[0].subOrders.find((candidate) => candidate.id === 'sub_delivered');
    expect(sub?.status).toBe('return_requested');
    expect(hasPendingReturn(next, 'sub_delivered')).toBe(true);
    expect(getSubOrderReturn(next, 'sub_delivered')?.id).toBe(returnRequest.id);
    expect(next.notifications.some((n) => n.target === 'salon' && n.title === 'Demande de retour')).toBe(true);
    expect(next.auditLogs.some((a) => a.action === 'RETURN_REQUESTED')).toBe(true);
  });

  it('refuse doublon en cours, mauvais client et sous-commande non livrée', () => {
    const { db: next } = requestDelivered(makeDb());
    expect(() => requestDelivered(next)).toThrow(/déjà en cours/);
    expect(() =>
      requestSubOrderReturn(makeDb(), {
        orderId: 'ord_1',
        subOrderId: 'sub_delivered',
        customerPhone: '+225 05 11 22 33 44',
      })
    ).toThrow(/appartient pas/);
    expect(() =>
      requestSubOrderReturn(makeDb(), { orderId: 'ord_1', subOrderId: 'sub_pending', ...CUSTOMER })
    ).toThrow(/livrées/);
  });

  it('motif vide → motif par défaut', () => {
    const { returnRequest } = requestDelivered(makeDb(), '   ');
    expect(returnRequest.reason).toBe('Retour client');
  });
});

describe('Décision du salon (store)', () => {
  it('acceptation : remboursement, stock restitué, client notifié', () => {
    const { db: pending, returnRequest } = requestDelivered(makeDb(), 'Taille inadaptée');
    const { db: next, returnRequest: decided } = decideSubOrderReturn(pending, {
      returnId: returnRequest.id,
      establishmentId: 'est_1',
      actorName: 'Gérante',
      decision: 'approved',
    });
    expect(decided.status).toBe('approved');
    expect(decided.restocked).toBe(true);
    expect(decided.decidedAt).toBeTruthy();
    const sub = next.orders[0].subOrders.find((candidate) => candidate.id === 'sub_delivered');
    expect(sub?.status).toBe('refunded');
    expect(next.products[0].stockQty).toBe(12);
    expect(next.inventoryMovements[0]?.type).toBe('return');
    expect(next.inventoryMovements[0]?.reason).toContain('Retour');
    expect(next.notifications.some((n) => n.target === 'customer' && n.title === 'Retour accepté')).toBe(true);
    expect(next.auditLogs.some((a) => a.action === 'RETURN_APPROVED')).toBe(true);
  });

  it('acceptation sans restitution du stock', () => {
    const { db: pending, returnRequest } = requestDelivered(makeDb());
    const { db: next, returnRequest: decided } = decideSubOrderReturn(pending, {
      returnId: returnRequest.id,
      establishmentId: 'est_1',
      actorName: 'Gérante',
      decision: 'approved',
      restock: false,
    });
    expect(decided.restocked).toBe(false);
    expect(next.products[0].stockQty).toBe(10);
    expect(next.orders[0].subOrders.find((candidate) => candidate.id === 'sub_delivered')?.status).toBe('refunded');
  });

  it('refus : la sous-commande revient à « livrée » et un nouveau retour reste possible', () => {
    const { db: pending, returnRequest } = requestDelivered(makeDb());
    const { db: next, returnRequest: decided } = decideSubOrderReturn(pending, {
      returnId: returnRequest.id,
      establishmentId: 'est_1',
      actorName: 'Gérante',
      decision: 'rejected',
      note: 'Produit déjà utilisé',
    });
    expect(decided.status).toBe('rejected');
    expect(decided.decisionNote).toBe('Produit déjà utilisé');
    expect(next.orders[0].subOrders.find((candidate) => candidate.id === 'sub_delivered')?.status).toBe('delivered');
    expect(next.notifications.some((n) => n.target === 'customer' && n.title === 'Retour refusé')).toBe(true);
    const again = requestDelivered(next, 'Produit défectueux constaté');
    expect(again.returnRequest.status).toBe('pending');
  });

  it('refuse une double décision et la décision d’un autre salon', () => {
    const { db: pending, returnRequest } = requestDelivered(makeDb());
    expect(() =>
      decideSubOrderReturn(pending, {
        returnId: returnRequest.id,
        establishmentId: 'est_autre',
        actorName: 'Intrus',
        decision: 'approved',
      })
    ).toThrow(/ne concerne pas votre salon/);
    const { db: decidedDb } = decideSubOrderReturn(pending, {
      returnId: returnRequest.id,
      establishmentId: 'est_1',
      actorName: 'Gérante',
      decision: 'rejected',
    });
    expect(() =>
      decideSubOrderReturn(decidedDb, {
        returnId: returnRequest.id,
        establishmentId: 'est_1',
        actorName: 'Gérante',
        decision: 'approved',
      })
    ).toThrow(/déjà été traitée/);
  });
});
