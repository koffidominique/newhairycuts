import { describe, expect, it } from 'vitest';
import {
  computeMarketplacePrice,
  computeOrderBreakdown,
  computeSettlement,
  DEFAULT_COMMERCIAL_SETTINGS,
  roundXof,
} from '../src/domain/pricing';
import {
  ADMIN_ROLE_PERMISSIONS,
  assertAccessToEstablishment,
  canAccessEstablishment,
  hasAdminPermission,
  hasEstablishmentPermission,
  normalizeEstablishmentRole,
  type AccessContext,
} from '../src/domain/permissions';
import {
  assertSlotAvailable,
  checkSlotAvailability,
  computeOccupiedRange,
  dayNameIso,
  DEFAULT_BOOKING_POLICY,
  listAvailableSlots,
  type AvailabilityInput,
} from '../src/domain/availability';
import {
  assertTransition,
  canTransition,
  ORDER_TRANSITIONS,
  PRODUCT_MODERATION_TRANSITIONS,
  SALON_APPLICATION_TRANSITIONS,
  SUBSCRIPTION_TRANSITIONS,
  WorkflowTransitionError,
} from '../src/domain/workflows';

describe('RoaDV2 §11 — Majoration commerciale de 40 % et comptabilité', () => {
  it('applique +40 % sur le prix de référence salon (5000 -> 7000, 10000 -> 14000)', () => {
    expect(computeMarketplacePrice(5000)).toEqual({
      vendorPriceXof: 5000,
      markupXof: 2000,
      publicPriceXof: 7000,
      markupPercent: 40,
      markupVersion: 1,
    });
    expect(computeMarketplacePrice(10000).publicPriceXof).toBe(14000);
    expect(DEFAULT_COMMERCIAL_SETTINGS.markupPercent).toBe(40);
  });

  it('calcule en entiers XOF sans dérive flottante et refuse un prix négatif', () => {
    expect(computeMarketplacePrice(3333).publicPriceXof).toBe(4666);
    expect(Number.isInteger(computeMarketplacePrice(1999).publicPriceXof)).toBe(true);
    expect(roundXof(10.5)).toBe(11);
    expect(() => computeMarketplacePrice(-1)).toThrow(/négatif/);
  });

  it('sépare strictement référence salon, majoration, livraison et net à reverser', () => {
    const { breakdown } = computeOrderBreakdown(
      [
        { productId: 'p1', establishmentId: 'est_1', vendorUnitPriceXof: 5000, qty: 1 },
        { productId: 'p2', establishmentId: 'est_2', vendorUnitPriceXof: 10000, qty: 2 },
      ],
      { deliveryFeeXof: 1500, paymentFeeXof: 200 }
    );
    expect(breakdown.vendorReferenceTotalXof).toBe(25000);
    expect(breakdown.platformMarkupTotalXof).toBe(10000);
    expect(breakdown.publicSubtotalXof).toBe(35000);
    expect(breakdown.totalDueXof).toBe(36700);
    expect(breakdown.vendorSettlementTotalXof).toBe(25000);
    expect(breakdown.platformGrossRevenueXof).toBe(11700);
    expect(breakdown.currency).toBe('XOF');
  });

  it('conserve un snapshot de version et ne réécrit pas les commandes existantes', () => {
    const v1 = { ...DEFAULT_COMMERCIAL_SETTINGS, version: 1, markupPercent: 40 };
    const v2 = { ...DEFAULT_COMMERCIAL_SETTINGS, version: 2, markupPercent: 50 };
    const first = computeMarketplacePrice(5000, v1);
    const second = computeMarketplacePrice(5000, v2);
    expect(first.publicPriceXof).toBe(7000);
    expect(second.publicPriceXof).toBe(7500);
    expect(first.markupVersion).toBe(1);
    expect(second.markupVersion).toBe(2);
  });

  it('calcule le solde restant à reverser après acompte, remboursement et frais', () => {
    const result = computeSettlement({
      vendorReferenceTotalXof: 25000,
      platformMarkupTotalXof: 10000,
      deliveryFeeXof: 1500,
      paymentFeeXof: 200,
      discountXof: 0,
      refundsXof: 5000,
      otherFeesXof: 0,
      vendorFeeChargesXof: 0,
      alreadySettledXof: 8000,
    });
    expect(result.netPayableXof).toBe(20000);
    expect(result.remainingXof).toBe(12000);
  });
});

describe('RoaDV2 §7.3 & §15.5 — Permissions et isolation', () => {
  const context: AccessContext = {
    userId: 'usr_1',
    memberships: [
      { establishmentId: 'est_a', organizationId: 'org_a', role: 'owner', active: true },
      { establishmentId: 'est_b', organizationId: 'org_b', role: 'stylist', active: true },
    ],
  };

  it('refuse l’accès aux données financières à un coiffeur', () => {
    expect(canAccessEstablishment(context, 'est_a', 'finance.view')).toBe(true);
    expect(canAccessEstablishment(context, 'est_b', 'finance.view')).toBe(false);
    expect(canAccessEstablishment(context, 'est_b', 'bookings.view')).toBe(true);
    expect(() => assertAccessToEstablishment(context, 'est_inconnu', 'dashboard.view')).toThrow(
      /hors périmètre/
    );
  });

  it('applique les permissions personnalisées en restriction uniquement', () => {
    const restricted: AccessContext = {
      userId: 'usr_2',
      memberships: [
        {
          establishmentId: 'est_a',
          organizationId: 'org_a',
          role: 'owner',
          customPermissions: ['dashboard.view'],
          active: true,
        },
      ],
    };
    expect(canAccessEstablishment(restricted, 'est_a', 'dashboard.view')).toBe(true);
    expect(canAccessEstablishment(restricted, 'est_a', 'finance.view')).toBe(false);
  });

  it('bloque les administrateurs spécialisés hors de leur périmètre', () => {
    expect(hasAdminPermission('product_moderator', 'admin.products.moderate')).toBe(true);
    expect(hasAdminPermission('product_moderator', 'admin.settlements.manage')).toBe(false);
    expect(hasAdminPermission('finance_manager', 'admin.settlements.manage')).toBe(true);
    expect(hasAdminPermission('finance_manager', 'admin.salons.suspend')).toBe(false);
    expect(ADMIN_ROLE_PERMISSIONS.super_admin.length).toBeGreaterThan(
      ADMIN_ROLE_PERMISSIONS.cms_editor.length
    );
    expect(normalizeEstablishmentRole('HAIRDRESSER')).toBe('stylist');
    expect(normalizeEstablishmentRole('RECEPTIONIST')).toBe('receptionist');
    expect(hasEstablishmentPermission('receptionist', 'bookings.create')).toBe(true);
    expect(hasEstablishmentPermission('receptionist', 'sales.refund')).toBe(false);
  });
});

describe('RoaDV2 §8.2 — Moteur de disponibilités', () => {
  const now = new Date('2026-12-29T10:00:00.000Z'); // Mardi
  const base: AvailabilityInput = {
    date: '2026-12-30', // Mercredi
    requestedStart: '11:00',
    now,
    service: { name: 'Coupe classique', durationMin: 30, prepMin: 5, cleanupMin: 5 },
    openingHours: [
      { day: 'Lundi', open: '09:00', close: '20:00', closed: false },
      { day: 'Mardi', open: '09:00', close: '20:00', closed: false },
      { day: 'Mercredi', open: '09:00', close: '20:00', closed: false },
      { day: 'Jeudi', open: '09:00', close: '20:00', closed: false },
      { day: 'Vendredi', open: '09:00', close: '20:00', closed: false },
      { day: 'Samedi', open: '09:00', close: '20:00', closed: false },
      { day: 'Dimanche', open: '09:00', close: '20:00', closed: false },
    ],
    staffSchedules: [{ staffId: 'stf_1', dayOfWeek: 3, start: '09:00', end: '18:00', off: false }],
    absences: [],
    workstations: [{ id: 'ws_1', establishmentId: 'est_1', name: 'Fauteuil 1', type: 'chair', status: 'available' }],
    existingBookings: [],
    policy: DEFAULT_BOOKING_POLICY,
    staffId: 'stf_1',
    workstationId: 'ws_1',
  };

  it('inclut la préparation et le nettoyage dans l’intervalle occupé', () => {
    expect(computeOccupiedRange('11:00', base.service)).toEqual({
      serviceStartMin: 660,
      serviceEndMin: 690,
      occupiedStartMin: 655,
      occupiedEndMin: 695,
    });
    expect(dayNameIso('2026-12-30')).toBe('Mercredi');
    expect(checkSlotAvailability(base).available).toBe(true);
  });

  it('refuse un créneau hors horaires, en dehors du planning ou avec un conflit', () => {
    expect(checkSlotAvailability({ ...base, requestedStart: '08:50' }).reasons.join(' ')).toMatch(
      /horaires d'ouverture/i
    );
    expect(
      checkSlotAvailability({
        ...base,
        absences: [{ staffId: 'stf_1', date: '2026-12-30', reason: 'Congé' }],
      }).reasons.join(' ')
    ).toMatch(/absent/);
    expect(
      checkSlotAvailability({
        ...base,
        existingBookings: [
          { id: 'bk_1', date: '2026-12-30', startMin: 680, endMin: 700, staffId: 'stf_1' },
        ],
      }).reasons.join(' ')
    ).toMatch(/déjà occupé/);
    expect(
      checkSlotAvailability({
        ...base,
        existingBookings: [
          { id: 'bk_2', date: '2026-12-30', startMin: 680, endMin: 700, workstationId: 'ws_1' },
        ],
        staffId: undefined,
      }).reasons.join(' ')
    ).toMatch(/poste .* déjà occupé/);
  });

  it('applique le délai minimum et refuse les jours de fermeture', () => {
    expect(
      checkSlotAvailability({ ...base, date: '2026-12-29', requestedStart: '10:30' }).reasons.join(' ')
    ).toMatch(/Délai minimum/);
    expect(
      checkSlotAvailability({
        ...base,
        openingHours: base.openingHours.map((h) =>
          h.day === 'Mercredi' ? { ...h, closed: true } : h
        ),
      }).reasons.join(' ')
    ).toMatch(/fermé/);
    expect(() =>
      assertSlotAvailable({
        ...base,
        policy: { ...DEFAULT_BOOKING_POLICY, minAdvanceMinutes: 60 * 48 },
      })
    ).toThrow(/Délai minimum/);
  });

  it('liste les créneaux libres en pas de 30 minutes', () => {
    const slots = listAvailableSlots({
      ...base,
      openingHours: base.openingHours.map((h) =>
        h.day === 'Mercredi' ? { ...h, open: '11:00', close: '12:00' } : h
      ),
    });
    expect(slots).toEqual([
      { startTime: '11:05', endTime: '11:35', staffId: 'stf_1', workstationId: 'ws_1' },
    ]);
  });
});

describe('RoaDV2 — Machines à états', () => {
  it('autorise les transitions métier valides et refuse les sauts illégaux', () => {
    expect(canTransition(SALON_APPLICATION_TRANSITIONS, 'PENDING_REVIEW', 'APPROVED')).toBe(true);
    expect(canTransition(SALON_APPLICATION_TRANSITIONS, 'REJECTED', 'APPROVED')).toBe(false);
    expect(canTransition(PRODUCT_MODERATION_TRANSITIONS, 'CHANGES_REQUESTED', 'PENDING_REVIEW')).toBe(true);
    expect(canTransition(ORDER_TRANSITIONS, 'DELIVERED', 'REFUNDED')).toBe(false);
    expect(canTransition(ORDER_TRANSITIONS, 'DELIVERED', 'RETURN_REQUESTED')).toBe(true);
    expect(canTransition(SUBSCRIPTION_TRANSITIONS, 'GRACE_PERIOD', 'ACTIVE')).toBe(true);
    expect(() => assertTransition('commande', ORDER_TRANSITIONS, 'PENDING', 'DELIVERED')).toThrow(
      WorkflowTransitionError
    );
  });
});
