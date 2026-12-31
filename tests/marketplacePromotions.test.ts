import { describe, expect, it } from 'vitest';
import {
  describeCoupon,
  discountLineAmounts,
  normalizeCouponCode,
  quoteCoupon,
  type CouponQuoteLine,
} from '../src/domain/marketplacePromotions';
import {
  createMarketplaceCoupon,
  createMarketplaceOrder,
  deleteMarketplaceCoupon,
  setMarketplaceCouponActive,
} from '../src/services/hairycutStore';
import type { HairyCutDatabase, MarketplaceCoupon } from '../src/types/domain';

const NOW = '2026-06-15T12:00:00.000Z';

function coupon(overrides: Partial<MarketplaceCoupon> & { code: string }): MarketplaceCoupon {
  return {
    id: `cpn_${overrides.code}`,
    description: '',
    establishmentId: null,
    kind: 'percent',
    value: 10,
    minSubtotalXof: 0,
    usedCount: 0,
    active: true,
    createdByName: 'Webmaster',
    createdAt: '2026-06-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeDb(coupons: MarketplaceCoupon[] = []): HairyCutDatabase {
  return {
    establishments: [
      { id: 'est_1', organizationId: 'org_1', name: 'Salon Un', commune: 'Cocody', isPublished: true },
      { id: 'est_2', organizationId: 'org_1', name: 'Salon Deux', commune: 'Plateau', isPublished: true },
    ],
    products: [
      { id: 'prd_1', establishmentId: 'est_1', name: 'Huile Barbe', priceXof: 10_000, stockQty: 10 },
      { id: 'prd_2', establishmentId: 'est_2', name: 'Pommade Karité', priceXof: 5_000, stockQty: 10 },
    ],
    orders: [],
    inventoryMovements: [],
    notifications: [],
    auditLogs: [],
    idempotencyKeys: [],
    marketplaceCoupons: coupons,
    platformSettings: { deliveryFeeXof: 1500, marketplaceCommissionRate: 10 },
  } as unknown as HairyCutDatabase;
}

const LINES: CouponQuoteLine[] = [
  { productId: 'prd_1', establishmentId: 'est_1', qty: 2, lineTotalXof: 22_000 },
  { productId: 'prd_2', establishmentId: 'est_2', qty: 2, lineTotalXof: 11_000 },
];

const BASE_COUPONS: MarketplaceCoupon[] = [
  coupon({ code: 'PLAT10', value: 10, maxDiscountXof: 3_000 }),
  coupon({ code: 'VEND20', establishmentId: 'est_1', value: 20, minSubtotalXof: 15_000 }),
  coupon({ code: 'FIX500', establishmentId: 'est_2', kind: 'fixed', value: 500 }),
  coupon({ code: 'BIGFIX', kind: 'fixed', value: 999_999 }),
  coupon({ code: 'OLD', expiresAt: '2026-01-01T00:00:00.000Z' }),
  coupon({ code: 'FUTURE', startsAt: '2026-07-01T00:00:00.000Z' }),
  coupon({ code: 'OFF', active: false }),
  coupon({ code: 'LIM', usageLimit: 1, usedCount: 1 }),
];

describe('Devis de remise (domaine)', () => {
  it('code plateforme : pourcentage capé, prorata exact entre salons', () => {
    const result = quoteCoupon(makeDb(BASE_COUPONS), LINES, ' plat10 ', NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.discountXof).toBe(3_000);
    expect(result.quote.eligibleSubtotalXof).toBe(33_000);
    expect(result.quote.byEstablishmentId).toEqual({ est_1: 2_000, est_2: 1_000 });
    expect(result.quote.allocations.map((a) => a.discountXof)).toEqual([2_000, 1_000]);
    expect(normalizeCouponCode(' plat10 ')).toBe('PLAT10');
  });

  it('code salon : éligibilité limitée à ses propres lignes', () => {
    const db = makeDb(BASE_COUPONS);
    const result = quoteCoupon(db, LINES, 'VEND20', NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.eligibleSubtotalXof).toBe(22_000);
    expect(result.quote.discountXof).toBe(4_400);
    expect(result.quote.byEstablishmentId).toEqual({ est_1: 4_400 });

    const none = quoteCoupon(db, [LINES[1]], 'VEND20', NOW);
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.reason).toMatch(/aucun article/);
  });

  it('montant fixe borné au sous-total éligible', () => {
    const result = quoteCoupon(makeDb(BASE_COUPONS), LINES, 'BIGFIX', NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.discountXof).toBe(33_000);
  });

  it('refuse inconnu, inactif, expiré, pas encore démarré, épuisé et seuil non atteint', () => {
    const db = makeDb(BASE_COUPONS);
    const cases: [string, RegExp][] = [
      ['INCONNU', /introuvable/],
      ['OFF', /plus actif/],
      ['OLD', /expiré/],
      ['FUTURE', /pas encore démarré/],
      ['LIM', /limite/],
    ];
    for (const [code, pattern] of cases) {
      const result = quoteCoupon(db, LINES, code, NOW);
      expect(result.ok, code).toBe(false);
      if (!result.ok) expect(result.reason).toMatch(pattern);
    }
    const belowMin = quoteCoupon(db, [{ ...LINES[0], qty: 1, lineTotalXof: 11_000 }], 'VEND20', NOW);
    expect(belowMin.ok).toBe(false);
    if (!belowMin.ok) expect(belowMin.reason).toMatch(/au moins 15000 XOF/);
  });

  it('allocation prorata : somme exacte même avec arrondis', () => {
    const db = makeDb([coupon({ code: 'P33', value: 33 })]);
    const lines: CouponQuoteLine[] = [
      { productId: 'a', establishmentId: 'est_1', qty: 1, lineTotalXof: 100 },
      { productId: 'b', establishmentId: 'est_1', qty: 1, lineTotalXof: 100 },
      { productId: 'c', establishmentId: 'est_2', qty: 1, lineTotalXof: 100 },
    ];
    const result = quoteCoupon(db, lines, 'P33', NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote.discountXof).toBe(99);
    expect(result.quote.allocations.reduce((sum, a) => sum + a.discountXof, 0)).toBe(99);
    for (const allocation of result.quote.allocations) {
      expect(allocation.discountXof).toBeLessThanOrEqual(100);
    }
  });

  it('commission réduite proportionnellement à la ligne remisée', () => {
    const amounts = discountLineAmounts({ lineTotalXof: 22_000, platformCommissionXof: 2_000, discountXof: 2_000 });
    expect(amounts.discountedLineTotalXof).toBe(20_000);
    expect(amounts.discountedCommissionXof).toBe(1_818);
  });

  it('description courte lisible', () => {
    expect(describeCoupon(coupon({ code: 'X', value: 20, maxDiscountXof: 5_000, minSubtotalXof: 10_000 })))
      .toBe('−20 % (max 5000 XOF) dès 10000 XOF d’achat · toute la boutique');
  });
});

function checkout(db: HairyCutDatabase, couponCode?: string, idempotencyKey = 'idem_promo_1') {
  return createMarketplaceOrder(db, {
    customerUserId: 'usr_1',
    customerName: 'Client Test',
    customerPhone: '+225 07 00 00 00 00',
    deliveryAddress: 'Cocody',
    fulfillmentMode: 'pickup',
    paymentMethod: 'cash',
    cartItems: [
      { productId: 'prd_1', qty: 2 },
      { productId: 'prd_2', qty: 2 },
    ],
    idempotencyKey,
    couponCode,
  });
}

describe('Checkout avec code promo (store)', () => {
  it('applique la remise, réduit les commissions au prorata et compte l’usage', () => {
    const { db: next, order } = checkout(makeDb(BASE_COUPONS), 'plat10');
    expect(order.couponCode).toBe('PLAT10');
    expect(order.discountXof).toBe(3_000);
    expect(order.subtotalXof).toBe(30_000);
    expect(order.totalXof).toBe(30_000);

    const sub1 = order.subOrders.find((s) => s.establishmentId === 'est_1');
    const sub2 = order.subOrders.find((s) => s.establishmentId === 'est_2');
    expect(sub1?.discountXof).toBe(2_000);
    expect(sub1?.subtotalXof).toBe(20_000);
    expect(sub1?.platformCommissionXof).toBe(1_818);
    expect(sub1?.vendorNetXof).toBe(18_182);
    expect(sub2?.discountXof).toBe(1_000);
    expect(sub2?.platformCommissionXof).toBe(909);

    expect(next.marketplaceCoupons?.find((c) => c.code === 'PLAT10')?.usedCount).toBe(1);
    expect(next.auditLogs.some((a) => a.action === 'MARKETPLACE_ORDER_CREATED' && a.details.includes('PLAT10'))).toBe(true);

    // Rejeu idempotent : pas de double comptage d’usage.
    const replay = checkout(next, 'PLAT10');
    expect(replay.order.id).toBe(order.id);
    expect(replay.db.marketplaceCoupons?.find((c) => c.code === 'PLAT10')?.usedCount).toBe(1);
  });

  it('sans code : comportement inchangé', () => {
    const { order } = checkout(makeDb(BASE_COUPONS));
    expect(order.couponCode).toBeUndefined();
    expect(order.discountXof).toBeUndefined();
    expect(order.subtotalXof).toBe(33_000);
    expect(order.platformCommissionXof).toBe(3_000);
  });

  it('code invalide ou épuisé : commande refusée', () => {
    expect(() => checkout(makeDb(BASE_COUPONS), 'INCONNU')).toThrow(/introuvable/);
    expect(() => checkout(makeDb(BASE_COUPONS), 'LIM')).toThrow(/limite/);
    expect(() => checkout(makeDb(BASE_COUPONS), 'OFF')).toThrow(/plus actif/);
  });
});

describe('Gestion des codes (store)', () => {
  it('création : validations pourcentage, unicité et code généré', () => {
    const db = makeDb(BASE_COUPONS);
    expect(() =>
      createMarketplaceCoupon(db, { establishmentId: null, kind: 'percent', value: 95, createdByName: 'W' })
    ).toThrow(/90/);
    expect(() =>
      createMarketplaceCoupon(db, { code: 'PLAT10', establishmentId: null, kind: 'percent', value: 10, createdByName: 'W' })
    ).toThrow(/existe déjà/);

    const { db: next, coupon: generated } = createMarketplaceCoupon(db, {
      establishmentId: 'est_1',
      kind: 'percent',
      value: 15,
      createdByName: 'Gérante',
    });
    expect(generated.code).toMatch(/^PROMO-[A-Z0-9]{6}$/);
    expect(next.marketplaceCoupons?.some((c) => c.id === generated.id)).toBe(true);
  });

  it('périmètre : un salon ne touche qu’à ses codes, la plateforme est au webmaster', () => {
    const db = makeDb(BASE_COUPONS);
    const vend = db.marketplaceCoupons!.find((c) => c.code === 'VEND20')!;
    const plat = db.marketplaceCoupons!.find((c) => c.code === 'PLAT10')!;

    expect(() =>
      setMarketplaceCouponActive(db, { couponId: vend.id, establishmentId: 'est_2', active: false, actorName: 'Autre' })
    ).toThrow(/ne concerne pas votre salon/);
    expect(() =>
      setMarketplaceCouponActive(db, { couponId: plat.id, establishmentId: 'est_1', active: false, actorName: 'Salon' })
    ).toThrow(/webmaster/);
    expect(() =>
      deleteMarketplaceCoupon(db, { couponId: vend.id, establishmentId: 'est_2', actorName: 'Autre' })
    ).toThrow(/ne concerne pas votre salon/);

    const { db: deactivated } = setMarketplaceCouponActive(db, {
      couponId: vend.id,
      establishmentId: 'est_1',
      active: false,
      actorName: 'Gérante',
    });
    const refused = quoteCoupon(deactivated, LINES, 'VEND20', NOW);
    expect(refused.ok).toBe(false);

    const { db: cleaned } = deleteMarketplaceCoupon(deactivated, {
      couponId: vend.id,
      establishmentId: 'est_1',
      actorName: 'Gérante',
    });
    expect(cleaned.marketplaceCoupons?.some((c) => c.id === vend.id)).toBe(false);
  });
});
