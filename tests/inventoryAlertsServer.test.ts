import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  createMarketplaceOrderOnServer,
  type BookingActorInput,
} from '../server/tenantResources';
import type { HairyCutDatabase } from '../src/types/domain';

const clientActor: BookingActorInput = { userId: 'usr_client', fullName: 'Cliente Test', email: 'cliente@test.ci' };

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
      { id: 'prd_a', establishmentId: 'est_a', name: 'Huile A', slug: 'huile-a', description: '', category: 'Soins', priceXof: 1000, stockQty: 3, lowStockThreshold: 2, publishedToMarketplace: true, moderationStatus: 'approved', rating: 0, reviewCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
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
    },
    idempotencyKeys: [],
    cashSessionOpenByEst: { est_a: null },
  } as unknown as HairyCutDatabase;
}

describe('Alertes stock bas côté serveur (parité API)', () => {
  let db: Database;

  async function readPayload(): Promise<HairyCutDatabase> {
    const res = await db.query<{ payload: HairyCutDatabase }>(
      'SELECT payload FROM hairycut_app.app_state WHERE id = 1'
    );
    return res.rows[0].payload as HairyCutDatabase;
  }

  const stockAlerts = (payload: HairyCutDatabase) =>
    (payload.notifications ?? []).filter(
      (n) => n.title === 'Alerte stock faible' || n.title === 'Rupture de stock'
    );

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);
    await db.query(
      `INSERT INTO hairycut_app.users (id, full_name, email, phone, global_role, status, password_hash)
       VALUES ('usr_client', 'Cliente Test', 'cliente@test.ci', '', 'customer', 'active', 'x')`
    );
    await db.query(
      `INSERT INTO hairycut_app.organizations
         (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
       VALUES ('org_a', 'Org A', 'usr_client', 'trial', 'trial', NOW() + INTERVAL '14 days', 5, 'active')`
    );
    await db.query(
      `INSERT INTO hairycut_app.establishments
         (id, organization_id, name, slug, description, phone, email, address, commune, city, country,
          seat_count, is_published, status, default_commission_rate, product_commission_rate)
       VALUES ('est_a', 'org_a', 'Salon A', 'salon-a', '', '+225 07 00 00 00 01', '', 'Rue A, Cocody', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10)`
    );
    await db.query(
      `INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)`,
      [JSON.stringify(payloadFixture())]
    );
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('vente boutique franchissant le seuil : une alerte salon, sans répétition', async () => {
    const first = await createMarketplaceOrderOnServer(db, clientActor, {
      items: [{ productId: 'prd_a', qty: 1 }],
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      customerPhone: '0700000000',
      idempotencyKey: 'stock-cmd-1',
    });
    expect(first.ok).toBe(true);

    let payload = await readPayload();
    expect(payload.products.find((p) => p.id === 'prd_a')?.stockQty).toBe(2);
    expect(stockAlerts(payload)).toHaveLength(1);
    expect(stockAlerts(payload)[0]).toMatchObject({
      title: 'Alerte stock faible',
      target: 'salon',
      establishmentId: 'est_a',
    });

    const second = await createMarketplaceOrderOnServer(db, clientActor, {
      items: [{ productId: 'prd_a', qty: 1 }],
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      customerPhone: '0700000000',
      idempotencyKey: 'stock-cmd-2',
    });
    expect(second.ok).toBe(true);

    payload = await readPayload();
    expect(payload.products.find((p) => p.id === 'prd_a')?.stockQty).toBe(1);
    expect(stockAlerts(payload)).toHaveLength(1);
  });
});
