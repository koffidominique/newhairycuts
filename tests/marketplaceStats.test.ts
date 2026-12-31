import { describe, expect, it } from 'vitest';
import {
  buildMarketplaceStatsReportRows,
  buildPlatformMarketplaceReportRows,
  computeEstablishmentMarketplaceStats,
  computePlatformMarketplaceStats,
  marketplaceStatsFromIso,
} from '../src/domain/marketplaceStats';
import type { HairyCutDatabase } from '../src/types/domain';

const NOW = '2026-06-15T12:00:00.000Z';

function item(productId: string, name: string, qty: number, unit: number, commission: number) {
  return {
    productId,
    productName: name,
    establishmentId: 'est_1',
    establishmentName: 'Salon Un',
    unitPriceXof: unit,
    qty,
    lineTotalXof: unit * qty,
    commissionRatePercent: 10,
    platformCommissionXof: commission,
  };
}

function sub(
  id: string,
  establishmentId: string,
  status: string,
  subtotalXof: number,
  commissionXof: number,
  items: ReturnType<typeof item>[]
) {
  return {
    id,
    parentOrderId: 'ord_x',
    reference: `CMD-${id}`,
    establishmentId,
    establishmentName: establishmentId === 'est_1' ? 'Salon Un' : 'Salon Deux',
    items: items.map((entry) =>
      establishmentId === 'est_1'
        ? entry
        : { ...entry, establishmentId: 'est_2', establishmentName: 'Salon Deux' }
    ),
    subtotalXof,
    platformCommissionXof: commissionXof,
    vendorNetXof: subtotalXof - commissionXof,
    status,
    fulfillmentMode: 'pickup',
    updatedAt: NOW,
  };
}

function order(id: string, createdAt: string, subs: ReturnType<typeof sub>[]) {
  return {
    id,
    reference: `CMD-${id}`,
    customerUserId: 'usr_1',
    customerName: 'Client Test',
    customerPhone: '+225 07 00 00 00 00',
    deliveryAddress: 'Cocody',
    fulfillmentMode: 'pickup',
    paymentMethod: 'cash',
    paymentStatus: 'confirmed',
    subtotalXof: subs.reduce((sum, entry) => sum + entry.subtotalXof, 0),
    deliveryFeeXof: 0,
    totalXof: subs.reduce((sum, entry) => sum + entry.subtotalXof, 0),
    platformCommissionXof: subs.reduce((sum, entry) => sum + entry.platformCommissionXof, 0),
    subOrders: subs.map((entry) => ({ ...entry, parentOrderId: id })),
    createdAt,
  };
}

function makeDb(): HairyCutDatabase {
  return {
    establishments: [
      { id: 'est_1', organizationId: 'org_1', name: 'Salon Un', commune: 'Cocody', isPublished: true },
      { id: 'est_2', organizationId: 'org_1', name: 'Salon Deux', commune: 'Plateau', isPublished: true },
    ],
    orders: [
      order('o_a', '2026-06-10T10:00:00.000Z', [
        sub('sub_a', 'est_1', 'delivered', 20_000, 2_000, [item('prd_1', 'Huile Barbe', 2, 10_000, 2_000)]),
      ]),
      order('o_b', '2026-06-12T10:00:00.000Z', [
        sub('sub_b', 'est_1', 'refunded', 10_000, 1_000, [item('prd_1', 'Huile Barbe', 1, 10_000, 1_000)]),
        sub('sub_c', 'est_2', 'delivered', 15_000, 1_500, [item('prd_2', 'Pommade', 3, 5_000, 1_500)]),
      ]),
      order('o_d', '2026-06-14T10:00:00.000Z', [
        sub('sub_d', 'est_1', 'cancelled', 10_000, 1_000, [item('prd_1', 'Huile Barbe', 1, 10_000, 1_000)]),
      ]),
      order('o_e', '2026-06-01T10:00:00.000Z', [
        sub('sub_e', 'est_1', 'return_requested', 8_000, 800, [item('prd_3', 'Brume', 1, 8_000, 800)]),
      ]),
      order('o_old', '2026-03-01T10:00:00.000Z', [
        sub('sub_f', 'est_1', 'delivered', 50_000, 5_000, [item('prd_1', 'Huile Barbe', 5, 10_000, 5_000)]),
      ]),
    ],
    marketplaceReturns: [
      {
        id: 'ret_1',
        reference: 'RET-1',
        orderId: 'o_b',
        subOrderId: 'sub_b',
        subOrderReference: 'CMD-sub_b',
        establishmentId: 'est_1',
        establishmentName: 'Salon Un',
        customerName: 'Client Test',
        reason: 'Flacon fissuré',
        status: 'approved',
        restocked: true,
        createdAt: '2026-06-13T10:00:00.000Z',
        decidedAt: '2026-06-13T12:00:00.000Z',
      },
      {
        id: 'ret_2',
        reference: 'RET-2',
        orderId: 'o_e',
        subOrderId: 'sub_e',
        subOrderReference: 'CMD-sub_e',
        establishmentId: 'est_1',
        establishmentName: 'Salon Un',
        customerName: 'Client Test',
        reason: 'Taille inadaptée',
        status: 'pending',
        restocked: false,
        createdAt: '2026-06-14T10:00:00.000Z',
      },
      {
        id: 'ret_3',
        reference: 'RET-3',
        orderId: 'o_a',
        subOrderId: 'sub_a',
        subOrderReference: 'CMD-sub_a',
        establishmentId: 'est_1',
        establishmentName: 'Salon Un',
        customerName: 'Client Test',
        reason: 'Flacon fissuré',
        status: 'rejected',
        restocked: false,
        createdAt: '2026-06-11T10:00:00.000Z',
        decidedAt: '2026-06-11T12:00:00.000Z',
      },
    ],
    productReviews: [
      { id: 'rev_1', productId: 'prd_1', establishmentId: 'est_1', orderId: 'o_a', customerName: 'A', customerKey: 'a', rating: 5, comment: '', createdAt: '2026-06-10T12:00:00.000Z' },
      { id: 'rev_2', productId: 'prd_1', establishmentId: 'est_1', orderId: 'o_a', customerName: 'B', customerKey: 'b', rating: 4, comment: '', createdAt: '2026-06-12T12:00:00.000Z' },
      { id: 'rev_3', productId: 'prd_1', establishmentId: 'est_1', orderId: 'o_old', customerName: 'C', customerKey: 'c', rating: 2, comment: '', createdAt: '2026-01-01T12:00:00.000Z' },
    ],
    products: [],
    platformSettings: { deliveryFeeXof: 1500, marketplaceCommissionRate: 10 },
  } as unknown as HairyCutDatabase;
}

describe('Périodes', () => {
  it('bornes glissantes et « Tout »', () => {
    expect(marketplaceStatsFromIso('all', NOW)).toBeNull();
    expect(marketplaceStatsFromIso('7d', NOW)).toBe('2026-06-08T12:00:00.000Z');
    expect(marketplaceStatsFromIso('30d', NOW)).toBe('2026-05-16T12:00:00.000Z');
  });
});

describe('Statistiques vendeur (30 jours)', () => {
  it('ventes nettes hors annulées/remboursées, commissions nettes, panier moyen', () => {
    const stats = computeEstablishmentMarketplaceStats(makeDb(), 'est_1', '30d', NOW);
    expect(stats.subOrders).toBe(4);
    expect(stats.byStatus.delivered).toBe(1);
    expect(stats.byStatus.refunded).toBe(1);
    expect(stats.byStatus.cancelled).toBe(1);
    expect(stats.byStatus.return_requested).toBe(1);
    expect(stats.grossXof).toBe(38_000);
    expect(stats.refundedXof).toBe(10_000);
    expect(stats.netSalesXof).toBe(28_000);
    expect(stats.commissionXof).toBe(2_800);
    expect(stats.vendorNetXof).toBe(25_200);
    expect(stats.soldSubOrders).toBe(2);
    expect(stats.itemsSold).toBe(3);
    expect(stats.averageBasketXof).toBe(14_000);
    expect(stats.cancelledCount).toBe(1);
    expect(stats.cancellationRatePercent).toBe(25);
  });

  it('retours : ventilation et taux sur les livraisons ayant atteint le client', () => {
    const stats = computeEstablishmentMarketplaceStats(makeDb(), 'est_1', '30d', NOW);
    expect(stats.returns).toEqual({ total: 3, pending: 1, approved: 1, rejected: 1, refundedXof: 10_000 });
    expect(stats.deliveredEverCount).toBe(3);
    expect(stats.returnRatePercent).toBe(33.3);
    expect(stats.topReturnReasons).toEqual([
      { reason: 'Flacon fissuré', count: 2 },
      { reason: 'Taille inadaptée', count: 1 },
    ]);
  });

  it('meilleures ventes avec quantités retournées par produit', () => {
    const stats = computeEstablishmentMarketplaceStats(makeDb(), 'est_1', '30d', NOW);
    expect(stats.topProducts).toHaveLength(2);
    expect(stats.topProducts[0]).toMatchObject({
      productId: 'prd_1',
      qtySold: 2,
      revenueXof: 20_000,
      returnedQty: 1,
      returnRatePercent: 33.3,
    });
    expect(stats.topProducts[1]).toMatchObject({ productId: 'prd_3', qtySold: 1, returnedQty: 0 });
  });

  it('avis du salon sur la période', () => {
    const stats = computeEstablishmentMarketplaceStats(makeDb(), 'est_1', '30d', NOW);
    expect(stats.reviewCount).toBe(2);
    expect(stats.ratingAverage).toBe(4.5);
  });

  it('série quotidienne : 30 points, somme égale aux ventes nettes', () => {
    const stats = computeEstablishmentMarketplaceStats(makeDb(), 'est_1', '30d', NOW);
    expect(stats.daily).toHaveLength(30);
    expect(stats.daily.reduce((sum, day) => sum + day.netSalesXof, 0)).toBe(28_000);
    expect(stats.daily.find((day) => day.date === '2026-06-10')?.netSalesXof).toBe(20_000);
    expect(stats.daily.find((day) => day.date === '2026-06-12')?.netSalesXof).toBe(0);
  });

  it('« Tout » réinclut l’ancienne commande', () => {
    const stats = computeEstablishmentMarketplaceStats(makeDb(), 'est_1', 'all', NOW);
    expect(stats.subOrders).toBe(5);
    expect(stats.netSalesXof).toBe(78_000);
    expect(stats.itemsSold).toBe(8);
  });

  it('salon sans activité : zéros propres, aucune division par zéro', () => {
    const stats = computeEstablishmentMarketplaceStats(makeDb(), 'est_vide', '30d', NOW);
    expect(stats.subOrders).toBe(0);
    expect(stats.netSalesXof).toBe(0);
    expect(stats.averageBasketXof).toBe(0);
    expect(stats.returnRatePercent).toBe(0);
    expect(stats.cancellationRatePercent).toBe(0);
    expect(stats.ratingAverage).toBe(0);
    expect(stats.topProducts).toEqual([]);
    expect(stats.daily).toHaveLength(30);
  });
});

describe('Statistiques plateforme', () => {
  it('lignes par salon triées par commission nette, totaux cohérents', () => {
    const stats = computePlatformMarketplaceStats(makeDb(), '30d', NOW);
    expect(stats.rows.map((row) => row.establishmentId)).toEqual(['est_1', 'est_2']);
    expect(stats.rows[0]).toMatchObject({ commissionXof: 2_800, vendorNetXof: 25_200, approvedReturns: 1 });
    expect(stats.rows[1]).toMatchObject({ netSalesXof: 15_000, commissionXof: 1_500 });
    expect(stats.totals).toMatchObject({
      subOrders: 5,
      netSalesXof: 43_000,
      commissionXof: 4_300,
      vendorNetXof: 38_700,
      cancelledCount: 1,
      approvedReturns: 1,
      returnRatePercent: 25,
    });
  });

  it('rapports CSV : lignes produits + TOTAL, lignes salons + TOTAL', () => {
    const db = makeDb();
    const vendor = buildMarketplaceStatsReportRows(
      computeEstablishmentMarketplaceStats(db, 'est_1', '30d', NOW)
    );
    expect(vendor.headers).toContain('Produit');
    expect(vendor.rows[vendor.rows.length - 1]).toEqual(['TOTAL', 3, 28_000, 1, 33.3]);

    const platform = buildPlatformMarketplaceReportRows(
      computePlatformMarketplaceStats(db, '30d', NOW)
    );
    expect(platform.rows).toHaveLength(3);
    expect(platform.rows[platform.rows.length - 1]).toEqual(['TOTAL', 5, 43_000, 4_300, 38_700, 1, 1, 25]);
  });
});
