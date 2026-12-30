/**
 * Bulletin de paie mensuel des coiffeurs (pointage des commissions).
 *
 * Les commissions sont enregistrées à chaque vente (prestations et
 * produits) avec le taux snapshoté. Ce module les agrège par collaborateur
 * sur un mois donné : chiffre d'affaires généré (base), commissions
 * prestations/produits dues, et — en simulation paramétrable — les charges
 * patronales estimées que le salon doit provisionner en plus. Le taux de
 * charges est réglé par le salon dans l'écran Finances (défaut 0 % : aucun
 * montant inventé) : le « coût total » = commissions dues + charges
 * estimées au taux saisi.
 *
 * Fonction pure sur le snapshot applicatif : le serveur reste l'autorité
 * pour les droits (qui peut voir/payer) via les permissions de l'écran.
 */
import type { HairyCutDatabase } from '../types/domain';

export interface PayrollRow {
  stylistId: string;
  fullName: string;
  role: string;
  serviceTransactions: number;
  serviceBaseXof: number;
  serviceCommissionXof: number;
  productTransactions: number;
  productBaseXof: number;
  productCommissionXof: number;
  /** Commissions dues au collaborateur pour la période (avant charges). */
  grossCommissionXof: number;
  /** Charges patronales estimées au taux réglé (simulation). */
  estimatedChargesXof: number;
  /** Coût total pour le salon sur la période = brut + charges estimées. */
  totalCostXof: number;
}

export interface PayrollTotals {
  serviceTransactions: number;
  serviceBaseXof: number;
  serviceCommissionXof: number;
  productTransactions: number;
  productBaseXof: number;
  productCommissionXof: number;
  grossCommissionXof: number;
  estimatedChargesXof: number;
  totalCostXof: number;
}

export interface PayrollSummary {
  establishmentId: string;
  /** Période au format `YYYY-MM`. */
  period: string;
  chargesRatePercent: number;
  rows: PayrollRow[];
  totals: PayrollTotals;
}

const EMPTY_TOTALS: PayrollTotals = {
  serviceTransactions: 0,
  serviceBaseXof: 0,
  serviceCommissionXof: 0,
  productTransactions: 0,
  productBaseXof: 0,
  productCommissionXof: 0,
  grossCommissionXof: 0,
  estimatedChargesXof: 0,
  totalCostXof: 0,
};

/** Mois (`YYYY-MM`) présents dans les commissions de l'établissement, décroissant. */
export function listCommissionPeriods(db: HairyCutDatabase, establishmentId: string): string[] {
  const periods = new Set<string>();
  for (const commission of db.commissions) {
    if (commission.establishmentId !== establishmentId) continue;
    const period = commission.createdAt.slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(period)) periods.add(period);
  }
  return [...periods].sort((a, b) => b.localeCompare(a));
}

export function computePayrollSummary(
  db: HairyCutDatabase,
  establishmentId: string,
  period: string,
  chargesRatePercent = 0
): PayrollSummary {
  const rate = Math.max(0, Math.min(100, Number.isFinite(chargesRatePercent) ? chargesRatePercent : 0));
  const staffById = new Map(db.staff.map((m) => [m.id, m]));
  const byStylist = new Map<string, PayrollRow>();

  for (const commission of db.commissions) {
    if (commission.establishmentId !== establishmentId) continue;
    if (!commission.createdAt.startsWith(period)) continue;
    const member = staffById.get(commission.stylistId);
    const row =
      byStylist.get(commission.stylistId) ??
      ({
        stylistId: commission.stylistId,
        fullName: member?.fullName ?? commission.stylistName,
        role: member?.role ?? '',
        serviceTransactions: 0,
        serviceBaseXof: 0,
        serviceCommissionXof: 0,
        productTransactions: 0,
        productBaseXof: 0,
        productCommissionXof: 0,
        grossCommissionXof: 0,
        estimatedChargesXof: 0,
        totalCostXof: 0,
      } satisfies PayrollRow);
    if (commission.kind === 'product') {
      row.productTransactions += 1;
      row.productBaseXof += commission.baseAmountXof;
      row.productCommissionXof += commission.commissionXof;
    } else {
      row.serviceTransactions += 1;
      row.serviceBaseXof += commission.baseAmountXof;
      row.serviceCommissionXof += commission.commissionXof;
    }
    byStylist.set(commission.stylistId, row);
  }

  const rows = [...byStylist.values()].map((row) => {
    const gross = row.serviceCommissionXof + row.productCommissionXof;
    const charges = Math.round((gross * rate) / 100);
    return { ...row, grossCommissionXof: gross, estimatedChargesXof: charges, totalCostXof: gross + charges };
  });
  rows.sort((a, b) => b.grossCommissionXof - a.grossCommissionXof);

  const totals = rows.reduce<PayrollTotals>(
    (sum, row) => ({
      serviceTransactions: sum.serviceTransactions + row.serviceTransactions,
      serviceBaseXof: sum.serviceBaseXof + row.serviceBaseXof,
      serviceCommissionXof: sum.serviceCommissionXof + row.serviceCommissionXof,
      productTransactions: sum.productTransactions + row.productTransactions,
      productBaseXof: sum.productBaseXof + row.productBaseXof,
      productCommissionXof: sum.productCommissionXof + row.productCommissionXof,
      grossCommissionXof: sum.grossCommissionXof + row.grossCommissionXof,
      estimatedChargesXof: sum.estimatedChargesXof + row.estimatedChargesXof,
      totalCostXof: sum.totalCostXof + row.totalCostXof,
    }),
    { ...EMPTY_TOTALS }
  );

  return { establishmentId, period, chargesRatePercent: rate, rows, totals };
}
