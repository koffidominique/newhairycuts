/**
 * Codes promo marketplace : devis (remise éligible selon le périmètre du
 * code), allocation prorata aux lignes et répartition commission/net
 * vendeur. Fonctions pures partagées par le checkout local
 * (`createMarketplaceOrder`), le checkout serveur
 * (`createMarketplaceOrderOnServer`) et l'aperçu panier — un seul calcul,
 * des totaux identiques partout.
 *
 * Sémantique (v1) :
 * - un code plateforme (`establishmentId: null`) s'applique à toutes les
 *   lignes du panier ; un code salon uniquement aux lignes de ce salon ;
 * - `value` : pourcentage entier (1-90) capé par `maxDiscountXof`, ou
 *   montant fixe XOF — toujours borné au sous-total éligible ;
 * - la remise est répartie au prorata des lignes éligibles (somme exacte,
 *   arrondi distribué sur les plus grandes lignes) ;
 * - la commission plateforme est réduite proportionnellement à la ligne
 *   remisée : plateforme et vendeur partagent la remise au prorata de
 *   leurs parts dans le prix public.
 */
import type { HairyCutDatabase, MarketplaceCoupon } from '../types/domain';

export interface CouponQuoteLine {
  productId: string;
  establishmentId: string;
  qty: number;
  /** Total de ligne au prix public, avant remise. */
  lineTotalXof: number;
}

export interface CouponAllocation {
  productId: string;
  establishmentId: string;
  discountXof: number;
}

export interface CouponQuote {
  coupon: MarketplaceCoupon;
  eligibleSubtotalXof: number;
  discountXof: number;
  /** Remises alignées sur l'ordre des lignes d'entrée. */
  allocations: CouponAllocation[];
  byEstablishmentId: Record<string, number>;
}

export type CouponQuoteResult =
  | { ok: true; quote: CouponQuote }
  | { ok: false; reason: string };

export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}

export function findCoupon(db: HairyCutDatabase, code: string): MarketplaceCoupon | null {
  const normalized = normalizeCouponCode(code);
  if (!normalized) return null;
  return (db.marketplaceCoupons ?? []).find((coupon) => coupon.code === normalized) ?? null;
}

/**
 * Applique une remise à une ligne : nouveau total remisé et commission
 * réduite proportionnellement (arrondie au franc).
 */
export function discountLineAmounts(input: {
  lineTotalXof: number;
  platformCommissionXof: number;
  discountXof: number;
}): { discountedLineTotalXof: number; discountedCommissionXof: number } {
  const discountedLineTotalXof = Math.max(0, input.lineTotalXof - input.discountXof);
  const discountedCommissionXof =
    input.lineTotalXof > 0
      ? Math.max(
          0,
          Math.round(
            (input.platformCommissionXof * discountedLineTotalXof) / input.lineTotalXof
          )
        )
      : 0;
  return { discountedLineTotalXof, discountedCommissionXof };
}

function couponUsabilityReason(
  coupon: MarketplaceCoupon,
  eligibleSubtotalXof: number,
  nowIso: string
): string | null {
  if (!coupon.active) return 'Ce code promo n’est plus actif.';
  if (coupon.startsAt && nowIso < coupon.startsAt)
    return 'Ce code promo n’a pas encore démarré.';
  if (coupon.expiresAt && nowIso > coupon.expiresAt)
    return `Ce code promo a expiré le ${coupon.expiresAt.slice(0, 10)}.`;
  if (
    coupon.usageLimit !== undefined &&
    coupon.usedCount >= coupon.usageLimit
  )
    return 'Ce code promo a atteint sa limite d’utilisation.';
  if (eligibleSubtotalXof <= 0)
    return 'Ce code ne s’applique à aucun article du panier.';
  if (eligibleSubtotalXof < coupon.minSubtotalXof)
    return `Ce code nécessite au moins ${coupon.minSubtotalXof} XOF d’articles éligibles.`;
  return null;
}

/** Devis de remise pour un code donné sur des lignes de panier. Ne mute rien. */
export function quoteCoupon(
  db: HairyCutDatabase,
  lines: CouponQuoteLine[],
  code: string,
  nowIso: string = new Date().toISOString()
): CouponQuoteResult {
  const coupon = findCoupon(db, code);
  if (!coupon) return { ok: false, reason: 'Code promo introuvable.' };

  const isEligible = (line: CouponQuoteLine) =>
    coupon.establishmentId === null || line.establishmentId === coupon.establishmentId;
  const eligibleSubtotalXof = lines
    .filter(isEligible)
    .reduce((sum, line) => sum + line.lineTotalXof, 0);

  const reason = couponUsabilityReason(coupon, eligibleSubtotalXof, nowIso);
  if (reason) return { ok: false, reason };

  let discountXof =
    coupon.kind === 'percent'
      ? Math.round((eligibleSubtotalXof * coupon.value) / 100)
      : coupon.value;
  if (coupon.maxDiscountXof !== undefined) discountXof = Math.min(discountXof, coupon.maxDiscountXof);
  discountXof = Math.max(0, Math.min(discountXof, eligibleSubtotalXof));

  // Allocation prorata : planchers puis reste distribué aux lignes ayant
  // la plus grande capacité restante (somme exacte garantie).
  const allocations: CouponAllocation[] = lines.map((line) => ({
    productId: line.productId,
    establishmentId: line.establishmentId,
    discountXof: 0,
  }));
  if (discountXof > 0 && eligibleSubtotalXof > 0) {
    let allocated = 0;
    lines.forEach((line, index) => {
      if (!isEligible(line)) return;
      allocations[index].discountXof = Math.floor(
        (discountXof * line.lineTotalXof) / eligibleSubtotalXof
      );
      allocated += allocations[index].discountXof;
    });
    let remainder = discountXof - allocated;
    if (remainder > 0) {
      const candidates = lines
        .map((line, index) => ({ index, capacity: line.lineTotalXof - allocations[index].discountXof }))
        .filter((entry) => isEligible(lines[entry.index]) && entry.capacity > 0)
        .sort((a, b) => b.capacity - a.capacity);
      for (const candidate of candidates) {
        if (remainder <= 0) break;
        allocations[candidate.index].discountXof += 1;
        remainder -= 1;
      }
    }
  }

  const byEstablishmentId: Record<string, number> = {};
  for (const allocation of allocations) {
    if (allocation.discountXof > 0) {
      byEstablishmentId[allocation.establishmentId] =
        (byEstablishmentId[allocation.establishmentId] ?? 0) + allocation.discountXof;
    }
  }

  return {
    ok: true,
    quote: { coupon, eligibleSubtotalXof, discountXof, allocations, byEstablishmentId },
  };
}

/** Description courte affichée (client et gestion des codes). */
export function describeCoupon(coupon: MarketplaceCoupon): string {
  const base =
    coupon.kind === 'percent' ? `−${coupon.value} %` : `−${coupon.value} XOF`;
  const cap = coupon.maxDiscountXof ? ` (max ${coupon.maxDiscountXof} XOF)` : '';
  const min =
    coupon.minSubtotalXof > 0 ? ` dès ${coupon.minSubtotalXof} XOF d’achat` : '';
  const scope = coupon.establishmentId ? '' : ' · toute la boutique';
  return `${base}${cap}${min}${scope}`;
}

/** Codes d'un salon (ses propres codes), les plus récents d'abord. */
export function listEstablishmentCoupons(
  db: HairyCutDatabase,
  establishmentId: string
): MarketplaceCoupon[] {
  return (db.marketplaceCoupons ?? [])
    .filter((coupon) => coupon.establishmentId === establishmentId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Codes plateforme créés par le webmaster. */
export function listPlatformCoupons(db: HairyCutDatabase): MarketplaceCoupon[] {
  return (db.marketplaceCoupons ?? [])
    .filter((coupon) => coupon.establishmentId === null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Code lisible généré quand le salon/webmaster n'en fournit pas. */
export function generateCouponCode(): string {
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return `PROMO-${suffix}`;
}
