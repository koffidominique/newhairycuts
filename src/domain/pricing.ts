/**
 * Règles commerciales centralisées — RoaDV2 §11 et §13.6.
 *
 * Aucune logique de prix ne doit être dupliquée dans les composants visuels.
 * Tous les montants sont des entiers XOF ; la majoration s'applique sur le
 * prix de référence du salon (et non sur le prix public final).
 */

export interface CommercialSettings {
  /** Version historisée des paramètres commerciaux (incrémentée à chaque changement). */
  version: number;
  /** Pourcentage de majoration appliqué au prix de référence salon (40 par défaut). */
  markupPercent: number;
  currency: 'XOF';
  effectiveFrom: string;
  updatedBy: string;
  /** Le salon supporte-t-il les frais de livraison par défaut ? */
  vendorBearsDeliveryFee: boolean;
  /** Le salon supporte-t-il les frais de paiement par défaut ? */
  vendorBearsPaymentFee: boolean;
  notes?: string;
}

export const DEFAULT_COMMERCIAL_SETTINGS: CommercialSettings = {
  version: 1,
  markupPercent: 40,
  currency: 'XOF',
  effectiveFrom: '2026-01-01T00:00:00.000Z',
  updatedBy: 'system',
  vendorBearsDeliveryFee: false,
  vendorBearsPaymentFee: false,
  notes: 'Règle RoaDV2 §11 : prix public = prix de référence salon × 1,40.',
};

export interface PricedLineInput {
  productId: string;
  establishmentId: string;
  vendorUnitPriceXof: number;
  qty: number;
}

export interface PricedLine {
  productId: string;
  establishmentId: string;
  vendorUnitPriceXof: number;
  markupUnitXof: number;
  publicUnitPriceXof: number;
  qty: number;
  vendorTotalXof: number;
  markupTotalXof: number;
  publicLineTotalXof: number;
  markupVersion: number;
}

/** Arrondi centralisé en entiers XOF (demi-entier vers le haut). */
export function roundXof(amount: number): number {
  if (!Number.isFinite(amount)) {
    throw new Error('Montant XOF invalide.');
  }
  return Math.floor(amount + 0.5);
}

export function computeMarketplacePrice(
  vendorBasePriceXof: number,
  settings: Pick<CommercialSettings, 'markupPercent' | 'version'> = DEFAULT_COMMERCIAL_SETTINGS
): {
  vendorPriceXof: number;
  markupXof: number;
  publicPriceXof: number;
  markupPercent: number;
  markupVersion: number;
} {
  const vendorPriceXof = roundXof(vendorBasePriceXof);
  if (vendorPriceXof < 0) {
    throw new Error('Le prix de référence ne peut pas être négatif.');
  }
  const markupPercent = Math.max(0, Math.round(settings.markupPercent));
  // Math.round sur une valeur entière × pourcentage entier / 100 : arrondi déterministe.
  const publicPriceXof = Math.floor((vendorPriceXof * (100 + markupPercent) + 50) / 100);
  return {
    vendorPriceXof,
    markupXof: publicPriceXof - vendorPriceXof,
    publicPriceXof,
    markupPercent,
    markupVersion: settings.version,
  };
}

export function priceOrderLines(
  lines: PricedLineInput[],
  settings: CommercialSettings = DEFAULT_COMMERCIAL_SETTINGS
): PricedLine[] {
  return lines.map((line) => {
    const qty = Math.round(line.qty);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new Error('La quantité commandée doit être un entier positif.');
    }
    const price = computeMarketplacePrice(line.vendorUnitPriceXof, settings);
    return {
      productId: line.productId,
      establishmentId: line.establishmentId,
      vendorUnitPriceXof: price.vendorPriceXof,
      markupUnitXof: price.markupXof,
      publicUnitPriceXof: price.publicPriceXof,
      qty,
      vendorTotalXof: price.vendorPriceXof * qty,
      markupTotalXof: price.markupXof * qty,
      publicLineTotalXof: price.publicPriceXof * qty,
      markupVersion: settings.version,
    };
  });
}

export interface OrderFinancialBreakdown {
  /** Total dû aux salons sur la base de leurs prix de référence. */
  vendorReferenceTotalXof: number;
  /** Majoration commerciale brute HairyCut. */
  platformMarkupTotalXof: number;
  /** Sous-total public (référence + majoration). */
  publicSubtotalXof: number;
  deliveryFeeXof: number;
  paymentFeeXof: number;
  discountXof: number;
  /** Montant total dú par le client. */
  totalDueXof: number;
  /** Revenu brut HairyCut (majoration + frais éventuels non reversés). */
  platformGrossRevenueXof: number;
  /** Montant à reverser au(x) salon(s) après déduction des frais éventuellement à leur charge. */
  vendorSettlementTotalXof: number;
  markupVersion: number;
  currency: 'XOF';
}

export function computeOrderBreakdown(
  lines: PricedLineInput[],
  options: {
    settings?: CommercialSettings;
    deliveryFeeXof?: number;
    paymentFeeXof?: number;
    discountXof?: number;
    vendorBearsDeliveryFee?: boolean;
    vendorBearsPaymentFee?: boolean;
  } = {}
): { pricedLines: PricedLine[]; breakdown: OrderFinancialBreakdown } {
  const settings = options.settings ?? DEFAULT_COMMERCIAL_SETTINGS;
  const pricedLines = priceOrderLines(lines, settings);
  const vendorReferenceTotalXof = pricedLines.reduce((s, l) => s + l.vendorTotalXof, 0);
  const platformMarkupTotalXof = pricedLines.reduce((s, l) => s + l.markupTotalXof, 0);
  const publicSubtotalXof = vendorReferenceTotalXof + platformMarkupTotalXof;
  const deliveryFeeXof = Math.max(0, roundXof(options.deliveryFeeXof ?? 0));
  const paymentFeeXof = Math.max(0, roundXof(options.paymentFeeXof ?? 0));
  const discountXof = Math.min(publicSubtotalXof, Math.max(0, roundXof(options.discountXof ?? 0)));
  const totalDueXof = publicSubtotalXof - discountXof + deliveryFeeXof + paymentFeeXof;

  const vendorBearsDelivery = options.vendorBearsDeliveryFee ?? settings.vendorBearsDeliveryFee;
  const vendorBearsPayment = options.vendorBearsPaymentFee ?? settings.vendorBearsPaymentFee;
  const vendorCharge = (vendorBearsDelivery ? deliveryFeeXof : 0) + (vendorBearsPayment ? paymentFeeXof : 0);
  const vendorSettlementTotalXof = Math.max(0, vendorReferenceTotalXof - vendorCharge);
  const platformGrossRevenueXof = totalDueXof - vendorSettlementTotalXof;

  return {
    pricedLines,
    breakdown: {
      vendorReferenceTotalXof,
      platformMarkupTotalXof,
      publicSubtotalXof,
      deliveryFeeXof,
      paymentFeeXof,
      discountXof,
      totalDueXof,
      platformGrossRevenueXof,
      vendorSettlementTotalXof,
      markupVersion: settings.version,
      currency: 'XOF',
    },
  };
}

export interface SettlementInput {
  vendorReferenceTotalXof: number;
  platformMarkupTotalXof: number;
  deliveryFeeXof: number;
  paymentFeeXof: number;
  discountXof: number;
  refundsXof: number;
  otherFeesXof: number;
  vendorFeeChargesXof: number;
  alreadySettledXof: number;
}

export interface SettlementSummary {
  /** Montant de référence dû au salon avant ajustements. */
  vendorReferenceDueXof: number;
  /** Montant net à reverser. */
  netPayableXof: number;
  /** Montant déjà reversé. */
  alreadySettledXof: number;
  /** Solde restant à reverser. */
  remainingXof: number;
}

/**
 * Sépare strictement majoration commerciale, frais logistiques, remises,
 * remboursements et sommes dues au salon (RoaDV2 §11.4, §13.6).
 */
export function computeSettlement(input: SettlementInput): SettlementSummary {
  const vendorReferenceDueXof = Math.max(
    0,
    Math.round(input.vendorReferenceTotalXof) -
      Math.max(0, Math.round(input.discountXof)) -
      Math.max(0, Math.round(input.refundsXof)) -
      Math.max(0, Math.round(input.vendorFeeChargesXof)) -
      Math.max(0, Math.round(input.otherFeesXof))
  );
  const alreadySettledXof = Math.min(vendorReferenceDueXof, Math.max(0, Math.round(input.alreadySettledXof)));
  return {
    vendorReferenceDueXof,
    netPayableXof: vendorReferenceDueXof,
    alreadySettledXof,
    remainingXof: vendorReferenceDueXof - alreadySettledXof,
  };
}
