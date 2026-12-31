import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  createMarketplaceOrderOnServer,
  updateSubOrderStatus,
  type BookingActorInput,
  type TenantActor,
} from '../server/tenantResources';
import { getLoyaltyAccount, loyaltyCustomerKey } from '../src/domain/marketplaceLoyalty';
import type { HairyCutDatabase } from '../src/types/domain';

const ownerA: TenantActor = { id: 'usr_a', fullName: 'Owner A', email: 'a@salon.ci' };
const clientActor: BookingActorInput = { userId: 'usr_client', fullName: 'Cliente Test', email: 'cliente@test.ci' };
const PHONE = '0700000000';
const KEY = loyaltyCustomerKey({ customerPhone: PHONE });

function payloadFixture(): HairyCutDatabase {
  return {
    users: [],
    organizations: [],
    establishments: [
      {
        id: 'est_a', organizationId: 'org_a', name: 'Salon A', slug: 'est_a', description: '',
        phone: '+225 07 00 00 00 01', email: '', address: 'Rue A, Cocody', commune: 'Cocody',
        city: 'Abidjan', country: "Côte d'Ivoire", rating: 5, reviewCount: 1, seatCount: 3,
        isPublished: true, status: 'active', openingHours: [], onboarding: {
          infoCompleted: true, servicesCompleted: true, teamCompleted: true, hoursCompleted: true,
          cashCompleted: true, published: true,
        }, defaultCommissionRate: 30, productCommissionRate: 10, createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    staff: [],
    services: [],
    products: [
      { id: 'prd_a', establishmentId: 'est_a', name: 'Huile A', slug: 'huile-a', description: '', category: 'Soins', priceXof: 1000, stockQty: 10, lowStockThreshold: 1, publishedToMarketplace: true, moderationStatus: 'approved', rating: 0, reviewCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    ],
    inventoryMovements: [],
    customers: [],
    seats: [],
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
      loyalty: { enabled: true, earnUnitXof: 100, pointValueXof: 10, minRedeemPoints: 50, maxRedeemPercentOfSubtotal: 50 },
    },
    idempotencyKeys: [],
    cashSessionOpenByEst: { est_a: null },
    loyaltyAccounts: [
      {
        customerKey: KEY, customerName: 'Cliente Test', customerPhone: PHONE,
        balancePoints: 300, lifetimeEarnedPoints: 300, lifetimeRedeemedPoints: 0,
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    loyaltyTransactions: [],
  } as unknown as HairyCutDatabase;
}

describe('Fidélité boutique côté serveur (parité API)', () => {
  let db: Database;
  let orderId = '';
  let subOrderId = '';

  async function readPayload(): Promise<HairyCutDatabase> {
    const res = await db.query<{ payload: HairyCutDatabase }>(
      'SELECT payload FROM hairycut_app.app_state WHERE id = 1'
    );
    return res.rows[0].payload as HairyCutDatabase;
  }

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);
    await db.query(
      `INSERT INTO hairycut_app.users (id, full_name, email, phone, global_role, status, password_hash)
       VALUES
         ('usr_a', 'Owner A', 'a@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_client', 'Cliente Test', 'cliente@test.ci', '', 'customer', 'active', 'x')`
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
       VALUES ('est_a', 'org_a', 'Salon A', 'salon-a', '', '+225 07 00 00 00 01', '', 'Rue A, Cocody', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10)`
    );
    await db.query(
      `INSERT INTO hairycut_app.user_tenant_memberships
         (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
       VALUES ('mem_a', 'usr_a', 'est_a', 'org_a', 'owner', '{}', TRUE)`
    );
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)`,
      [JSON.stringify(payloadFixture())]
    );
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('checkout serveur avec échange de points : débit unique, rejeu idempotent', async () => {
    const created = await createMarketplaceOrderOnServer(db, clientActor, {
      items: [{ productId: 'prd_a', qty: 2 }],
      fulfillmentMode: 'seller_delivery',
      deliveryAddress: 'Cocody, rue des Jardins',
      paymentMethod: 'wave',
      customerPhone: PHONE,
      idempotencyKey: 'loy-cmd-1',
      loyaltyPointsToUse: 100,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    orderId = created.order.id;
    subOrderId = created.order.subOrders[0].id;
    // Panier 2 × 1 400 = 2 800 ; 100 pts × 10 = 1 000 (plafond 50 % = 1 400 non atteint).
    expect(created.order.loyaltyPointsUsed).toBe(100);
    expect(created.order.loyaltyDiscountXof).toBe(1_000);
    expect(created.order.subOrders[0].subtotalXof).toBe(1_800);

    const payload = await readPayload();
    expect(getLoyaltyAccount(payload, KEY)?.balancePoints).toBe(200);
    expect(payload.loyaltyTransactions?.some((t) => t.type === 'redeem' && t.points === -100)).toBe(true);

    const replay = await createMarketplaceOrderOnServer(db, clientActor, {
      items: [{ productId: 'prd_a', qty: 2 }],
      fulfillmentMode: 'seller_delivery',
      deliveryAddress: 'Cocody, rue des Jardins',
      paymentMethod: 'wave',
      customerPhone: PHONE,
      idempotencyKey: 'loy-cmd-1',
      loyaltyPointsToUse: 100,
    });
    expect(replay.ok && replay.idempotentReplay).toBe(true);
    const after = await readPayload();
    expect(getLoyaltyAccount(after, KEY)?.balancePoints).toBe(200);
  });

  it('code promo + points côté serveur : refus INVALID_LOYALTY_REDEMPTION', async () => {
    const refused = await createMarketplaceOrderOnServer(db, clientActor, {
      items: [{ productId: 'prd_a', qty: 1 }],
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      customerPhone: PHONE,
      couponCode: 'X',
      loyaltyPointsToUse: 100,
    });
    expect(refused).toMatchObject({ ok: false, code: 'INVALID_LOYALTY_REDEMPTION' });
    const payload = await readPayload();
    expect(getLoyaltyAccount(payload, KEY)?.balancePoints).toBe(200);
  });

  it('livraison côté vendeur : points crédités sur le sous-total remisé', async () => {
    for (const status of ['confirmed', 'preparing', 'ready', 'shipped', 'delivered'] as const) {
      const step = await updateSubOrderStatus(db, orderId, subOrderId, ownerA, status);
      expect(step.ok).toBe(true);
    }
    const payload = await readPayload();
    // Sous-total remisé 1 800 → 18 pts ; solde 200 + 18 = 218.
    expect(getLoyaltyAccount(payload, KEY)?.balancePoints).toBe(218);
    const sub = payload.orders.find((o) => o.id === orderId)?.subOrders.find((s) => s.id === subOrderId);
    expect(sub?.loyaltyPointsCredited).toBe(18);
    expect(sub?.loyaltyCreditedAt).toBeTruthy();
    expect(payload.loyaltyTransactions?.some((t) => t.type === 'earn' && t.points === 18)).toBe(true);
  });
});
