import { describe, expect, it } from 'vitest';
import {
  computeEarnedPoints,
  getLoyaltyAccount,
  loyaltyCustomerKey,
  postLoyaltyTransaction,
  quoteLoyaltyRedemption,
  resolveLoyaltySettings,
  DEFAULT_LOYALTY_SETTINGS,
} from '../src/domain/marketplaceLoyalty';
import {
  createMarketplaceOrder,
  decideSubOrderReturn,
  requestSubOrderReturn,
  updateVendorSubOrderStatus,
} from '../src/services/hairycutStore';
import type { HairyCutDatabase, LoyaltyAccount } from '../src/types/domain';

const PHONE = '+225 07 79 44 12 05';
const KEY = 'tel:0779441205';

function account(balancePoints: number): LoyaltyAccount {
  return {
    customerKey: KEY,
    customerName: 'Jean Test',
    customerPhone: PHONE,
    balancePoints,
    lifetimeEarnedPoints: balancePoints,
    lifetimeRedeemedPoints: 0,
    updatedAt: '2026-06-01T10:00:00.000Z',
  };
}

function makeDb(overrides: Partial<HairyCutDatabase> = {}): HairyCutDatabase {
  return {
    establishments: [
      { id: 'est_1', organizationId: 'org_1', name: 'Salon Un', commune: 'Cocody', isPublished: true },
      { id: 'est_2', organizationId: 'org_1', name: 'Salon Deux', commune: 'Plateau', isPublished: true },
    ],
    products: [
      { id: 'prd_1', establishmentId: 'est_1', name: 'Huile Barbe', priceXof: 10_000, stockQty: 20 },
      { id: 'prd_2', establishmentId: 'est_2', name: 'Pommade Karité', priceXof: 5_000, stockQty: 20 },
    ],
    orders: [],
    inventoryMovements: [],
    notifications: [],
    auditLogs: [],
    idempotencyKeys: [],
    marketplaceCoupons: [],
    loyaltyAccounts: [],
    loyaltyTransactions: [],
    platformSettings: { deliveryFeeXof: 1500, marketplaceCommissionRate: 10 },
    ...overrides,
  } as unknown as HairyCutDatabase;
}

function checkout(db: HairyCutDatabase, idempotencyKey: string, extra: Record<string, unknown> = {}) {
  return createMarketplaceOrder(db, {
    customerUserId: 'usr_1',
    customerName: 'Jean Test',
    customerPhone: PHONE,
    deliveryAddress: 'Cocody',
    fulfillmentMode: 'pickup',
    paymentMethod: 'cash',
    cartItems: [
      { productId: 'prd_1', qty: 2 },
      { productId: 'prd_2', qty: 2 },
    ],
    idempotencyKey,
    ...extra,
  });
}

function deliverSub(db: HairyCutDatabase, orderId: string, subOrderId: string, establishmentId: string) {
  let next = db;
  for (const status of ['confirmed', 'preparing', 'ready', 'delivered'] as const) {
    next = updateVendorSubOrderStatus(next, orderId, subOrderId, establishmentId, status, 'Gérante');
  }
  return next;
}

describe('Domaine fidélité', () => {
  it('clé client : le téléphone normalisé relie les formats', () => {
    expect(loyaltyCustomerKey({ customerPhone: '+225 07 79 44 12 05' })).toBe(KEY);
    expect(loyaltyCustomerKey({ customerPhone: '0779441205' })).toBe(KEY);
    expect(loyaltyCustomerKey({ customerPhone: '07 79 44 12 05', customerUserId: 'usr_x' })).toBe(KEY);
    expect(loyaltyCustomerKey({ customerUserId: 'usr_x' })).toBe('user:usr_x');
    expect(loyaltyCustomerKey({ customerName: 'Jean Test' })).toBe('name:jean test');
  });

  it('réglages : défauts et bornes', () => {
    expect(resolveLoyaltySettings(makeDb())).toEqual(DEFAULT_LOYALTY_SETTINGS);
    const clamped = resolveLoyaltySettings(
      makeDb({
        platformSettings: {
          deliveryFeeXof: 0,
          marketplaceCommissionRate: 10,
          loyalty: { enabled: true, earnUnitXof: 0, pointValueXof: 0, minRedeemPoints: -5, maxRedeemPercentOfSubtotal: 150 },
        } as unknown as HairyCutDatabase['platformSettings'],
      })
    );
    expect(clamped.earnUnitXof).toBe(1);
    expect(clamped.pointValueXof).toBe(1);
    expect(clamped.minRedeemPoints).toBe(0);
    expect(clamped.maxRedeemPercentOfSubtotal).toBe(100);
  });

  it('gain : 1 pt par tranche pleine, 0 si désactivé', () => {
    const settings = resolveLoyaltySettings(makeDb());
    expect(computeEarnedPoints(12_500, settings)).toBe(125);
    expect(computeEarnedPoints(99, settings)).toBe(0);
    expect(computeEarnedPoints(100, { ...settings, enabled: false })).toBe(0);
  });

  it('devis : prorata exact, plafond %, minimum, solde, désactivation', () => {
    const db = makeDb({ loyaltyAccounts: [account(300)] });
    const lines = [
      { productId: 'prd_1', establishmentId: 'est_1', qty: 2, lineTotalXof: 22_000 },
      { productId: 'prd_2', establishmentId: 'est_2', qty: 2, lineTotalXof: 11_000 },
    ];
    const ok = quoteLoyaltyRedemption(db, { customerPhone: PHONE }, lines, 200);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.quote.discountXof).toBe(2_000);
      expect(ok.quote.byEstablishmentId).toEqual({ est_1: 1_334, est_2: 666 });
      expect(ok.quote.balanceAfterPoints).toBe(100);
    }
    // Plafond 50 % du panier : 200 pts × 10 = 2 000 > 50 % de 3 000 = 1 500.
    const capped = quoteLoyaltyRedemption(
      db,
      { customerPhone: PHONE },
      [{ productId: 'prd_1', establishmentId: 'est_1', qty: 1, lineTotalXof: 3_000 }],
      200
    );
    expect(capped.ok && capped.quote.discountXof).toBe(1_500);
    // Sous le minimum (50).
    expect(quoteLoyaltyRedemption(db, { customerPhone: PHONE }, lines, 49).ok).toBe(false);
    // Au-delà du solde (300).
    expect(quoteLoyaltyRedemption(db, { customerPhone: PHONE }, lines, 301).ok).toBe(false);
    // Compte inexistant.
    expect(quoteLoyaltyRedemption(db, { customerPhone: '+225 01 02 03 04 05' }, lines, 100).ok).toBe(false);
    // Programme désactivé.
    const off = makeDb({
      loyaltyAccounts: [account(300)],
      platformSettings: {
        deliveryFeeXof: 1500,
        marketplaceCommissionRate: 10,
        loyalty: { ...DEFAULT_LOYALTY_SETTINGS, enabled: false },
      } as unknown as HairyCutDatabase['platformSettings'],
    });
    expect(quoteLoyaltyRedemption(off, { customerPhone: PHONE }, lines, 100)).toMatchObject({ ok: false });
  });

  it('grand livre : solde négatif refusé', () => {
    expect(() =>
      postLoyaltyTransaction({
        accounts: [account(10)],
        transactions: [],
        identity: { customerPhone: PHONE },
        customerKey: KEY,
        deltaPoints: -20,
        type: 'redeem',
        label: 'Test',
        id: 'loy_x',
        nowIso: '2026-06-15T12:00:00.000Z',
      })
    ).toThrow(/insuffisant/);
  });
});

describe('Échange au checkout (store)', () => {
  it('débit du compte, remise prorata, champs commande, commission réduite', () => {
    const db = makeDb({ loyaltyAccounts: [account(300)] });
    const { db: next, order } = checkout(db, 'idem_loy_1', { loyaltyPointsToUse: 200 });
    expect(order.loyaltyPointsUsed).toBe(200);
    expect(order.loyaltyDiscountXof).toBe(2_000);
    expect(order.discountXof).toBe(2_000);
    expect(order.couponCode).toBeUndefined();
    const discounts = order.subOrders.map((s) => s.discountXof ?? 0);
    expect(discounts.reduce((a, b) => a + b, 0)).toBe(2_000);
    // Commission réduite proportionnellement (sans remise : 2 000 + 1 000).
    expect(order.platformCommissionXof).toBeLessThan(3_000);
    expect(order.platformCommissionXof).toBeGreaterThan(0);

    const acc = getLoyaltyAccount(next, KEY);
    expect(acc?.balancePoints).toBe(100);
    expect(acc?.lifetimeRedeemedPoints).toBe(200);
    const tx = (next.loyaltyTransactions ?? []).find((t) => t.type === 'redeem');
    expect(tx).toMatchObject({ points: -200, balanceAfter: 100, orderId: order.id });

    // Rejeu idempotent : pas de double débit.
    const replay = checkout(next, 'idem_loy_1', { loyaltyPointsToUse: 200 });
    expect(replay.order.id).toBe(order.id);
    expect(getLoyaltyAccount(replay.db, KEY)?.balancePoints).toBe(100);
  });

  it('code promo + points : refus explicite', () => {
    const db = makeDb({ loyaltyAccounts: [account(300)] });
    expect(() => checkout(db, 'idem_loy_2', { loyaltyPointsToUse: 100, couponCode: 'X' })).toThrow(
      /ne se cumulent pas/
    );
  });

  it('solde insuffisant au checkout : refus, aucune commande', () => {
    const db = makeDb({ loyaltyAccounts: [account(60)] });
    expect(() => checkout(db, 'idem_loy_3', { loyaltyPointsToUse: 100 })).toThrow(/Solde insuffisant/);
    expect(db.orders).toHaveLength(0);
  });
});

describe('Gain des points à la livraison (store)', () => {
  it('crédit unique + notification + audit', () => {
    const db = makeDb();
    const { db: afterOrder, order } = createMarketplaceOrder(db, {
      customerUserId: 'usr_1',
      customerName: 'Jean Test',
      customerPhone: PHONE,
      deliveryAddress: 'Cocody',
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      cartItems: [{ productId: 'prd_1', qty: 1 }],
      idempotencyKey: 'idem_loy_earn',
    });
    const sub = order.subOrders[0];
    // Prix public 11 000 (10 000 × 1,10) → 110 pts.
    const delivered = deliverSub(afterOrder, order.id, sub.id, 'est_1');
    const updatedSub = delivered.orders[0].subOrders[0];
    expect(updatedSub.loyaltyPointsCredited).toBe(110);
    expect(updatedSub.loyaltyCreditedAt).toBeTruthy();

    const acc = getLoyaltyAccount(delivered, KEY);
    expect(acc?.balancePoints).toBe(110);
    expect(acc?.lifetimeEarnedPoints).toBe(110);
    expect(delivered.loyaltyTransactions?.some((t) => t.type === 'earn' && t.points === 110)).toBe(true);
    expect(delivered.notifications.some((n) => n.title === 'Points fidélité crédités')).toBe(true);
    expect(delivered.auditLogs.some((a) => a.action === 'LOYALTY_POINTS_EARNED')).toBe(true);

    // Double livraison impossible, donc pas de double crédit.
    expect(() =>
      updateVendorSubOrderStatus(delivered, order.id, sub.id, 'est_1', 'delivered', 'Gérante')
    ).toThrow();
    expect(getLoyaltyAccount(delivered, KEY)?.balancePoints).toBe(110);
  });

  it('programme désactivé : aucun point crédité', () => {
    const db = makeDb({
      platformSettings: {
        deliveryFeeXof: 1500,
        marketplaceCommissionRate: 10,
        loyalty: { ...DEFAULT_LOYALTY_SETTINGS, enabled: false },
      } as unknown as HairyCutDatabase['platformSettings'],
    });
    const { db: afterOrder, order } = createMarketplaceOrder(db, {
      customerUserId: 'usr_1',
      customerName: 'Jean Test',
      customerPhone: PHONE,
      deliveryAddress: 'Cocody',
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      cartItems: [{ productId: 'prd_1', qty: 1 }],
      idempotencyKey: 'idem_loy_off',
    });
    const delivered = deliverSub(afterOrder, order.id, order.subOrders[0].id, 'est_1');
    expect(getLoyaltyAccount(delivered, KEY)).toBeNull();
  });
});

describe('Retour accepté : reprise et restitution (store)', () => {
  it('reprise des points gagnés sur la sous-commande retournée', () => {
    const db = makeDb();
    const { db: afterOrder, order } = createMarketplaceOrder(db, {
      customerUserId: 'usr_1',
      customerName: 'Jean Test',
      customerPhone: PHONE,
      deliveryAddress: 'Cocody',
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      cartItems: [{ productId: 'prd_1', qty: 1 }],
      idempotencyKey: 'idem_loy_ret1',
    });
    const sub = order.subOrders[0];
    const delivered = deliverSub(afterOrder, order.id, sub.id, 'est_1');
    expect(getLoyaltyAccount(delivered, KEY)?.balancePoints).toBe(110);

    const requested = requestSubOrderReturn(delivered, {
      orderId: order.id,
      subOrderId: sub.id,
      reason: 'Produit défectueux',
      customerName: 'Jean Test',
      customerPhone: PHONE,
    });
    const decided = decideSubOrderReturn(requested.db, {
      returnId: requested.returnRequest.id,
      establishmentId: 'est_1',
      actorName: 'Gérante',
      decision: 'approved',
    });
    expect(getLoyaltyAccount(decided.db, KEY)?.balancePoints).toBe(0);
    expect(
      decided.db.loyaltyTransactions?.some((t) => t.type === 'clawback' && t.points === -110)
    ).toBe(true);
    expect(decided.db.auditLogs.some((a) => a.action === 'LOYALTY_POINTS_REVERSED')).toBe(true);
  });

  it('retour d’une commande payée en points : reprise + restitution prorata', () => {
    const db = makeDb({ loyaltyAccounts: [account(500)] });
    const { db: afterOrder, order } = createMarketplaceOrder(db, {
      customerUserId: 'usr_1',
      customerName: 'Jean Test',
      customerPhone: PHONE,
      deliveryAddress: 'Cocody',
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      cartItems: [{ productId: 'prd_1', qty: 2 }],
      idempotencyKey: 'idem_loy_ret2',
      loyaltyPointsToUse: 200,
    });
    const sub = order.subOrders[0];
    expect(sub.discountXof).toBe(2_000);
    // Sous-total remisé 20 000 → gain 200 pts à la livraison ; solde 500−200+200.
    const delivered = deliverSub(afterOrder, order.id, sub.id, 'est_1');
    expect(getLoyaltyAccount(delivered, KEY)?.balancePoints).toBe(500);

    const requested = requestSubOrderReturn(delivered, {
      orderId: order.id,
      subOrderId: sub.id,
      reason: 'Ne convient plus',
      customerName: 'Jean Test',
      customerPhone: PHONE,
    });
    const decided = decideSubOrderReturn(requested.db, {
      returnId: requested.returnRequest.id,
      establishmentId: 'est_1',
      actorName: 'Gérante',
      decision: 'approved',
    });
    // −200 (reprise) + 200 (restitution des points échangés sur cette sous-commande).
    expect(getLoyaltyAccount(decided.db, KEY)?.balancePoints).toBe(500);
    expect(decided.db.loyaltyTransactions?.some((t) => t.type === 'clawback' && t.points === -200)).toBe(true);
    expect(decided.db.loyaltyTransactions?.some((t) => t.type === 'adjustment' && t.points === 200)).toBe(true);
  });

  it('reprise planchée à zéro : jamais de solde négatif', () => {
    const base = makeDb({ loyaltyAccounts: [account(30)] });
    const item = {
      productId: 'prd_1',
      productName: 'Huile Barbe',
      establishmentId: 'est_1',
      establishmentName: 'Salon Un',
      unitPriceXof: 11_000,
      qty: 1,
      lineTotalXof: 11_000,
      commissionRatePercent: 10,
      platformCommissionXof: 1_000,
    };
    const db: HairyCutDatabase = {
      ...base,
      orders: [
        {
          id: 'ord_1',
          reference: 'CMD-X',
          customerUserId: 'usr_1',
          customerName: 'Jean Test',
          customerPhone: PHONE,
          deliveryAddress: 'Cocody',
          fulfillmentMode: 'pickup',
          paymentMethod: 'cash',
          paymentStatus: 'confirmed',
          subtotalXof: 11_000,
          deliveryFeeXof: 0,
          totalXof: 11_000,
          platformCommissionXof: 1_000,
          subOrders: [
            {
              id: 'sub_1',
              parentOrderId: 'ord_1',
              reference: 'CMD-X-A',
              establishmentId: 'est_1',
              establishmentName: 'Salon Un',
              items: [item],
              subtotalXof: 11_000,
              platformCommissionXof: 1_000,
              vendorNetXof: 10_000,
              status: 'delivered',
              fulfillmentMode: 'pickup',
              updatedAt: '2026-06-10T10:00:00.000Z',
              loyaltyCreditedAt: '2026-06-10T10:00:00.000Z',
              loyaltyPointsCredited: 110,
            },
          ],
          createdAt: '2026-06-09T10:00:00.000Z',
        } as unknown as HairyCutDatabase['orders'][number],
      ],
    };
    const requested = requestSubOrderReturn(db, {
      orderId: 'ord_1',
      subOrderId: 'sub_1',
      reason: 'Défaut',
      customerName: 'Jean Test',
      customerPhone: PHONE,
    });
    const decided = decideSubOrderReturn(requested.db, {
      returnId: requested.returnRequest.id,
      establishmentId: 'est_1',
      actorName: 'Gérante',
      decision: 'approved',
    });
    // 110 pts gagnés mais solde 30 → reprise de 30 seulement, solde 0.
    expect(getLoyaltyAccount(decided.db, KEY)?.balancePoints).toBe(0);
    expect(decided.db.loyaltyTransactions?.some((t) => t.type === 'clawback' && t.points === -30)).toBe(true);
  });
});
