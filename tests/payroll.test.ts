import { describe, expect, it } from 'vitest';
import { computePayrollSummary, listCommissionPeriods } from '../src/domain/payroll';
import type { HairyCutDatabase } from '../src/types/domain';

function commissionFixture(
  id: string,
  stylistId: string,
  kind: 'service' | 'product',
  base: number,
  amount: number,
  createdAt: string,
  establishmentId = 'est_1',
  stylistName = 'Awa'
) {
  return {
    id,
    establishmentId,
    ticketId: `t_${id}`,
    ticketReference: `T-${id}`,
    stylistId,
    stylistName,
    kind,
    baseAmountXof: base,
    ratePercent: 30,
    commissionXof: amount,
    createdAt,
  };
}

function dbFixture(): HairyCutDatabase {
  return {
    staff: [
      { id: 'stf_1', establishmentId: 'est_1', fullName: 'Awa Diop', role: 'stylist', active: true },
      { id: 'stf_2', establishmentId: 'est_1', fullName: 'Binta Sy', role: 'stylist', active: true },
    ],
    commissions: [
      commissionFixture('c1', 'stf_1', 'service', 20_000, 6_000, '2026-11-03T10:00:00Z'),
      commissionFixture('c2', 'stf_1', 'service', 15_000, 4_500, '2026-11-20T10:00:00Z'),
      commissionFixture('c3', 'stf_1', 'product', 5_000, 500, '2026-11-05T10:00:00Z'),
      commissionFixture('c4', 'stf_2', 'service', 10_000, 3_000, '2026-11-08T10:00:00Z'),
      commissionFixture('c5', 'stf_1', 'service', 9_999, 9_999, '2026-10-15T10:00:00Z'),
      commissionFixture('c6', 'stf_9', 'service', 10_005, 10_005, '2026-11-11T10:00:00Z', 'est_1', 'Ancien Coiffeur'),
      commissionFixture('c7', 'stf_1', 'service', 50_000, 50_000, '2026-11-11T10:00:00Z', 'est_2'),
    ],
  } as unknown as HairyCutDatabase;
}

describe('Bulletin de paie mensuel (computePayrollSummary)', () => {
  it('agrège commissions prestations/produits par coiffeur, mois et établissement', () => {
    const summary = computePayrollSummary(dbFixture(), 'est_1', '2026-11');
    expect(summary.rows).toHaveLength(3);

    const awa = summary.rows.find((r) => r.stylistId === 'stf_1');
    expect(awa).toMatchObject({
      fullName: 'Awa Diop',
      serviceTransactions: 2,
      serviceBaseXof: 35_000,
      serviceCommissionXof: 10_500,
      productTransactions: 1,
      productBaseXof: 5_000,
      productCommissionXof: 500,
      grossCommissionXof: 11_000,
      estimatedChargesXof: 0,
      totalCostXof: 11_000,
    });

    // Collaborateur parti (plus dans l'effectif) : nom repris de la commission.
    const ancien = summary.rows.find((r) => r.stylistId === 'stf_9');
    expect(ancien?.fullName).toBe('Ancien Coiffeur');

    expect(summary.totals.grossCommissionXof).toBe(11_000 + 3_000 + 10_005);
    expect(summary.totals.serviceTransactions).toBe(4);
  });

  it('charges patronales estimées au taux réglé, arrondies, bornées 0–100 %', () => {
    const summary = computePayrollSummary(dbFixture(), 'est_1', '2026-11', 20);
    const ancien = summary.rows.find((r) => r.stylistId === 'stf_9');
    // 20 % de 10 005 = 2 001 exactement.
    expect(ancien?.estimatedChargesXof).toBe(2_001);
    expect(ancien?.totalCostXof).toBe(12_006);
    expect(summary.chargesRatePercent).toBe(20);

    expect(computePayrollSummary(dbFixture(), 'est_1', '2026-11', 250).chargesRatePercent).toBe(100);
    expect(computePayrollSummary(dbFixture(), 'est_1', '2026-11', -5).chargesRatePercent).toBe(0);
  });

  it('périodes disponibles triées décroissant, mois sans commission = vide', () => {
    expect(listCommissionPeriods(dbFixture(), 'est_1')).toEqual(['2026-11', '2026-10']);
    const empty = computePayrollSummary(dbFixture(), 'est_1', '2026-09');
    expect(empty.rows).toEqual([]);
    expect(empty.totals.grossCommissionXof).toBe(0);
  });
});
