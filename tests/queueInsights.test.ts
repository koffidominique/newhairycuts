import { describe, expect, it } from 'vitest';
import {
  estimateQueueWaitMinutes,
  findCustomerByPhone,
  getCustomerTier,
  resolveQueueCustomerTier,
} from '../src/domain/queueInsights';
import type { CustomerRecord } from '../src/types/domain';

function customerFixture(overrides: Partial<CustomerRecord>): CustomerRecord {
  return {
    id: 'cus_1',
    establishmentId: 'est_1',
    fullName: 'Aya Konan',
    phone: '+225 07 08 09 10 11',
    email: '',
    loyaltyPoints: 0,
    totalVisits: 0,
    totalSpentXof: 0,
    notes: '',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('Niveaux de fidélité client', () => {
  it('seuils VIP / Fidèle / Régulier / Nouveau', () => {
    expect(getCustomerTier(customerFixture({ totalVisits: 8 }))).toBe('VIP');
    expect(getCustomerTier(customerFixture({ totalSpentXof: 100_000 }))).toBe('VIP');
    expect(getCustomerTier(customerFixture({ loyaltyPoints: 500 }))).toBe('VIP');
    expect(getCustomerTier(customerFixture({ totalVisits: 7 }))).toBe('Fidèle');
    expect(getCustomerTier(customerFixture({ totalSpentXof: 40_000 }))).toBe('Fidèle');
    expect(getCustomerTier(customerFixture({ loyaltyPoints: 200 }))).toBe('Fidèle');
    expect(getCustomerTier(customerFixture({ totalVisits: 2 }))).toBe('Régulier');
    expect(getCustomerTier(customerFixture({ totalSpentXof: 15_000 }))).toBe('Régulier');
    expect(getCustomerTier(customerFixture({ totalVisits: 1 }))).toBe('Nouveau');
    expect(getCustomerTier(customerFixture({}))).toBe('Nouveau');
  });

  it('retrouve la fiche par téléphone tolérant aux formats, puis par nom', () => {
    const customers = [customerFixture({ id: 'cus_vip', totalVisits: 12 })];
    expect(findCustomerByPhone(customers, '0708091011')?.id).toBe('cus_vip');
    expect(findCustomerByPhone(customers, '+2250708091011')?.id).toBe('cus_vip');
    expect(findCustomerByPhone(customers, '07 08 09 10 11')?.id).toBe('cus_vip');
    expect(findCustomerByPhone(customers, '0102030405')).toBeNull();
    expect(findCustomerByPhone(customers, '')).toBeNull();

    const resolved = resolveQueueCustomerTier(customers, { phone: 'inconnu', fullName: ' aya konan ' });
    expect(resolved?.tier).toBe('VIP');
    expect(resolveQueueCustomerTier(customers, { phone: '0102030405', fullName: 'Inconnue' })).toBeNull();
  });
});

describe('Estimation du temps d’attente en file', () => {
  it('prend en compte la position et la parallélisation des coiffeurs', () => {
    expect(estimateQueueWaitMinutes({ waitingAhead: 0, averageServiceMinutes: 30, parallelStylists: 1 })).toBe(30);
    expect(estimateQueueWaitMinutes({ waitingAhead: 0, averageServiceMinutes: 30, parallelStylists: 2 })).toBe(15);
    expect(estimateQueueWaitMinutes({ waitingAhead: 3, averageServiceMinutes: 30, parallelStylists: 2 })).toBe(60);
    expect(estimateQueueWaitMinutes({ waitingAhead: 5, averageServiceMinutes: 20, parallelStylists: 3 })).toBe(40);
  });

  it('sans historique exploitable : aucune estimation plutôt qu’un chiffre inventé', () => {
    expect(estimateQueueWaitMinutes({ waitingAhead: 2, averageServiceMinutes: null, parallelStylists: 2 })).toBeNull();
    expect(estimateQueueWaitMinutes({ waitingAhead: 2, averageServiceMinutes: 0, parallelStylists: 2 })).toBeNull();
    // Valeurs aberrantes bornées : jamais négatif, parallélisme ≥ 1.
    expect(estimateQueueWaitMinutes({ waitingAhead: -3, averageServiceMinutes: 30, parallelStylists: 0 })).toBe(30);
  });
});
