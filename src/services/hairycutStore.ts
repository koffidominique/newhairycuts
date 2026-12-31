import {
  createDefaultCms,
  createDefaultCustomerPreferences,
  createSeedDatabase,
} from '../data/seedData';
import type {
  BookingRecord,
  BookingStatus,
  CustomerPreferences,
  CustomerRecord,
  Establishment,
  EstablishmentRole,
  ExpenseRecord,
  HairyCutDatabase,
  EstablishmentBoost,
  Permission,
  PowerUpLedgerEntry,
  RecurringTask,
  RecurringTaskTemplate,
  TaskCompletion,
  TaskRecurrence,
  MarketplaceCoupon,
  MarketplaceOrder,
  MarketplaceReturnRequest,
  OrderStatus,
  PaymentEntry,
  PaymentMethod,
  PlatformAnnouncement,
  ProductReview,
  ProductItem,
  ProductModerationStatus,
  SalonAudience,
  SeatStatus,
  ServiceItem,
  SiteCmsContent,
  StaffMember,
  SubscriptionPlan,
  SubscriptionPlanId,
  TicketLineItem,
  TicketRecord,
  VendorSubOrder,
} from '../types/domain';
import { addMinutesToTime, formatXof, generateId, generateRef, hashPinLocal, timesOverlap, todayIsoDate } from '../utils/format';
import { PERMISSION_LABELS } from '../config/permissions';
import {
  canCustomerCancelSubOrder,
  canTransitionSubOrder,
  isSubOrderAvailabilityVerified,
  ORDER_STATUS_LABELS_FR,
} from '../domain/marketplaceOrders';
import {
  aggregateProductRating,
  findReviewablePurchase,
  hasCustomerReviewed,
  orderMatchesCustomer,
  reviewCustomerKey,
  type ReviewCustomerIdentity,
} from '../domain/productReviews';
import { canRequestSubOrderReturn, hasPendingReturn } from '../domain/marketplaceReturns';
import {
  describeCoupon,
  discountLineAmounts,
  findCoupon,
  generateCouponCode,
  normalizeCouponCode,
  quoteCoupon,
  type CouponQuote,
} from '../domain/marketplacePromotions';
import {
  computeEarnedPoints,
  getLoyaltyAccount,
  loyaltyCustomerKey,
  postLoyaltyTransaction,
  quoteLoyaltyRedemption,
  resolveLoyaltySettings,
  type LoyaltyQuote,
} from '../domain/marketplaceLoyalty';
import { buildStockAlertNotification } from '../domain/inventoryAlerts';

export function sanitizeProductImageUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/assets/') || trimmed.startsWith('/src/assets/')) {
    return trimmed;
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    // Reject oversized embedded images (> ~2.1M base64 chars ≈ 1.5MB binary)
    return trimmed.length <= 2_200_000 ? trimmed : undefined;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Computes the public boutique price with the platform's percentage markup added ON TOP
 * of the salon vendor's base price (default: +40% webmaster margin).
 */
export function computeMarketplacePrice(
  vendorBasePriceXof: number,
  markupPercent = 40
): { vendorPriceXof: number; markupXof: number; publicPriceXof: number; markupPercent: number } {
  const safeBase = Math.max(0, Math.round(vendorBasePriceXof));
  const safePercent = Math.max(0, Math.round(markupPercent));
  const publicPriceXof = Math.round((safeBase * (100 + safePercent)) / 100);
  return {
    vendorPriceXof: safeBase,
    markupXof: publicPriceXof - safeBase,
    publicPriceXof,
    markupPercent: safePercent,
  };
}

const STORAGE_KEY = 'hairycut_saas_db_v1';

export function loadDatabase(): HairyCutDatabase {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedDatabase();
      saveDatabase(seed);
      return seed;
    }
    const parsed = JSON.parse(raw) as HairyCutDatabase;
    if (!parsed || !Array.isArray(parsed.establishments) || parsed.establishments.length === 0) {
      const seed = createSeedDatabase();
      saveDatabase(seed);
      return seed;
    }
    // Backfill des collections récentes (tâches récurrentes & power-ups) pour les états antérieurs.
    parsed.recurringTasks ??= [];
    parsed.taskCompletions ??= [];
    parsed.powerUpLedger ??= [];
    parsed.establishmentBoosts ??= [];
    return parsed;
  } catch {
    return createSeedDatabase();
  }
}

export function saveDatabase(db: HairyCutDatabase): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  } catch {
    // Ignore storage quota errors in restricted frames
  }
}

export function resetDatabase(): HairyCutDatabase {
  const seed = createSeedDatabase();
  saveDatabase(seed);
  return seed;
}

/**
 * Multi-tenant authorization guard mirroring server-side getAuthorizedEstablishment().
 */
export function assertEstablishmentAccess(
  db: HairyCutDatabase,
  establishmentId: string,
  allowedOrgId?: string
): Establishment {
  const est = db.establishments.find((e) => e.id === establishmentId);
  if (!est) {
    throw new Error('Établissement introuvable.');
  }
  if (allowedOrgId && est.organizationId !== allowedOrgId) {
    throw new Error('Accès refusé : isolation multi-tenant violée.');
  }
  return est;
}

function appendAudit(
  db: HairyCutDatabase,
  entry: {
    actorName: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    details: string;
    establishmentId?: string;
  }
): HairyCutDatabase {
  return {
    ...db,
    auditLogs: [
      {
        id: generateId('aud'),
        createdAt: new Date().toISOString(),
        ...entry,
      },
      ...db.auditLogs,
    ].slice(0, 200),
  };
}

export interface CreateSaleInput {
  establishmentId: string;
  customerId?: string;
  customerName: string;
  stylistId?: string;
  seatId?: string;
  items: { kind: 'service' | 'product'; refId: string; qty: number }[];
  discountXof: number;
  payments: { method: Exclude<PaymentMethod, 'combined'>; amountXof: number; reference?: string }[];
  operatorName: string;
  operatorRole: string;
  idempotencyKey: string;
  existingTicketId?: string;
}

/**
 * Atomic sale transaction:
 * 1. Idempotency guard
 * 2. Server-side catalog pricing (integer XOF)
 * 3. Stock availability check
 * 4. Discount clamp
 * 5. Payment reconciliation
 * 6. Stock deduction + inventory movement ledger
 * 7. Immutable commission snapshot
 * 8. Loyalty points update
 * 9. Seat release + audit log
 */
export function executeAtomicSale(
  db: HairyCutDatabase,
  input: CreateSaleInput
): { db: HairyCutDatabase; ticket: TicketRecord } {
  if (db.idempotencyKeys.includes(input.idempotencyKey)) {
    const existing = db.tickets.find((t) => t.idempotencyKey === input.idempotencyKey);
    if (existing) {
      return { db, ticket: existing };
    }
    throw new Error('Opération déjà traitée (clé d’idempotence utilisée).');
  }

  const est = assertEstablishmentAccess(db, input.establishmentId);
  if (input.items.length === 0) {
    throw new Error('Ajoutez au moins une prestation ou un produit au ticket.');
  }

  const resolvedItems: TicketLineItem[] = [];
  const nextProducts = [...db.products];
  const newMovements = [...db.inventoryMovements];

  for (const raw of input.items) {
    const qty = Math.max(1, Math.round(raw.qty));
    if (raw.kind === 'service') {
      const srv = db.services.find((s) => s.id === raw.refId && s.establishmentId === est.id);
      if (!srv) throw new Error('Prestation introuvable pour cet établissement.');
      resolvedItems.push({
        id: generateId('li'),
        kind: 'service',
        refId: srv.id,
        name: srv.name,
        unitPriceXof: Math.round(srv.priceXof),
        qty,
      });
    } else {
      const idx = nextProducts.findIndex((p) => p.id === raw.refId && p.establishmentId === est.id);
      if (idx === -1) throw new Error('Produit introuvable pour cet établissement.');
      const prod = nextProducts[idx];
      if (prod.stockQty < qty) {
        throw new Error(`Stock insuffisant pour ${prod.name} (disponible : ${prod.stockQty}).`);
      }
      const price = Math.round(prod.promoPriceXof ?? prod.priceXof);
      nextProducts[idx] = {
        ...prod,
        stockQty: prod.stockQty - qty,
        updatedAt: new Date().toISOString(),
      };
      resolvedItems.push({
        id: generateId('li'),
        kind: 'product',
        refId: prod.id,
        name: prod.name,
        unitPriceXof: price,
        qty,
      });
      newMovements.unshift({
        id: generateId('mov'),
        establishmentId: est.id,
        productId: prod.id,
        productName: prod.name,
        type: 'sale',
        deltaQty: -qty,
        resultingQty: prod.stockQty - qty,
        reason: 'Vente caisse POS',
        operatorName: input.operatorName,
        createdAt: new Date().toISOString(),
      });
    }
  }

  const subtotalXof = resolvedItems.reduce((sum, i) => sum + i.unitPriceXof * i.qty, 0);
  const safeDiscount = Math.max(0, Math.min(subtotalXof, Math.round(input.discountXof)));
  const totalXof = subtotalXof - safeDiscount;

  const paymentEntries: PaymentEntry[] = input.payments
    .filter((p) => p.amountXof > 0)
    .map((p) => ({
      id: generateId('pay'),
      method: p.method,
      amountXof: Math.round(p.amountXof),
      reference: p.reference?.trim() || undefined,
      createdAt: new Date().toISOString(),
    }));
  const paidXof = paymentEntries.reduce((sum, p) => sum + p.amountXof, 0);

  if (paidXof < totalXof) {
    throw new Error(`Montant insuffisant : reste ${totalXof - paidXof} FCFA à encaisser.`);
  }

  const stylist = db.staff.find((s) => s.id === input.stylistId && s.establishmentId === est.id);
  const nowIso = new Date().toISOString();
  const ticketRef = generateRef('HC');

  const ticket: TicketRecord = {
    id: input.existingTicketId ?? generateId('tkt'),
    reference: ticketRef,
    establishmentId: est.id,
    customerId: input.customerId,
    customerName: input.customerName.trim() || 'Client de passage',
    stylistId: stylist?.id,
    stylistName: stylist?.fullName,
    seatId: input.seatId,
    items: resolvedItems,
    subtotalXof,
    discountXof: safeDiscount,
    totalXof,
    paidXof,
    payments: paymentEntries,
    status: 'paid',
    idempotencyKey: input.idempotencyKey,
    createdAt: nowIso,
    paidAt: nowIso,
  };

  // Snapshot commissions (never recalculated retroactively)
  const newCommissions = [...db.commissions];
  if (stylist) {
    const serviceTotal = resolvedItems
      .filter((i) => i.kind === 'service')
      .reduce((s, i) => s + i.unitPriceXof * i.qty, 0);
    const productTotal = resolvedItems
      .filter((i) => i.kind === 'product')
      .reduce((s, i) => s + i.unitPriceXof * i.qty, 0);

    const effectiveServiceBase =
      serviceTotal > 0 ? Math.max(0, serviceTotal - Math.min(serviceTotal, safeDiscount)) : 0;

    if (effectiveServiceBase > 0 && stylist.serviceCommissionRate > 0) {
      newCommissions.unshift({
        id: generateId('com'),
        establishmentId: est.id,
        ticketId: ticket.id,
        ticketReference: ticket.reference,
        stylistId: stylist.id,
        stylistName: stylist.fullName,
        kind: 'service',
        baseAmountXof: effectiveServiceBase,
        ratePercent: stylist.serviceCommissionRate,
        commissionXof: Math.round((effectiveServiceBase * stylist.serviceCommissionRate) / 100),
        createdAt: nowIso,
      });
    }
    if (productTotal > 0 && stylist.productCommissionRate > 0) {
      newCommissions.unshift({
        id: generateId('com'),
        establishmentId: est.id,
        ticketId: ticket.id,
        ticketReference: ticket.reference,
        stylistId: stylist.id,
        stylistName: stylist.fullName,
        kind: 'product',
        baseAmountXof: productTotal,
        ratePercent: stylist.productCommissionRate,
        commissionXof: Math.round((productTotal * stylist.productCommissionRate) / 100),
        createdAt: nowIso,
      });
    }
  }

  // Update customer loyalty
  const nextCustomers = db.customers.map((c) => {
    if (c.id === input.customerId && c.establishmentId === est.id) {
      return {
        ...c,
        totalVisits: c.totalVisits + 1,
        totalSpentXof: c.totalSpentXof + totalXof,
        loyaltyPoints: c.loyaltyPoints + Math.floor(totalXof / 500),
        lastVisitAt: nowIso,
      };
    }
    return c;
  });

  // Release linked chair
  const nextSeats = db.seats.map((seat) => {
    if (seat.id === input.seatId && seat.establishmentId === est.id) {
      return { ...seat, status: 'cleaning' as SeatStatus, activeTicketId: undefined };
    }
    return seat;
  });

  // Alertes stock bas : uniquement au franchissement du seuil à la
  // baisse (une notification par épisode, rupture distinguée).
  const nextNotifications = [...db.notifications];
  const alertedProductIds = new Set<string>();
  for (const item of resolvedItems) {
    if (item.kind === 'product' && !alertedProductIds.has(item.refId)) {
      const updatedProd = nextProducts.find((p) => p.id === item.refId);
      const prevProd = db.products.find((p) => p.id === item.refId);
      if (updatedProd && prevProd) {
        const alert = buildStockAlertNotification({
          product: updatedProd,
          prevQty: prevProd.stockQty,
          newQty: updatedProd.stockQty,
          id: generateId('ntf'),
          nowIso,
        });
        if (alert) {
          nextNotifications.unshift(alert);
          alertedProductIds.add(item.refId);
        }
      }
    }
  }

  const nextTickets = input.existingTicketId
    ? [ticket, ...db.tickets.filter((t) => t.id !== input.existingTicketId)]
    : [ticket, ...db.tickets];

  const updatedDb = appendAudit(
    {
      ...db,
      products: nextProducts,
      inventoryMovements: newMovements,
      commissions: newCommissions,
      customers: nextCustomers,
      seats: nextSeats,
      tickets: nextTickets,
      notifications: nextNotifications,
      idempotencyKeys: [...db.idempotencyKeys, input.idempotencyKey],
    },
    {
      actorName: input.operatorName,
      actorRole: input.operatorRole,
      action: 'SALE_VALIDATED',
      entityType: 'ticket',
      entityId: ticket.reference,
      details: `Ticket ${ticket.reference} payé : ${totalXof} FCFA (${paymentEntries.map((p) => p.method).join(' + ')}).`,
      establishmentId: est.id,
    }
  );

  return { db: updatedDb, ticket };
}

export function refundTicket(
  db: HairyCutDatabase,
  ticketId: string,
  reason: string,
  actorName: string,
  actorRole: string
): HairyCutDatabase {
  const target = db.tickets.find((t) => t.id === ticketId);
  if (!target) throw new Error('Ticket introuvable.');
  if (target.status !== 'paid') throw new Error('Seul un ticket payé peut être remboursé.');

  const nowIso = new Date().toISOString();
  const nextProducts = [...db.products];
  const nextMovements = [...db.inventoryMovements];

  for (const item of target.items) {
    if (item.kind === 'product') {
      const idx = nextProducts.findIndex((p) => p.id === item.refId);
      if (idx !== -1) {
        const prod = nextProducts[idx];
        nextProducts[idx] = { ...prod, stockQty: prod.stockQty + item.qty, updatedAt: nowIso };
        nextMovements.unshift({
          id: generateId('mov'),
          establishmentId: target.establishmentId,
          productId: prod.id,
          productName: prod.name,
          type: 'return',
          deltaQty: item.qty,
          resultingQty: prod.stockQty + item.qty,
          reason: `Remboursement ticket ${target.reference} : ${reason}`,
          referenceId: target.id,
          operatorName: actorName,
          createdAt: nowIso,
        });
      }
    }
  }

  return appendAudit(
    {
      ...db,
      products: nextProducts,
      inventoryMovements: nextMovements,
      tickets: db.tickets.map((t) =>
        t.id === ticketId ? { ...t, status: 'refunded', refundReason: reason.trim() || 'Correction autorisée' } : t
      ),
    },
    {
      actorName,
      actorRole,
      action: 'TICKET_REFUNDED',
      entityType: 'ticket',
      entityId: target.reference,
      details: `Remboursement ${target.totalXof} FCFA — Motif : ${reason}`,
      establishmentId: target.establishmentId,
    }
  );
}

export function createBookingWithConflictCheck(
  db: HairyCutDatabase,
  input: {
    establishmentId: string;
    customerName: string;
    customerPhone: string;
    customerId?: string;
    serviceId: string;
    stylistId: string;
    date: string;
    startTime: string;
    notes?: string;
    actorName: string;
  }
): { db: HairyCutDatabase; booking: BookingRecord } {
  const est = assertEstablishmentAccess(db, input.establishmentId);
  const service = db.services.find((s) => s.id === input.serviceId && s.establishmentId === est.id);
  if (!service) throw new Error('Prestation introuvable.');
  const stylist = db.staff.find((s) => s.id === input.stylistId && s.establishmentId === est.id);
  if (!stylist) throw new Error('Coiffeur introuvable.');

  const endTime = addMinutesToTime(input.startTime, service.durationMin);

  const conflict = db.bookings.find(
    (b) =>
      b.establishmentId === est.id &&
      b.stylistId === stylist.id &&
      b.date === input.date &&
      b.status !== 'cancelled' &&
      b.status !== 'no_show' &&
      timesOverlap(input.startTime, endTime, b.startTime, b.endTime)
  );
  if (conflict) {
    throw new Error(
      `Conflit d’horaire : ${stylist.fullName} est déjà réservé de ${conflict.startTime} à ${conflict.endTime}.`
    );
  }

  const booking: BookingRecord = {
    id: generateId('bkg'),
    reference: generateRef('RDV'),
    establishmentId: est.id,
    customerId: input.customerId,
    customerName: input.customerName.trim(),
    customerPhone: input.customerPhone.trim(),
    serviceId: service.id,
    serviceName: service.name,
    stylistId: stylist.id,
    stylistName: stylist.fullName,
    date: input.date,
    startTime: input.startTime,
    endTime,
    durationMin: service.durationMin,
    amountXof: Math.round(service.priceXof),
    depositXof: 0,
    status: 'confirmed',
    notes: input.notes?.trim() || undefined,
    createdAt: new Date().toISOString(),
  };

  const nextNotifications = [
    {
      id: generateId('ntf'),
      title: 'Nouvelle réservation',
      message: `${booking.customerName} — ${booking.serviceName} le ${booking.date} à ${booking.startTime}.`,
      channel: 'in_app' as const,
      status: 'unread' as const,
      target: 'salon' as const,
      establishmentId: est.id,
      createdAt: new Date().toISOString(),
    },
    ...db.notifications,
  ];

  const updatedDb = appendAudit(
    {
      ...db,
      bookings: [booking, ...db.bookings],
      notifications: nextNotifications,
    },
    {
      actorName: input.actorName,
      actorRole: 'booking',
      action: 'BOOKING_CREATED',
      entityType: 'booking',
      entityId: booking.reference,
      details: `${booking.customerName} avec ${stylist.fullName} (${booking.date} ${booking.startTime}-${booking.endTime}).`,
      establishmentId: est.id,
    }
  );

  return { db: updatedDb, booking };
}

export function updateBookingStatus(
  db: HairyCutDatabase,
  bookingId: string,
  status: BookingStatus,
  actorName: string
): HairyCutDatabase {
  const b = db.bookings.find((item) => item.id === bookingId);
  if (!b) throw new Error('Réservation introuvable.');
  return appendAudit(
    {
      ...db,
      bookings: db.bookings.map((item) => (item.id === bookingId ? { ...item, status } : item)),
    },
    {
      actorName,
      actorRole: 'staff',
      action: 'BOOKING_STATUS_UPDATED',
      entityType: 'booking',
      entityId: b.reference,
      details: `Statut changé : ${b.status} → ${status}.`,
      establishmentId: b.establishmentId,
    }
  );
}

/**
 * Multi-vendor marketplace checkout: splits cart into parent order + 1 sub-order per vendor salon.
 */
export function createMarketplaceOrder(
  db: HairyCutDatabase,
  input: {
    customerUserId: string;
    customerName: string;
    customerPhone: string;
    deliveryAddress: string;
    fulfillmentMode: 'pickup' | 'seller_delivery';
    paymentMethod: Exclude<PaymentMethod, 'combined'>;
    cartItems: { productId: string; qty: number }[];
    idempotencyKey: string;
    couponCode?: string;
    loyaltyPointsToUse?: number;
  }
): { db: HairyCutDatabase; order: MarketplaceOrder } {
  if (db.idempotencyKeys.includes(input.idempotencyKey)) {
    const existing = db.orders.find((o) => o.idempotencyKey === input.idempotencyKey);
    if (existing) return { db, order: existing };
  }
  if (input.cartItems.length === 0) throw new Error('Votre panier est vide.');

  const nextProducts = [...db.products];
  const nextMovements = [...db.inventoryMovements];
  const commRate = db.platformSettings.marketplaceCommissionRate;
  const orderId = generateId('ord');
  const orderRef = generateRef('CMD');
  const nowIso = new Date().toISOString();

  const byVendor = new Map<string, MarketplaceOrder['subOrders'][number]['items']>();
  const stockAlertNotifications: Array<NonNullable<ReturnType<typeof buildStockAlertNotification>>> = [];
  const createdItems: MarketplaceOrder['subOrders'][number]['items'][number][] = [];

  for (const raw of input.cartItems) {
    const idx = nextProducts.findIndex((p) => p.id === raw.productId);
    if (idx === -1) throw new Error('Un produit du panier est introuvable.');
    const prod = nextProducts[idx];
    const qty = Math.max(1, Math.round(raw.qty));
    if (prod.stockQty < qty) {
      throw new Error(`Stock insuffisant pour ${prod.name} (disponible : ${prod.stockQty}).`);
    }
    const est = db.establishments.find((e) => e.id === prod.establishmentId);
    if (!est) throw new Error('Salon vendeur introuvable.');

    const vendorUnitPriceXof = Math.round(prod.promoPriceXof ?? prod.priceXof);
    const { publicPriceXof: unitPriceXof, markupXof } = computeMarketplacePrice(vendorUnitPriceXof, commRate);
    const lineTotalXof = unitPriceXof * qty;
    const platformCommissionXof = markupXof * qty;

    nextProducts[idx] = { ...prod, stockQty: prod.stockQty - qty, updatedAt: nowIso };
    nextMovements.unshift({
      id: generateId('mov'),
      establishmentId: est.id,
      productId: prod.id,
      productName: prod.name,
      type: 'sale',
      deltaQty: -qty,
      resultingQty: prod.stockQty - qty,
      reason: `Commande marketplace ${orderRef}`,
      referenceId: orderId,
      operatorName: input.customerName,
      createdAt: nowIso,
    });
    const stockAlert = buildStockAlertNotification({
      product: prod,
      prevQty: prod.stockQty,
      newQty: prod.stockQty - qty,
      id: generateId('ntf'),
      nowIso,
    });
    if (stockAlert) stockAlertNotifications.push(stockAlert);

    const list = byVendor.get(est.id) ?? [];
    const createdItem = {
      productId: prod.id,
      productName: prod.name,
      establishmentId: est.id,
      establishmentName: est.name,
      vendorUnitPriceXof,
      unitPriceXof,
      qty,
      lineTotalXof,
      commissionRatePercent: commRate,
      platformCommissionXof,
    };
    list.push(createdItem);
    createdItems.push(createdItem);
    byVendor.set(est.id, list);
  }

  // Code promo : validation et allocation AVANT les totaux. La commission
  // de chaque ligne remisée est réduite proportionnellement (même calcul
  // que le serveur) ; le compteur d'usage n'est incrémenté qu'à la création.
  let couponQuote: CouponQuote | null = null;
  let loyaltyQuote: LoyaltyQuote | null = null;
  const requestedCouponCode = input.couponCode ? normalizeCouponCode(input.couponCode) : '';
  if (requestedCouponCode && (input.loyaltyPointsToUse ?? 0) > 0) {
    throw new Error('Le code promo et les points de fidélité ne se cumulent pas sur une même commande.');
  }
  if (requestedCouponCode) {
    const result = quoteCoupon(
      db,
      createdItems.map((entry) => ({
        productId: entry.productId,
        establishmentId: entry.establishmentId,
        qty: entry.qty,
        lineTotalXof: entry.lineTotalXof,
      })),
      requestedCouponCode,
      nowIso
    );
    if (!result.ok) throw new Error(result.reason);
    couponQuote = result.quote;
    createdItems.forEach((entry, index) => {
      const discountXof = couponQuote!.allocations[index]?.discountXof ?? 0;
      if (discountXof <= 0) return;
      const amounts = discountLineAmounts({
        lineTotalXof: entry.lineTotalXof,
        platformCommissionXof: entry.platformCommissionXof,
        discountXof,
      });
      entry.discountXof = discountXof;
      entry.lineTotalXof = amounts.discountedLineTotalXof;
      entry.platformCommissionXof = amounts.discountedCommissionXof;
    });
  }

  if (!couponQuote && (input.loyaltyPointsToUse ?? 0) > 0) {
    const identity = {
      customerUserId: input.customerUserId,
      customerPhone: input.customerPhone,
      customerName: input.customerName,
    };
    const result = quoteLoyaltyRedemption(
      db,
      identity,
      createdItems.map((entry) => ({
        productId: entry.productId,
        establishmentId: entry.establishmentId,
        qty: entry.qty,
        lineTotalXof: entry.lineTotalXof,
      })),
      input.loyaltyPointsToUse ?? 0
    );
    if (!result.ok) throw new Error(result.reason);
    loyaltyQuote = result.quote;
    createdItems.forEach((entry, index) => {
      const discountXof = loyaltyQuote!.allocations[index]?.discountXof ?? 0;
      if (discountXof <= 0) return;
      const amounts = discountLineAmounts({
        lineTotalXof: entry.lineTotalXof,
        platformCommissionXof: entry.platformCommissionXof,
        discountXof,
      });
      entry.discountXof = discountXof;
      entry.lineTotalXof = amounts.discountedLineTotalXof;
      entry.platformCommissionXof = amounts.discountedCommissionXof;
    });
  }

  const subOrders: VendorSubOrder[] = [];
  let letterCode = 65;
  for (const [estId, items] of byVendor.entries()) {
    const est = db.establishments.find((e) => e.id === estId)!;
    const subTotal = items.reduce((s, i) => s + i.lineTotalXof, 0);
    const subComm = items.reduce((s, i) => s + i.platformCommissionXof, 0);
    subOrders.push({
      id: generateId('sub'),
      parentOrderId: orderId,
      reference: `${orderRef}-${String.fromCharCode(letterCode++)}`,
      establishmentId: est.id,
      establishmentName: est.name,
      items,
      subtotalXof: subTotal,
      platformCommissionXof: subComm,
      vendorNetXof: subTotal - subComm,
      discountXof: items.reduce((s, i) => s + (i.discountXof ?? 0), 0),
      status: 'pending',
      fulfillmentMode: input.fulfillmentMode,
      updatedAt: nowIso,
    });
  }

  const subtotalXof = subOrders.reduce((s, o) => s + o.subtotalXof, 0);
  const platformCommissionXof = subOrders.reduce((s, o) => s + o.platformCommissionXof, 0);
  const deliveryFeeXof = input.fulfillmentMode === 'seller_delivery' ? db.platformSettings.deliveryFeeXof : 0;

  const order: MarketplaceOrder = {
    id: orderId,
    reference: orderRef,
    customerUserId: input.customerUserId,
    customerName: input.customerName.trim(),
    customerPhone: input.customerPhone.trim(),
    deliveryAddress:
      input.fulfillmentMode === 'pickup' ? 'Retrait en salon' : input.deliveryAddress.trim(),
    fulfillmentMode: input.fulfillmentMode,
    paymentMethod: input.paymentMethod,
    paymentStatus: input.paymentMethod === 'cash' ? 'pending_verification' : 'pending_verification',
    subtotalXof,
    deliveryFeeXof,
    totalXof: subtotalXof + deliveryFeeXof,
    platformCommissionXof,
    couponCode: couponQuote ? couponQuote.coupon.code : undefined,
    discountXof: couponQuote ? couponQuote.discountXof : loyaltyQuote?.discountXof,
    loyaltyPointsUsed: loyaltyQuote ? loyaltyQuote.pointsUsed : undefined,
    loyaltyDiscountXof: loyaltyQuote ? loyaltyQuote.discountXof : undefined,
    subOrders,
    idempotencyKey: input.idempotencyKey,
    createdAt: nowIso,
  };

  const notifications = [
    ...stockAlertNotifications,
    ...subOrders.map((so) => ({
      id: generateId('ntf'),
      title: 'Nouvelle commande vendeur',
      message: `${so.reference} (${so.subtotalXof} FCFA) reçue de ${order.customerName}.`,
      channel: 'in_app' as const,
      status: 'unread' as const,
      target: 'salon' as const,
      establishmentId: so.establishmentId,
      createdAt: nowIso,
    })),
    ...db.notifications,
  ];

  const loyaltyLedger = loyaltyQuote
    ? postLoyaltyTransaction({
        accounts: db.loyaltyAccounts ?? [],
        transactions: db.loyaltyTransactions ?? [],
        identity: {
          customerUserId: input.customerUserId,
          customerPhone: input.customerPhone,
          customerName: input.customerName,
        },
        customerKey: loyaltyCustomerKey({
          customerUserId: input.customerUserId,
          customerPhone: input.customerPhone,
          customerName: input.customerName,
        }),
        deltaPoints: -loyaltyQuote.pointsUsed,
        type: 'redeem',
        label: `Points échangés — commande ${orderRef}`,
        orderId,
        reference: orderRef,
        id: generateId('loy'),
        nowIso,
      })
    : null;

  const updatedDb = appendAudit(
    {
      ...db,
      products: nextProducts,
      inventoryMovements: nextMovements,
      orders: [order, ...db.orders],
      notifications,
      marketplaceCoupons: couponQuote
        ? (db.marketplaceCoupons ?? []).map((coupon) =>
            coupon.id === couponQuote!.coupon.id
              ? { ...coupon, usedCount: coupon.usedCount + 1 }
              : coupon
          )
        : db.marketplaceCoupons,
      loyaltyAccounts: loyaltyLedger ? loyaltyLedger.accounts : db.loyaltyAccounts,
      loyaltyTransactions: loyaltyLedger ? loyaltyLedger.transactions : db.loyaltyTransactions,
      idempotencyKeys: [...db.idempotencyKeys, input.idempotencyKey],
    },
    {
      actorName: input.customerName,
      actorRole: 'customer',
      action: 'MARKETPLACE_ORDER_CREATED',
      entityType: 'order',
      entityId: order.reference,
      details: `${subOrders.length} sous-commande(s) vendeur, total ${order.totalXof} FCFA (commission plateforme : ${platformCommissionXof} FCFA)${couponQuote ? ` — code promo ${couponQuote.coupon.code} : −${formatXof(couponQuote.discountXof)}.` : loyaltyQuote ? ` — points fidélité : −${formatXof(loyaltyQuote.discountXof)} (${loyaltyQuote.pointsUsed} pts).` : '.'}`,
    }
  );

  return { db: updatedDb, order };
}

/** Création d'un code promo (salon vendeur ou plateforme webmaster). */
export function createMarketplaceCoupon(
  db: HairyCutDatabase,
  input: {
    code?: string;
    description?: string;
    establishmentId: string | null;
    kind: 'percent' | 'fixed';
    value: number;
    minSubtotalXof?: number;
    maxDiscountXof?: number;
    expiresAt?: string;
    usageLimit?: number;
    createdByName: string;
  }
): { db: HairyCutDatabase; coupon: MarketplaceCoupon } {
  if (input.establishmentId !== null && !db.establishments.some((e) => e.id === input.establishmentId)) {
    throw new Error('Salon vendeur introuvable.');
  }
  const kind = input.kind === 'percent' ? 'percent' : 'fixed';
  const value = Math.round(input.value);
  if (kind === 'percent' && (value < 1 || value > 90)) {
    throw new Error('Le pourcentage du code promo doit être entre 1 et 90 %.');
  }
  if (kind === 'fixed' && value < 1) {
    throw new Error('Le montant du code promo doit être positif.');
  }
  const minSubtotalXof = Math.max(0, Math.round(input.minSubtotalXof ?? 0));
  const maxDiscountXof =
    input.maxDiscountXof !== undefined && input.maxDiscountXof > 0
      ? Math.round(input.maxDiscountXof)
      : undefined;
  const nowIso = new Date().toISOString();
  let code = input.code ? normalizeCouponCode(input.code) : '';
  if (!code) code = generateCouponCode();
  if (!/^[A-Z0-9][A-Z0-9-]{2,23}$/.test(code)) {
    throw new Error('Code promo invalide : 3 à 24 caractères (lettres, chiffres, tirets).');
  }
  if (findCoupon(db, code)) {
    throw new Error(`Le code « ${code} » existe déjà.`);
  }
  if (input.expiresAt && input.expiresAt <= nowIso) {
    throw new Error('La date d’expiration doit être dans le futur.');
  }
  const usageLimit =
    input.usageLimit !== undefined && input.usageLimit > 0
      ? Math.round(input.usageLimit)
      : undefined;

  const coupon: MarketplaceCoupon = {
    id: generateId('cpn'),
    code,
    description: (input.description ?? '').trim(),
    establishmentId: input.establishmentId,
    kind,
    value,
    minSubtotalXof,
    maxDiscountXof,
    expiresAt: input.expiresAt,
    usageLimit,
    usedCount: 0,
    active: true,
    createdByName: input.createdByName,
    createdAt: nowIso,
  };

  const nextDb = appendAudit(
    { ...db, marketplaceCoupons: [coupon, ...(db.marketplaceCoupons ?? [])] },
    {
      actorName: input.createdByName,
      actorRole: input.establishmentId ? 'salon' : 'webmaster',
      action: 'MARKETPLACE_COUPON_CREATED',
      entityType: 'coupon',
      entityId: coupon.code,
      establishmentId: input.establishmentId ?? undefined,
      details: `Code ${coupon.code} créé (${describeCoupon(coupon)}).`,
    }
  );
  return { db: nextDb, coupon };
}

function resolveScopedCoupon(
  db: HairyCutDatabase,
  couponId: string,
  establishmentId: string | null
): MarketplaceCoupon {
  const coupon = (db.marketplaceCoupons ?? []).find((entry) => entry.id === couponId);
  if (!coupon) throw new Error('Code promo introuvable.');
  if (coupon.establishmentId === null) {
    if (establishmentId !== null) {
      throw new Error('Les codes plateforme sont réservés au webmaster.');
    }
  } else if (coupon.establishmentId !== establishmentId) {
    throw new Error('Ce code promo ne concerne pas votre salon.');
  }
  return coupon;
}

/** Activation/désactivation d'un code promo, dans son périmètre. */
export function setMarketplaceCouponActive(
  db: HairyCutDatabase,
  input: {
    couponId: string;
    establishmentId: string | null;
    active: boolean;
    actorName: string;
  }
): { db: HairyCutDatabase; coupon: MarketplaceCoupon } {
  const coupon = resolveScopedCoupon(db, input.couponId, input.establishmentId);
  const updated: MarketplaceCoupon = { ...coupon, active: input.active };
  const nextDb = appendAudit(
    {
      ...db,
      marketplaceCoupons: (db.marketplaceCoupons ?? []).map((entry) =>
        entry.id === coupon.id ? updated : entry
      ),
    },
    {
      actorName: input.actorName,
      actorRole: input.establishmentId ? 'salon' : 'webmaster',
      action: input.active ? 'MARKETPLACE_COUPON_ACTIVATED' : 'MARKETPLACE_COUPON_DEACTIVATED',
      entityType: 'coupon',
      entityId: coupon.code,
      establishmentId: coupon.establishmentId ?? undefined,
      details: `Code ${coupon.code} ${input.active ? 'activé' : 'désactivé'}.`,
    }
  );
  return { db: nextDb, coupon: updated };
}

/** Suppression d'un code promo, dans son périmètre. */
export function deleteMarketplaceCoupon(
  db: HairyCutDatabase,
  input: { couponId: string; establishmentId: string | null; actorName: string }
): { db: HairyCutDatabase } {
  const coupon = resolveScopedCoupon(db, input.couponId, input.establishmentId);
  const nextDb = appendAudit(
    {
      ...db,
      marketplaceCoupons: (db.marketplaceCoupons ?? []).filter((entry) => entry.id !== coupon.id),
    },
    {
      actorName: input.actorName,
      actorRole: input.establishmentId ? 'salon' : 'webmaster',
      action: 'MARKETPLACE_COUPON_DELETED',
      entityType: 'coupon',
      entityId: coupon.code,
      establishmentId: coupon.establishmentId ?? undefined,
      details: `Code ${coupon.code} supprimé (${coupon.usedCount} utilisation(s) enregistrée(s)).`,
    }
  );
  return { db: nextDb };
}

/** Restitue le stock d'une sous-commande annulée (mouvements « return »). */
function restoreCancelledSubOrderStock(
  db: HairyCutDatabase,
  sub: VendorSubOrder,
  actorName: string,
  nowIso: string,
  movementReason?: string
): Pick<HairyCutDatabase, 'products' | 'inventoryMovements'> {
  const products = db.products.map((prod) => ({ ...prod }));
  const movements = [...db.inventoryMovements];
  for (const item of sub.items) {
    const idx = products.findIndex((prod) => prod.id === item.productId);
    if (idx === -1) continue;
    const resultingQty = products[idx].stockQty + item.qty;
    products[idx] = { ...products[idx], stockQty: resultingQty, updatedAt: nowIso };
    movements.unshift({
      id: generateId('mov'),
      establishmentId: sub.establishmentId,
      productId: item.productId,
      productName: item.productName,
      type: 'return',
      deltaQty: item.qty,
      resultingQty,
      reason: movementReason ?? `Annulation sous-commande ${sub.reference} (stock restitué)`,
      referenceId: sub.parentOrderId,
      operatorName: actorName,
      createdAt: nowIso,
    });
  }
  return { products, inventoryMovements: movements };
}

function customerSubOrderNotification(
  order: MarketplaceOrder,
  sub: VendorSubOrder,
  status: OrderStatus,
  nowIso: string
): HairyCutDatabase['notifications'][number] {
  return {
    id: generateId('notif'),
    title: 'Commande mise à jour',
    message: `Sous-commande ${sub.reference} : ${ORDER_STATUS_LABELS_FR[status]}.`,
    channel: 'in_app',
    status: 'unread',
    target: 'customer',
    userId: order.customerUserId,
    establishmentId: sub.establishmentId,
    createdAt: nowIso,
  };
}


/** Crédit des points boutique d'une sous-commande livrée (une seule fois). */
function creditLoyaltyForDeliveredSub(
  db: HairyCutDatabase,
  orderId: string,
  subOrderId: string,
  actorName: string,
  nowIso: string
): HairyCutDatabase {
  const order = db.orders.find((candidate) => candidate.id === orderId);
  const sub = order?.subOrders.find((candidate) => candidate.id === subOrderId);
  if (!order || !sub || sub.loyaltyCreditedAt) return db;
  const points = computeEarnedPoints(sub.subtotalXof, resolveLoyaltySettings(db));
  const creditedSub: VendorSubOrder = {
    ...sub,
    loyaltyCreditedAt: nowIso,
    loyaltyPointsCredited: points,
  };
  let accounts = db.loyaltyAccounts ?? [];
  let transactions = db.loyaltyTransactions ?? [];
  let balanceAfter = 0;
  if (points > 0) {
    const identity = {
      customerUserId: order.customerUserId,
      customerPhone: order.customerPhone,
      customerName: order.customerName,
    };
    const posted = postLoyaltyTransaction({
      accounts,
      transactions,
      identity,
      customerKey: loyaltyCustomerKey(identity),
      deltaPoints: points,
      type: 'earn',
      label: `Points boutique — ${sub.reference}`,
      orderId: order.id,
      subOrderId: sub.id,
      reference: sub.reference,
      id: generateId('loy'),
      nowIso,
    });
    accounts = posted.accounts;
    transactions = posted.transactions;
    balanceAfter = posted.account.balancePoints;
  }
  const withSub: HairyCutDatabase = {
    ...db,
    loyaltyAccounts: accounts,
    loyaltyTransactions: transactions,
    orders: db.orders.map((o) =>
      o.id !== order.id
        ? o
        : { ...o, subOrders: o.subOrders.map((candidate) => (candidate.id === sub.id ? creditedSub : candidate)) }
    ),
  };
  if (points <= 0) return withSub;
  return appendAudit(
    {
      ...withSub,
      notifications: [
        {
          id: generateId('notif'),
          title: 'Points fidélité crédités',
          message: `+${points} pts pour la commande ${order.reference} — solde boutique : ${balanceAfter} pts.`,
          channel: 'in_app' as const,
          status: 'unread' as const,
          target: 'customer' as const,
          userId: order.customerUserId,
          establishmentId: sub.establishmentId,
          createdAt: nowIso,
        },
        ...withSub.notifications,
      ],
    },
    {
      actorName,
      actorRole: 'system',
      action: 'LOYALTY_POINTS_EARNED',
      entityType: 'sub_order',
      entityId: sub.reference,
      establishmentId: sub.establishmentId,
      details: `+${points} pts crédités pour la livraison de ${sub.reference} (solde boutique : ${balanceAfter} pts).`,
    }
  );
}

/** Reprise des points gagnés et restitution des points échangés lors d'un retour accepté. */
function reverseSubOrderLoyaltyOnReturn(
  db: HairyCutDatabase,
  order: MarketplaceOrder,
  sub: VendorSubOrder,
  returnReference: string,
  actorName: string,
  nowIso: string
): HairyCutDatabase {
  const identity = {
    customerUserId: order.customerUserId,
    customerPhone: order.customerPhone,
    customerName: order.customerName,
  };
  const customerKey = loyaltyCustomerKey(identity);
  let accounts = db.loyaltyAccounts ?? [];
  let transactions = db.loyaltyTransactions ?? [];
  const details: string[] = [];
  const account = getLoyaltyAccount(db, customerKey);
  if (!account) return db;

  const clawbackPoints = Math.min(sub.loyaltyPointsCredited ?? 0, account.balancePoints);
  if (clawbackPoints > 0) {
    const posted = postLoyaltyTransaction({
      accounts,
      transactions,
      identity,
      customerKey,
      deltaPoints: -clawbackPoints,
      type: 'clawback',
      label: `Reprise de points — retour ${returnReference}`,
      orderId: order.id,
      subOrderId: sub.id,
      reference: returnReference,
      id: generateId('loy'),
      nowIso,
    });
    accounts = posted.accounts;
    transactions = posted.transactions;
    details.push(`reprise de ${clawbackPoints} pts`);
  }
  const redeemRefundPoints =
    order.loyaltyPointsUsed && order.loyaltyDiscountXof
      ? Math.round((order.loyaltyPointsUsed * (sub.discountXof ?? 0)) / order.loyaltyDiscountXof)
      : 0;
  if (redeemRefundPoints > 0) {
    const posted = postLoyaltyTransaction({
      accounts,
      transactions,
      identity,
      customerKey,
      deltaPoints: redeemRefundPoints,
      type: 'adjustment',
      label: `Points restitués — retour ${returnReference}`,
      orderId: order.id,
      subOrderId: sub.id,
      reference: returnReference,
      id: generateId('loy'),
      nowIso,
    });
    accounts = posted.accounts;
    transactions = posted.transactions;
    details.push(`restitution de ${redeemRefundPoints} pts`);
  }
  if (details.length === 0) return db;
  return appendAudit(
    { ...db, loyaltyAccounts: accounts, loyaltyTransactions: transactions },
    {
      actorName,
      actorRole: 'vendor',
      action: 'LOYALTY_POINTS_REVERSED',
      entityType: 'sub_order',
      entityId: sub.reference,
      establishmentId: sub.establishmentId,
      details: `Retour ${returnReference} : ${details.join(', ')}.`,
    }
  );
}

export function updateVendorSubOrderStatus(
  db: HairyCutDatabase,
  orderId: string,
  subOrderId: string,
  establishmentId: string,
  status: OrderStatus,
  actorName: string
): HairyCutDatabase {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) throw new Error('Commande introuvable.');
  const sub = order.subOrders.find((s) => s.id === subOrderId);
  if (!sub) throw new Error('Sous-commande introuvable.');
  if (sub.establishmentId !== establishmentId) {
    throw new Error('Action interdite : vous ne pouvez modifier que vos propres sous-commandes.');
  }
  if (!canTransitionSubOrder(sub.status, status)) {
    throw new Error(
      `Transition impossible pour ${sub.reference} : ${ORDER_STATUS_LABELS_FR[sub.status]} → ${ORDER_STATUS_LABELS_FR[status]}.`
    );
  }
  // Dropshipping : la préparation exige une disponibilité vérifiée —
  // soit par le webmaster après contact avec la boutique, soit par la
  // confirmation de commande du détenteur du stock (ci-dessous).
  if (status === 'preparing' && !isSubOrderAvailabilityVerified(sub)) {
    throw new Error(
      'Disponibilité non vérifiée : la boutique doit d’abord être contactée pour confirmer le stock avant la préparation.'
    );
  }
  const nowIso = new Date().toISOString();
  const restored = status === 'cancelled' ? restoreCancelledSubOrderStock(db, sub, actorName, nowIso) : null;
  const autoVerified: Partial<VendorSubOrder> =
    status === 'confirmed' && !isSubOrderAvailabilityVerified(sub)
      ? {
          availabilityOutcome: 'available',
          availabilityCheckedAt: nowIso,
          availabilityCheckedBy: actorName,
          availabilityNote: 'Confirmée par le salon vendeur.',
        }
      : {};
  const updatedDb = appendAudit(
    {
      ...db,
      ...(restored ?? {}),
      notifications: [customerSubOrderNotification(order, sub, status, nowIso), ...db.notifications],
      orders: db.orders.map((o) =>
        o.id !== orderId
          ? o
          : {
              ...o,
              subOrders: o.subOrders.map((s) =>
                s.id === subOrderId ? { ...s, ...autoVerified, status, updatedAt: nowIso } : s
              ),
            }
      ),
    },
    {
      actorName,
      actorRole: 'vendor',
      action: 'SUBORDER_STATUS_UPDATED',
      entityType: 'sub_order',
      entityId: sub.reference,
      details: `Statut sous-commande : ${sub.status} → ${status}.`,
      establishmentId,
    }
  );
  return status === 'delivered'
    ? creditLoyaltyForDeliveredSub(updatedDb, orderId, sub.id, actorName, nowIso)
    : updatedDb;
}


/**
 * Vérification de disponibilité par le webmaster (dropshipping) : après
 * contact avec la boutique, il enregistre le résultat. Disponible →
 * la sous-commande peut être préparée (salon notifié). Indisponible →
 * sous-commande annulée, stock restitué, client notifié.
 */
export function verifySubOrderAvailability(
  db: HairyCutDatabase,
  input: {
    orderId: string;
    subOrderId: string;
    actorName: string;
    available: boolean;
    note?: string;
  }
): { db: HairyCutDatabase; subOrder: VendorSubOrder } {
  const order = db.orders.find((o) => o.id === input.orderId);
  if (!order) throw new Error('Commande introuvable.');
  const sub = order.subOrders.find((candidate) => candidate.id === input.subOrderId);
  if (!sub) throw new Error('Sous-commande introuvable.');
  if (sub.status !== 'pending' && sub.status !== 'confirmed') {
    throw new Error('La disponibilité ne peut plus être vérifiée sur cette sous-commande.');
  }
  if (isSubOrderAvailabilityVerified(sub)) {
    throw new Error('Disponibilité déjà vérifiée pour cette sous-commande.');
  }
  const nowIso = new Date().toISOString();
  const note = (input.note ?? '').trim();

  if (input.available) {
    const verified: VendorSubOrder = {
      ...sub,
      availabilityOutcome: 'available',
      availabilityCheckedAt: nowIso,
      availabilityCheckedBy: input.actorName,
      availabilityNote: note || 'Disponibilité confirmée par la boutique.',
      updatedAt: nowIso,
    };
    const nextDb = appendAudit(
      {
        ...db,
        orders: db.orders.map((o) =>
          o.id !== order.id
            ? o
            : { ...o, subOrders: o.subOrders.map((s) => (s.id === sub.id ? verified : s)) }
        ),
        notifications: [
          {
            id: generateId('ntf'),
            title: 'Disponibilité vérifiée',
            message: `${sub.reference} : la plateforme a vérifié la disponibilité auprès de votre boutique, vous pouvez préparer la commande.`,
            channel: 'in_app' as const,
            status: 'unread' as const,
            target: 'salon' as const,
            establishmentId: sub.establishmentId,
            createdAt: nowIso,
          },
          ...db.notifications,
        ],
      },
      {
        actorName: input.actorName,
        actorRole: 'super_admin',
        action: 'AVAILABILITY_VERIFIED',
        entityType: 'sub_order',
        entityId: sub.reference,
        establishmentId: sub.establishmentId,
        details: `Disponibilité vérifiée avant préparation${note ? ` — ${note}` : ''}.`,
      }
    );
    return { db: nextDb, subOrder: verified };
  }

  const restored = restoreCancelledSubOrderStock(db, sub, input.actorName, nowIso);
  const cancelled: VendorSubOrder = {
    ...sub,
    status: 'cancelled',
    availabilityOutcome: 'unavailable',
    availabilityCheckedAt: nowIso,
    availabilityCheckedBy: input.actorName,
    availabilityNote: note || 'Produit indisponible chez la boutique.',
    updatedAt: nowIso,
  };
  const nextDb = appendAudit(
    {
      ...db,
      ...restored,
      notifications: [customerSubOrderNotification(order, cancelled, 'cancelled', nowIso), ...db.notifications],
      orders: db.orders.map((o) =>
        o.id !== order.id
          ? o
          : { ...o, subOrders: o.subOrders.map((s) => (s.id === sub.id ? cancelled : s)) }
      ),
    },
    {
      actorName: input.actorName,
      actorRole: 'super_admin',
      action: 'AVAILABILITY_UNAVAILABLE',
      entityType: 'sub_order',
      entityId: sub.reference,
      establishmentId: sub.establishmentId,
      details: `Produit indisponible confirmé par la boutique : sous-commande annulée, stock restitué${note ? ` — ${note}` : ''}.`,
    }
  );
  return { db: nextDb, subOrder: cancelled };
}

/**
 * Annulation d'une sous-commande par le client lui-même (statuts
 * « pending »/« confirmed » uniquement) : stock restitué au salon
 * vendeur, salon notifié, action auditée.
 */
export function cancelSubOrderByCustomer(
  db: HairyCutDatabase,
  orderId: string,
  subOrderId: string,
  customer: ReviewCustomerIdentity
): HairyCutDatabase {
  const order = db.orders.find((o) => o.id === orderId);
  const sub = order?.subOrders.find((candidate) => candidate.id === subOrderId);
  if (!order || !sub) throw new Error('Sous-commande introuvable.');
  if (!orderMatchesCustomer(order, customer)) {
    throw new Error('Cette sous-commande n’appartient pas à ce client.');
  }
  if (!canCustomerCancelSubOrder(sub.status)) {
    throw new Error(
      `Cette sous-commande ne peut plus être annulée (statut : ${ORDER_STATUS_LABELS_FR[sub.status]}).`
    );
  }
  const nowIso = new Date().toISOString();
  const actorName = customer.customerName?.trim() || order.customerName;
  const restored = restoreCancelledSubOrderStock(db, sub, actorName, nowIso);
  return appendAudit(
    {
      ...db,
      ...restored,
      notifications: [
        {
          id: generateId('notif'),
          title: 'Annulation client',
          message: `Le client a annulé la sous-commande ${sub.reference} — les articles sont restitués en stock.`,
          channel: 'in_app',
          status: 'unread',
          target: 'salon',
          establishmentId: sub.establishmentId,
          senderName: actorName,
          createdAt: nowIso,
        },
        ...db.notifications,
      ],
      orders: db.orders.map((o) =>
        o.id !== orderId
          ? o
          : {
              ...o,
              subOrders: o.subOrders.map((candidate) =>
                candidate.id === subOrderId ? { ...candidate, status: 'cancelled' as OrderStatus, updatedAt: nowIso } : candidate
              ),
            }
      ),
    },
    {
      actorName,
      actorRole: 'customer',
      action: 'SUBORDER_CANCELLED_BY_CUSTOMER',
      entityType: 'sub_order',
      entityId: sub.reference,
      details: `Annulation client de la sous-commande (${ORDER_STATUS_LABELS_FR[sub.status]} → Annulée), stock restitué.`,
      establishmentId: sub.establishmentId,
    }
  );
}

/**
 * Demande de retour d'une sous-commande livrée par le client : la
 * sous-commande passe en « return_requested » et le salon vendeur est
 * notifié. Une seule demande en cours par sous-commande.
 */
export function requestSubOrderReturn(
  db: HairyCutDatabase,
  input: {
    orderId: string;
    subOrderId: string;
    reason?: string;
    customerName?: string;
    customerPhone?: string;
    customerUserId?: string;
  }
): { db: HairyCutDatabase; returnRequest: MarketplaceReturnRequest } {
  const order = db.orders.find((o) => o.id === input.orderId);
  const sub = order?.subOrders.find((candidate) => candidate.id === input.subOrderId);
  if (!order || !sub) throw new Error('Sous-commande introuvable.');
  if (
    !orderMatchesCustomer(order, {
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerUserId: input.customerUserId,
    })
  ) {
    throw new Error('Cette sous-commande n’appartient pas à ce client.');
  }
  if (hasPendingReturn(db, sub.id)) {
    throw new Error('Une demande de retour est déjà en cours pour cette sous-commande.');
  }
  if (!canRequestSubOrderReturn(sub.status)) {
    throw new Error(
      `Seules les sous-commandes livrées peuvent faire l’objet d’un retour (statut : ${ORDER_STATUS_LABELS_FR[sub.status]}).`
    );
  }
  const nowIso = new Date().toISOString();
  const reason = (input.reason ?? '').trim().slice(0, 300) || 'Retour client';
  const actorName = input.customerName?.trim() || order.customerName;
  const returnRequest: MarketplaceReturnRequest = {
    id: generateId('ret'),
    reference: generateRef('RET'),
    orderId: order.id,
    subOrderId: sub.id,
    subOrderReference: sub.reference,
    establishmentId: sub.establishmentId,
    establishmentName: sub.establishmentName,
    customerName: actorName,
    reason,
    status: 'pending',
    restocked: false,
    createdAt: nowIso,
  };
  const nextDb = appendAudit(
    {
      ...db,
      marketplaceReturns: [returnRequest, ...(db.marketplaceReturns ?? [])],
      notifications: [
        {
          id: generateId('notif'),
          title: 'Demande de retour',
          message: `Retour ${returnRequest.reference} sur ${sub.reference} : ${reason}`,
          channel: 'in_app',
          status: 'unread',
          target: 'salon',
          establishmentId: sub.establishmentId,
          senderName: actorName,
          createdAt: nowIso,
        },
        ...db.notifications,
      ],
      orders: db.orders.map((o) =>
        o.id !== order.id
          ? o
          : {
              ...o,
              subOrders: o.subOrders.map((candidate) =>
                candidate.id === sub.id
                  ? { ...candidate, status: 'return_requested' as OrderStatus, updatedAt: nowIso }
                  : candidate
              ),
            }
      ),
    },
    {
      actorName,
      actorRole: 'customer',
      action: 'RETURN_REQUESTED',
      entityType: 'sub_order',
      entityId: sub.reference,
      details: `Demande de retour ${returnRequest.reference} : ${reason}`,
      establishmentId: sub.establishmentId,
    }
  );
  return { db: nextDb, returnRequest };
}

/**
 * Décision du salon vendeur sur une demande de retour en attente.
 * Accepté : sous-commande « refunded » et restitution du stock sauf si
 * `restock: false`. Refusé : la sous-commande revient à « delivered ».
 */
export function decideSubOrderReturn(
  db: HairyCutDatabase,
  input: {
    returnId: string;
    establishmentId: string;
    actorName: string;
    decision: 'approved' | 'rejected';
    restock?: boolean;
    note?: string;
  }
): { db: HairyCutDatabase; returnRequest: MarketplaceReturnRequest } {
  const request = (db.marketplaceReturns ?? []).find((candidate) => candidate.id === input.returnId);
  if (!request) throw new Error('Demande de retour introuvable.');
  if (request.establishmentId !== input.establishmentId) {
    throw new Error('Action interdite : ce retour ne concerne pas votre salon.');
  }
  if (request.status !== 'pending') {
    throw new Error('Cette demande de retour a déjà été traitée.');
  }
  const order = db.orders.find((o) => o.id === request.orderId);
  const sub = order?.subOrders.find((candidate) => candidate.id === request.subOrderId);
  if (!order || !sub) throw new Error('Sous-commande introuvable.');

  const nowIso = new Date().toISOString();
  const approved = input.decision === 'approved';
  const restocked = approved && input.restock !== false;
  const restored = restocked
    ? restoreCancelledSubOrderStock(
        db,
        sub,
        input.actorName,
        nowIso,
        `Retour ${request.reference} accepté par le salon (stock restitué)`
      )
    : null;
  const updatedRequest: MarketplaceReturnRequest = {
    ...request,
    status: approved ? 'approved' : 'rejected',
    restocked,
    decisionNote: (input.note ?? '').trim().slice(0, 300) || undefined,
    decidedAt: nowIso,
  };
  const nextStatus: OrderStatus = approved ? 'refunded' : 'delivered';
  const nextDb = appendAudit(
    {
      ...db,
      ...(restored ?? {}),
      marketplaceReturns: (db.marketplaceReturns ?? []).map((candidate) =>
        candidate.id === request.id ? updatedRequest : candidate
      ),
      notifications: [
        {
          id: generateId('notif'),
          title: approved ? 'Retour accepté' : 'Retour refusé',
          message: approved
            ? `Votre retour ${request.reference} est accepté : remboursement de ${formatXof(sub.subtotalXof)}${restocked ? ', articles restitués en stock' : ''}.`
            : `Votre retour ${request.reference} a été refusé.`,
          channel: 'in_app',
          status: 'unread',
          target: 'customer',
          userId: order.customerUserId,
          establishmentId: sub.establishmentId,
          senderName: input.actorName,
          createdAt: nowIso,
        },
        ...db.notifications,
      ],
      orders: db.orders.map((o) =>
        o.id !== order.id
          ? o
          : {
              ...o,
              subOrders: o.subOrders.map((candidate) =>
                candidate.id === sub.id ? { ...candidate, status: nextStatus, updatedAt: nowIso } : candidate
              ),
            }
      ),
    },
    {
      actorName: input.actorName,
      actorRole: 'vendor',
      action: approved ? 'RETURN_APPROVED' : 'RETURN_REJECTED',
      entityType: 'sub_order',
      entityId: sub.reference,
      details: approved
        ? `Retour ${request.reference} accepté${restocked ? ' avec restitution du stock' : ''} — sous-commande remboursée.`
        : `Retour ${request.reference} refusé — sous-commande restaurée « Livrée ».`,
      establishmentId: sub.establishmentId,
    }
  );
  const finalDb = approved
    ? reverseSubOrderLoyaltyOnReturn(nextDb, order, sub, request.reference, input.actorName, nowIso)
    : nextDb;
  return { db: finalDb, returnRequest: updatedRequest };
}

export function isSubOrderPaid(db: HairyCutDatabase, subOrderId: string): boolean {
  return db.auditLogs.some(
    (a) => a.action === 'PAYMENT_RECORDED' && a.entityType === 'sub_order' && a.entityId === subOrderId
  );
}

/**
 * Encaissement d'une sous-commande en mode démo local. Même sémantique que
 * l'API serveur (`recordSubOrderPayment`) : montant au moins égal au total
 * de la sous-commande, refus du double encaissement, marqueur d'audit
 * `PAYMENT_RECORDED` rattaché à la sous-commande.
 */
export function recordSubOrderPaymentLocal(
  db: HairyCutDatabase,
  orderId: string,
  subOrderId: string,
  establishmentId: string,
  actorName: string,
  method: Exclude<PaymentMethod, 'combined'>,
  collectedXof?: number
): HairyCutDatabase {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) throw new Error('Commande introuvable.');
  const sub = order.subOrders.find((s) => s.id === subOrderId);
  if (!sub) throw new Error('Sous-commande introuvable.');
  if (sub.establishmentId !== establishmentId) {
    throw new Error('Action interdite : vous ne pouvez encaisser que vos propres sous-commandes.');
  }
  const expected = sub.subtotalXof;
  const collected = collectedXof ?? expected;
  if (collected < expected) {
    throw new Error(`Montant encaissé insuffisant : ${collected} FCFA reçu, ${expected} FCFA attendus pour ${sub.reference}.`);
  }
  if (isSubOrderPaid(db, subOrderId)) {
    throw new Error(`Paiement déjà enregistré pour ${sub.reference}.`);
  }
  const withAudit = appendAudit(db, {
    actorName,
    actorRole: 'vendor',
    action: 'PAYMENT_RECORDED',
    entityType: 'sub_order',
    entityId: sub.id,
    details: `Encaissement ${collected} FCFA (${method}) pour ${sub.reference} (mode démo local).`,
    establishmentId,
  });
  const allPaid = order.subOrders.every((s) => s.id === subOrderId || isSubOrderPaid(withAudit, s.id));
  if (!allPaid) return withAudit;
  return {
    ...withAudit,
    orders: withAudit.orders.map((o) => (o.id === orderId ? { ...o, paymentStatus: 'confirmed' as const } : o)),
  };
}

export interface LocalSettlementCandidate {
  orderId: string;
  subOrderId: string;
  subOrderReference: string;
  vendorReferenceXof: number;
  markupXof: number;
  netXof: number;
}

function settledSubIdsLocal(db: HairyCutDatabase, establishmentId: string): Set<string> {
  const ids = new Set<string>();
  for (const audit of db.auditLogs) {
    if (audit.action !== 'SETTLEMENT_CREATED' || audit.establishmentId !== establishmentId) continue;
    const match = /\[subs:([^\]]+)\]/.exec(audit.details);
    if (!match) continue;
    for (const id of match[1].split(',')) {
      const trimmed = id.trim();
      if (trimmed) ids.add(trimmed);
    }
  }
  return ids;
}

export function collectPendingSettlementLocal(db: HairyCutDatabase, establishmentId: string) {
  const settled = settledSubIdsLocal(db, establishmentId);
  const items: LocalSettlementCandidate[] = [];
  for (const order of db.orders) {
    for (const sub of order.subOrders) {
      if (sub.establishmentId !== establishmentId) continue;
      if (sub.status !== 'delivered') continue;
      if (settled.has(sub.id)) continue;
      if (!isSubOrderPaid(db, sub.id)) continue;
      items.push({
        orderId: order.id,
        subOrderId: sub.id,
        subOrderReference: sub.reference,
        vendorReferenceXof: sub.subtotalXof,
        markupXof: sub.platformCommissionXof,
        netXof: sub.vendorNetXof,
      });
    }
  }
  return {
    items,
    vendorReferenceTotalXof: items.reduce((sum, i) => sum + i.vendorReferenceXof, 0),
    platformMarkupTotalXof: items.reduce((sum, i) => sum + i.markupXof, 0),
    netPayableXof: items.reduce((sum, i) => sum + i.netXof, 0),
  };
}

export function createLocalSettlement(
  db: HairyCutDatabase,
  establishmentId: string,
  actorName: string
): { db: HairyCutDatabase; reference: string; items: LocalSettlementCandidate[]; netPayableXof: number } {
  const pending = collectPendingSettlementLocal(db, establishmentId);
  if (pending.items.length === 0) {
    throw new Error('Aucune sous-commande livrée et payée en attente de règlement.');
  }
  const reference = `REG-${Math.floor(1000 + Math.random() * 9000)}`;
  const nextDb = appendAudit(db, {
    actorName,
    actorRole: 'vendor',
    action: 'SETTLEMENT_CREATED',
    entityType: 'settlement',
    entityId: reference,
    details: `Règlement ${reference} créé (mode démo local) : net vendeur ${pending.netPayableXof} FCFA sur ${pending.items.length} sous-commande(s). [subs:${pending.items.map((i) => i.subOrderId).join(',')}]`,
    establishmentId,
  });
  return { db: nextDb, reference, items: pending.items, netPayableXof: pending.netPayableXof };
}

export function listLocalSettlements(db: HairyCutDatabase, establishmentId: string) {
  return db.auditLogs
    .filter((a) => a.action === 'SETTLEMENT_CREATED' && a.establishmentId === establishmentId)
    .map((a) => {
      const match = /net vendeur (\d+) FCFA/.exec(a.details);
      return {
        reference: a.entityId,
        netPayableXof: match ? Number(match[1]) : 0,
        createdAt: a.createdAt,
      };
    });
}

export function adjustInventory(
  db: HairyCutDatabase,
  input: {
    establishmentId: string;
    productId: string;
    type: 'in' | 'out' | 'adjustment' | 'loss';
    qty: number;
    reason: string;
    operatorName: string;
  }
): HairyCutDatabase {
  const est = assertEstablishmentAccess(db, input.establishmentId);
  const prod = db.products.find((p) => p.id === input.productId && p.establishmentId === est.id);
  if (!prod) throw new Error('Produit introuvable.');
  const absQty = Math.max(1, Math.round(Math.abs(input.qty)));
  const deltaQty = input.type === 'in' || input.type === 'adjustment' ? absQty : -absQty;
  const resultingQty = prod.stockQty + deltaQty;
  if (resultingQty < 0) {
    throw new Error(`Stock négatif interdit (stock actuel : ${prod.stockQty}).`);
  }

  const stockAlert = buildStockAlertNotification({
    product: prod,
    prevQty: prod.stockQty,
    newQty: resultingQty,
    id: generateId('ntf'),
    nowIso: new Date().toISOString(),
  });
  return appendAudit(
    {
      ...db,
      ...(stockAlert ? { notifications: [stockAlert, ...db.notifications] } : {}),
      products: db.products.map((p) =>
        p.id === prod.id ? { ...p, stockQty: resultingQty, updatedAt: new Date().toISOString() } : p
      ),
      inventoryMovements: [
        {
          id: generateId('mov'),
          establishmentId: est.id,
          productId: prod.id,
          productName: prod.name,
          type: input.type,
          deltaQty,
          resultingQty,
          reason: input.reason.trim() || 'Ajustement manuel',
          operatorName: input.operatorName,
          createdAt: new Date().toISOString(),
        },
        ...db.inventoryMovements,
      ],
    },
    {
      actorName: input.operatorName,
      actorRole: 'inventory_manager',
      action: 'INVENTORY_ADJUSTED',
      entityType: 'product',
      entityId: prod.id,
      details: `${prod.name} : ${deltaQty > 0 ? '+' : ''}${deltaQty} → ${resultingQty} (${input.reason}).`,
      establishmentId: est.id,
    }
  );
}

export function closeCashSession(
  db: HairyCutDatabase,
  input: {
    establishmentId: string;
    actualBalanceXof: number;
    notes: string;
    operatorName: string;
  }
): HairyCutDatabase {
  const est = assertEstablishmentAccess(db, input.establishmentId);
  const openSession = db.cashSessionOpenByEst[est.id];
  const openingFloatXof = openSession?.openingFloatXof ?? 0;
  const today = todayIsoDate();

  const cashInXof = db.tickets
    .filter((t) => t.establishmentId === est.id && t.status === 'paid' && t.paidAt?.slice(0, 10) === today)
    .reduce(
      (sum, t) => sum + t.payments.filter((p) => p.method === 'cash').reduce((ps, p) => ps + p.amountXof, 0),
      0
    );

  const cashRefundsXof = db.tickets
    .filter((t) => t.establishmentId === est.id && t.status === 'refunded' && t.paidAt?.slice(0, 10) === today)
    .reduce(
      (sum, t) => sum + t.payments.filter((p) => p.method === 'cash').reduce((ps, p) => ps + p.amountXof, 0),
      0
    );

  const cashExpensesXof = db.expenses
    .filter((e) => e.establishmentId === est.id && e.paymentMethod === 'cash' && e.date === today)
    .reduce((sum, e) => sum + e.amountXof, 0);

  const theoreticalBalanceXof = openingFloatXof + cashInXof - cashExpensesXof - cashRefundsXof;
  const actualBalanceXof = Math.round(input.actualBalanceXof);
  const varianceXof = actualBalanceXof - theoreticalBalanceXof;

  return appendAudit(
    {
      ...db,
      cashClosings: [
        {
          id: generateId('cls'),
          establishmentId: est.id,
          openingFloatXof,
          cashInXof,
          cashExpensesXof,
          cashRefundsXof,
          theoreticalBalanceXof,
          actualBalanceXof,
          varianceXof,
          operatorName: input.operatorName,
          notes: input.notes.trim(),
          closedAt: new Date().toISOString(),
        },
        ...db.cashClosings,
      ],
      cashSessionOpenByEst: {
        ...db.cashSessionOpenByEst,
        [est.id]: null,
      },
    },
    {
      actorName: input.operatorName,
      actorRole: 'cashier',
      action: 'CASH_CLOSED',
      entityType: 'cash_closing',
      entityId: est.id,
      details: `Théorique ${theoreticalBalanceXof} FCFA, Réel ${actualBalanceXof} FCFA, Écart ${varianceXof} FCFA.`,
      establishmentId: est.id,
    }
  );
}

export function verifyOperatorPin(
  db: HairyCutDatabase,
  staffId: string,
  pin: string
): { db: HairyCutDatabase; ok: boolean; message: string; staff?: StaffMember } {
  const member = db.staff.find((s) => s.id === staffId);
  if (!member) return { db, ok: false, message: 'Opérateur introuvable.' };
  if (member.pinLocked) {
    return { db, ok: false, message: 'PIN bloqué après 3 tentatives. Contactez le propriétaire.' };
  }
  const match = member.pinHash === hashPinLocal(pin);
  if (match) {
    return {
      db: {
        ...db,
        staff: db.staff.map((s) => (s.id === staffId ? { ...s, failedPinAttempts: 0 } : s)),
      },
      ok: true,
      message: `Session ouverte : ${member.fullName}`,
      staff: member,
    };
  }
  const nextAttempts = member.failedPinAttempts + 1;
  const locked = nextAttempts >= 3;
  return {
    db: appendAudit(
      {
        ...db,
        staff: db.staff.map((s) =>
          s.id === staffId ? { ...s, failedPinAttempts: nextAttempts, pinLocked: locked } : s
        ),
      },
      {
        actorName: member.fullName,
        actorRole: member.role,
        action: locked ? 'PIN_LOCKED' : 'PIN_FAILED',
        entityType: 'staff',
        entityId: member.id,
        details: locked ? 'Compte opérateur verrouillé après 3 échecs PIN.' : `Tentative PIN échouée (${nextAttempts}/3).`,
        establishmentId: member.establishmentId,
      }
    ),
    ok: false,
    message: locked ? 'PIN bloqué après 3 tentatives.' : `PIN incorrect (${nextAttempts}/3).`,
  };
}

export function createServiceItem(db: HairyCutDatabase, item: Omit<ServiceItem, 'id'>): HairyCutDatabase {
  return appendAudit(
    {
      ...db,
      services: [{ id: generateId('srv'), ...item, priceXof: Math.round(item.priceXof) }, ...db.services],
    },
    {
      actorName: 'Gestionnaire',
      actorRole: 'owner',
      action: 'SERVICE_CREATED',
      entityType: 'service',
      entityId: item.name,
      details: `${item.name} — ${item.priceXof} FCFA (${item.durationMin} min).`,
      establishmentId: item.establishmentId,
    }
  );
}

export function createStaffMember(
  db: HairyCutDatabase,
  input: {
    establishmentId: string;
    fullName: string;
    role: EstablishmentRole;
    specialty: string;
    phone: string;
    pin: string;
    serviceCommissionRate: number;
    productCommissionRate: number;
  }
): HairyCutDatabase {
  const est = assertEstablishmentAccess(db, input.establishmentId);
  const org = db.organizations.find((o) => o.id === est.organizationId);
  const plan = db.plans.find((p) => p.id === org?.subscriptionPlanId);
  const currentStaffCount = db.staff.filter((s) => s.establishmentId === est.id).length;
  if (plan && currentStaffCount >= plan.maxStaff) {
    throw new Error(`Limite du plan ${plan.name} atteinte (${plan.maxStaff} membres max).`);
  }

  return appendAudit(
    {
      ...db,
      staff: [
        ...db.staff,
        {
          id: generateId('stf'),
          establishmentId: est.id,
          fullName: input.fullName.trim(),
          role: input.role,
          specialty: input.specialty.trim(),
          phone: input.phone.trim(),
          pinHash: hashPinLocal(input.pin || '1234'),
          failedPinAttempts: 0,
          pinLocked: false,
          serviceCommissionRate: Math.round(input.serviceCommissionRate),
          productCommissionRate: Math.round(input.productCommissionRate),
          active: true,
          createdAt: new Date().toISOString(),
        },
      ],
    },
    {
      actorName: 'Propriétaire',
      actorRole: 'owner',
      action: 'STAFF_CREATED',
      entityType: 'staff',
      entityId: input.fullName,
      details: `Ajout membre ${input.fullName} (${input.role}).`,
      establishmentId: est.id,
    }
  );
}

export function createCustomerRecord(
  db: HairyCutDatabase,
  input: Omit<CustomerRecord, 'id' | 'loyaltyPoints' | 'totalVisits' | 'totalSpentXof' | 'createdAt'>
): HairyCutDatabase {
  return {
    ...db,
    customers: [
      {
        id: generateId('cus'),
        ...input,
        loyaltyPoints: 0,
        totalVisits: 0,
        totalSpentXof: 0,
        createdAt: new Date().toISOString(),
      },
      ...db.customers,
    ],
  };
}

export function createExpenseRecord(
  db: HairyCutDatabase,
  input: Omit<ExpenseRecord, 'id' | 'createdAt'>
): HairyCutDatabase {
  return appendAudit(
    {
      ...db,
      expenses: [
        { id: generateId('exp'), ...input, amountXof: Math.round(input.amountXof), createdAt: new Date().toISOString() },
        ...db.expenses,
      ],
    },
    {
      actorName: input.operatorName,
      actorRole: 'manager',
      action: 'EXPENSE_CREATED',
      entityType: 'expense',
      entityId: input.label,
      details: `${input.label} : ${input.amountXof} FCFA (${input.category}).`,
      establishmentId: input.establishmentId,
    }
  );
}

export function createProductItem(
  db: HairyCutDatabase,
  input: {
    establishmentId: string;
    name: string;
    description: string;
    category: string;
    priceXof: number;
    stockQty: number;
    lowStockThreshold: number;
    imageUrl?: string;
    publishedToMarketplace: boolean;
  }
): HairyCutDatabase {
  const now = new Date().toISOString();
  const slug = input.name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const safeImageUrl = sanitizeProductImageUrl(input.imageUrl);
  const prod: ProductItem = {
    id: generateId('prd'),
    establishmentId: input.establishmentId,
    name: input.name.trim(),
    slug,
    description: input.description.trim(),
    category: input.category,
    priceXof: Math.round(input.priceXof),
    stockQty: Math.max(0, Math.round(input.stockQty)),
    lowStockThreshold: Math.max(1, Math.round(input.lowStockThreshold)),
    imageUrl: safeImageUrl,
    publishedToMarketplace: input.publishedToMarketplace,
    moderationStatus: input.publishedToMarketplace ? 'pending' : 'approved',
    rating: 5,
    reviewCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  const nextNotifications = input.publishedToMarketplace
    ? [
        {
          id: generateId('ntf'),
          title: 'Nouveau produit à valider',
          message: `${prod.name} (prix salon ${prod.priceXof} FCFA) soumis pour la boutique.`,
          channel: 'in_app' as const,
          status: 'unread' as const,
          target: 'superadmin' as const,
          establishmentId: input.establishmentId,
          createdAt: now,
        },
        ...db.notifications,
      ]
    : db.notifications;

  return appendAudit(
    { ...db, products: [prod, ...db.products], notifications: nextNotifications },
    {
      actorName: 'Vendeur',
      actorRole: 'owner',
      action: 'PRODUCT_CREATED',
      entityType: 'product',
      entityId: prod.id,
      details: `${prod.name} (${prod.priceXof} FCFA salon, stock ${prod.stockQty}${input.publishedToMarketplace ? ', soumis validation webmaster' : ''}).`,
      establishmentId: input.establishmentId,
    }
  );
}

export function submitManualSubscriptionRequest(
  db: HairyCutDatabase,
  input: {
    organizationId: string;
    requestedPlanId: SubscriptionPlanId;
    provider: 'wave' | 'orange_money' | 'mtn_momo' | 'virement';
    paymentReference: string;
  }
): HairyCutDatabase {
  const org = db.organizations.find((o) => o.id === input.organizationId);
  const plan = db.plans.find((p) => p.id === input.requestedPlanId);
  if (!org || !plan) throw new Error('Organisation ou plan introuvable.');
  if (!input.paymentReference.trim()) throw new Error('Veuillez saisir la référence de paiement.');

  return appendAudit(
    {
      ...db,
      paymentRequests: [
        {
          id: generateId('req'),
          organizationId: org.id,
          organizationName: org.name,
          requestedPlanId: plan.id,
          amountXof: plan.monthlyPriceXof,
          provider: input.provider,
          paymentReference: input.paymentReference.trim(),
          status: 'pending',
          createdAt: new Date().toISOString(),
        },
        ...db.paymentRequests,
      ],
      notifications: [
        {
          id: generateId('ntf'),
          title: 'Demande de validation abonnement',
          message: `${org.name} — Plan ${plan.name} (${input.paymentReference}).`,
          channel: 'in_app',
          status: 'unread',
          target: 'superadmin',
          createdAt: new Date().toISOString(),
        },
        ...db.notifications,
      ],
    },
    {
      actorName: org.name,
      actorRole: 'owner',
      action: 'SUBSCRIPTION_REQUESTED',
      entityType: 'payment_request',
      entityId: input.paymentReference,
      details: `Demande passage au plan ${plan.name} via ${input.provider}.`,
    }
  );
}

export function reviewSubscriptionPayment(
  db: HairyCutDatabase,
  requestId: string,
  decision: 'approved' | 'rejected',
  rejectionReason?: string
): HairyCutDatabase {
  const req = db.paymentRequests.find((r) => r.id === requestId);
  if (!req) throw new Error('Demande introuvable.');
  const nowIso = new Date().toISOString();
  const nextRenews = new Date(Date.now() + 30 * 86400_000).toISOString();

  return appendAudit(
    {
      ...db,
      paymentRequests: db.paymentRequests.map((r) =>
        r.id === requestId
          ? { ...r, status: decision, rejectionReason: rejectionReason?.trim(), reviewedAt: nowIso }
          : r
      ),
      organizations:
        decision === 'approved'
          ? db.organizations.map((o) =>
              o.id === req.organizationId
                ? {
                    ...o,
                    subscriptionPlanId: req.requestedPlanId,
                    subscriptionStatus: 'active',
                    subscriptionRenewsAt: nextRenews,
                  }
                : o
            )
          : db.organizations,
    },
    {
      actorName: 'Koffi Dominique',
      actorRole: 'super_admin',
      action: decision === 'approved' ? 'SUBSCRIPTION_APPROVED' : 'SUBSCRIPTION_REJECTED',
      entityType: 'organization',
      entityId: req.organizationId,
      details: `${req.organizationName} — ${req.paymentReference} ${decision === 'approved' ? 'validé' : `refusé (${rejectionReason ?? ''})`}.`,
    }
  );
}

export function moderateMarketplaceProduct(
  db: HairyCutDatabase,
  productId: string,
  status: ProductModerationStatus,
  reason?: string
): HairyCutDatabase {
  const prod = db.products.find((p) => p.id === productId);
  if (!prod) throw new Error('Produit introuvable.');
  return appendAudit(
    {
      ...db,
      products: db.products.map((p) =>
        p.id === productId ? { ...p, moderationStatus: status, rejectionReason: reason?.trim() } : p
      ),
    },
    {
      actorName: 'Koffi Dominique',
      actorRole: 'super_admin',
      action: `PRODUCT_${status.toUpperCase()}`,
      entityType: 'product',
      entityId: prod.id,
      details: `${prod.name} → ${status}${reason ? ` (${reason})` : ''}.`,
    }
  );
}

export function updateSubscriptionPlan(
  db: HairyCutDatabase,
  planId: SubscriptionPlanId,
  patch: Partial<SubscriptionPlan>
): HairyCutDatabase {
  return appendAudit(
    {
      ...db,
      plans: db.plans.map((p) =>
        p.id === planId
          ? { ...p, ...patch, version: (p.version ?? 1) + 1, updatedAt: new Date().toISOString() }
          : p
      ),
    },
    {
      actorName: 'Koffi Dominique',
      actorRole: 'super_admin',
      action: 'PLAN_UPDATED',
      entityType: 'plan',
      entityId: planId,
      details: `Mise à jour dynamique du plan ${planId}.`,
    }
  );
}

export function toggleOrganizationSuspension(
  db: HairyCutDatabase,
  orgId: string,
  reason?: string
): HairyCutDatabase {
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) throw new Error('Organisation introuvable.');
  const nextStatus = org.status === 'active' ? 'suspended' : 'active';
  return appendAudit(
    {
      ...db,
      organizations: db.organizations.map((o) =>
        o.id === orgId ? { ...o, status: nextStatus, suspensionReason: nextStatus === 'suspended' ? reason : undefined } : o
      ),
      establishments: db.establishments.map((e) =>
        e.organizationId === orgId ? { ...e, status: nextStatus } : e
      ),
    },
    {
      actorName: 'Koffi Dominique',
      actorRole: 'super_admin',
      action: nextStatus === 'suspended' ? 'ORG_SUSPENDED' : 'ORG_REACTIVATED',
      entityType: 'organization',
      entityId: org.id,
      details: `${org.name} ${nextStatus === 'suspended' ? `suspendue (${reason ?? 'Décision admin'})` : 'réactivée'}.`,
    }
  );
}

export function registerNewSalonOwner(
  db: HairyCutDatabase,
  input: {
    organizationName: string;
    salonName: string;
    ownerName: string;
    ownerEmail: string;
    phone: string;
    commune: string;
    address: string;
    seatCount: number;
    pin: string;
  }
): { db: HairyCutDatabase; establishmentId: string; ownerStaffId: string } {
  const userId = generateId('usr');
  const orgId = generateId('org');
  const estId = generateId('est');
  const ownerStaffId = generateId('stf');
  const nowIso = new Date().toISOString();
  const renewsAt = new Date(Date.now() + 14 * 86400_000).toISOString();
  const slug = input.salonName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

  const seatTotal = Math.max(1, Math.min(30, Math.round(input.seatCount)));
  const newSeats = Array.from({ length: seatTotal }, (_, idx) => ({
    id: generateId(`seat_${idx + 1}`),
    establishmentId: estId,
    number: idx + 1,
    label: `Siège ${String(idx + 1).padStart(2, '0')}`,
    status: 'free' as SeatStatus,
  }));

  const defaultHours = db.establishments[0]?.openingHours ?? [
    { day: 'Lundi', open: '09:00', close: '20:00', closed: false },
    { day: 'Mardi', open: '09:00', close: '20:00', closed: false },
    { day: 'Mercredi', open: '09:00', close: '20:00', closed: false },
    { day: 'Jeudi', open: '09:00', close: '20:00', closed: false },
    { day: 'Vendredi', open: '09:00', close: '21:00', closed: false },
    { day: 'Samedi', open: '09:00', close: '21:00', closed: false },
    { day: 'Dimanche', open: '11:00', close: '19:00', closed: false },
  ];

  const nextDb = appendAudit(
    {
      ...db,
      users: [
        {
          id: userId,
          fullName: input.ownerName.trim(),
          email: input.ownerEmail.trim(),
          phone: input.phone.trim(),
          globalRole: 'customer',
          status: 'active',
          createdAt: nowIso,
          organizationIds: [orgId],
          establishmentIds: [estId],
        },
        ...db.users,
      ],
      organizations: [
        {
          id: orgId,
          name: input.organizationName.trim(),
          ownerUserId: userId,
          subscriptionPlanId: 'trial',
          subscriptionStatus: 'trial',
          subscriptionRenewsAt: renewsAt,
          gracePeriodDays: 5,
          status: 'active',
          createdAt: nowIso,
        },
        ...db.organizations,
      ],
      establishments: [
        {
          id: estId,
          organizationId: orgId,
          name: input.salonName.trim(),
          slug: `${slug}-${estId.slice(-4).toLowerCase()}`,
          description: `Salon nouvellement inscrit à ${input.commune}, Abidjan.`,
          phone: input.phone.trim(),
          email: input.ownerEmail.trim(),
          address: input.address.trim(),
          commune: input.commune,
          city: 'Abidjan',
          country: "Côte d'Ivoire",
          rating: 5.0,
          reviewCount: 0,
          seatCount: seatTotal,
          isPublished: false,
          status: 'active',
          openingHours: defaultHours,
          onboarding: {
            infoCompleted: true,
            servicesCompleted: false,
            teamCompleted: true,
            hoursCompleted: true,
            cashCompleted: false,
            published: false,
          },
          defaultCommissionRate: 30,
          productCommissionRate: 10,
          createdAt: nowIso,
        },
        ...db.establishments,
      ],
      staff: [
        ...db.staff,
        {
          id: ownerStaffId,
          establishmentId: estId,
          fullName: input.ownerName.trim(),
          role: 'owner',
          specialty: 'Direction',
          phone: input.phone.trim(),
          pinHash: hashPinLocal(input.pin || '1234'),
          failedPinAttempts: 0,
          pinLocked: false,
          serviceCommissionRate: 0,
          productCommissionRate: 0,
          active: true,
          createdAt: nowIso,
        },
      ],
      seats: [...db.seats, ...newSeats],
      cashSessionOpenByEst: { ...db.cashSessionOpenByEst, [estId]: null },
      notifications: [
        {
          id: generateId('ntf'),
          title: 'Nouveau salon inscrit',
          message: `${input.salonName} (${input.commune}) a démarré son essai gratuit 14 jours.`,
          channel: 'in_app',
          status: 'unread',
          target: 'superadmin',
          createdAt: nowIso,
        },
        ...db.notifications,
      ],
    },
    {
      actorName: input.ownerName.trim(),
      actorRole: 'owner',
      action: 'SALON_REGISTERED',
      entityType: 'establishment',
      entityId: estId,
      details: `Inscription organisation ${input.organizationName} et salon ${input.salonName} (${seatTotal} sièges).`,
      establishmentId: estId,
    }
  );

  return { db: nextDb, establishmentId: estId, ownerStaffId };
}

export function toggleServiceActive(db: HairyCutDatabase, serviceId: string): HairyCutDatabase {
  const srv = db.services.find((s) => s.id === serviceId);
  if (!srv) return db;
  return {
    ...db,
    services: db.services.map((s) => (s.id === serviceId ? { ...s, active: !s.active } : s)),
  };
}

export function createAdditionalEstablishment(
  db: HairyCutDatabase,
  input: {
    organizationId: string;
    name: string;
    commune: string;
    address: string;
    phone: string;
    email?: string;
    seatCount: number;
    actorName: string;
    actorRole?: string;
  }
): { db: HairyCutDatabase; establishment: Establishment } {
  const org = db.organizations.find((o) => o.id === input.organizationId);
  if (!org) throw new Error('Organisation introuvable.');
  if (org.status !== 'active') {
    throw new Error('Organisation suspendue : impossible de créer un nouvel établissement.');
  }

  const plan = db.plans.find((p) => p.id === org.subscriptionPlanId);
  const currentEstCount = db.establishments.filter((e) => e.organizationId === org.id).length;
  if (plan && currentEstCount >= plan.maxEstablishments) {
    throw new Error(
      `Limite du plan ${plan.name} atteinte (${currentEstCount}/${plan.maxEstablishments} établissements). Passez à un plan supérieur.`
    );
  }

  const cleanName = input.name.trim();
  const cleanCommune = input.commune.trim();
  const cleanAddress = input.address.trim();
  const cleanPhone = input.phone.trim();
  if (!cleanName || !cleanCommune || !cleanAddress) {
    throw new Error('Veuillez renseigner le nom, la commune et l’adresse du salon.');
  }

  const estId = generateId('est');
  const nowIso = new Date().toISOString();
  const slugBase = cleanName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

  const seatTotal = Math.max(1, Math.min(30, Math.round(input.seatCount || 4)));
  const newSeats = Array.from({ length: seatTotal }, (_, idx) => ({
    id: generateId(`seat_${idx + 1}`),
    establishmentId: estId,
    number: idx + 1,
    label: `Siège ${String(idx + 1).padStart(2, '0')}`,
    status: 'free' as SeatStatus,
  }));

  const orgFirstEst = db.establishments.find((e) => e.organizationId === org.id);
  const defaultHours = orgFirstEst?.openingHours ?? [
    { day: 'Lundi', open: '09:00', close: '20:00', closed: false },
    { day: 'Mardi', open: '09:00', close: '20:00', closed: false },
    { day: 'Mercredi', open: '09:00', close: '20:00', closed: false },
    { day: 'Jeudi', open: '09:00', close: '20:00', closed: false },
    { day: 'Vendredi', open: '09:00', close: '21:00', closed: false },
    { day: 'Samedi', open: '09:00', close: '21:00', closed: false },
    { day: 'Dimanche', open: '11:00', close: '19:00', closed: false },
  ];

  const establishment: Establishment = {
    id: estId,
    organizationId: org.id,
    name: cleanName,
    slug: `${slugBase || 'salon'}-${estId.slice(-4).toLowerCase()}`,
    description: `Établissement ${org.name} situé à ${cleanCommune}, Abidjan.`,
    phone: cleanPhone,
    email: input.email?.trim() || orgFirstEst?.email || '',
    address: cleanAddress,
    commune: cleanCommune,
    city: 'Abidjan',
    country: "Côte d'Ivoire",
    rating: 5.0,
    reviewCount: 0,
    seatCount: seatTotal,
    isPublished: false,
    status: 'active',
    openingHours: defaultHours.map((h) => ({ ...h })),
    onboarding: {
      infoCompleted: true,
      servicesCompleted: false,
      teamCompleted: false,
      hoursCompleted: true,
      cashCompleted: false,
      published: false,
    },
    defaultCommissionRate: orgFirstEst?.defaultCommissionRate ?? 30,
    productCommissionRate: orgFirstEst?.productCommissionRate ?? 10,
    createdAt: nowIso,
  };

  const nextDb = appendAudit(
    {
      ...db,
      establishments: [...db.establishments, establishment],
      seats: [...db.seats, ...newSeats],
      cashSessionOpenByEst: { ...db.cashSessionOpenByEst, [estId]: null },
      notifications: [
        {
          id: generateId('ntf'),
          title: 'Nouvel établissement ajouté',
          message: `${establishment.name} (${establishment.commune}) a été rattaché à ${org.name}.`,
          channel: 'in_app',
          status: 'unread',
          target: 'salon',
          establishmentId: estId,
          createdAt: nowIso,
        },
        ...db.notifications,
      ],
    },
    {
      actorName: input.actorName.trim() || 'Propriétaire',
      actorRole: input.actorRole ?? 'owner',
      action: 'ESTABLISHMENT_CREATED',
      entityType: 'establishment',
      entityId: estId,
      details: `Création établissement ${establishment.name} (${cleanCommune}, ${seatTotal} sièges) — Quota ${currentEstCount + 1}/${plan?.maxEstablishments ?? '∞'}.`,
      establishmentId: estId,
    }
  );

  return { db: nextDb, establishment };
}

export function updateEstablishmentProfile(
  db: HairyCutDatabase,
  establishmentId: string,
  patch: {
    name?: string;
    description?: string;
    phone?: string;
    email?: string;
    commune?: string;
    address?: string;
    audiences?: SalonAudience[];
    serviceCategories?: string[];
    seatCount?: number;
    seatLabels?: string[];
    isPublished?: boolean;
    markOnboardingComplete?: boolean;
  },
  actorName = 'Propriétaire'
): HairyCutDatabase {
  const est = assertEstablishmentAccess(db, establishmentId);
  const nextSeatCount =
    patch.seatCount != null ? Math.max(1, Math.min(30, Math.round(patch.seatCount))) : est.seatCount;

  const currentSeats = db.seats
    .filter((s) => s.establishmentId === est.id)
    .sort((a, b) => a.number - b.number);
  const otherSeats = db.seats.filter((s) => s.establishmentId !== est.id);

  let updatedEstSeats = currentSeats;
  if (patch.seatCount != null || patch.seatLabels) {
    updatedEstSeats = Array.from({ length: nextSeatCount }, (_, idx) => {
      const existing = currentSeats[idx];
      const customLabel = patch.seatLabels?.[idx]?.trim();
      if (existing) {
        return {
          ...existing,
          number: idx + 1,
          label: customLabel || existing.label,
        };
      }
      return {
        id: generateId(`seat_${idx + 1}`),
        establishmentId: est.id,
        number: idx + 1,
        label: customLabel || `Siège ${String(idx + 1).padStart(2, '0')}`,
        status: 'free' as SeatStatus,
      };
    });
  }

  const nextOnboarding = patch.markOnboardingComplete
    ? {
        infoCompleted: true,
        servicesCompleted: true,
        teamCompleted: true,
        hoursCompleted: true,
        cashCompleted: true,
        published: patch.isPublished ?? true,
      }
    : est.onboarding;

  const updatedEst: Establishment = {
    ...est,
    name: patch.name?.trim() || est.name,
    description: patch.description?.trim() ?? est.description,
    phone: patch.phone?.trim() ?? est.phone,
    email: patch.email?.trim() ?? est.email,
    commune: patch.commune?.trim() || est.commune,
    address: patch.address?.trim() || est.address,
    audiences: patch.audiences ?? est.audiences,
    serviceCategories: patch.serviceCategories ?? est.serviceCategories,
    seatCount: nextSeatCount,
    isPublished: patch.isPublished ?? est.isPublished,
    onboarding: nextOnboarding,
  };

  return appendAudit(
    {
      ...db,
      establishments: db.establishments.map((e) => (e.id === est.id ? updatedEst : e)),
      seats: [...otherSeats, ...updatedEstSeats],
    },
    {
      actorName,
      actorRole: 'owner',
      action: patch.markOnboardingComplete ? 'ONBOARDING_COMPLETED' : 'ESTABLISHMENT_UPDATED',
      entityType: 'establishment',
      entityId: est.id,
      details: patch.markOnboardingComplete
        ? `Onboarding 3 étapes finalisé pour ${updatedEst.name} (${nextSeatCount} chaises).`
        : `Paramètres du salon ${updatedEst.name} mis à jour.`,
      establishmentId: est.id,
    }
  );
}

export function webmasterUpdateOrderStatus(
  db: HairyCutDatabase,
  orderId: string,
  status: OrderStatus,
  actorName = 'Webmaster'
): HairyCutDatabase {
  const order = db.orders.find((o) => o.id === orderId);
  if (!order) throw new Error('Commande introuvable.');
  const nowIso = new Date().toISOString();
  let base: HairyCutDatabase = db;
  if (status === 'cancelled') {
    for (const sub of order.subOrders) {
      if (sub.status === 'cancelled') continue;
      const restored = restoreCancelledSubOrderStock(base, sub, actorName, nowIso);
      base = { ...base, ...restored };
    }
  }
  const updatedDb = appendAudit(
    {
      ...base,
      orders: base.orders.map((o) =>
        o.id !== orderId
          ? o
          : {
              ...o,
              paymentStatus: status === 'delivered' ? 'confirmed' : o.paymentStatus,
              subOrders: o.subOrders.map((s) => ({ ...s, status, updatedAt: nowIso })),
            }
      ),
    },
    {
      actorName,
      actorRole: 'super_admin',
      action: 'WEBMASTER_ORDER_STATUS',
      entityType: 'order',
      entityId: order.reference,
      details: `Statut livraison/encaissement webmaster : ${status}.`,
    }
  );
  if (status !== 'delivered') return updatedDb;
  let nextDb = updatedDb;
  for (const sub of order.subOrders) {
    if (sub.status === 'cancelled' || sub.status === 'refunded' || sub.status === 'delivered') continue;
    nextDb = creditLoyaltyForDeliveredSub(nextDb, orderId, sub.id, actorName, nowIso);
  }
  return nextDb;
}
export function updateProductItem(
  db: HairyCutDatabase,
  productId: string,
  establishmentId: string,
  patch: {
    name?: string;
    description?: string;
    category?: string;
    priceXof?: number;
    stockQty?: number;
    imageUrl?: string;
    publishedToMarketplace?: boolean;
  },
  actorName = 'Propriétaire'
): HairyCutDatabase {
  const existing = db.products.find((p) => p.id === productId && p.establishmentId === establishmentId);
  if (!existing) throw new Error('Produit introuvable pour cet établissement.');
  const safeImageUrl =
    patch.imageUrl !== undefined
      ? patch.imageUrl.trim()
        ? sanitizeProductImageUrl(patch.imageUrl)
        : undefined
      : existing.imageUrl;
  const republished = Boolean(patch.publishedToMarketplace) && !existing.publishedToMarketplace;
  const updated: ProductItem = {
    ...existing,
    name: patch.name?.trim() || existing.name,
    description: patch.description?.trim() ?? existing.description,
    category: patch.category?.trim() || existing.category,
    priceXof: patch.priceXof != null ? Math.max(0, Math.round(patch.priceXof)) : existing.priceXof,
    stockQty: patch.stockQty != null ? Math.max(0, Math.round(patch.stockQty)) : existing.stockQty,
    imageUrl: safeImageUrl,
    publishedToMarketplace: patch.publishedToMarketplace ?? existing.publishedToMarketplace,
    moderationStatus: republished ? 'pending' : existing.moderationStatus,
    updatedAt: new Date().toISOString(),
  };
  const stockAlert =
    patch.stockQty != null
      ? buildStockAlertNotification({
          product: updated,
          prevQty: existing.stockQty,
          newQty: updated.stockQty,
          id: generateId('ntf'),
          nowIso: new Date().toISOString(),
        })
      : null;
  return appendAudit(
    {
      ...db,
      ...(stockAlert ? { notifications: [stockAlert, ...db.notifications] } : {}),
      products: db.products.map((p) => (p.id === productId ? updated : p)),
    },
    {
      actorName,
      actorRole: 'owner',
      action: 'PRODUCT_UPDATED',
      entityType: 'product',
      entityId: updated.id,
      details: `Mise à jour produit ${updated.name} (${updated.priceXof} FCFA, stock ${updated.stockQty}).`,
      establishmentId,
    }
  );
}

export function deleteProductItem(
  db: HairyCutDatabase,
  productId: string,
  establishmentId: string,
  actorName = 'Propriétaire'
): HairyCutDatabase {
  const existing = db.products.find((p) => p.id === productId && p.establishmentId === establishmentId);
  if (!existing) throw new Error('Produit introuvable pour cet établissement.');
  return appendAudit(
    {
      ...db,
      products: db.products.filter((p) => p.id !== productId),
    },
    {
      actorName,
      actorRole: 'owner',
      action: 'PRODUCT_DELETED',
      entityType: 'product',
      entityId: productId,
      details: `Suppression du produit ${existing.name}.`,
      establishmentId,
    }
  );
}

export function approveSalonPublication(
  db: HairyCutDatabase,
  establishmentId: string,
  published: boolean,
  actorName = 'Webmaster'
): HairyCutDatabase {
  const est = db.establishments.find((e) => e.id === establishmentId);
  if (!est) throw new Error('Salon introuvable.');
  return appendAudit(
    {
      ...db,
      establishments: db.establishments.map((e) =>
        e.id === establishmentId
          ? { ...e, isPublished: published, onboarding: { ...e.onboarding, published } }
          : e
      ),
    },
    {
      actorName,
      actorRole: 'super_admin',
      action: published ? 'SALON_APPROVED_PUBLISHED' : 'SALON_UNPUBLISHED',
      entityType: 'establishment',
      entityId: est.id,
      details: `${est.name} ${published ? 'validé et publié sur la marketplace' : 'retiré de la publication publique'}.`,
      establishmentId: est.id,
    }
  );
}

export function getEffectiveCms(db: HairyCutDatabase): SiteCmsContent {
  const defaults = createDefaultCms();
  if (!db.cms) return defaults;
  return {
    ...defaults,
    ...db.cms,
    editorialTitle: db.cms.editorialTitle || defaults.editorialTitle,
    editorialSubtitle: db.cms.editorialSubtitle || defaults.editorialSubtitle,
    businessModelTitle: db.cms.businessModelTitle || defaults.businessModelTitle,
    businessModelSubtitle: db.cms.businessModelSubtitle || defaults.businessModelSubtitle,
    revenuePillars:
      Array.isArray(db.cms.revenuePillars) && db.cms.revenuePillars.length > 0
        ? db.cms.revenuePillars
        : defaults.revenuePillars,
    ambitionTitle: db.cms.ambitionTitle || defaults.ambitionTitle,
    ambitionBody: db.cms.ambitionBody || defaults.ambitionBody,
    ambitionTagline: db.cms.ambitionTagline || defaults.ambitionTagline,
    ambitionCta: db.cms.ambitionCta || defaults.ambitionCta,
  };
}

export function updateCmsContent(
  db: HairyCutDatabase,
  nextCms: SiteCmsContent,
  actorName = 'Webmaster'
): HairyCutDatabase {
  const fallback = createDefaultCms();
  const sanitizedHero = sanitizeProductImageUrl(nextCms.heroImageUrl) ?? fallback.heroImageUrl;
  const cleaned: SiteCmsContent = {
    ...fallback,
    ...nextCms,
    heroImageUrl: sanitizedHero,
    articles: nextCms.articles.map((art) => ({
      ...art,
      readTimeMin:
        art.readTimeMin != null ? Math.max(1, Math.min(60, Math.round(art.readTimeMin))) : undefined,
      imageUrl: art.imageUrl ? sanitizeProductImageUrl(art.imageUrl) : undefined,
    })),
    revenuePillars: nextCms.revenuePillars ?? fallback.revenuePillars,
    updatedAt: new Date().toISOString(),
  };
  return appendAudit(
    { ...db, cms: cleaned },
    {
      actorName,
      actorRole: 'super_admin',
      action: 'CMS_UPDATED',
      entityType: 'cms',
      entityId: 'public_site',
      details: 'Mise à jour du contenu du site public (Hero, vision, Conseil & Actu, modèle économique, ambition).',
    }
  );
}

export function getEffectiveCustomerPreferences(db: HairyCutDatabase): CustomerPreferences {
  return db.customerPreferences ?? createDefaultCustomerPreferences();
}

export function updateCustomerPreferences(
  db: HairyCutDatabase,
  patch: Partial<CustomerPreferences>
): HairyCutDatabase {
  const current = getEffectiveCustomerPreferences(db);
  return {
    ...db,
    customerPreferences: {
      ...current,
      ...patch,
    },
  };
}

export function toggleFavoriteSalon(db: HairyCutDatabase, establishmentId: string): HairyCutDatabase {
  const current = getEffectiveCustomerPreferences(db);
  const exists = current.favoriteSalonIds.includes(establishmentId);
  const favoriteSalonIds = exists
    ? current.favoriteSalonIds.filter((id) => id !== establishmentId)
    : [...current.favoriteSalonIds, establishmentId];
  return updateCustomerPreferences(db, { favoriteSalonIds });
}

/**
 * Dépôt d'un avis produit (achat vérifié requis : sous-commande expédiée
 * ou livrée du client, un seul avis par client et par produit). Met à
 * jour l'agrégat `rating`/`reviewCount` affiché du produit.
 */
export function addProductReview(
  db: HairyCutDatabase,
  input: {
    productId: string;
    rating: number;
    comment?: string;
    customerName?: string;
    customerPhone?: string;
    customerUserId?: string;
  }
): { db: HairyCutDatabase; review: ProductReview } {
  const product = db.products.find((prod) => prod.id === input.productId);
  if (!product) throw new Error('Produit introuvable.');
  const rating = Math.round(input.rating);
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    throw new Error('La note doit être comprise entre 1 et 5.');
  }
  const identity: ReviewCustomerIdentity = {
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    customerUserId: input.customerUserId,
  };
  const purchase = findReviewablePurchase(db, product.id, identity);
  if (!purchase) {
    throw new Error('Seuls les clients ayant reçu ce produit (expédié ou livré) peuvent laisser un avis.');
  }
  if (hasCustomerReviewed(db, product.id, identity)) {
    throw new Error('Vous avez déjà laissé un avis pour ce produit.');
  }
  const nowIso = new Date().toISOString();
  const review: ProductReview = {
    id: generateId('rev'),
    productId: product.id,
    establishmentId: product.establishmentId,
    orderId: purchase.order.id,
    customerName: input.customerName?.trim() || purchase.order.customerName,
    customerKey: reviewCustomerKey(identity),
    rating,
    comment: (input.comment ?? '').trim().slice(0, 500),
    createdAt: nowIso,
  };
  const aggregate = aggregateProductRating(product.rating, product.reviewCount, rating);
  const nextDb = appendAudit(
    {
      ...db,
      productReviews: [review, ...(db.productReviews ?? [])],
      products: db.products.map((prod) =>
        prod.id === product.id
          ? { ...prod, rating: aggregate.rating, reviewCount: aggregate.reviewCount, updatedAt: nowIso }
          : prod
      ),
    },
    {
      actorName: review.customerName,
      actorRole: 'customer',
      action: 'PRODUCT_REVIEW_CREATED',
      entityType: 'product',
      entityId: product.id,
      details: `Avis ${rating}/5 sur ${product.name}.`,
      establishmentId: product.establishmentId,
    }
  );
  return { db: nextDb, review };
}

export function toggleFavoriteProduct(db: HairyCutDatabase, productId: string): HairyCutDatabase {
  const current = getEffectiveCustomerPreferences(db);
  const exists = current.favoriteProductIds.includes(productId);
  const favoriteProductIds = exists
    ? current.favoriteProductIds.filter((id) => id !== productId)
    : [...current.favoriteProductIds, productId];
  return updateCustomerPreferences(db, { favoriteProductIds });
}





/* =============================================================================
 * Tâches récurrentes & PowerUps
 *
 * Chaque validation d'une occurrence de tâche récurrente rapporte des
 * PowerUps ⚡ à l'opérateur qui l'a accomplie (solde individuel, journalisé
 * dans powerUpLedger). Ces PowerUps se dépensent pour acheter un boost de
 * visibilité de l'établissement : le salon apparaît alors en tête de la
 * recherche publique, avec un badge « Salon boosté », pendant 24 h
 * (les achats successifs prolongent la durée restante).
 * ========================================================================== */

export const VISIBILITY_BOOST_COST_POWERUPS = 30;
export const VISIBILITY_BOOST_DURATION_HOURS = 24;

export const POWERUP_LEVELS: { minEarned: number; label: string }[] = [
  { minEarned: 0, label: 'Apprenti' },
  { minEarned: 50, label: 'Confirmé' },
  { minEarned: 150, label: 'Expert' },
  { minEarned: 300, label: 'Star du salon' },
  { minEarned: 600, label: 'Maître des routines' },
  { minEarned: 1000, label: 'Légende HairyCut' },
];

export const TASK_TEMPLATES: RecurringTaskTemplate[] = [
  {
    id: 'tpl_ouverture',
    title: 'Ouverture du salon',
    description: 'Postes préparés, accueil prêt et planning du jour vérifié avant l’arrivée des clients.',
    recurrence: 'daily',
    powerUpsReward: 3,
  },
  {
    id: 'tpl_nettoyage',
    title: 'Nettoyage & désinfection',
    description: 'Sols, postes de travail, sanitaires et linge remis en état de service.',
    recurrence: 'daily',
    powerUpsReward: 4,
  },
  {
    id: 'tpl_stock_alertes',
    title: 'Contrôle des alertes stock',
    description: 'Revue des produits en alerte et signalement des réassorts nécessaires.',
    recurrence: 'daily',
    powerUpsReward: 4,
  },
  {
    id: 'tpl_point_caisse',
    title: 'Point caisse du soir',
    description: 'Rapprochement des encaissements du jour et signalement de tout écart.',
    recurrence: 'daily',
    powerUpsReward: 5,
  },
  {
    id: 'tpl_inventaire',
    title: 'Inventaire hebdomadaire',
    description: 'Comptage des produits de la boutique et ajustement des quantités en stock.',
    recurrence: 'weekly',
    weekday: 6,
    powerUpsReward: 12,
  },
  {
    id: 'tpl_reseaux_sociaux',
    title: 'Contenu réseaux sociaux',
    description: 'Publication d’une réalisation du salon et réponse aux messages reçus.',
    recurrence: 'weekly',
    weekday: 3,
    powerUpsReward: 10,
  },
  {
    id: 'tpl_reunion_equipe',
    title: 'Réunion d’équipe',
    description: 'Retour sur la période, objectifs et organisation des roulements.',
    recurrence: 'monthly',
    dayOfMonth: 5,
    powerUpsReward: 15,
  },
  {
    id: 'tpl_maintenance',
    title: 'Maintenance du matériel',
    description: 'Contrôle des tondeuses, bacs de lavage et climatisation ; dépannage courant.',
    recurrence: 'monthly',
    dayOfMonth: 1,
    powerUpsReward: 20,
  },
];

const TASK_WEEKDAY_LABELS_FR = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];

function parseTaskDate(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map((part) => Number.parseInt(part, 10));
  return new Date(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0);
}

function toTaskIsoDate(date: Date): string {
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function addDaysToTaskDate(isoDate: string, days: number): string {
  const dt = parseTaskDate(isoDate);
  dt.setDate(dt.getDate() + days);
  return toTaskIsoDate(dt);
}

export function taskRecurrenceLabel(
  task: Pick<RecurringTask, 'recurrence' | 'weekday' | 'dayOfMonth'>
): string {
  if (task.recurrence === 'daily') return 'Quotidienne';
  if (task.recurrence === 'weekly') {
    return `Chaque ${TASK_WEEKDAY_LABELS_FR[task.weekday ?? 1].toLowerCase()}`;
  }
  return `Le ${task.dayOfMonth ?? 1} du mois`;
}

export function isTaskDueOn(
  task: Pick<RecurringTask, 'recurrence' | 'weekday' | 'dayOfMonth'>,
  isoDate: string
): boolean {
  const dt = parseTaskDate(isoDate);
  if (task.recurrence === 'daily') return true;
  if (task.recurrence === 'weekly') return task.weekday !== undefined && dt.getDay() === task.weekday;
  const lastDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
  return dt.getDate() === Math.min(task.dayOfMonth ?? 1, lastDay);
}

/**
 * Occurrences encore validables à la date donnée : aujourd'hui et hier pour
 * une tâche quotidienne ; la plus récente échéance (en retard toléré jusqu'à
 * la suivante) pour l'hebdomadaire et le mensuel.
 */
function completableOccurrenceDates(task: RecurringTask, todayIso: string): string[] {
  if (task.recurrence === 'daily') return [addDaysToTaskDate(todayIso, -1), todayIso];
  const lookbackDays = task.recurrence === 'weekly' ? 7 : 32;
  const dueDates: string[] = [];
  for (let back = lookbackDays; back >= 0; back -= 1) {
    const candidate = addDaysToTaskDate(todayIso, -back);
    if (isTaskDueOn(task, candidate)) dueDates.push(candidate);
  }
  return dueDates.slice(-1);
}

export interface TaskOccurrenceView {
  task: RecurringTask;
  occurrenceDate: string;
  status: 'due' | 'overdue' | 'done';
  completion?: TaskCompletion;
}

export function listTaskOccurrences(
  db: HairyCutDatabase,
  establishmentId: string,
  todayIso: string
): TaskOccurrenceView[] {
  const completions = db.taskCompletions ?? [];
  const views: TaskOccurrenceView[] = [];
  for (const task of (db.recurringTasks ?? []).filter(
    (t) => t.establishmentId === establishmentId && t.active
  )) {
    for (const occurrenceDate of completableOccurrenceDates(task, todayIso)) {
      const completion = completions.find(
        (c) => c.taskId === task.id && c.occurrenceDate === occurrenceDate
      );
      views.push({
        task,
        occurrenceDate,
        completion,
        status: completion ? 'done' : occurrenceDate === todayIso ? 'due' : 'overdue',
      });
    }
  }
  const statusRank: Record<TaskOccurrenceView['status'], number> = { due: 0, overdue: 1, done: 2 };
  return views.sort(
    (a, b) =>
      statusRank[a.status] - statusRank[b.status] ||
      a.occurrenceDate.localeCompare(b.occurrenceDate) ||
      a.task.title.localeCompare(b.task.title)
  );
}

export function countPendingTaskOccurrences(
  db: HairyCutDatabase,
  establishmentId: string,
  todayIso: string
): number {
  return listTaskOccurrences(db, establishmentId, todayIso).filter((v) => v.status !== 'done')
    .length;
}

export function getPowerUpBalance(db: HairyCutDatabase, staffId: string): number {
  return (db.powerUpLedger ?? [])
    .filter((entry) => entry.staffId === staffId)
    .reduce((sum, entry) => sum + entry.amount, 0);
}

export function getOperatorPowerUpStats(
  db: HairyCutDatabase,
  staffId: string
): { balance: number; totalEarned: number; level: number; levelLabel: string; nextLevelAt: number | null } {
  const entries = (db.powerUpLedger ?? []).filter((entry) => entry.staffId === staffId);
  const totalEarned = entries
    .filter((entry) => entry.amount > 0)
    .reduce((sum, entry) => sum + entry.amount, 0);
  let levelIndex = 0;
  POWERUP_LEVELS.forEach((lvl, idx) => {
    if (totalEarned >= lvl.minEarned) levelIndex = idx;
  });
  return {
    balance: entries.reduce((sum, entry) => sum + entry.amount, 0),
    totalEarned,
    level: levelIndex + 1,
    levelLabel: POWERUP_LEVELS[levelIndex].label,
    nextLevelAt: POWERUP_LEVELS[levelIndex + 1]?.minEarned ?? null,
  };
}

/** Nombre de jours consécutifs (se terminant aujourd'hui ou hier) avec au moins une validation. */
export function computeCompletionStreak(
  db: HairyCutDatabase,
  staffId: string,
  todayIso: string
): number {
  const activityDates = new Set(
    (db.taskCompletions ?? [])
      .filter((c) => c.completedByStaffId === staffId)
      .map((c) => c.completedAt.slice(0, 10))
  );
  let cursor = todayIso;
  if (!activityDates.has(cursor)) cursor = addDaysToTaskDate(cursor, -1);
  let streak = 0;
  while (activityDates.has(cursor)) {
    streak += 1;
    cursor = addDaysToTaskDate(cursor, -1);
  }
  return streak;
}

export function activateTaskTemplate(
  db: HairyCutDatabase,
  establishmentId: string,
  templateId: string,
  actorName: string,
  actorRole: string
): HairyCutDatabase {
  const template = TASK_TEMPLATES.find((t) => t.id === templateId);
  if (!template) throw new Error('Modèle de tâche introuvable.');
  const tasks = db.recurringTasks ?? [];
  if (tasks.some((t) => t.establishmentId === establishmentId && t.templateId === template.id && t.active)) {
    return db;
  }
  const task: RecurringTask = {
    id: generateId('rtk'),
    establishmentId,
    title: template.title,
    description: template.description,
    recurrence: template.recurrence,
    weekday: template.weekday,
    dayOfMonth: template.dayOfMonth,
    powerUpsReward: template.powerUpsReward,
    templateId: template.id,
    active: true,
    createdAt: new Date().toISOString(),
  };
  return appendAudit(
    { ...db, recurringTasks: [task, ...tasks] },
    {
      actorName,
      actorRole,
      action: 'TASK_TEMPLATE_ACTIVATED',
      entityType: 'recurring_task',
      entityId: task.title,
      details: `Routine prédéfinie activée : « ${task.title} » (${taskRecurrenceLabel(task).toLowerCase()}, +${task.powerUpsReward} ⚡).`,
      establishmentId,
    }
  );
}

export interface CreateRecurringTaskInput {
  establishmentId: string;
  title: string;
  description?: string;
  recurrence: TaskRecurrence;
  weekday?: number;
  dayOfMonth?: number;
  assigneeStaffId?: string;
  powerUpsReward: number;
  createdByStaffId?: string;
  actorName: string;
  actorRole: string;
}

export function createCustomRecurringTask(
  db: HairyCutDatabase,
  input: CreateRecurringTaskInput
): HairyCutDatabase {
  const title = input.title.trim();
  if (title.length < 3) throw new Error('Le titre de la tâche doit contenir au moins 3 caractères.');
  const recurrence = input.recurrence;
  const weekday =
    recurrence === 'weekly'
      ? Math.min(6, Math.max(0, Math.round(input.weekday ?? 1)))
      : undefined;
  const dayOfMonth =
    recurrence === 'monthly' ? Math.min(28, Math.max(1, Math.round(input.dayOfMonth ?? 1))) : undefined;
  const powerUpsReward = Math.min(100, Math.max(1, Math.round(input.powerUpsReward || 1)));
  const task: RecurringTask = {
    id: generateId('rtk'),
    establishmentId: input.establishmentId,
    title,
    description: (input.description ?? '').trim(),
    recurrence,
    weekday,
    dayOfMonth,
    assigneeStaffId: input.assigneeStaffId || undefined,
    powerUpsReward,
    active: true,
    createdByStaffId: input.createdByStaffId,
    createdAt: new Date().toISOString(),
  };
  return appendAudit(
    { ...db, recurringTasks: [task, ...(db.recurringTasks ?? [])] },
    {
      actorName: input.actorName,
      actorRole: input.actorRole,
      action: 'TASK_CREATED',
      entityType: 'recurring_task',
      entityId: task.title,
      details: `Tâche récurrente créée : « ${task.title} » (${taskRecurrenceLabel(task).toLowerCase()}, +${task.powerUpsReward} ⚡).`,
      establishmentId: task.establishmentId,
    }
  );
}

export function setRecurringTaskActive(
  db: HairyCutDatabase,
  taskId: string,
  active: boolean,
  actorName: string,
  actorRole: string
): HairyCutDatabase {
  const tasks = db.recurringTasks ?? [];
  const task = tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Tâche introuvable.');
  return appendAudit(
    {
      ...db,
      recurringTasks: tasks.map((t) => (t.id === taskId ? { ...t, active } : t)),
    },
    {
      actorName,
      actorRole,
      action: active ? 'TASK_ACTIVATED' : 'TASK_DEACTIVATED',
      entityType: 'recurring_task',
      entityId: task.title,
      details: `Tâche « ${task.title} » ${active ? 'réactivée' : 'mise en pause'}.`,
      establishmentId: task.establishmentId,
    }
  );
}

export function deleteRecurringTask(
  db: HairyCutDatabase,
  taskId: string,
  actorName: string,
  actorRole: string
): HairyCutDatabase {
  const tasks = db.recurringTasks ?? [];
  const task = tasks.find((t) => t.id === taskId);
  if (!task) throw new Error('Tâche introuvable.');
  return appendAudit(
    { ...db, recurringTasks: tasks.filter((t) => t.id !== taskId) },
    {
      actorName,
      actorRole,
      action: 'TASK_DELETED',
      entityType: 'recurring_task',
      entityId: task.title,
      details: `Tâche récurrente supprimée : « ${task.title} » (l’historique des validations est conservé).`,
      establishmentId: task.establishmentId,
    }
  );
}

export function completeRecurringTask(
  db: HairyCutDatabase,
  input: {
    taskId: string;
    occurrenceDate: string;
    staffId: string;
    staffName: string;
    staffRole: string;
    todayIso: string;
    nowIso?: string;
  }
): HairyCutDatabase {
  const tasks = db.recurringTasks ?? [];
  const task = tasks.find((t) => t.id === input.taskId);
  if (!task || !task.active) throw new Error('Tâche introuvable ou mise en pause.');
  if (!completableOccurrenceDates(task, input.todayIso).includes(input.occurrenceDate)) {
    throw new Error('Cette occurrence ne peut plus être validée (échéance dépassée).');
  }
  const completions = db.taskCompletions ?? [];
  if (completions.some((c) => c.taskId === task.id && c.occurrenceDate === input.occurrenceDate)) {
    throw new Error('Cette tâche a déjà été validée pour cette date.');
  }
  const onTime = input.occurrenceDate === input.todayIso;
  const earned = onTime ? task.powerUpsReward : Math.max(1, Math.ceil(task.powerUpsReward / 2));
  const nowIso = input.nowIso ?? new Date().toISOString();
  const completion: TaskCompletion = {
    id: generateId('tsk'),
    taskId: task.id,
    establishmentId: task.establishmentId,
    occurrenceDate: input.occurrenceDate,
    completedByStaffId: input.staffId,
    completedAt: nowIso,
    onTime,
    powerUpsEarned: earned,
  };
  const ledger = db.powerUpLedger ?? [];
  const balanceAfter = getPowerUpBalance(db, input.staffId) + earned;
  const entry: PowerUpLedgerEntry = {
    id: generateId('pup'),
    staffId: input.staffId,
    establishmentId: task.establishmentId,
    kind: 'task_reward',
    amount: earned,
    balanceAfter,
    label: `« ${task.title} » validée`,
    taskCompletionId: completion.id,
    createdAt: nowIso,
  };
  return appendAudit(
    {
      ...db,
      taskCompletions: [completion, ...completions],
      powerUpLedger: [entry, ...ledger],
    },
    {
      actorName: input.staffName,
      actorRole: input.staffRole,
      action: 'TASK_COMPLETED',
      entityType: 'recurring_task',
      entityId: task.title,
      details: `« ${task.title} » validée pour le ${input.occurrenceDate} : +${earned} ⚡ pour ${input.staffName}${onTime ? '' : ' (en retard, récompense réduite)'}.`,
      establishmentId: task.establishmentId,
    }
  );
}

export function getActiveBoost(
  db: HairyCutDatabase,
  establishmentId: string,
  now: Date = new Date()
): EstablishmentBoost | undefined {
  const nowMs = now.getTime();
  return (db.establishmentBoosts ?? [])
    .filter((b) => b.establishmentId === establishmentId && new Date(b.expiresAt).getTime() > nowMs)
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))[0];
}

export function isSalonBoosted(
  db: HairyCutDatabase,
  establishmentId: string,
  now: Date = new Date()
): boolean {
  return Boolean(getActiveBoost(db, establishmentId, now));
}

export function purchaseVisibilityBoost(
  db: HairyCutDatabase,
  input: {
    establishmentId: string;
    staffId: string;
    staffName: string;
    staffRole: string;
    nowIso?: string;
  }
): HairyCutDatabase {
  const now = input.nowIso ? new Date(input.nowIso) : new Date();
  const balance = getPowerUpBalance(db, input.staffId);
  if (balance < VISIBILITY_BOOST_COST_POWERUPS) {
    throw new Error(
      `Solde insuffisant : il manque ${VISIBILITY_BOOST_COST_POWERUPS - balance} ⚡ pour booster le salon.`
    );
  }
  const activeBoost = getActiveBoost(db, input.establishmentId, now);
  const startsAt =
    activeBoost && new Date(activeBoost.expiresAt).getTime() > now.getTime()
      ? new Date(activeBoost.expiresAt)
      : now;
  const boost: EstablishmentBoost = {
    id: generateId('bst'),
    establishmentId: input.establishmentId,
    activatedByStaffId: input.staffId,
    activatedAt: now.toISOString(),
    expiresAt: new Date(startsAt.getTime() + VISIBILITY_BOOST_DURATION_HOURS * 3600 * 1000).toISOString(),
    costPowerUps: VISIBILITY_BOOST_COST_POWERUPS,
    durationHours: VISIBILITY_BOOST_DURATION_HOURS,
  };
  const ledger = db.powerUpLedger ?? [];
  const entry: PowerUpLedgerEntry = {
    id: generateId('pup'),
    staffId: input.staffId,
    establishmentId: input.establishmentId,
    kind: 'boost_purchase',
    amount: -VISIBILITY_BOOST_COST_POWERUPS,
    balanceAfter: balance - VISIBILITY_BOOST_COST_POWERUPS,
    label: `Boost de visibilité du salon (${VISIBILITY_BOOST_DURATION_HOURS} h)`,
    boostId: boost.id,
    createdAt: now.toISOString(),
  };
  return appendAudit(
    {
      ...db,
      establishmentBoosts: [boost, ...(db.establishmentBoosts ?? [])],
      powerUpLedger: [entry, ...ledger],
    },
    {
      actorName: input.staffName,
      actorRole: input.staffRole,
      action: 'VISIBILITY_BOOST_PURCHASED',
      entityType: 'establishment_boost',
      entityId: input.establishmentId,
      details: `Boost de visibilité activé pour 24 h (−${VISIBILITY_BOOST_COST_POWERUPS} ⚡, solde de ${input.staffName} : ${balance - VISIBILITY_BOOST_COST_POWERUPS} ⚡).`,
      establishmentId: input.establishmentId,
    }
  );
}

/* =============================================================================
 * Accès personnalisés du Gérant
 *
 * Le Propriétaire restreint les fonctionnalités ouvertes au Gérant
 * (« manager ») : la liste enregistrée ne peut jamais dépasser la matrice
 * du rôle (voir hasPermission dans config/permissions). Un tableau vide
 * signifie qu'aucun accès n'est accordé.
 * ========================================================================== */

export function updateStaffPermissionGrants(
  db: HairyCutDatabase,
  staffId: string,
  grantedPermissions: Permission[],
  actorName: string,
  actorRole: string
): HairyCutDatabase {
  if (actorRole !== 'owner') {
    throw new Error('Seul le propriétaire peut modifier les accès du gérant.');
  }
  const staff = db.staff.find((m) => m.id === staffId);
  if (!staff) throw new Error('Membre introuvable.');
  if (staff.role !== 'manager') {
    throw new Error('Les accès personnalisés ne concernent que le rôle Gérant.');
  }
  const customPermissions = [...new Set(grantedPermissions)];
  const grantedLabels = customPermissions.map((p) => PERMISSION_LABELS[p] ?? p).join(', ');
  return appendAudit(
    {
      ...db,
      staff: db.staff.map((m) => (m.id === staffId ? { ...m, customPermissions } : m)),
    },
    {
      actorName,
      actorRole,
      action: 'STAFF_PERMISSIONS_UPDATED',
      entityType: 'staff',
      entityId: staff.fullName,
      details: `Accès du gérant ${staff.fullName} définis par le propriétaire : ${customPermissions.length} fonctionnalité(s) autorisée(s)${grantedLabels ? ` (${grantedLabels})` : ' (aucune)'}.`,
      establishmentId: staff.establishmentId,
    }
  );
}

/**
 * Annonce SuperAdmin affichée en bannière dans les tableaux de bord salon
 * (ou `null` pour la retirer). Le titre/message sont bornés ; l'horodatage
 * est posé ici. Aucun autre réglage n'est touché.
 */
export function updatePlatformAnnouncement(
  db: HairyCutDatabase,
  announcement: Omit<PlatformAnnouncement, 'updatedAt'> | null
): HairyCutDatabase {
  const { announcement: _previous, ...settingsWithoutAnnouncement } = db.platformSettings;
  return {
    ...db,
    platformSettings: {
      ...settingsWithoutAnnouncement,
      ...(announcement
        ? {
            announcement: {
              title: announcement.title.trim().slice(0, 120),
              message: announcement.message.trim().slice(0, 500),
              level: announcement.level === 'warning' ? 'warning' as const : 'info' as const,
              active: announcement.active === true,
              updatedAt: new Date().toISOString(),
            },
          }
        : {}),
    },
  };
}
