/**
 * Statistiques marketplace vendeur et plateforme : calculs purs depuis le
 * snapshot applicatif (sous-commandes, retours, avis), filtrables par
 * période. Sémantique constante, partagée par l'écran salon et le rapport
 * CSV :
 * - les sous-commandes **annulées** sont exclues de toutes les ventes ;
 * - les sous-commandes **remboursées** (retour accepté) sortent des ventes
 *   nettes et alimentent le montant remboursé ;
 * - `netSalesXof` = Σ sous-totaux hors annulées/remboursées (en attente,
 *   confirmées, en préparation, prêtes, expédiées, livrées, retour demandé) ;
 * - le taux de retour = retours acceptés de la période ÷ sous-commandes
 *   ayant atteint la livraison (`delivered + return_requested + refunded`).
 */
import type { HairyCutDatabase, OrderStatus, VendorSubOrder } from '../types/domain';

export type MarketplaceStatsPeriod = '7d' | '30d' | '90d' | 'all';

export const MARKETPLACE_STATS_PERIOD_DAYS: Record<MarketplaceStatsPeriod, number | null> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  all: null,
};

export const MARKETPLACE_STATS_PERIOD_LABELS_FR: Record<MarketplaceStatsPeriod, string> = {
  '7d': '7 jours',
  '30d': '30 jours',
  '90d': '90 jours',
  all: 'Tout',
};

export interface MarketplaceDailyStat {
  /** Date `YYYY-MM-DD` (heure de la commande parent). */
  date: string;
  /** Libellé court `JJ/MM`. */
  label: string;
  netSalesXof: number;
  subOrders: number;
}

export interface MarketplaceProductStat {
  productId: string;
  productName: string;
  qtySold: number;
  revenueXof: number;
  returnedQty: number;
  /** Retournés ÷ (vendus hors retours + retournés), en %. */
  returnRatePercent: number;
}

export interface MarketplaceReturnReasonStat {
  reason: string;
  count: number;
}

export interface EstablishmentMarketplaceStats {
  establishmentId: string;
  period: MarketplaceStatsPeriod;
  /** Borne basse incluse (`null` = tout l'historique). */
  fromIso: string | null;
  toIso: string;
  /** Sous-commandes de la période, tous statuts confondus. */
  subOrders: number;
  byStatus: Record<OrderStatus, number>;
  /** Hors annulées et remboursées (assiette des ventes nettes). */
  soldSubOrders: number;
  grossXof: number;
  refundedXof: number;
  netSalesXof: number;
  /** Commission plateforme nette (hors annulées/remboursées). */
  commissionXof: number;
  vendorNetXof: number;
  itemsSold: number;
  averageBasketXof: number;
  cancelledCount: number;
  cancellationRatePercent: number;
  deliveredEverCount: number;
  returns: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    refundedXof: number;
  };
  returnRatePercent: number;
  ratingAverage: number;
  reviewCount: number;
  topProducts: MarketplaceProductStat[];
  topReturnReasons: MarketplaceReturnReasonStat[];
  daily: MarketplaceDailyStat[];
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function inWindow(iso: string, fromIso: string | null, toIso: string): boolean {
  return iso >= (fromIso ?? '') && iso <= toIso;
}

function emptyByStatus(): Record<OrderStatus, number> {
  return {
    pending: 0,
    confirmed: 0,
    preparing: 0,
    ready: 0,
    shipped: 0,
    delivered: 0,
    return_requested: 0,
    cancelled: 0,
    refunded: 0,
  };
}

/** Début de la fenêtre glissante (ou `null` pour « Tout »). */
export function marketplaceStatsFromIso(
  period: MarketplaceStatsPeriod,
  nowIso: string
): string | null {
  const days = MARKETPLACE_STATS_PERIOD_DAYS[period];
  if (days === null) return null;
  return new Date(new Date(nowIso).getTime() - days * 86_400_000).toISOString();
}

interface SubWithOrderDate {
  sub: VendorSubOrder;
  orderCreatedAt: string;
}

function collectSubs(db: HairyCutDatabase, establishmentId: string): SubWithOrderDate[] {
  const out: SubWithOrderDate[] = [];
  for (const order of db.orders) {
    for (const sub of order.subOrders) {
      if (sub.establishmentId === establishmentId) {
        out.push({ sub, orderCreatedAt: order.createdAt });
      }
    }
  }
  return out;
}

export function computeEstablishmentMarketplaceStats(
  db: HairyCutDatabase,
  establishmentId: string,
  period: MarketplaceStatsPeriod = '30d',
  nowIso: string = new Date().toISOString()
): EstablishmentMarketplaceStats {
  const fromIso = marketplaceStatsFromIso(period, nowIso);
  const subs = collectSubs(db, establishmentId).filter((entry) =>
    inWindow(entry.orderCreatedAt, fromIso, nowIso)
  );

  const byStatus = emptyByStatus();
  let grossXof = 0;
  let refundedXof = 0;
  let netSalesXof = 0;
  let commissionXof = 0;
  let vendorNetXof = 0;
  let itemsSold = 0;

  const productMap = new Map<string, MarketplaceProductStat>();
  const productOf = (productId: string, productName: string): MarketplaceProductStat => {
    const existing = productMap.get(productId);
    if (existing) return existing;
    const created: MarketplaceProductStat = {
      productId,
      productName,
      qtySold: 0,
      revenueXof: 0,
      returnedQty: 0,
      returnRatePercent: 0,
    };
    productMap.set(productId, created);
    return created;
  };

  for (const { sub } of subs) {
    byStatus[sub.status] += 1;
    if (sub.status === 'cancelled') continue;
    grossXof += sub.subtotalXof;
    if (sub.status === 'refunded') {
      refundedXof += sub.subtotalXof;
      continue;
    }
    netSalesXof += sub.subtotalXof;
    commissionXof += sub.platformCommissionXof;
    vendorNetXof += sub.vendorNetXof;
    for (const item of sub.items) {
      itemsSold += item.qty;
      const stat = productOf(item.productId, item.productName);
      stat.qtySold += item.qty;
      stat.revenueXof += item.lineTotalXof;
    }
  }

  const soldSubOrders = subs.filter(
    (entry) => entry.sub.status !== 'cancelled' && entry.sub.status !== 'refunded'
  ).length;
  const deliveredEverCount = byStatus.delivered + byStatus.return_requested + byStatus.refunded;

  // Retours de la période (par date de demande).
  const returnsAll = (db.marketplaceReturns ?? []).filter(
    (request) =>
      request.establishmentId === establishmentId && inWindow(request.createdAt, fromIso, nowIso)
  );
  const subById = new Map(collectSubs(db, establishmentId).map((entry) => [entry.sub.id, entry.sub]));
  let returnsRefundedXof = 0;
  const reasonMap = new Map<string, number>();
  for (const request of returnsAll) {
    reasonMap.set(request.reason, (reasonMap.get(request.reason) ?? 0) + 1);
    if (request.status !== 'approved') continue;
    const sub = subById.get(request.subOrderId);
    if (!sub) continue;
    returnsRefundedXof += sub.subtotalXof;
    for (const item of sub.items) {
      productOf(item.productId, item.productName).returnedQty += item.qty;
    }
  }
  for (const stat of productMap.values()) {
    const denominator = stat.qtySold + stat.returnedQty;
    stat.returnRatePercent = denominator > 0 ? round1((stat.returnedQty / denominator) * 100) : 0;
  }
  const topProducts = [...productMap.values()].sort(
    (a, b) => b.revenueXof - a.revenueXof || b.qtySold - a.qtySold
  );
  const topReturnReasons = [...reasonMap.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  const approvedReturns = returnsAll.filter((request) => request.status === 'approved').length;
  const cancelledCount = byStatus.cancelled;

  // Avis du salon sur la période.
  const reviews = (db.productReviews ?? []).filter(
    (review) =>
      review.establishmentId === establishmentId && inWindow(review.createdAt, fromIso, nowIso)
  );
  const ratingAverage =
    reviews.length > 0
      ? round1(reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length)
      : 0;

  // Série quotidienne (fenêtre d'affichage : période choisie, 30 j pour « Tout »).
  const windowDays = MARKETPLACE_STATS_PERIOD_DAYS[period] ?? 30;
  const daily: MarketplaceDailyStat[] = [];
  for (let offset = windowDays - 1; offset >= 0; offset -= 1) {
    const day = new Date(new Date(nowIso).getTime() - offset * 86_400_000)
      .toISOString()
      .slice(0, 10);
    let daySales = 0;
    let dayCount = 0;
    for (const { sub, orderCreatedAt } of subs) {
      if (orderCreatedAt.slice(0, 10) !== day) continue;
      if (sub.status === 'cancelled' || sub.status === 'refunded') continue;
      daySales += sub.subtotalXof;
      dayCount += 1;
    }
    daily.push({ date: day, label: `${day.slice(8, 10)}/${day.slice(5, 7)}`, netSalesXof: daySales, subOrders: dayCount });
  }

  return {
    establishmentId,
    period,
    fromIso,
    toIso: nowIso,
    subOrders: subs.length,
    byStatus,
    soldSubOrders,
    grossXof,
    refundedXof,
    netSalesXof,
    commissionXof,
    vendorNetXof,
    itemsSold,
    averageBasketXof: soldSubOrders > 0 ? Math.round(netSalesXof / soldSubOrders) : 0,
    cancelledCount,
    cancellationRatePercent: subs.length > 0 ? round1((cancelledCount / subs.length) * 100) : 0,
    deliveredEverCount,
    returns: {
      total: returnsAll.length,
      pending: returnsAll.filter((request) => request.status === 'pending').length,
      approved: approvedReturns,
      rejected: returnsAll.filter((request) => request.status === 'rejected').length,
      refundedXof: returnsRefundedXof,
    },
    returnRatePercent:
      deliveredEverCount > 0 ? round1((approvedReturns / deliveredEverCount) * 100) : 0,
    ratingAverage,
    reviewCount: reviews.length,
    topProducts,
    topReturnReasons,
    daily,
  };
}

export interface PlatformMarketplaceRow {
  establishmentId: string;
  name: string;
  subOrders: number;
  netSalesXof: number;
  commissionXof: number;
  vendorNetXof: number;
  cancelledCount: number;
  deliveredEverCount: number;
  approvedReturns: number;
  returnRatePercent: number;
}

export interface PlatformMarketplaceStats {
  period: MarketplaceStatsPeriod;
  rows: PlatformMarketplaceRow[];
  totals: {
    subOrders: number;
    netSalesXof: number;
    commissionXof: number;
    vendorNetXof: number;
    cancelledCount: number;
    deliveredEverCount: number;
    approvedReturns: number;
    returnRatePercent: number;
  };
}

/** Vue plateforme (webmaster) : une ligne par salon vendeur, triée par commission nette décroissante. */
export function computePlatformMarketplaceStats(
  db: HairyCutDatabase,
  period: MarketplaceStatsPeriod = '30d',
  nowIso: string = new Date().toISOString()
): PlatformMarketplaceStats {
  const ids = new Set<string>();
  for (const establishment of db.establishments) ids.add(establishment.id);
  for (const order of db.orders) {
    for (const sub of order.subOrders) ids.add(sub.establishmentId);
  }
  const establishmentName = (establishmentId: string): string =>
    db.establishments.find((entry) => entry.id === establishmentId)?.name ??
    db.orders
      .flatMap((order) => order.subOrders)
      .find((sub) => sub.establishmentId === establishmentId)?.establishmentName ??
    establishmentId;

  const rows: PlatformMarketplaceRow[] = [...ids].map((establishmentId) => {
    const stats = computeEstablishmentMarketplaceStats(db, establishmentId, period, nowIso);
    return {
      establishmentId,
      name: establishmentName(establishmentId),
      subOrders: stats.subOrders,
      netSalesXof: stats.netSalesXof,
      commissionXof: stats.commissionXof,
      vendorNetXof: stats.vendorNetXof,
      cancelledCount: stats.cancelledCount,
      deliveredEverCount: stats.deliveredEverCount,
      approvedReturns: stats.returns.approved,
      returnRatePercent: stats.returnRatePercent,
    };
  });
  rows.sort((a, b) => b.commissionXof - a.commissionXof);

  const totals = rows.reduce(
    (acc, row) => ({
      subOrders: acc.subOrders + row.subOrders,
      netSalesXof: acc.netSalesXof + row.netSalesXof,
      commissionXof: acc.commissionXof + row.commissionXof,
      vendorNetXof: acc.vendorNetXof + row.vendorNetXof,
      cancelledCount: acc.cancelledCount + row.cancelledCount,
      deliveredEverCount: acc.deliveredEverCount + row.deliveredEverCount,
      approvedReturns: acc.approvedReturns + row.approvedReturns,
      returnRatePercent: 0,
    }),
    {
      subOrders: 0,
      netSalesXof: 0,
      commissionXof: 0,
      vendorNetXof: 0,
      cancelledCount: 0,
      deliveredEverCount: 0,
      approvedReturns: 0,
      returnRatePercent: 0,
    }
  );
  totals.returnRatePercent =
    totals.deliveredEverCount > 0
      ? round1((totals.approvedReturns / totals.deliveredEverCount) * 100)
      : 0;
  return { period, rows, totals };
}

/** Rapport CSV des meilleures ventes d'un salon (mêmes conventions que le rapport réseau). */
export function buildMarketplaceStatsReportRows(stats: EstablishmentMarketplaceStats): {
  headers: string[];
  rows: (string | number)[][];
} {
  const headers = [
    'Produit',
    'Quantité vendue',
    'Revenus nets (XOF)',
    'Articles retournés',
    'Taux de retour (%)',
  ];
  const rows: (string | number)[][] = stats.topProducts.map((stat) => [
    stat.productName,
    stat.qtySold,
    stat.revenueXof,
    stat.returnedQty,
    stat.returnRatePercent,
  ]);
  rows.push([
    'TOTAL',
    stats.itemsSold,
    stats.netSalesXof,
    stats.topProducts.reduce((sum, stat) => sum + stat.returnedQty, 0),
    stats.returnRatePercent,
  ]);
  return { headers, rows };
}

/** Rapport CSV plateforme par salon vendeur. */
export function buildPlatformMarketplaceReportRows(stats: PlatformMarketplaceStats): {
  headers: string[];
  rows: (string | number)[][];
} {
  const headers = [
    'Salon',
    'Sous-commandes',
    'Ventes nettes (XOF)',
    'Commission plateforme (XOF)',
    'Net vendeur (XOF)',
    'Annulations',
    'Retours acceptés',
    'Taux de retour (%)',
  ];
  const rows: (string | number)[][] = stats.rows.map((row) => [
    row.name,
    row.subOrders,
    row.netSalesXof,
    row.commissionXof,
    row.vendorNetXof,
    row.cancelledCount,
    row.approvedReturns,
    row.returnRatePercent,
  ]);
  rows.push([
    'TOTAL',
    stats.totals.subOrders,
    stats.totals.netSalesXof,
    stats.totals.commissionXof,
    stats.totals.vendorNetXof,
    stats.totals.cancelledCount,
    stats.totals.approvedReturns,
    stats.totals.returnRatePercent,
  ]);
  return { headers, rows };
}
