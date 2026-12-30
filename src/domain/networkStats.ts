/**
 * Statistiques consolidées multi-établissements (plan Réseau —
 * fonctionnalité `network.analytics`). Calcul pur depuis le snapshot
 * applicatif : une ligne par établissement de l'organisation + totaux.
 * Le serveur reste l'autorité pour les droits (Phase 2) ; cette vue ne
 * fait que présenter les données déjà visibles par l'utilisateur connecté.
 */
import type { HairyCutDatabase } from '../types/domain';

export interface EstablishmentNetworkRow {
  establishmentId: string;
  name: string;
  commune: string;
  published: boolean;
  paidTickets: number;
  collectedXof: number;
  bookings: number;
  activeStaff: number;
  products: number;
}

export interface NetworkStats {
  rows: EstablishmentNetworkRow[];
  totals: {
    paidTickets: number;
    collectedXof: number;
    bookings: number;
    activeStaff: number;
    products: number;
  };
}

function ticketCollectedXof(ticket: HairyCutDatabase['tickets'][number]): number {
  return ticket.payments.reduce((sum, payment) => sum + payment.amountXof, 0);
}

export function computeNetworkStats(db: HairyCutDatabase, organizationId: string): NetworkStats {
  const establishments = db.establishments.filter((e) => e.organizationId === organizationId);
  const rows: EstablishmentNetworkRow[] = establishments.map((establishment) => {
    const paidTickets = db.tickets.filter(
      (t) => t.establishmentId === establishment.id && t.status === 'paid'
    );
    return {
      establishmentId: establishment.id,
      name: establishment.name,
      commune: establishment.commune,
      published: establishment.isPublished,
      paidTickets: paidTickets.length,
      collectedXof: paidTickets.reduce((sum, ticket) => sum + ticketCollectedXof(ticket), 0),
      bookings: db.bookings.filter((b) => b.establishmentId === establishment.id).length,
      activeStaff: db.staff.filter(
        (m) => m.establishmentId === establishment.id && m.active && m.role !== 'owner'
      ).length,
      products: db.products.filter((p) => p.establishmentId === establishment.id).length,
    };
  });
  rows.sort((a, b) => b.collectedXof - a.collectedXof);
  return {
    rows,
    totals: {
      paidTickets: rows.reduce((sum, row) => sum + row.paidTickets, 0),
      collectedXof: rows.reduce((sum, row) => sum + row.collectedXof, 0),
      bookings: rows.reduce((sum, row) => sum + row.bookings, 0),
      activeStaff: rows.reduce((sum, row) => sum + row.activeStaff, 0),
      products: rows.reduce((sum, row) => sum + row.products, 0),
    },
  };
}

export interface OperatorPerformanceRow {
  staffId: string;
  fullName: string;
  role: string;
  paidTickets: number;
  collectedXof: number;
}

/**
 * Performances d'équipe d'un établissement (fonctionnalité
 * `team.advanced`) : tickets soldés et montants encaissés par opérateur,
 * tri décroissant. Les tickets sans opérateur nommé sont ignorés.
 */
export function computeOperatorPerformance(
  db: HairyCutDatabase,
  establishmentId: string
): OperatorPerformanceRow[] {
  const staffById = new Map(db.staff.map((m) => [m.id, m]));
  const byKey = new Map<string, OperatorPerformanceRow>();
  for (const ticket of db.tickets) {
    if (ticket.establishmentId !== establishmentId || ticket.status !== 'paid') continue;
    const stylistId = ticket.stylistId;
    const member = stylistId ? staffById.get(stylistId) : undefined;
    const name = ticket.stylistName ?? member?.fullName;
    if (!name) continue;
    const key = stylistId ?? name;
    const current =
      byKey.get(key) ??
      ({
        staffId: stylistId ?? '',
        fullName: name,
        role: member?.role ?? 'stylist',
        paidTickets: 0,
        collectedXof: 0,
      } as OperatorPerformanceRow);
    current.paidTickets += 1;
    current.collectedXof += ticketCollectedXof(ticket);
    byKey.set(key, current);
  }
  return [...byKey.values()].sort((a, b) => b.collectedXof - a.collectedXof);
}

/**
 * Lignes du rapport réseau consolidé téléchargeable (CSV, point-virgule et
 * BOM gérés par `exportRowsToCsv`) : une ligne par établissement (même tri
 * que l'écran) + une ligne TOTAL. Pur, testable indépendamment de l'UI.
 */
export function buildNetworkReportRows(stats: NetworkStats): {
  headers: string[];
  rows: (string | number)[][];
} {
  const headers = [
    'Établissement',
    'Commune',
    'Statut',
    'Tickets soldés',
    'Encaissé (XOF)',
    'Rendez-vous',
    'Équipe active',
    'Produits',
  ];
  const rows: (string | number)[][] = stats.rows.map((row) => [
    row.name,
    row.commune,
    row.published ? 'Publié' : 'Brouillon',
    row.paidTickets,
    row.collectedXof,
    row.bookings,
    row.activeStaff,
    row.products,
  ]);
  rows.push([
    'TOTAL',
    '',
    '',
    stats.totals.paidTickets,
    stats.totals.collectedXof,
    stats.totals.bookings,
    stats.totals.activeStaff,
    stats.totals.products,
  ]);
  return { headers, rows };
}
