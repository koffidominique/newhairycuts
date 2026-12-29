import { describe, expect, it } from 'vitest';
import { createSeedDatabase } from '../src/data/seedData';
import {
  approveSalonPublication,
  assertEstablishmentAccess,
  closeCashSession,
  computeMarketplacePrice,
  createAdditionalEstablishment,
  createBookingWithConflictCheck,
  createMarketplaceOrder,
  createStaffMember,
  deleteProductItem,
  executeAtomicSale,
  getEffectiveCms,
  getEffectiveCustomerPreferences,
  refundTicket,
  reviewSubscriptionPayment,
  sanitizeProductImageUrl,
  submitManualSubscriptionRequest,
  toggleFavoriteProduct,
  toggleFavoriteSalon,
  updateCmsContent,
  updateCustomerPreferences,
  updateEstablishmentProfile,
  updateProductItem,
  updateVendorSubOrderStatus,
  verifyOperatorPin,
  webmasterUpdateOrderStatus,
} from '../src/services/hairycutStore';
import { todayIsoDate } from '../src/utils/format';

describe('HairyCut — Suite QA, Métier & Sécurité Multi-Tenant (Phase 11)', () => {
  it('calcule les ventes en XOF entiers et borne la remise au sous-total', () => {
    const db = createSeedDatabase();
    const srv = db.services.find((s) => s.id === 'srv_1')!;
    const prd = db.products.find((p) => p.id === 'prd_1')!;
    const expectedUnitPrd = Math.round(prd.promoPriceXof ?? prd.priceXof);
    const expectedSubtotal = Math.round(srv.priceXof) + expectedUnitPrd * 2;

    const { ticket } = executeAtomicSale(db, {
      establishmentId: 'est_cocody',
      customerName: 'Client Test',
      stylistId: 'stf_2',
      items: [
        { kind: 'service', refId: 'srv_1', qty: 1 },
        { kind: 'product', refId: 'prd_1', qty: 2 },
      ],
      discountXof: 9_999_999,
      payments: [{ method: 'cash', amountXof: 0 }],
      operatorName: 'Propriétaire',
      operatorRole: 'owner',
      idempotencyKey: 'idem_clamp_1',
    });

    expect(Number.isInteger(ticket.subtotalXof)).toBe(true);
    expect(Number.isInteger(ticket.totalXof)).toBe(true);
    expect(ticket.subtotalXof).toBe(expectedSubtotal);
    expect(ticket.discountXof).toBe(expectedSubtotal);
    expect(ticket.totalXof).toBe(0);
    expect(ticket.status).toBe('paid');
  });

  it('déduit le stock atomiquement, journalise le mouvement et refuse les ventes sans stock', () => {
    const db = createSeedDatabase();
    const prd = db.products.find((p) => p.id === 'prd_1')!;
    const initialStock = prd.stockQty;
    const expectedPrice = Math.round(prd.promoPriceXof ?? prd.priceXof);

    const { db: nextDb } = executeAtomicSale(db, {
      establishmentId: 'est_cocody',
      customerName: 'Client Stock',
      items: [{ kind: 'product', refId: 'prd_1', qty: 3 }],
      discountXof: 0,
      payments: [{ method: 'wave', amountXof: expectedPrice * 3 }],
      operatorName: 'Caissier',
      operatorRole: 'cashier',
      idempotencyKey: 'idem_stock_ok',
    });

    const updatedPrd = nextDb.products.find((p) => p.id === 'prd_1')!;
    expect(updatedPrd.stockQty).toBe(initialStock - 3);
    expect(nextDb.inventoryMovements[0].type).toBe('sale');
    expect(nextDb.inventoryMovements[0].deltaQty).toBe(-3);
    expect(nextDb.inventoryMovements[0].resultingQty).toBe(initialStock - 3);

    expect(() =>
      executeAtomicSale(nextDb, {
        establishmentId: 'est_cocody',
        customerName: 'Client Rupture',
        items: [{ kind: 'product', refId: 'prd_1', qty: updatedPrd.stockQty + 1 }],
        discountXof: 0,
        payments: [{ method: 'cash', amountXof: 5_000_000 }],
        operatorName: 'Caissier',
        operatorRole: 'cashier',
        idempotencyKey: 'idem_stock_fail',
      })
    ).toThrow(/Stock insuffisant/i);
  });

  it("empêche les doubles ventes et doubles commandes marketplace grâce à l'idempotence", () => {
    const db = createSeedDatabase();
    const prd = db.products.find((p) => p.id === 'prd_1')!;
    const unitPrice = Math.round(prd.promoPriceXof ?? prd.priceXof);

    const firstSale = executeAtomicSale(db, {
      establishmentId: 'est_cocody',
      customerName: 'Client Double',
      items: [{ kind: 'product', refId: 'prd_1', qty: 1 }],
      discountXof: 0,
      payments: [{ method: 'wave', amountXof: unitPrice }],
      operatorName: 'Owner',
      operatorRole: 'owner',
      idempotencyKey: 'idem_unique_sale',
    });
    const secondSale = executeAtomicSale(firstSale.db, {
      establishmentId: 'est_cocody',
      customerName: 'Client Double',
      items: [{ kind: 'product', refId: 'prd_1', qty: 1 }],
      discountXof: 0,
      payments: [{ method: 'wave', amountXof: unitPrice }],
      operatorName: 'Owner',
      operatorRole: 'owner',
      idempotencyKey: 'idem_unique_sale',
    });

    expect(secondSale.ticket.id).toBe(firstSale.ticket.id);
    expect(secondSale.db.tickets.length).toBe(firstSale.db.tickets.length);
    expect(secondSale.db.products.find((p) => p.id === 'prd_1')!.stockQty).toBe(prd.stockQty - 1);

    const firstOrder = createMarketplaceOrder(secondSale.db, {
      customerUserId: 'usr_cust_1',
      customerName: 'Kouamé',
      customerPhone: '+225 07 00 00 00',
      deliveryAddress: 'Cocody Angré',
      fulfillmentMode: 'seller_delivery',
      paymentMethod: 'orange_money',
      cartItems: [{ productId: 'prd_2', qty: 1 }],
      idempotencyKey: 'idem_unique_order',
    });
    const secondOrder = createMarketplaceOrder(firstOrder.db, {
      customerUserId: 'usr_cust_1',
      customerName: 'Kouamé',
      customerPhone: '+225 07 00 00 00',
      deliveryAddress: 'Cocody Angré',
      fulfillmentMode: 'seller_delivery',
      paymentMethod: 'orange_money',
      cartItems: [{ productId: 'prd_2', qty: 1 }],
      idempotencyKey: 'idem_unique_order',
    });

    expect(secondOrder.order.id).toBe(firstOrder.order.id);
    expect(secondOrder.db.orders.length).toBe(firstOrder.db.orders.length);
  });

  it('fige le taux et le montant des commissions lors de la vente (historique immuable)', () => {
    const db = createSeedDatabase();
    const srv = db.services.find((s) => s.id === 'srv_1')!;
    const stylist = db.staff.find((s) => s.id === 'stf_2')!;
    const originalRate = stylist.serviceCommissionRate;

    const { db: afterSale, ticket } = executeAtomicSale(db, {
      establishmentId: 'est_cocody',
      customerName: 'Client Comm',
      stylistId: 'stf_2',
      items: [{ kind: 'service', refId: 'srv_1', qty: 1 }],
      discountXof: 0,
      payments: [{ method: 'cash', amountXof: Math.round(srv.priceXof) }],
      operatorName: 'Owner',
      operatorRole: 'owner',
      idempotencyKey: 'idem_comm_snap',
    });

    const recorded = afterSale.commissions.find((c) => c.ticketId === ticket.id)!;
    expect(recorded.ratePercent).toBe(originalRate);
    expect(recorded.commissionXof).toBe(Math.round((Math.round(srv.priceXof) * originalRate) / 100));

    // Changing the stylist's future rate does not alter the past commission record
    const modifiedDb = {
      ...afterSale,
      staff: afterSale.staff.map((s) =>
        s.id === 'stf_2' ? { ...s, serviceCommissionRate: 90 } : s
      ),
    };
    const stillRecorded = modifiedDb.commissions.find((c) => c.ticketId === ticket.id)!;
    expect(stillRecorded.ratePercent).toBe(originalRate);
    expect(stillRecorded.commissionXof).toBe(recorded.commissionXof);
  });

  it('restaure le stock, crée un mouvement return et conserve le ticket lors d’un remboursement', () => {
    const db = createSeedDatabase();
    const prd = db.products.find((p) => p.id === 'prd_1')!;
    const initialQty = prd.stockQty;
    const unitPrice = Math.round(prd.promoPriceXof ?? prd.priceXof);

    const { db: afterSale, ticket } = executeAtomicSale(db, {
      establishmentId: 'est_cocody',
      customerName: 'Client Refund',
      items: [{ kind: 'product', refId: 'prd_1', qty: 2 }],
      discountXof: 0,
      payments: [{ method: 'cash', amountXof: unitPrice * 2 }],
      operatorName: 'Owner',
      operatorRole: 'owner',
      idempotencyKey: 'idem_refund_1',
    });
    expect(afterSale.products.find((p) => p.id === 'prd_1')!.stockQty).toBe(initialQty - 2);

    const afterRefund = refundTicket(afterSale, ticket.id, 'Erreur de saisie client', 'Owner', 'owner');
    const keptTicket = afterRefund.tickets.find((t) => t.id === ticket.id);
    expect(keptTicket).toBeDefined();
    expect(keptTicket?.status).toBe('refunded');
    expect(keptTicket?.refundReason).toBe('Erreur de saisie client');
    expect(afterRefund.products.find((p) => p.id === 'prd_1')!.stockQty).toBe(initialQty);
    expect(afterRefund.inventoryMovements[0].type).toBe('return');
    expect(afterRefund.inventoryMovements[0].deltaQty).toBe(2);
  });

  it('détecte et rejette les réservations qui se chevauchent pour un même coiffeur', () => {
    const db = createSeedDatabase();
    const targetDate = '2027-01-15';

    const { db: nextDb } = createBookingWithConflictCheck(db, {
      establishmentId: 'est_cocody',
      customerName: 'Client A',
      customerPhone: '+225 07 11 11 11',
      serviceId: 'srv_1',
      stylistId: 'stf_2',
      date: targetDate,
      startTime: '14:00',
      actorName: 'Client A',
    });

    expect(() =>
      createBookingWithConflictCheck(nextDb, {
        establishmentId: 'est_cocody',
        customerName: 'Client B',
        customerPhone: '+225 07 22 22 22',
        serviceId: 'srv_1',
        stylistId: 'stf_2',
        date: targetDate,
        startTime: '14:15',
        actorName: 'Client B',
      })
    ).toThrow(/Conflit d’horaire/i);
  });

  it('découpe une commande marketplace multi-vendeurs en sous-commandes avec commission plateforme', () => {
    const db = createSeedDatabase();
    const { order } = createMarketplaceOrder(db, {
      customerUserId: 'usr_cust_1',
      customerName: 'Aya Koné',
      customerPhone: '+225 05 44 44 44',
      deliveryAddress: 'Marcory Zone 4',
      fulfillmentMode: 'seller_delivery',
      paymentMethod: 'wave',
      cartItems: [
        { productId: 'prd_1', qty: 1 }, // est_cocody
        { productId: 'prd_2', qty: 2 }, // est_marcory
        { productId: 'prd_3', qty: 1 }, // est_plateau
      ],
      idempotencyKey: 'idem_mv_split',
    });

    expect(order.subOrders.length).toBe(3);
    const vendorIds = order.subOrders.map((s) => s.establishmentId).sort();
    expect(vendorIds).toEqual(['est_cocody', 'est_marcory', 'est_plateau']);

    const sumSubtotals = order.subOrders.reduce((s, o) => s + o.subtotalXof, 0);
    const sumCommissions = order.subOrders.reduce((s, o) => s + o.platformCommissionXof, 0);
    expect(order.subtotalXof).toBe(sumSubtotals);
    expect(order.platformCommissionXof).toBe(sumCommissions);
    expect(order.deliveryFeeXof).toBe(db.platformSettings.deliveryFeeXof);
    expect(order.totalXof).toBe(sumSubtotals + order.deliveryFeeXof);
  });

  it('impose une isolation stricte multi-tenant et empêche la modification inter-vendeurs', () => {
    const db = createSeedDatabase();

    expect(() => assertEstablishmentAccess(db, 'est_cocody', 'org_noir')).not.toThrow();
    expect(() => assertEstablishmentAccess(db, 'est_marcory', 'org_noir')).toThrow(
      /isolation multi-tenant violée/i
    );

    const { db: afterOrder, order } = createMarketplaceOrder(db, {
      customerUserId: 'usr_cust_1',
      customerName: 'Client Isolation',
      customerPhone: '+225 01 01 01 01',
      deliveryAddress: 'Plateau',
      fulfillmentMode: 'pickup',
      paymentMethod: 'cash',
      cartItems: [{ productId: 'prd_2', qty: 1 }], // est_marcory
      idempotencyKey: 'idem_isolation_sub',
    });
    const marcorySub = order.subOrders[0];
    expect(marcorySub.establishmentId).toBe('est_marcory');

    expect(() =>
      updateVendorSubOrderStatus(
        afterOrder,
        order.id,
        marcorySub.id,
        'est_cocody',
        'confirmed',
        'Intrus Cocody'
      )
    ).toThrow(/Action interdite/i);
  });

  it('verrouille le code PIN opérateur après 3 tentatives infructueuses', () => {
    let db = createSeedDatabase();

    const fail1 = verifyOperatorPin(db, 'stf_2', '9999');
    expect(fail1.ok).toBe(false);
    expect(fail1.db.staff.find((s) => s.id === 'stf_2')!.pinLocked).toBe(false);
    db = fail1.db;

    const fail2 = verifyOperatorPin(db, 'stf_2', '8888');
    expect(fail2.ok).toBe(false);
    expect(fail2.db.staff.find((s) => s.id === 'stf_2')!.pinLocked).toBe(false);
    db = fail2.db;

    const fail3 = verifyOperatorPin(db, 'stf_2', '7777');
    expect(fail3.ok).toBe(false);
    expect(fail3.db.staff.find((s) => s.id === 'stf_2')!.pinLocked).toBe(true);
    db = fail3.db;

    // Even the valid PIN must now be refused while locked
    const lockedAttempt = verifyOperatorPin(db, 'stf_2', '2222');
    expect(lockedAttempt.ok).toBe(false);
    expect(lockedAttempt.message).toMatch(/bloqué/i);
  });

  it('applique les limites des plans SaaS pour le personnel et les établissements supplémentaires', () => {
    let db = createSeedDatabase();

    // Limit maxStaff on Essentiel plan (est_marcory belongs to org_zone4)
    const essentielPlan = db.plans.find((p) => p.id === 'essentiel')!;
    const currentMarcoryStaff = db.staff.filter((s) => s.establishmentId === 'est_marcory').length;
    const toAdd = essentielPlan.maxStaff - currentMarcoryStaff;
    for (let i = 0; i < toAdd; i += 1) {
      db = createStaffMember(db, {
        establishmentId: 'est_marcory',
        fullName: `Coiffeur Quota ${i + 1}`,
        role: 'stylist',
        specialty: 'Coupe',
        phone: '+225 07 00 00 00',
        pin: '1111',
        serviceCommissionRate: 30,
        productCommissionRate: 10,
      });
    }
    expect(() =>
      createStaffMember(db, {
        establishmentId: 'est_marcory',
        fullName: 'Coiffeur En Trop',
        role: 'stylist',
        specialty: 'Coupe',
        phone: '+225 07 00 00 00',
        pin: '1111',
        serviceCommissionRate: 30,
        productCommissionRate: 10,
      })
    ).toThrow(/Limite du plan/i);

    // Limit maxEstablishments on Essentiel plan (1 establishment max -> org_zone4 already has est_marcory)
    expect(() =>
      createAdditionalEstablishment(db, {
        organizationId: 'org_zone4',
        name: 'Zone 4 Annexe',
        commune: 'Treichville',
        address: 'Avenue 12',
        phone: '+225 07 33 33 33',
        seatCount: 3,
        actorName: 'Gérant',
      })
    ).toThrow(/Limite du plan/i);

    // Pro plan allows adding an extra establishment up to its quota
    const proPlan = db.plans.find((p) => p.id === 'pro')!;
    const noirCount = db.establishments.filter((e) => e.organizationId === 'org_noir').length;
    expect(noirCount).toBeLessThan(proPlan.maxEstablishments);
    const added = createAdditionalEstablishment(db, {
      organizationId: 'org_noir',
      name: 'Noir Studio Angré',
      commune: 'Cocody',
      address: 'Carrefour 8e Tranche',
      phone: '+225 07 55 55 55',
      seatCount: 5,
      actorName: 'Propriétaire',
    });
    expect(added.establishment.organizationId).toBe('org_noir');
    expect(added.db.seats.filter((s) => s.establishmentId === added.establishment.id).length).toBe(5);
  });

  it("maintient l'ancien plan tant que le paiement manuel d'abonnement n'est pas approuvé", () => {
    const db = createSeedDatabase();
    const afterReq = submitManualSubscriptionRequest(db, {
      organizationId: 'org_zone4',
      requestedPlanId: 'pro',
      provider: 'wave',
      paymentReference: 'WAVE-TEST-9910',
    });

    const orgPending = afterReq.organizations.find((o) => o.id === 'org_zone4')!;
    expect(orgPending.subscriptionPlanId).toBe('essentiel');
    const createdReq = afterReq.paymentRequests.find((r) => r.paymentReference === 'WAVE-TEST-9910')!;
    expect(createdReq.status).toBe('pending');

    const afterApprove = reviewSubscriptionPayment(afterReq, createdReq.id, 'approved');
    const orgActive = afterApprove.organizations.find((o) => o.id === 'org_zone4')!;
    expect(orgActive.subscriptionPlanId).toBe('pro');
    expect(orgActive.subscriptionStatus).toBe('active');
    expect(afterApprove.paymentRequests.find((r) => r.id === createdReq.id)!.status).toBe('approved');
  });

  it('calcule précisément le solde théorique et l’écart lors de la clôture de caisse', () => {
    let db = createSeedDatabase();
    const openingFloatXof = 25_000;
    const today = todayIsoDate();

    // Isolate a clean establishment session with controlled tickets & expenses for today
    db = {
      ...db,
      tickets: [],
      expenses: [
        {
          id: 'exp_test_cash',
          establishmentId: 'est_cocody',
          category: 'Fournitures',
          label: 'Eau & serviettes',
          amountXof: 5_000,
          paymentMethod: 'cash',
          operatorName: 'Owner',
          date: today,
          createdAt: new Date().toISOString(),
        },
      ],
      cashSessionOpenByEst: {
        ...db.cashSessionOpenByEst,
        est_cocody: {
          openedAt: new Date().toISOString(),
          openingFloatXof,
          operatorName: 'Owner',
        },
      },
    };

    const srv = db.services.find((s) => s.id === 'srv_1')!;
    const saleAmount = Math.round(srv.priceXof);
    const { db: afterSale } = executeAtomicSale(db, {
      establishmentId: 'est_cocody',
      customerName: 'Client Clôture',
      items: [{ kind: 'service', refId: 'srv_1', qty: 1 }],
      discountXof: 0,
      payments: [{ method: 'cash', amountXof: saleAmount }],
      operatorName: 'Owner',
      operatorRole: 'owner',
      idempotencyKey: 'idem_close_1',
    });

    const expectedTheoretical = openingFloatXof + saleAmount - 5_000;
    const actualCounted = expectedTheoretical - 1_000;

    const afterClose = closeCashSession(afterSale, {
      establishmentId: 'est_cocody',
      actualBalanceXof: actualCounted,
      notes: 'Clôture test QA',
      operatorName: 'Owner',
    });

    const closing = afterClose.cashClosings[0];
    expect(closing.openingFloatXof).toBe(openingFloatXof);
    expect(closing.cashInXof).toBe(saleAmount);
    expect(closing.cashExpensesXof).toBe(5_000);
    expect(closing.theoreticalBalanceXof).toBe(expectedTheoretical);
    expect(closing.actualBalanceXof).toBe(actualCounted);
    expect(closing.varianceXof).toBe(-1_000);
    expect(afterClose.cashSessionOpenByEst.est_cocody).toBeNull();
  });

  it('applique une majoration de +40% au-dessus du prix salon sur la boutique en ligne', () => {
    const db = createSeedDatabase();
    expect(db.platformSettings.marketplaceCommissionRate).toBe(40);

    const calc = computeMarketplacePrice(10_000, 40);
    expect(calc.vendorPriceXof).toBe(10_000);
    expect(calc.markupXof).toBe(4_000);
    expect(calc.publicPriceXof).toBe(14_000);

    const prd1 = db.products.find((p) => p.id === 'prd_1')!;
    const base1 = Math.round(prd1.promoPriceXof ?? prd1.priceXof);
    const { db: afterOrder, order } = createMarketplaceOrder(db, {
      customerUserId: 'usr_cust_1',
      customerName: 'Client 40',
      customerPhone: '+225 07 10 20 30',
      deliveryAddress: 'Cocody Riviera',
      fulfillmentMode: 'seller_delivery',
      paymentMethod: 'cash',
      cartItems: [{ productId: 'prd_1', qty: 2 }],
      idempotencyKey: 'idem_markup_40',
    });

    const line = order.subOrders[0].items[0];
    expect(line.vendorUnitPriceXof).toBe(base1);
    expect(line.unitPriceXof).toBe(Math.round(base1 * 1.4));
    expect(order.subOrders[0].vendorNetXof).toBe(base1 * 2);
    expect(order.platformCommissionXof).toBe((line.unitPriceXof - base1) * 2);

    const deliveredDb = webmasterUpdateOrderStatus(afterOrder, order.id, 'delivered', 'Webmaster');
    expect(deliveredDb.orders.find((o) => o.id === order.id)!.paymentStatus).toBe('confirmed');
    expect(deliveredDb.orders.find((o) => o.id === order.id)!.subOrders[0].status).toBe('delivered');
  });

  it('assainit les URL d’images produit et met à jour le profil/chaises/catégories du salon', () => {
    expect(sanitizeProductImageUrl('https://cdn.example.com/spray.jpg')).toBe('https://cdn.example.com/spray.jpg');
    expect(sanitizeProductImageUrl('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeProductImageUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeUndefined();
    expect(sanitizeProductImageUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');

    const db = createSeedDatabase();
    const updated = updateEstablishmentProfile(
      db,
      'est_cocody',
      {
        audiences: ['homme', 'dame', 'enfant'],
        serviceCategories: ['Coupes Homme', 'Tresses', 'Junior'],
        seatCount: 4,
        seatLabels: ['Chaise VIP', 'Chaise 2', 'Chaise 3', 'Chaise Enfant'],
        markOnboardingComplete: true,
      },
      'Owner'
    );
    const est = updated.establishments.find((e) => e.id === 'est_cocody')!;
    expect(est.audiences).toEqual(['homme', 'dame', 'enfant']);
    expect(est.serviceCategories).toEqual(['Coupes Homme', 'Tresses', 'Junior']);
    expect(est.seatCount).toBe(4);
    expect(est.onboarding.published).toBe(true);
    expect(updated.seats.filter((s) => s.establishmentId === 'est_cocody').map((s) => s.label)).toContain('Chaise VIP');
  });

  it('permet de modifier/supprimer un produit salon avec contrôle d’isolation et valide la publication d’un salon', () => {
    const db = createSeedDatabase();
    const updated = updateProductItem(
      db,
      'prd_1',
      'est_cocody',
      {
        name: 'Beurre de Karité Bio Édition Pro',
        priceXof: 7500,
        stockQty: 18,
        imageUrl: 'javascript:alert(1)',
      },
      'Propriétaire'
    );
    const prd1 = updated.products.find((p) => p.id === 'prd_1')!;
    expect(prd1.name).toBe('Beurre de Karité Bio Édition Pro');
    expect(prd1.priceXof).toBe(7500);
    expect(prd1.stockQty).toBe(18);
    expect(prd1.imageUrl).toBeUndefined();

    expect(() =>
      updateProductItem(updated, 'prd_1', 'est_marcory', { name: 'Intrus' }, 'Intrus')
    ).toThrow(/introuvable/i);

    const afterDelete = deleteProductItem(updated, 'prd_1', 'est_cocody', 'Propriétaire');
    expect(afterDelete.products.find((p) => p.id === 'prd_1')).toBeUndefined();

    const unpublished = approveSalonPublication(afterDelete, 'est_cocody', false, 'Webmaster');
    expect(unpublished.establishments.find((e) => e.id === 'est_cocody')!.isPublished).toBe(false);
    expect(unpublished.establishments.find((e) => e.id === 'est_cocody')!.onboarding.published).toBe(false);

    const republished = approveSalonPublication(unpublished, 'est_cocody', true, 'Webmaster');
    expect(republished.establishments.find((e) => e.id === 'est_cocody')!.isPublished).toBe(true);
    expect(republished.establishments.find((e) => e.id === 'est_cocody')!.onboarding.published).toBe(true);
  });

  it('assainit les images du CMS et persiste les favoris/préférences client', () => {
    let db = createSeedDatabase();
    const defaultCms = getEffectiveCms(db);

    db = updateCmsContent(
      db,
      {
        ...defaultCms,
        heroTitle: 'Écosystème Capillaire Moderne',
        heroImageUrl: 'javascript:alert(99)',
        articles: [
          {
            id: 'art_sec',
            tag: 'Campagne',
            title: 'Semaine du Soin',
            summary: 'Offre spéciale sur la boutique.',
            publishedAt: '2026-12-29',
            imageUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
            published: true,
          },
        ],
      },
      'Webmaster'
    );

    const cms = getEffectiveCms(db);
    expect(cms.heroTitle).toBe('Écosystème Capillaire Moderne');
    expect(cms.heroImageUrl).toBe(defaultCms.heroImageUrl);
    expect(cms.articles[0].imageUrl).toBeUndefined();

    // est_cocody & prd_1 are pre-favorited in seed defaults; toggle est_marcory & prd_2
    db = toggleFavoriteSalon(db, 'est_marcory');
    db = toggleFavoriteProduct(db, 'prd_2');
    db = updateCustomerPreferences(db, {
      fullName: 'Aminata Diallo',
      address: 'Cocody Deux Plateaux',
    });

    const prefs = getEffectiveCustomerPreferences(db);
    expect(prefs.favoriteSalonIds).toContain('est_marcory');
    expect(prefs.favoriteProductIds).toContain('prd_2');
    expect(prefs.fullName).toBe('Aminata Diallo');
    expect(prefs.address).toBe('Cocody Deux Plateaux');

    db = toggleFavoriteSalon(db, 'est_marcory');
    expect(getEffectiveCustomerPreferences(db).favoriteSalonIds).not.toContain('est_marcory');
  });

  it('complète les champs Conseil & Actu, modèle économique et ambition pour les anciens snapshots CMS', () => {
    const db = createSeedDatabase();
    const legacyCms = {
      ...getEffectiveCms(db),
      editorialTitle: undefined,
      revenuePillars: [],
      ambitionTitle: undefined,
    };
    const hydrated = getEffectiveCms({ ...db, cms: legacyCms });
    expect(hydrated.editorialTitle).toBe('Conseil & Actu');
    expect((hydrated.revenuePillars ?? []).length).toBeGreaterThanOrEqual(4);
    expect(hydrated.ambitionTitle).toBeTruthy();

    const clamped = updateCmsContent(
      { ...db, cms: hydrated },
      {
        ...hydrated,
        articles: [
          {
            ...hydrated.articles[0],
            readTimeMin: 999,
          },
        ],
      },
      'Webmaster'
    );
    expect(getEffectiveCms(clamped).articles[0].readTimeMin).toBe(60);
  });
});
