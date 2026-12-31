import { describe, expect, it } from 'vitest';
import {
  updateVendorSubOrderStatus,
  verifySubOrderAvailability,
} from '../src/services/hairycutStore';
import type { HairyCutDatabase } from '../src/types/domain';

const WEBMASTER = { actorName: 'webmaster@hairycuts.ci' };

function makeDb(): HairyCutDatabase {
  const item = (qty: number) => ({
    productId: 'prd_1',
    productName: 'Huile Barbe',
    establishmentId: 'est_1',
    establishmentName: 'Salon Un',
    unitPriceXof: 10_000,
    qty,
    lineTotalXof: 10_000 * qty,
    commissionRatePercent: 10,
    platformCommissionXof: 1_000 * qty,
  });
  const sub = (id: string, status: string, qty: number) => ({
    id,
    parentOrderId: 'ord_1',
    reference: `CMD-1-${id}`,
    establishmentId: 'est_1',
    establishmentName: 'Salon Un',
    items: [item(qty)],
    subtotalXof: 10_000 * qty,
    platformCommissionXof: 1_000 * qty,
    vendorNetXof: 9_000 * qty,
    status,
    fulfillmentMode: 'pickup',
    updatedAt: '2026-06-10T10:00:00.000Z',
  });
  return {
    establishments: [
      {
        id: 'est_1',
        organizationId: 'org_1',
        name: 'Salon Un',
        commune: 'Cocody',
        phone: '+225 07 07 07 07 07',
        email: 'salon@un.ci',
        isPublished: true,
      },
    ],
    products: [
      { id: 'prd_1', establishmentId: 'est_1', name: 'Huile Barbe', priceXof: 10_000, stockQty: 10 },
    ],
    orders: [
      {
        id: 'ord_1',
        reference: 'CMD-1',
        customerUserId: 'usr_1',
        customerName: 'Client Test',
        customerPhone: '+225 07 00 00 00 00',
        deliveryAddress: 'Cocody',
        fulfillmentMode: 'pickup',
        paymentMethod: 'cash',
        paymentStatus: 'confirmed',
        subtotalXof: 40_000,
        deliveryFeeXof: 0,
        totalXof: 40_000,
        platformCommissionXof: 4_000,
        subOrders: [
          sub('sub_pending', 'pending', 2),
          sub('sub_confirmed', 'confirmed', 1),
          sub('sub_delivered', 'delivered', 1),
        ],
        createdAt: '2026-06-10T10:00:00.000Z',
      },
    ],
    inventoryMovements: [],
    notifications: [],
    auditLogs: [],
    idempotencyKeys: [],
    platformSettings: { deliveryFeeXof: 1500, marketplaceCommissionRate: 10 },
  } as unknown as HairyCutDatabase;
}

function findSub(db: HairyCutDatabase, subId: string) {
  return db.orders[0].subOrders.find((candidate) => candidate.id === subId);
}

describe('Vérification de disponibilité webmaster', () => {
  it('disponible : tracée, salon notifié, et la confirmation vendeur ne l’écrase pas', () => {
    const { db: next, subOrder } = verifySubOrderAvailability(makeDb(), {
      orderId: 'ord_1',
      subOrderId: 'sub_pending',
      ...WEBMASTER,
      available: true,
      note: 'Stock confirmé au téléphone',
    });
    expect(subOrder.availabilityOutcome).toBe('available');
    expect(subOrder.availabilityCheckedBy).toBe(WEBMASTER.actorName);
    expect(subOrder.availabilityCheckedAt).toBeTruthy();
    expect(subOrder.status).toBe('pending');
    expect(next.notifications.some((n) => n.target === 'salon' && n.title === 'Disponibilité vérifiée')).toBe(true);
    expect(next.auditLogs.some((a) => a.action === 'AVAILABILITY_VERIFIED')).toBe(true);

    const confirmed = updateVendorSubOrderStatus(next, 'ord_1', 'sub_pending', 'est_1', 'confirmed', 'Gérante');
    expect(findSub(confirmed, 'sub_pending')?.availabilityCheckedBy).toBe(WEBMASTER.actorName);
    const preparing = updateVendorSubOrderStatus(confirmed, 'ord_1', 'sub_pending', 'est_1', 'preparing', 'Gérante');
    expect(findSub(preparing, 'sub_pending')?.status).toBe('preparing');
  });

  it('refuse une double vérification et une vérification trop tardive', () => {
    const { db: next } = verifySubOrderAvailability(makeDb(), {
      orderId: 'ord_1',
      subOrderId: 'sub_pending',
      ...WEBMASTER,
      available: true,
    });
    expect(() =>
      verifySubOrderAvailability(next, { orderId: 'ord_1', subOrderId: 'sub_pending', ...WEBMASTER, available: true })
    ).toThrow(/déjà vérifiée/);
    expect(() =>
      verifySubOrderAvailability(makeDb(), { orderId: 'ord_1', subOrderId: 'sub_delivered', ...WEBMASTER, available: true })
    ).toThrow(/ne peut plus/);
  });

  it('indisponible : annulation, restitution du stock, client notifié sans nom de salon', () => {
    const { db: next, subOrder } = verifySubOrderAvailability(makeDb(), {
      orderId: 'ord_1',
      subOrderId: 'sub_pending',
      ...WEBMASTER,
      available: false,
      note: 'Rupture chez la boutique',
    });
    expect(subOrder.status).toBe('cancelled');
    expect(subOrder.availabilityOutcome).toBe('unavailable');
    expect(next.products[0].stockQty).toBe(12);
    expect(next.inventoryMovements[0]?.type).toBe('return');
    const customerNotif = next.notifications.find((n) => n.target === 'customer');
    expect(customerNotif?.message).toContain('Annulée');
    expect(customerNotif?.message).not.toContain('Salon Un');
    expect(next.auditLogs.some((a) => a.action === 'AVAILABILITY_UNAVAILABLE')).toBe(true);
    expect(() =>
      verifySubOrderAvailability(next, { orderId: 'ord_1', subOrderId: 'sub_pending', ...WEBMASTER, available: true })
    ).toThrow(/ne peut plus/);
  });
});

describe('Garde de préparation (dropshipping)', () => {
  it('bloque la préparation tant que la disponibilité n’est pas vérifiée', () => {
    expect(() =>
      updateVendorSubOrderStatus(makeDb(), 'ord_1', 'sub_confirmed', 'est_1', 'preparing', 'Gérante')
    ).toThrow(/Disponibilité non vérifiée/);

    const { db: verified } = verifySubOrderAvailability(makeDb(), {
      orderId: 'ord_1',
      subOrderId: 'sub_confirmed',
      ...WEBMASTER,
      available: true,
    });
    const preparing = updateVendorSubOrderStatus(verified, 'ord_1', 'sub_confirmed', 'est_1', 'preparing', 'Gérante');
    expect(findSub(preparing, 'sub_confirmed')?.status).toBe('preparing');
  });

  it('la confirmation du salon vaut vérification (détenteur du stock)', () => {
    const confirmed = updateVendorSubOrderStatus(makeDb(), 'ord_1', 'sub_pending', 'est_1', 'confirmed', 'Gérante');
    const sub = findSub(confirmed, 'sub_pending');
    expect(sub?.availabilityOutcome).toBe('available');
    expect(sub?.availabilityCheckedBy).toBe('Gérante');
    const preparing = updateVendorSubOrderStatus(confirmed, 'ord_1', 'sub_pending', 'est_1', 'preparing', 'Gérante');
    expect(findSub(preparing, 'sub_pending')?.status).toBe('preparing');

    const customerNotif = confirmed.notifications.find((n) => n.target === 'customer');
    expect(customerNotif?.message).not.toContain('Salon Un');
  });
});
