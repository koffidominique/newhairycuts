import { describe, expect, it } from 'vitest';
import {
  buildNetworkReportRows,
  computeNetworkStats,
  computeOperatorPerformance,
} from '../src/domain/networkStats';
import type { HairyCutDatabase } from '../src/types/domain';

function ticketFixture(
  id: string,
  establishmentId: string,
  status: string,
  amount: number,
  stylistId?: string,
  stylistName?: string
) {
  return {
    id,
    reference: id.toUpperCase(),
    establishmentId,
    customerName: 'Cliente',
    stylistId,
    stylistName,
    items: [],
    subtotalXof: amount,
    discountXof: 0,
    totalXof: amount,
    paidXof: status === 'paid' ? amount : 0,
    payments: status === 'paid' ? [{ method: 'cash', amountXof: amount }] : [],
    status,
    createdAt: '2026-01-01T10:00:00Z',
    paidAt: status === 'paid' ? '2026-01-01T11:00:00Z' : undefined,
  };
}

function dbFixture(): HairyCutDatabase {
  return {
    establishments: [
      { id: 'est_1', organizationId: 'org_1', name: 'Salon Centre', commune: 'Plateau', isPublished: true },
      { id: 'est_2', organizationId: 'org_1', name: 'Salon Riviéra', commune: 'Cocody', isPublished: false },
      { id: 'est_other', organizationId: 'org_other', name: 'Autre', commune: 'Yopougon', isPublished: true },
    ],
    tickets: [
      ticketFixture('t1', 'est_1', 'paid', 15_000, 'stf_1', 'Awa'),
      ticketFixture('t2', 'est_1', 'paid', 20_000, 'stf_1', 'Awa'),
      ticketFixture('t3', 'est_1', 'open', 9_000, 'stf_2', 'Binta'),
      ticketFixture('t4', 'est_2', 'paid', 7_500, undefined, 'Comptoir'),
      ticketFixture('t5', 'est_other', 'paid', 99_000, 'stf_9', 'Zoe'),
    ],
    bookings: [
      { id: 'bk1', establishmentId: 'est_1' },
      { id: 'bk2', establishmentId: 'est_1' },
      { id: 'bk3', establishmentId: 'est_2' },
    ],
    staff: [
      { id: 'stf_owner', establishmentId: 'est_1', fullName: 'Owner', role: 'owner', active: true },
      { id: 'stf_1', establishmentId: 'est_1', fullName: 'Awa', role: 'stylist', active: true },
      { id: 'stf_2', establishmentId: 'est_1', fullName: 'Binta', role: 'stylist', active: false },
      { id: 'stf_3', establishmentId: 'est_2', fullName: 'Cédric', role: 'manager', active: true },
    ],
    products: [
      { id: 'prd_1', establishmentId: 'est_1' },
      { id: 'prd_2', establishmentId: 'est_2' },
      { id: 'prd_3', establishmentId: 'est_2' },
    ],
  } as unknown as HairyCutDatabase;
}

describe('Pilotage réseau consolidé (networkStats)', () => {
  it('agrège par établissement de l’organisation uniquement, tri CA décroissant', () => {
    const stats = computeNetworkStats(dbFixture(), 'org_1');
    expect(stats.rows.map((r) => r.establishmentId)).toEqual(['est_1', 'est_2']);

    const first = stats.rows[0];
    expect(first.name).toBe('Salon Centre');
    expect(first.paidTickets).toBe(2); // ticket ouvert exclu
    expect(first.collectedXof).toBe(35_000);
    expect(first.bookings).toBe(2);
    expect(first.activeStaff).toBe(1); // owner exclu, suspendue exclue
    expect(first.products).toBe(1);

    expect(stats.totals).toEqual({
      paidTickets: 3,
      collectedXof: 42_500,
      bookings: 3,
      activeStaff: 2,
      products: 3,
    });
  });

  it('organisation inconnue : aucune ligne, totaux à zéro', () => {
    const stats = computeNetworkStats(dbFixture(), 'org_absente');
    expect(stats.rows).toEqual([]);
    expect(stats.totals.collectedXof).toBe(0);
  });
});

describe('Performances d’équipe (team.advanced)', () => {
  it('classe les opérateurs d’un établissement par montant encaissé', () => {
    const rows = computeOperatorPerformance(dbFixture(), 'est_1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      staffId: 'stf_1',
      fullName: 'Awa',
      paidTickets: 2,
      collectedXof: 35_000,
    });
  });

  it('ignore les tickets non soldés et les autres établissements', () => {
    const rows = computeOperatorPerformance(dbFixture(), 'est_2');
    expect(rows).toEqual([
      expect.objectContaining({ fullName: 'Comptoir', collectedXof: 7_500 }),
    ]);
    expect(computeOperatorPerformance(dbFixture(), 'est_introuvable')).toEqual([]);
  });
});

describe('Rapport réseau CSV (buildNetworkReportRows)', () => {
  it('une ligne par établissement, statuts traduits, ligne TOTAL finale', () => {
    const stats = computeNetworkStats(dbFixture(), 'org_1');
    const report = buildNetworkReportRows(stats);
    expect(report.headers).toEqual([
      'Établissement',
      'Commune',
      'Statut',
      'Tickets soldés',
      'Encaissé (XOF)',
      'Rendez-vous',
      'Équipe active',
      'Produits',
    ]);
    expect(report.rows).toHaveLength(3);
    expect(report.rows[0]).toEqual(['Salon Centre', 'Plateau', 'Publié', 2, 35_000, 2, 1, 1]);
    expect(report.rows[1][2]).toBe('Brouillon');
    expect(report.rows[2]).toEqual(['TOTAL', '', '', 3, 42_500, 3, 2, 3]);
  });

  it('organisation inconnue : seule la ligne TOTAL à zéro', () => {
    const report = buildNetworkReportRows(computeNetworkStats(dbFixture(), 'org_absente'));
    expect(report.rows).toEqual([['TOTAL', '', '', 0, 0, 0, 0, 0]]);
  });
});
