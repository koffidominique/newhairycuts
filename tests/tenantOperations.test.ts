import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  changeBookingStatus,
  createBooking,
  createMarketplaceOrderOnServer,
  createSettlement,
  getOrderForViewer,
  listEstablishmentBookings,
  listEstablishmentDeliveries,
  listMyBookings,
  listMyOrders,
  listSettlements,
  listVendorOrders,
  recordSubOrderPayment,
  updateSubOrderStatus,
  type BookingActorInput,
  type TenantActor,
} from '../server/tenantResources';
import { hashPinLocal } from '../src/utils/format';
import type { HairyCutDatabase } from '../src/types/domain';

const MONDAY = '2027-01-04';
const actorA: TenantActor = { id: 'usr_a', fullName: 'Owner A', email: 'a@salon.ci' };
const actorB: TenantActor = { id: 'usr_b', fullName: 'Owner B', email: 'b@salon.ci' };
const actorC: TenantActor = { id: 'usr_c', fullName: 'Caissière A', email: 'c@salon.ci' };
const clientActor: BookingActorInput = { userId: 'usr_client', fullName: 'Cliente Test', email: 'cliente@test.ci' };

function openingHours() {
  return ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((day) => ({
    day,
    open: '09:00',
    close: '18:00',
    closed: false,
  }));
}

function establishmentFixture(
  id: string,
  orgId: string,
  name: string,
  published: boolean
): HairyCutDatabase['establishments'][number] {
  return {
    id,
    organizationId: orgId,
    name,
    slug: id,
    description: '',
    phone: published ? '+225 07 00 00 00 01' : '',
    email: '',
    address: published ? 'Rue A, Cocody' : '',
    commune: 'Cocody',
    city: 'Abidjan',
    country: "Côte d'Ivoire",
    rating: 5,
    reviewCount: 1,
    seatCount: 3,
    isPublished: published,
    status: 'active',
    openingHours: openingHours(),
    onboarding: { infoCompleted: true, servicesCompleted: true, teamCompleted: true, hoursCompleted: true, cashCompleted: true, published },
    defaultCommissionRate: 30,
    productCommissionRate: 10,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

function payloadFixture(): HairyCutDatabase {
  return {
    users: [],
    organizations: [],
    establishments: [
      establishmentFixture('est_a', 'org_a', 'Salon A', true),
      establishmentFixture('est_b', 'org_b', 'Salon B', false),
    ],
    staff: [
      { id: 'stf_a1', establishmentId: 'est_a', fullName: 'Coiffeuse A', role: 'stylist', specialty: '', phone: '', pinHash: hashPinLocal('2222'), failedPinAttempts: 0, pinLocked: false, serviceCommissionRate: 0, productCommissionRate: 0, active: true, createdAt: '2026-01-01T00:00:00Z' },
      { id: 'stf_a_owner', establishmentId: 'est_a', userId: 'usr_a', fullName: 'Owner A', role: 'owner', specialty: 'Direction', phone: '', pinHash: '', failedPinAttempts: 0, pinLocked: true, serviceCommissionRate: 0, productCommissionRate: 0, active: true, createdAt: '2026-01-01T00:00:00Z' },
    ],
    services: [
      { id: 'srv_a', establishmentId: 'est_a', category: 'Coupe', name: 'Coupe A', description: '', priceXof: 5000, durationMin: 30, active: true },
    ],
    products: [
      { id: 'prd_a', establishmentId: 'est_a', name: 'Huile A', slug: 'huile-a', description: '', category: 'Soins', priceXof: 1000, stockQty: 5, lowStockThreshold: 1, publishedToMarketplace: true, moderationStatus: 'approved', rating: 0, reviewCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
      { id: 'prd_pending', establishmentId: 'est_a', name: 'Huile en attente', slug: 'huile-pending', description: '', category: 'Soins', priceXof: 2000, stockQty: 5, lowStockThreshold: 1, publishedToMarketplace: true, moderationStatus: 'pending', rating: 0, reviewCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    ],
    inventoryMovements: [],
    customers: [],
    seats: [{ id: 'seat_a1', establishmentId: 'est_a', number: 1, label: 'Chaise 01', status: 'free' }],
    tickets: [],
    bookings: [
      {
        id: 'bk_a', reference: 'BK-A', establishmentId: 'est_a',
        customerName: 'Cliente A', customerPhone: '0700',
        serviceId: 'srv_a', serviceName: 'Coupe A',
        stylistId: 'stf_a1', stylistName: 'Coiffeuse A',
        date: MONDAY, startTime: '09:00', endTime: '09:30', durationMin: 30,
        amountXof: 5000, depositXof: 0, status: 'confirmed', createdAt: '2026-01-01T00:00:00Z',
      },
    ],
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
    cashSessionOpenByEst: { est_a: null, est_b: null },
  };
}

describe('Opérations tenant serveur : réservations, commandes, encaissements, règlements (RoaDV2 §8, §11, §13)', () => {
  let db: Database;
  let clientBookingId = '';
  let orderId = '';
  let subOrderId = '';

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
         ('usr_c', 'Caissière A', 'c@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_client', 'Cliente Test', 'cliente@test.ci', '', 'customer', 'active', 'x')`
    );
    await db.query(
      `INSERT INTO hairycut_app.organizations
         (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
       VALUES
         ('org_a', 'Org A', 'usr_a', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active'),
         ('org_b', 'Org B', 'usr_b', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active')`
    );
    await db.query(
      `INSERT INTO hairycut_app.establishments
         (id, organization_id, name, slug, description, phone, email, address, commune, city, country,
          seat_count, is_published, status, default_commission_rate, product_commission_rate)
       VALUES
         ('est_a', 'org_a', 'Salon A', 'salon-a', '', '+225 07 00 00 00 01', '', 'Rue A, Cocody', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_b', 'org_b', 'Salon B', 'salon-b', '', '', '', '', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, FALSE, 'active', 30, 10)`
    );
    await db.query(
      `INSERT INTO hairycut_app.user_tenant_memberships
         (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
       VALUES
         ('mem_a', 'usr_a', 'est_a', 'org_a', 'owner', '{}', TRUE),
         ('mem_b', 'usr_b', 'est_b', 'org_b', 'owner', '{}', TRUE),
         ('mem_c', 'usr_c', 'est_a', 'org_a', 'cashier', '{}', TRUE)`
    );
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)`,
      [JSON.stringify(payloadFixture())]
    );
    // Rôle applicatif non privilégié pour le test RLS d'insertion de commande.
    await db.query(`CREATE ROLE hairycut_tester NOSUPERUSER NOBYPASSRLS NOLOGIN`);
    await db.query(`GRANT USAGE ON SCHEMA hairycut_app TO hairycut_tester`);
    await db.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA hairycut_app TO hairycut_tester`);
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('crée une réservation publique en attente, détecte le conflit de créneau, et confirme côté membre', async () => {
    const created = await createBooking(db, 'est_a', clientActor, {
      serviceId: 'srv_a',
      staffId: 'stf_a1',
      date: MONDAY,
      startTime: '10:00',
      customerName: 'Cliente Test',
      customerPhone: '0700000000',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.booking.status).toBe('pending');
    expect(created.booking.endTime).toBe('10:30');
    expect(created.booking.customerId).toBe('usr_client');
    expect(created.booking.amountXof).toBe(5000);
    clientBookingId = created.booking.id;

    // Même opérateur, même créneau qui chevauche la réservation existante (09:00-09:30 + demande 09:15).
    const conflict = await createBooking(db, 'est_a', clientActor, {
      serviceId: 'srv_a',
      staffId: 'stf_a1',
      date: MONDAY,
      startTime: '09:15',
      customerName: 'Cliente Test',
      customerPhone: '0700000000',
    });
    expect(conflict).toMatchObject({ ok: false, code: 'SLOT_UNAVAILABLE' });

    // Établissement non publié : invisible pour un non-membre.
    const hidden = await createBooking(db, 'est_b', clientActor, {
      serviceId: 'srv_a',
      date: MONDAY,
      startTime: '10:00',
      customerName: 'Cliente Test',
      customerPhone: '0700000000',
    });
    expect(hidden).toMatchObject({ ok: false, code: 'NOT_FOUND' });

    // Le membre du salon réserve directement : statut confirmé.
    const byMember = await createBooking(db, 'est_a', { userId: 'usr_a', fullName: 'Owner A', email: 'a@salon.ci' }, {
      serviceId: 'srv_a',
      staffId: 'stf_a1',
      date: MONDAY,
      startTime: '11:00',
      customerName: 'Cliente Directe',
      customerPhone: '0700000001',
      customerUserId: 'usr_client',
    });
    expect(byMember.ok).toBe(true);
    if (byMember.ok) expect(byMember.booking.status).toBe('confirmed');

    const payload = await readPayload();
    expect(payload.bookings.some((b) => b.id === clientBookingId)).toBe(true);
  });

  it('valide les transitions de réservation : annulation client, refus d’un tiers, transition interdite', async () => {
    const asClient: TenantActor = { id: 'usr_client', fullName: 'Cliente Test', email: 'cliente@test.ci' };

    // Un tiers non lié ne peut pas annuler.
    await expect(changeBookingStatus(db, clientBookingId, actorB, 'cancelled')).resolves.toMatchObject({
      ok: false, code: 'FORBIDDEN',
    });

    // Le client annule sa propre réservation pending.
    const cancelled = await changeBookingStatus(db, clientBookingId, asClient, 'cancelled', 'Je ne pourrai pas venir');
    expect(cancelled.ok).toBe(true);
    if (cancelled.ok) expect(cancelled.booking.status).toBe('cancelled');

    // cancelled est terminal.
    await expect(changeBookingStatus(db, clientBookingId, actorA, 'confirmed')).resolves.toMatchObject({
      ok: false, code: 'INVALID_TRANSITION',
    });

    const mine = await listMyBookings(db, 'usr_client');
    expect(mine.ok).toBe(true);
    if (mine.ok) expect(mine.bookings.some((b) => b.id === clientBookingId && b.status === 'cancelled')).toBe(true);

    const agenda = await listEstablishmentBookings(db, 'est_a', 'usr_a', MONDAY);
    expect(agenda.ok).toBe(true);
    if (agenda.ok) expect(agenda.bookings.length).toBeGreaterThanOrEqual(3);
    await expect(listEstablishmentBookings(db, 'est_a', 'usr_b')).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('crée une commande marketplace avec prix serveur +40 %, stock décrémenté et rejeu idempotent', async () => {
    const created = await createMarketplaceOrderOnServer(db, clientActor, {
      items: [{ productId: 'prd_a', qty: 2 }],
      fulfillmentMode: 'seller_delivery',
      deliveryAddress: 'Cocody, rue des Jardins',
      paymentMethod: 'wave',
      customerPhone: '0700000000',
      idempotencyKey: 'cmd-test-1',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.idempotentReplay).toBe(false);
    orderId = created.order.id;
    const sub = created.order.subOrders[0];
    subOrderId = sub.id;
    // 1000 FCFA vendeur -> 1400 FCFA public (+40 %), commission 400/unité.
    expect(sub.items[0].unitPriceXof).toBe(1400);
    expect(sub.subtotalXof).toBe(2800);
    expect(sub.platformCommissionXof).toBe(800);
    expect(sub.vendorNetXof).toBe(2000);
    expect(created.order.deliveryFeeXof).toBe(1000);
    expect(created.order.totalXof).toBe(3800);

    const payload = await readPayload();
    expect(payload.products.find((p) => p.id === 'prd_a')?.stockQty).toBe(3);

    // Rejeu idempotent : même commande, pas de double décrément.
    const replay = await createMarketplaceOrderOnServer(db, clientActor, {
      items: [{ productId: 'prd_a', qty: 2 }],
      fulfillmentMode: 'seller_delivery',
      deliveryAddress: 'Cocody, rue des Jardins',
      paymentMethod: 'wave',
      idempotencyKey: 'cmd-test-1',
    });
    expect(replay.ok).toBe(true);
    if (replay.ok) {
      expect(replay.idempotentReplay).toBe(true);
      expect(replay.order.id).toBe(orderId);
    }
    const after = await readPayload();
    expect(after.products.find((p) => p.id === 'prd_a')?.stockQty).toBe(3);

    // Produit en modération pending : refus. Stock insuffisant : refus.
    await expect(
      createMarketplaceOrderOnServer(db, clientActor, {
        items: [{ productId: 'prd_pending', qty: 1 }],
        fulfillmentMode: 'pickup',
        paymentMethod: 'cash',
      })
    ).resolves.toMatchObject({ ok: false, code: 'PRODUCT_UNAVAILABLE' });
    await expect(
      createMarketplaceOrderOnServer(db, clientActor, {
        items: [{ productId: 'prd_a', qty: 99 }],
        fulfillmentMode: 'pickup',
        paymentMethod: 'cash',
      })
    ).resolves.toMatchObject({ ok: false, code: 'INSUFFICIENT_STOCK' });

    const mine = await listMyOrders(db, 'usr_client');
    expect(mine.ok).toBe(true);
    if (mine.ok) expect(mine.orders.map((o) => o.id)).toContain(orderId);

    const vendorView = await listVendorOrders(db, 'est_a', 'usr_a');
    expect(vendorView.ok).toBe(true);
    if (vendorView.ok) {
      expect(vendorView.orders).toHaveLength(1);
      expect(vendorView.orders[0].subOrders).toHaveLength(1);
    }

    const forClient = await getOrderForViewer(db, orderId, 'usr_client');
    expect(forClient.ok).toBe(true);
    await expect(getOrderForViewer(db, orderId, 'usr_b')).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
    await expect(getOrderForViewer(db, orderId, null)).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('fait avancer la sous-commande côté vendeur uniquement, crée la livraison à l’expédition', async () => {
    await expect(updateSubOrderStatus(db, orderId, subOrderId, actorB, 'confirmed')).resolves.toMatchObject({
      ok: false, code: 'FORBIDDEN',
    });
    // Saut invalide pending -> shipped.
    await expect(updateSubOrderStatus(db, orderId, subOrderId, actorA, 'shipped')).resolves.toMatchObject({
      ok: false, code: 'INVALID_TRANSITION',
    });

    for (const status of ['confirmed', 'preparing', 'ready', 'shipped'] as const) {
      const step = await updateSubOrderStatus(db, orderId, subOrderId, actorA, status);
      expect(step.ok).toBe(true);
      if (step.ok) expect(step.subOrder.status).toBe(status);
    }

    const deliveries = await listEstablishmentDeliveries(db, 'est_a', 'usr_a');
    expect(deliveries.ok).toBe(true);
    if (deliveries.ok) {
      expect(deliveries.deliveries).toHaveLength(1);
      expect(deliveries.deliveries[0].status).toBe('OUT_FOR_DELIVERY');
      expect(deliveries.deliveries[0].feeXof).toBe(1000);
      expect(deliveries.deliveries[0].recipientName).toBe('Cliente Test');
    }
  });

  it('encaisse le montant exact côté serveur, refuse le sous-paiement et le double encaissement', async () => {
    await expect(
      recordSubOrderPayment(db, orderId, subOrderId, actorA, { method: 'wave', collectedXof: 1000 })
    ).resolves.toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' });

    const paid = await recordSubOrderPayment(db, orderId, subOrderId, actorC, { method: 'wave', transactionReference: 'WAVE-TEST-1' });
    expect(paid.ok).toBe(true);
    if (paid.ok) {
      expect(paid.payment.status).toBe('CONFIRMED');
      expect(paid.payment.expectedAmountXof).toBe(2800);
      expect(paid.order.paymentStatus).toBe('confirmed');
    }

    await expect(
      recordSubOrderPayment(db, orderId, subOrderId, actorA, { method: 'cash' })
    ).resolves.toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
  });

  it('génère un règlement depuis les sous-commandes livrées et payées (propriétaire uniquement), sans doublon', async () => {
    // Pas encore livrée : rien à régler.
    await expect(createSettlement(db, 'est_a', actorA)).resolves.toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });

    const delivered = await updateSubOrderStatus(db, orderId, subOrderId, actorA, 'delivered');
    expect(delivered.ok).toBe(true);

    // La caissière ne peut pas générer de règlement.
    await expect(createSettlement(db, 'est_a', actorC)).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' });

    const settlement = await createSettlement(db, 'est_a', actorA);
    expect(settlement.ok).toBe(true);
    if (!settlement.ok) return;
    expect(settlement.settlement.status).toBe('READY_FOR_SETTLEMENT');
    expect(settlement.settlement.vendorReferenceTotalXof).toBe(2800);
    expect(settlement.settlement.platformMarkupTotalXof).toBe(800);
    expect(settlement.settlement.netPayableXof).toBe(2000);
    expect(settlement.settlement.items).toHaveLength(1);

    // Deuxième génération : plus rien en attente.
    await expect(createSettlement(db, 'est_a', actorA)).resolves.toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });

    const list = await listSettlements(db, 'est_a', actorA);
    expect(list.ok).toBe(true);
    if (list.ok) {
      expect(list.settlements).toHaveLength(1);
      expect(list.settlements[0].netPayableXof).toBe(2000);
    }
    await expect(listSettlements(db, 'est_a', actorC)).resolves.toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('autorise l’insertion d’une commande sous rôle applicatif RLS (migration 004)', async () => {
    // Reproduction de la création légitime sous hairycut_tester : INSERT de la
    // commande puis de sa sous-commande dans la même transaction bornée tenant.
    await db.withTenantContext(['est_a'], async (client) => {
      await client.query('SET LOCAL ROLE hairycut_tester');
      await client.query(
        `INSERT INTO hairycut_app.marketplace_orders
           (id, reference, customer_user_id, customer_name, fulfillment_mode, payment_method,
            payment_status, subtotal_xof, delivery_fee_xof, total_xof, platform_commission_xof, idempotency_key, created_at)
         VALUES ('ord_rls', 'CMD-RLS', 'usr_client', 'Cliente Test', 'pickup', 'cash',
                 'pending_verification', 1400, 0, 1400, 400, 'rls-test-1', NOW())`
      );
      await client.query(
        `INSERT INTO hairycut_app.marketplace_vendor_sub_orders
           (id, parent_order_id, reference, establishment_id, subtotal_xof, platform_commission_xof, vendor_net_xof, status, fulfillment_mode, updated_at)
         VALUES ('sub_rls', 'ord_rls', 'CMD-RLS-A', 'est_a', 1400, 400, 1000, 'PENDING', 'pickup', NOW())`
      );
    });

    // Et un salon hors périmètre ne voit pas la commande via l'API serveur.
    await expect(getOrderForViewer(db, 'ord_rls', 'usr_b')).resolves.toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
});
