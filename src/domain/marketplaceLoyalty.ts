/**
 * Programme de fidélité boutique : points gagnés à la livraison des
 * sous-commandes, échangeables en remise au panier. Calculs purs
 * partagés par le checkout local, le checkout serveur et les écrans.
 *
 * Sémantique (v1) :
 * - clé client = téléphone normalisé (10 derniers chiffres), sinon
 *   compte utilisateur, sinon nom — le téléphone est la clé du commerce
 *   de détail et relie achats invités et connectés ;
 * - gain : 1 point par tranche de `earnUnitXof` du sous-total de la
 *   sous-commande livrée (montant déjà remisé le cas échéant), crédité
 *   une seule fois par sous-commande ;
 * - échange : `pointValueXof` par point, plafonné à
 *   `maxRedeemPercentOfSubtotal` du panier, **non cumulable** avec un
 *   code promo ; remise répartie au prorata des lignes (commission
 *   réduite proportionnellement, comme pour les codes promo) ;
 * - retour accepté : les points gagnés sont repris (solde planché à 0)
 *   et la part des points échangés sur la sous-commande est restituée.
 */
import type {
  HairyCutDatabase,
  LoyaltyAccount,
  LoyaltySettings,
  LoyaltyTransaction,
} from '../types/domain';
import {
  allocateDiscountProRata,
  type CouponAllocation,
} from './marketplacePromotions';

export const DEFAULT_LOYALTY_SETTINGS: LoyaltySettings = {
  enabled: true,
  earnUnitXof: 100,
  pointValueXof: 10,
  minRedeemPoints: 50,
  maxRedeemPercentOfSubtotal: 50,
};

export function resolveLoyaltySettings(db: HairyCutDatabase): LoyaltySettings {
  const raw = db.platformSettings.loyalty;
  return {
    enabled: raw?.enabled ?? DEFAULT_LOYALTY_SETTINGS.enabled,
    earnUnitXof: Math.max(1, Math.round(raw?.earnUnitXof ?? DEFAULT_LOYALTY_SETTINGS.earnUnitXof)),
    pointValueXof: Math.max(
      1,
      Math.round(raw?.pointValueXof ?? DEFAULT_LOYALTY_SETTINGS.pointValueXof)
    ),
    minRedeemPoints: Math.max(
      0,
      Math.round(raw?.minRedeemPoints ?? DEFAULT_LOYALTY_SETTINGS.minRedeemPoints)
    ),
    maxRedeemPercentOfSubtotal: Math.min(
      100,
      Math.max(
        0,
        Math.round(
          raw?.maxRedeemPercentOfSubtotal ?? DEFAULT_LOYALTY_SETTINGS.maxRedeemPercentOfSubtotal
        )
      )
    ),
  };
}

export interface LoyaltyIdentity {
  customerUserId?: string;
  customerPhone?: string;
  customerName?: string;
}

/** Clé stable du compte fidélité : téléphone (10 derniers chiffres) d'abord. */
export function loyaltyCustomerKey(identity: LoyaltyIdentity): string {
  const digits = (identity.customerPhone ?? '').replace(/\D/g, '');
  if (digits.length >= 10) return `tel:${digits.slice(-10)}`;
  if (identity.customerUserId) return `user:${identity.customerUserId}`;
  return `name:${(identity.customerName ?? 'client').trim().toLowerCase()}`;
}

export function getLoyaltyAccount(
  db: HairyCutDatabase,
  customerKey: string
): LoyaltyAccount | null {
  return (db.loyaltyAccounts ?? []).find((account) => account.customerKey === customerKey) ?? null;
}

export function emptyLoyaltyAccount(
  customerKey: string,
  identity: LoyaltyIdentity,
  nowIso: string
): LoyaltyAccount {
  return {
    customerKey,
    customerName: (identity.customerName ?? '').trim(),
    customerPhone: (identity.customerPhone ?? '').trim(),
    balancePoints: 0,
    lifetimeEarnedPoints: 0,
    lifetimeRedeemedPoints: 0,
    updatedAt: nowIso,
  };
}

/**
 * Écrit une transaction au grand livre et met à jour le compte.
 * Le solde ne peut pas passer négatif (les appelants bornent les débits).
 */
export function postLoyaltyTransaction(input: {
  accounts: LoyaltyAccount[];
  transactions: LoyaltyTransaction[];
  identity: LoyaltyIdentity;
  customerKey: string;
  deltaPoints: number;
  type: LoyaltyTransaction['type'];
  label: string;
  orderId?: string;
  subOrderId?: string;
  reference?: string;
  id: string;
  nowIso: string;
}): { accounts: LoyaltyAccount[]; transactions: LoyaltyTransaction[]; account: LoyaltyAccount } {
  const existing =
    input.accounts.find((account) => account.customerKey === input.customerKey) ??
    emptyLoyaltyAccount(input.customerKey, input.identity, input.nowIso);
  const balancePoints = existing.balancePoints + input.deltaPoints;
  if (balancePoints < 0) {
    throw new Error('Solde de points fidélité insuffisant.');
  }
  const account: LoyaltyAccount = {
    ...existing,
    customerName: (input.identity.customerName ?? '').trim() || existing.customerName,
    customerPhone: (input.identity.customerPhone ?? '').trim() || existing.customerPhone,
    balancePoints,
    lifetimeEarnedPoints:
      input.type === 'earn' || input.type === 'clawback'
        ? Math.max(0, existing.lifetimeEarnedPoints + input.deltaPoints)
        : existing.lifetimeEarnedPoints,
    lifetimeRedeemedPoints:
      input.type === 'redeem'
        ? existing.lifetimeRedeemedPoints - input.deltaPoints
        : existing.lifetimeRedeemedPoints,
    updatedAt: input.nowIso,
  };
  const transaction: LoyaltyTransaction = {
    id: input.id,
    customerKey: input.customerKey,
    customerName: account.customerName,
    type: input.type,
    points: input.deltaPoints,
    balanceAfter: balancePoints,
    label: input.label,
    orderId: input.orderId,
    subOrderId: input.subOrderId,
    reference: input.reference,
    createdAt: input.nowIso,
  };
  return {
    accounts: [
      account,
      ...input.accounts.filter((candidate) => candidate.customerKey !== input.customerKey),
    ],
    transactions: [transaction, ...input.transactions],
    account,
  };
}

/** Points gagnés pour un sous-total livré : une tranche pleine = 1 point. */
export function computeEarnedPoints(subtotalXof: number, settings: LoyaltySettings): number {
  if (!settings.enabled || subtotalXof <= 0) return 0;
  return Math.floor(subtotalXof / Math.max(1, settings.earnUnitXof));
}

export interface LoyaltyQuoteLine {
  productId: string;
  establishmentId: string;
  qty: number;
  lineTotalXof: number;
}

export interface LoyaltyQuote {
  pointsUsed: number;
  discountXof: number;
  subtotalXof: number;
  allocations: CouponAllocation[];
  byEstablishmentId: Record<string, number>;
  balanceAfterPoints: number;
}

export type LoyaltyQuoteResult =
  | { ok: true; quote: LoyaltyQuote }
  | { ok: false; reason: string };

/** Devis d'échange de points sur les lignes du panier. Ne mute rien. */
export function quoteLoyaltyRedemption(
  db: HairyCutDatabase,
  identity: LoyaltyIdentity,
  lines: LoyaltyQuoteLine[],
  pointsToUse: number
): LoyaltyQuoteResult {
  const settings = resolveLoyaltySettings(db);
  if (!settings.enabled) return { ok: false, reason: 'Le programme de points est désactivé.' };
  const points = Math.round(pointsToUse);
  if (!Number.isFinite(points) || points <= 0)
    return { ok: false, reason: 'Indiquez un nombre de points à échanger.' };
  if (points < settings.minRedeemPoints)
    return {
      ok: false,
      reason: `Il faut au moins ${settings.minRedeemPoints} points pour échanger.`,
    };
  const customerKey = loyaltyCustomerKey(identity);
  const account = getLoyaltyAccount(db, customerKey);
  const balance = account?.balancePoints ?? 0;
  if (points > balance)
    return { ok: false, reason: `Solde insuffisant : ${balance} point(s) sur votre compte.` };

  const subtotalXof = lines.reduce((sum, line) => sum + line.lineTotalXof, 0);
  const cap = Math.floor((subtotalXof * settings.maxRedeemPercentOfSubtotal) / 100);
  const discountXof = Math.max(0, Math.min(points * settings.pointValueXof, cap, subtotalXof));
  if (discountXof <= 0)
    return { ok: false, reason: 'Aucune remise applicable avec ces points sur ce panier.' };

  const allocated = allocateDiscountProRata(
    lines.map((line) => line.lineTotalXof),
    lines.map(() => true),
    discountXof
  );
  const allocations: CouponAllocation[] = lines.map((line, index) => ({
    productId: line.productId,
    establishmentId: line.establishmentId,
    discountXof: allocated[index] ?? 0,
  }));
  const byEstablishmentId: Record<string, number> = {};
  for (const allocation of allocations) {
    if (allocation.discountXof > 0) {
      byEstablishmentId[allocation.establishmentId] =
        (byEstablishmentId[allocation.establishmentId] ?? 0) + allocation.discountXof;
    }
  }
  return {
    ok: true,
    quote: {
      pointsUsed: points,
      discountXof,
      subtotalXof,
      allocations,
      byEstablishmentId,
      balanceAfterPoints: balance - points,
    },
  };
}

/** Transactions d'un client, les plus récentes d'abord. */
export function listCustomerLoyaltyTransactions(
  db: HairyCutDatabase,
  customerKey: string,
  limit = 20
): LoyaltyTransaction[] {
  return (db.loyaltyTransactions ?? [])
    .filter((transaction) => transaction.customerKey === customerKey)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}
