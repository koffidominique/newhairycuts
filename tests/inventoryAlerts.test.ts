import { describe, expect, it } from 'vitest';
import {
  buildStockAlertNotification,
  crossedStockAlertLevel,
  listLowStockProducts,
  stockAlertLevel,
} from '../src/domain/inventoryAlerts';
import {
  adjustInventory,
  createMarketplaceOrder,
  executeAtomicSale,
  updateProductItem,
} from '../src/services/hairycutStore';
import type { HairyCutDatabase } from '../src/types/domain';

function makeDb(): HairyCutDatabase {
  return {
    establishments: [
      { id: 'est_1', organizationId: 'org_1', name: 'Salon Un', commune: 'Cocody', isPublished: true },
      { id: 'est_2', organizationId: 'org_1', name: 'Salon Deux', commune: 'Plateau', isPublished: true },
    ],
    products: [
      { id: 'prd_1', establishmentId: 'est_1', name: 'Huile Barbe', priceXof: 10_000, stockQty: 3, lowStockThreshold: 2 },
      { id: 'prd_2', establishmentId: 'est_2', name: 'Pommade Karité', priceXof: 5_000, stockQty: 10, lowStockThreshold: 2 },
      { id: 'prd_3', establishmentId: 'est_1', name: 'Baume Lèvres', priceXof: 2_000, stockQty: 0, lowStockThreshold: 1 },
      { id: 'prd_4', establishmentId: 'est_1', name: 'Cire Coiffante', priceXof: 3_000, stockQty: 1, lowStockThreshold: 2 },
    ],
    services: [],
    seats: [],
    staff: [],
    customers: [],
    tickets: [],
    orders: [],
    inventoryMovements: [],
    commissions: [],
    notifications: [],
    auditLogs: [],
    idempotencyKeys: [],
    marketplaceCoupons: [],
    platformSettings: { deliveryFeeXof: 1500, marketplaceCommissionRate: 10 },
  } as unknown as HairyCutDatabase;
}

const stockAlerts = (db: HairyCutDatabase) =>
  db.notifications.filter((n) => n.title === 'Alerte stock faible' || n.title === 'Rupture de stock');

describe('Domaine alertes stock', () => {
  it('niveaux : rupture, bas, normal', () => {
    expect(stockAlertLevel(0, 2)).toBe('out');
    expect(stockAlertLevel(2, 2)).toBe('low');
    expect(stockAlertLevel(1, 2)).toBe('low');
    expect(stockAlertLevel(3, 2)).toBe('ok');
    expect(stockAlertLevel(1, 0)).toBe('ok');
    expect(stockAlertLevel(0, 0)).toBe('out');
  });

  it('franchissement uniquement à la baisse', () => {
    expect(crossedStockAlertLevel(3, 2, 2)).toBe('low');
    expect(crossedStockAlertLevel(3, 0, 2)).toBe('out');
    expect(crossedStockAlertLevel(2, 1, 2)).toBeNull();
    expect(crossedStockAlertLevel(2, 0, 2)).toBeNull();
    expect(crossedStockAlertLevel(5, 3, 2)).toBeNull();
    expect(crossedStockAlertLevel(1, 6, 2)).toBeNull();
    expect(crossedStockAlertLevel(1, 0, 0)).toBe('out');
    expect(crossedStockAlertLevel(2, 0, 0)).toBe('out');
  });

  it('notification construite seulement au franchissement', () => {
    const product = { name: 'Huile Barbe', establishmentId: 'est_1', lowStockThreshold: 2 };
    const low = buildStockAlertNotification({ product, prevQty: 3, newQty: 2, id: 'ntf_1', nowIso: '2026-06-15T12:00:00.000Z' });
    expect(low).toMatchObject({
      title: 'Alerte stock faible',
      message: 'Huile Barbe : 2 restant(s) (seuil : 2).',
      target: 'salon',
      establishmentId: 'est_1',
      status: 'unread',
    });
    const out = buildStockAlertNotification({ product, prevQty: 3, newQty: 0, id: 'ntf_2', nowIso: '2026-06-15T12:00:00.000Z' });
    expect(out?.title).toBe('Rupture de stock');
    expect(out?.message).toContain('rupture de stock');
    expect(buildStockAlertNotification({ product, prevQty: 2, newQty: 1, id: 'ntf_3', nowIso: '2026-06-15T12:00:00.000Z' })).toBeNull();
  });

  it('liste salon : ruptures d’abord, propre établissement uniquement', () => {
    const db = makeDb();
    const list = listLowStockProducts(db.products, 'est_1');
    expect(list.map((entry) => entry.product.id)).toEqual(['prd_3', 'prd_4']);
    expect(list[0].level).toBe('out');
    expect(list[1].level).toBe('low');
    expect(listLowStockProducts(db.products, 'est_2')).toEqual([]);
  });
});

describe('Alertes stock via la boutique (store)', () => {
  function buy(db: HairyCutDatabase, qty: number, key: string) {
    return createMarketplaceOrder(db, {
      customerUserId: 'usr_1',
      customerName: 'Jean Test',
      customerPhone: '+225 07 79 44 12 05',
      deliveryAddress: 'Cocody',
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      cartItems: [{ productId: 'prd_1', qty }],
      idempotencyKey: key,
    });
  }

  it('franchissement à l’achat : une alerte, pas de répétition sous le seuil', () => {
    const first = buy(makeDb(), 1, 'idem_stock_1');
    expect(first.db.products.find((p) => p.id === 'prd_1')?.stockQty).toBe(2);
    expect(stockAlerts(first.db)).toHaveLength(1);
    expect(stockAlerts(first.db)[0]).toMatchObject({ title: 'Alerte stock faible', target: 'salon', establishmentId: 'est_1' });

    const second = buy(first.db, 1, 'idem_stock_2');
    expect(second.db.products.find((p) => p.id === 'prd_1')?.stockQty).toBe(1);
    expect(stockAlerts(second.db)).toHaveLength(1);
  });

  it('achat jusqu’à rupture : titre Rupture de stock', () => {
    const { db } = buy(makeDb(), 3, 'idem_stock_3');
    expect(db.products.find((p) => p.id === 'prd_1')?.stockQty).toBe(0);
    expect(stockAlerts(db)).toHaveLength(1);
    expect(stockAlerts(db)[0].title).toBe('Rupture de stock');
  });

  it('vente restant au-dessus du seuil : aucune alerte', () => {
    const { db } = createMarketplaceOrder(makeDb(), {
      customerUserId: 'usr_1',
      customerName: 'Jean Test',
      customerPhone: '+225 07 79 44 12 05',
      deliveryAddress: 'Cocody',
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      cartItems: [{ productId: 'prd_2', qty: 1 }],
      idempotencyKey: 'idem_stock_4',
    });
    expect(stockAlerts(db)).toHaveLength(0);
  });
});

describe('Alertes stock via POS et mouvements manuels (store)', () => {
  it('vente caisse : franchissement alerté une seule fois', () => {
    const sale = (db: HairyCutDatabase, key: string) =>
      executeAtomicSale(db, {
        establishmentId: 'est_1',
        customerName: 'Cliente',
        items: [{ kind: 'product', refId: 'prd_1', qty: 1 }],
        discountXof: 0,
        payments: [{ method: 'cash', amountXof: 10_000 }],
        operatorName: 'Gérante',
        operatorRole: 'owner',
        idempotencyKey: key,
      });
    const first = sale(makeDb(), 'idem_pos_1');
    expect(stockAlerts(first.db)).toHaveLength(1);
    const second = sale(first.db, 'idem_pos_2');
    expect(stockAlerts(second.db)).toHaveLength(1);
  });

  it('mouvement manuel : sortie franchissant alerte, entrée non, nouveau franchissement après réassort alerte', () => {
    const move = (db: HairyCutDatabase, type: 'in' | 'out', qty: number) =>
      adjustInventory(db, {
        establishmentId: 'est_1',
        productId: 'prd_1',
        type,
        qty,
        reason: 'Test',
        operatorName: 'Gérante',
      });
    let db = move(makeDb(), 'out', 1); // 3 → 2 : franchissement
    expect(stockAlerts(db)).toHaveLength(1);
    db = move(db, 'out', 1); // 2 → 1 : déjà sous le seuil
    expect(stockAlerts(db)).toHaveLength(1);
    db = move(db, 'in', 5); // 1 → 6 : réassort, aucune alerte
    expect(stockAlerts(db)).toHaveLength(1);
    db = move(db, 'out', 4); // 6 → 2 : nouveau franchissement
    expect(stockAlerts(db)).toHaveLength(2);
  });

  it('édition directe du stock : franchissement et rupture alertés', () => {
    let db = updateProductItem(makeDb(), 'prd_1', 'est_1', { stockQty: 2 }, 'Gérante');
    expect(stockAlerts(db)).toHaveLength(1);
    db = updateProductItem(db, 'prd_1', 'est_1', { stockQty: 9 }, 'Gérante');
    expect(stockAlerts(db)).toHaveLength(1);
    db = updateProductItem(db, 'prd_1', 'est_1', { stockQty: 0 }, 'Gérante');
    expect(stockAlerts(db)).toHaveLength(2);
    expect(stockAlerts(db)[0].title).toBe('Rupture de stock');
  });
});
