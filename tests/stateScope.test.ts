import { describe, expect, it } from 'vitest';
import type { HairyCutDatabase } from '../src/types/domain';
import { computeLegacyScope, filterStateForUser, mergeScopedState } from '../server/stateScope';
import type { TenantMembership } from '../src/domain/permissions';

function fixture(): HairyCutDatabase {
  return {
    users: [
      { id: 'usr_owner_a', fullName: 'Owner A', email: 'a@salon.ci', phone: '', globalRole: 'customer', status: 'active', createdAt: '2026-01-01T00:00:00Z', organizationIds: ['org_a'], establishmentIds: ['est_a'] },
      { id: 'usr_owner_b', fullName: 'Owner B', email: 'b@salon.ci', phone: '', globalRole: 'customer', status: 'active', createdAt: '2026-01-01T00:00:00Z', organizationIds: ['org_b'], establishmentIds: ['est_b'] },
      { id: 'usr_customer', fullName: 'Cliente', email: 'c@client.ci', phone: '', globalRole: 'customer', status: 'active', createdAt: '2026-01-01T00:00:00Z', organizationIds: [], establishmentIds: [] },
    ],
    organizations: [
      { id: 'org_a', name: 'Org A', ownerUserId: 'usr_owner_a', subscriptionPlanId: 'trial', subscriptionStatus: 'trial', subscriptionRenewsAt: '2026-01-15T00:00:00Z', gracePeriodDays: 5, status: 'active', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'org_b', name: 'Org B', ownerUserId: 'usr_owner_b', subscriptionPlanId: 'trial', subscriptionStatus: 'trial', subscriptionRenewsAt: '2026-01-15T00:00:00Z', gracePeriodDays: 5, status: 'active', createdAt: '2026-01-01T00:00:00Z' },
    ],
    establishments: [
      { id: 'est_a', organizationId: 'org_a', name: 'Salon A', slug: 'salon-a', description: '', phone: '', email: '', address: '', commune: 'Cocody', city: 'Abidjan', country: "Côte d'Ivoire", rating: 0, reviewCount: 0, seatCount: 3, isPublished: true, status: 'active', openingHours: [], onboarding: { infoCompleted: true, servicesCompleted: true, teamCompleted: true, hoursCompleted: true, cashCompleted: true, published: true }, defaultCommissionRate: 30, productCommissionRate: 10, createdAt: '2026-01-01T00:00:00Z' },
      { id: 'est_b', organizationId: 'org_b', name: 'Salon B', slug: 'salon-b', description: '', phone: '', email: '', address: '', commune: 'Marcory', city: 'Abidjan', country: "Côte d'Ivoire", rating: 0, reviewCount: 0, seatCount: 2, isPublished: false, status: 'active', openingHours: [], onboarding: { infoCompleted: false, servicesCompleted: false, teamCompleted: false, hoursCompleted: false, cashCompleted: false, published: false }, defaultCommissionRate: 30, productCommissionRate: 10, createdAt: '2026-01-01T00:00:00Z' },
    ],
    staff: [
      { id: 'stf_a', establishmentId: 'est_a', fullName: 'Coiffeuse A', role: 'stylist', specialty: '', phone: '', pinHash: 'hash-a', failedPinAttempts: 0, pinLocked: false, serviceCommissionRate: 0, productCommissionRate: 0, active: true, createdAt: '2026-01-01T00:00:00Z' },
      { id: 'stf_b', establishmentId: 'est_b', fullName: 'Coiffeur B', role: 'stylist', specialty: '', phone: '', pinHash: 'hash-b', failedPinAttempts: 0, pinLocked: false, serviceCommissionRate: 0, productCommissionRate: 0, active: true, createdAt: '2026-01-01T00:00:00Z' },
    ],
    services: [
      { id: 'srv_a', establishmentId: 'est_a', category: 'Coupe', name: 'Coupe A', description: '', priceXof: 5000, durationMin: 30, active: true },
      { id: 'srv_b', establishmentId: 'est_b', category: 'Coupe', name: 'Coupe B secrète', description: '', priceXof: 7000, durationMin: 30, active: true },
    ],
    products: [
      { id: 'prd_a', establishmentId: 'est_a', name: 'Huile A', slug: 'huile-a', description: '', category: 'Huiles', priceXof: 5000, stockQty: 4, lowStockThreshold: 1, publishedToMarketplace: true, moderationStatus: 'approved', rating: 0, reviewCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
      { id: 'prd_b', establishmentId: 'est_b', name: 'Huile B', slug: 'huile-b', description: '', category: 'Huiles', priceXof: 6000, stockQty: 4, lowStockThreshold: 1, publishedToMarketplace: true, moderationStatus: 'approved', rating: 0, reviewCount: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
    ],
    inventoryMovements: [],
    customers: [
      { id: 'cus_a', establishmentId: 'est_a', fullName: 'Cliente A', phone: '0700', email: '', loyaltyPoints: 0, totalVisits: 1, totalSpentXof: 5000, notes: '', createdAt: '2026-01-01T00:00:00Z' },
      { id: 'cus_b', establishmentId: 'est_b', fullName: 'Cliente B secrète', phone: '0701', email: '', loyaltyPoints: 0, totalVisits: 1, totalSpentXof: 7000, notes: '', createdAt: '2026-01-01T00:00:00Z' },
    ],
    seats: [],
    tickets: [],
    bookings: [],
    expenses: [],
    commissions: [],
    cashClosings: [],
    orders: [
      {
        id: 'ord_1', reference: 'HC-1', customerUserId: 'usr_customer', customerName: 'Cliente', customerPhone: '0700', deliveryAddress: '', fulfillmentMode: 'pickup', paymentMethod: 'cash', paymentStatus: 'confirmed', subtotalXof: 15400, deliveryFeeXof: 0, totalXof: 15400, platformCommissionXof: 4400, idempotencyKey: 'secret-key',
        subOrders: [
          { id: 'sub_a', parentOrderId: 'ord_1', reference: 'HC-1-A', establishmentId: 'est_a', establishmentName: 'Salon A', items: [], subtotalXof: 7000, platformCommissionXof: 2000, vendorNetXof: 5000, status: 'confirmed', fulfillmentMode: 'pickup', updatedAt: '2026-01-01T00:00:00Z' },
          { id: 'sub_b', parentOrderId: 'ord_1', reference: 'HC-1-B', establishmentId: 'est_b', establishmentName: 'Salon B', items: [], subtotalXof: 8400, platformCommissionXof: 2400, vendorNetXof: 6000, status: 'confirmed', fulfillmentMode: 'pickup', updatedAt: '2026-01-01T00:00:00Z' },
        ],
        createdAt: '2026-01-01T00:00:00Z',
      },
    ],
    plans: [
      { id: 'trial', name: 'Essai', description: '', monthlyPriceXof: 0, trialDays: 14, maxEstablishments: 1, maxStaff: 5, maxManagerAccounts: 1, marketplaceEnabled: false, advancedReportsEnabled: false, visible: true, sortOrder: 0 },
    ],
    paymentRequests: [],
    supportTickets: [],
    auditLogs: [],
    notifications: [],
    platformSettings: { platformName: 'HairyCut', supportPhone: '', supportEmail: '', defaultCurrency: 'XOF', timezone: 'Africa/Abidjan', marketplaceCommissionRate: 40, deliveryFeeXof: 1000, maintenanceMode: false },
    idempotencyKeys: ['secret-key'],
    cashSessionOpenByEst: { est_a: null, est_b: null },
  };
}

const membershipsA: TenantMembership[] = [
  { establishmentId: 'est_a', organizationId: 'org_a', role: 'owner', active: true },
];

describe('Périmètre tenant du snapshot hérité (RoaDV2 §4.1)', () => {
  it('ne livre au salon A que ses données et masque les hash PIN', () => {
    const payload = fixture();
    const scope = computeLegacyScope(payload, 'usr_owner_a', membershipsA);
    const filtered = filterStateForUser(payload, scope);
    expect(filtered.establishments.map((e) => e.id)).toEqual(['est_a']);
    expect(filtered.services.map((s) => s.id)).toEqual(['srv_a']);
    expect(filtered.customers.map((c) => c.id)).toEqual(['cus_a']);
    expect(filtered.staff).toHaveLength(1);
    expect(filtered.staff[0].pinHash).toBe('');
    expect(filtered.users.map((u) => u.id)).toEqual(['usr_owner_a']);
    expect(filtered.idempotencyKeys).toEqual([]);
    expect(filtered.orders).toHaveLength(1);
    expect(filtered.orders[0].subOrders.map((s) => s.id)).toEqual(['sub_a']);
    expect(filtered.orders[0].subtotalXof).toBe(7000);
    expect(filtered.orders[0].idempotencyKey).toBeUndefined();
    expect(Object.keys(filtered.cashSessionOpenByEst)).toEqual(['est_a']);
  });

  it('ne livre au client que le catalogue publié et ses propres commandes', () => {
    const payload = fixture();
    const scope = computeLegacyScope(payload, 'usr_customer', []);
    const filtered = filterStateForUser(payload, scope);
    expect(filtered.establishments.map((e) => e.id)).toEqual(['est_a']);
    expect(filtered.products.map((p) => p.id)).toEqual(['prd_a']);
    expect(filtered.customers).toEqual([]);
    expect(filtered.bookings).toEqual([]);
    expect(filtered.orders.map((o) => o.id)).toEqual(['ord_1']);
    expect(filtered.staff[0].pinHash).toBe('');
  });

  it('fusionne le salon A sans jamais écraser le salon B ni les plans', () => {
    const payload = fixture();
    const scope = computeLegacyScope(payload, 'usr_owner_a', membershipsA);
    const incoming = fixture();
    incoming.services = incoming.services.map((s) =>
      s.id === 'srv_a' ? { ...s, priceXof: 5500 } : { ...s, priceXof: 1 }
    );
    incoming.establishments[1].name = 'Salon B pirate';
    incoming.plans[0].monthlyPriceXof = 999999;
    const merged = mergeScopedState(payload, incoming, scope);
    expect(merged.services.find((s) => s.id === 'srv_a')?.priceXof).toBe(5500);
    expect(merged.services.find((s) => s.id === 'srv_b')?.priceXof).toBe(7000);
    expect(merged.establishments.find((e) => e.id === 'est_b')?.name).toBe('Salon B');
    expect(merged.plans[0].monthlyPriceXof).toBe(0);
    expect(merged.orders[0].subOrders.map((s) => s.id)).toEqual(['sub_a']);
  });

  it('préserve les hash PIN serveur quand le client reçu est masqué, et conserve ceux des nouveaux membres', () => {
    const payload = fixture();
    const scope = computeLegacyScope(payload, 'usr_owner_a', membershipsA);
    const incoming = filterStateForUser(payload, scope); // pinHash masques a ''
    incoming.staff.push({
      id: 'stf_new', establishmentId: 'est_a', fullName: 'Nouveau Membre', role: 'stylist', specialty: '',
      phone: '', pinHash: 'hash-nouveau', failedPinAttempts: 0, pinLocked: false,
      serviceCommissionRate: 0, productCommissionRate: 0, active: true, createdAt: '2026-01-01T00:00:00Z',
    });
    const merged = mergeScopedState(payload, incoming, scope);
    expect(merged.staff.find((s) => s.id === 'stf_a')?.pinHash).toBe('hash-a');
    expect(merged.staff.find((s) => s.id === 'stf_new')?.pinHash).toBe('hash-nouveau');
    expect(merged.staff.find((s) => s.id === 'stf_b')?.pinHash).toBe('hash-b');
  });
});
