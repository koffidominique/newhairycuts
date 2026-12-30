import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  closeCashSessionOnServer,
  createExpenseOnServer,
  createSaleTicketOnServer,
  listCashClosings,
  listEstablishmentCommissions,
  listEstablishmentExpenses,
  listEstablishmentTickets,
  openCashSessionOnServer,
  refundTicketOnServer,
  type TenantActor,
} from '../server/tenantResources';
import { hashPinLocal } from '../src/utils/format';
import type { HairyCutDatabase } from '../src/types/domain';

const actorA: TenantActor = { id: 'usr_a', fullName: 'Owner A', email: 'a@salon.ci' };
const actorB: TenantActor = { id: 'usr_b', fullName: 'Owner B', email: 'b@salon.ci' };
const actorC: TenantActor = { id: 'usr_c', fullName: 'Caissière A', email: 'c@salon.ci' };

function openingHours() {
  return ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((day) => ({
    day,
    open: '09:00',
    close: '18:00',
    closed: false,
  }));
}

function payloadFixture(): HairyCutDatabase {
  return {
    users: [],
    organizations: [],
    establishments: [
      {
        id: 'est_a', organizationId: 'org_a', name: 'Salon A', slug: 'est_a', description: '',
        phone: '+225 07 00 00 00 01', email: '', address: 'Rue A', commune: 'Cocody', city: 'Abidjan',
        country: "Côte d'Ivoire", rating: 5, reviewCount: 1, seatCount: 3, isPublished: true, status: 'active',
        openingHours: openingHours(),
        onboarding: { infoCompleted: true, servicesCompleted: true, teamCompleted: true, hoursCompleted: true, cashCompleted: true, published: true },
        defaultCommissionRate: 30, productCommissionRate: 10, createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    staff: [
      { id: 'stf_a1', establishmentId: 'est_a', fullName: 'Coiffeuse A', role: 'stylist', specialty: '', phone: '', pinHash: hashPinLocal('2222'), failedPinAttempts: 0, pinLocked: false, serviceCommissionRate: 10, productCommissionRate: 5, active: true, createdAt: '2026-01-01T00:00:00Z' },
      { id: 'stf_a_owner', establishmentId: 'est_a', userId: 'usr_a', fullName: 'Owner A', role: 'owner', specialty: 'Direction', phone: '', pinHash: '', failedPinAttempts: 0, pinLocked: true, serviceCommissionRate: 0, productCommissionRate: 0, active: true, createdAt: '2026-01-01T00:00:00Z' },
    ],
    services: [
      { id: 'srv_a', establishmentId: 'est_a', category: 'Coupe', name: 'Coupe A', description: '', priceXof: 5000, durationMin: 30, active: true },
    ],
    products: [
      { id: 'prd_a', establishmentId: 'est_a', name: 'Huile A', slug: 'huile-a', description: '', category: 'Soins', priceXof: 1000, stockQty: 5, lowStockThreshold: 1, publishedToMarketplace: true, moderationStatus: 'approved', rating: 0, reviewCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    ],
    inventoryMovements: [],
    customers: [
      { id: 'cus_a1', establishmentId: 'est_a', fullName: 'Cliente Fidèle', phone: '0700', email: '', totalVisits: 2, totalSpentXof: 9000, loyaltyPoints: 18, notes: '', createdAt: '2026-01-01T00:00:00Z' },
    ],
    seats: [{ id: 'seat_a1', establishmentId: 'est_a', number: 1, label: 'Chaise 01', status: 'free' }],
    tickets: [],
    bookings: [],
    expenses: [],
    commissions: [],
    cashClosings: [],
    orders: [],
    plans: [],
    paymentRequests: [],
    supportTickets: [],
    auditLogs: [],
    notifications: [],
    platformSettings: {
      platformName: 'HairyCut', supportPhone: '', supportEmail: '', defaultCurrency: 'XOF',
      timezone: 'Africa/Abidjan', marketplaceCommissionRate: 40, deliveryFeeXof: 1000, maintenanceMode: false,
    },
    idempotencyKeys: [],
    cashSessionOpenByEst: { est_a: null },
  };
}

describe('Caisse POS et finances serveur (RoaDV2 §10, §13)', () => {
  let db: Database;
  let saleTicketId = '';
  let cashierTicketId = '';

  async function readPayload(): Promise<HairyCutDatabase> {
    const res = await db.query<{ payload: HairyCutDatabase }>(
      'SELECT payload FROM hairycut_app.app_state WHERE id = 1'
    );
    return res.rows[0].payload;
  }

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);

    await db.query(
      `INSERT INTO hairycut_app.users (id, full_name, email, phone, global_role, status, password_hash)
       VALUES
         ('usr_a', 'Owner A', 'a@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_b', 'Owner B', 'b@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_c', 'Caissière A', 'c@salon.ci', '', 'customer', 'active', 'x')`
    );
    await db.query(
      `INSERT INTO hairycut_app.organizations
         (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
       VALUES ('org_a', 'Org A', 'usr_a', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active')`
    );
    await db.query(
      `INSERT INTO hairycut_app.establishments
         (id, organization_id, name, slug, description, phone, email, address, commune, city, country,
          seat_count, is_published, status, default_commission_rate, product_commission_rate)
       VALUES ('est_a', 'org_a', 'Salon A', 'salon-a', '', '+225 07 00 00 00 01', '', 'Rue A', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10)`
    );
    await db.query(
      `INSERT INTO hairycut_app.user_tenant_memberships
         (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
       VALUES
         ('mem_a', 'usr_a', 'est_a', 'org_a', 'owner', '{}', TRUE),
         ('mem_c', 'usr_c', 'est_a', 'org_a', 'cashier', '{}', TRUE)`
    );
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)`,
      [JSON.stringify(payloadFixture())]
    );
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('encaisse une vente aux prix catalogue serveur, commissions figées, stock et fidélité mis à jour, rejeu idempotent', async () => {
    const sale = await createSaleTicketOnServer(db, 'est_a', actorA, {
      customerId: 'cus_a1',
      customerName: 'Cliente Fidèle',
      stylistId: 'stf_a1',
      seatId: 'seat_a1',
      items: [
        { kind: 'service', refId: 'srv_a', qty: 1 },
        { kind: 'product', refId: 'prd_a', qty: 2 },
      ],
      discountXof: 500,
      payments: [{ method: 'cash', amountXof: 6500 }],
      idempotencyKey: 'sale-test-1',
    });
    expect(sale.ok).toBe(true);
    if (!sale.ok) return;
    saleTicketId = sale.ticket.id;
    expect(sale.ticket.subtotalXof).toBe(7000);
    expect(sale.ticket.totalXof).toBe(6500);
    expect(sale.ticket.status).toBe('paid');
    expect(sale.ticket.items.find((i) => i.kind === 'service')?.unitPriceXof).toBe(5000);

    const payload = await readPayload();
    expect(payload.products.find((p) => p.id === 'prd_a')?.stockQty).toBe(3);
    expect(payload.customers.find((c) => c.id === 'cus_a1')?.totalSpentXof).toBe(9000 + 6500);
    expect(payload.seats.find((s) => s.id === 'seat_a1')?.status).toBe('cleaning');
    // Commissions : services (5000 - 500) × 10 % = 450 ; produits 2000 × 5 % = 100.
    expect(payload.commissions).toHaveLength(2);
    expect(payload.commissions.reduce((s, c) => s + c.commissionXof, 0)).toBe(550);

    const relCom = await db.query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM hairycut_app.commission_transactions WHERE ticket_id = $1',
      [saleTicketId]
    );
    expect(Number(relCom.rows[0].n)).toBe(2);

    const replay = await createSaleTicketOnServer(db, 'est_a', actorA, {
      customerId: 'cus_a1',
      stylistId: 'stf_a1',
      items: [{ kind: 'product', refId: 'prd_a', qty: 2 }],
      payments: [{ method: 'cash', amountXof: 2000 }],
      idempotencyKey: 'sale-test-1',
    });
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.idempotentReplay).toBe(true);
      expect(replay.ticket.id).toBe(saleTicketId);
    }
    const after = await readPayload();
    expect(after.products.find((p) => p.id === 'prd_a')?.stockQty).toBe(3);
    expect(after.tickets).toHaveLength(1);
  });

  it('refuse le sous-paiement, la remise sans permission, le stock insuffisant et les non-membres', async () => {
    await expect(
      createSaleTicketOnServer(db, 'est_a', actorA, {
        items: [{ kind: 'service', refId: 'srv_a', qty: 1 }],
        payments: [{ method: 'cash', amountXof: 1000 }],
      })
    ).resolves.toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' });

    await expect(
      createSaleTicketOnServer(db, 'est_a', actorC, {
        items: [{ kind: 'service', refId: 'srv_a', qty: 1 }],
        discountXof: 500,
        payments: [{ method: 'cash', amountXof: 4500 }],
      })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' });

    await expect(
      createSaleTicketOnServer(db, 'est_a', actorA, {
        items: [{ kind: 'product', refId: 'prd_a', qty: 99 }],
        payments: [{ method: 'cash', amountXof: 99000 }],
      })
    ).resolves.toMatchObject({ ok: false, code: 'INSUFFICIENT_STOCK' });

    await expect(
      createSaleTicketOnServer(db, 'est_a', actorB, {
        items: [{ kind: 'service', refId: 'srv_a', qty: 1 }],
        payments: [{ method: 'cash', amountXof: 5000 }],
      })
    ).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });

    // La caissière peut encaisser sans remise (sales.create).
    const cashierSale = await createSaleTicketOnServer(db, 'est_a', actorC, {
      items: [{ kind: 'service', refId: 'srv_a', qty: 1 }],
      payments: [{ method: 'wave', amountXof: 5000 }],
    });
    expect(cashierSale.ok).toBe(true);
    if (cashierSale.ok) cashierTicketId = cashierSale.ticket.id;
  });

  it('rembourse un ticket payé (restock), refuse le double remboursement et les rôles sans sales.refund', async () => {
    await expect(refundTicketOnServer(db, 'est_a', saleTicketId, actorC, 'Erreur')).resolves.toMatchObject({
      ok: false, code: 'FORBIDDEN',
    });

    const refunded = await refundTicketOnServer(db, 'est_a', saleTicketId, actorA, 'Mauvais produit');
    expect(refunded.ok).toBe(true);
    if (refunded.ok) {
      expect(refunded.ticket.status).toBe('refunded');
      expect(refunded.ticket.refundReason).toBe('Mauvais produit');
    }

    const payload = await readPayload();
    expect(payload.products.find((p) => p.id === 'prd_a')?.stockQty).toBe(5);

    await expect(refundTicketOnServer(db, 'est_a', saleTicketId, actorA, 'Encore')).resolves.toMatchObject({
      ok: false, code: 'INVALID_TRANSITION',
    });

    const tickets = await listEstablishmentTickets(db, 'est_a', 'usr_a');
    expect(tickets.ok).toBe(true);
    if (tickets.ok) expect(tickets.tickets.map((t) => t.id)).toContain(cashierTicketId);
  });

  it('ouvre/clôture la caisse avec écart calculé serveur, enregistre les dépenses par rôle, expose les commissions', async () => {
    const opened = await openCashSessionOnServer(db, 'est_a', actorC, 20000);
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(opened.openSession.openingFloatXof).toBe(20000);

    await expect(
      createExpenseOnServer(db, 'est_a', actorC, { category: 'Consommables', label: 'Shampoing', amountXof: 300, paymentMethod: 'cash' })
    ).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' });

    const expense = await createExpenseOnServer(db, 'est_a', actorA, {
      category: 'Consommables', label: 'Shampoing pro', amountXof: 300, paymentMethod: 'cash',
    });
    expect(expense.ok).toBe(true);

    // Théorique attendu recalculé depuis le snapshot (même formule que le serveur).
    const payload = await readPayload();
    const today = new Date().toISOString().slice(0, 10);
    const cashOf = (t: (typeof payload.tickets)[number]) => t.payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amountXof, 0);
    const cashIn = payload.tickets.filter((t) => t.status === 'paid' && (t.paidAt ?? '').slice(0, 10) === today).reduce((s, t) => s + cashOf(t), 0);
    const cashRefunds = payload.tickets.filter((t) => t.status === 'refunded' && (t.paidAt ?? '').slice(0, 10) === today).reduce((s, t) => s + cashOf(t), 0);
    const cashExpenses = payload.expenses.filter((e) => e.paymentMethod === 'cash' && e.date === today).reduce((s, e) => s + e.amountXof, 0);
    const theoretical = 20000 + cashIn - cashExpenses - cashRefunds;

    const closed = await closeCashSessionOnServer(db, 'est_a', actorA, theoretical + 100, 'Clôture test');
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    expect(closed.closing.theoreticalBalanceXof).toBe(theoretical);
    expect(closed.closing.actualBalanceXof).toBe(theoretical + 100);
    expect(closed.closing.varianceXof).toBe(100);
    expect(closed.closing.cashExpensesXof).toBeGreaterThanOrEqual(300);

    const after = await readPayload();
    expect(after.cashSessionOpenByEst.est_a).toBeNull();
    const rel = await db.query<{ n: string }>(
      'SELECT COUNT(*)::text AS n FROM hairycut_app.cash_closings WHERE establishment_id = $1',
      ['est_a']
    );
    expect(Number(rel.rows[0].n)).toBe(1);

    const closings = await listCashClosings(db, 'est_a', 'usr_a');
    expect(closings.ok).toBe(true);
    if (closings.ok) expect(closings.closings).toHaveLength(1);

    const expenses = await listEstablishmentExpenses(db, 'est_a', 'usr_a');
    expect(expenses.ok).toBe(true);
    if (expenses.ok) expect(expenses.expenses.some((e) => e.label === 'Shampoing pro')).toBe(true);

    const commissions = await listEstablishmentCommissions(db, 'est_a', 'usr_a');
    expect(commissions.ok).toBe(true);
    if (commissions.ok) {
      const total = commissions.totalsByStylist.find((t) => t.stylistId === 'stf_a1');
      expect(total?.totalXof).toBe(550);
      expect(total?.count).toBe(2);
    }
  });
});
