import { describe, expect, it } from 'vitest';
import {
  estimateQueueWaitMinutes,
  findCustomerByPhone,
  getCustomerTier,
  resolveQueueCustomerTier,
  sortQueueWaiting,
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

describe('Ordre d’appel de la file', () => {
  const ticket = (id: string, patch: Record<string, unknown> = {}) => ({
    id,
    status: 'WAITING',
    priority: false,
    effectiveAt: null,
    checkedInAt: null,
    createdAt: '2026-03-31T10:00:00Z',
    ...patch,
  });

  it('temps effectif d’abord (comme le serveur), puis priorité, puis fidélité, puis ancienneté', () => {
    const tiers: Record<string, 'VIP' | 'Fidèle' | 'Régulier' | 'Nouveau' | null> = {
      t_early: 'Nouveau',
      t_priority: 'Nouveau',
      t_vip: 'VIP',
      t_fidele: 'Fidèle',
      t_late: 'VIP',
    };
    const sorted = sortQueueWaiting(
      [
        ticket('t_fidele', { effectiveAt: '2026-03-31T10:30:00Z', createdAt: '2026-03-31T10:30:00Z' }),
        ticket('t_late', { effectiveAt: '2026-03-31T11:00:00Z', priority: true, createdAt: '2026-03-31T11:00:00Z' }),
        ticket('t_vip', { effectiveAt: '2026-03-31T10:30:00Z', createdAt: '2026-03-31T10:31:00Z' }),
        ticket('t_priority', { effectiveAt: '2026-03-31T10:30:00Z', priority: true, createdAt: '2026-03-31T10:32:00Z' }),
        ticket('t_early', { effectiveAt: '2026-03-31T10:00:00Z', createdAt: '2026-03-31T10:00:00Z' }),
      ],
      (t) => tiers[t.id] ?? null
    );
    // t_early : temps effectif le plus ancien, devant tout le monde.
    // À 10:30 : la prioritaire d'abord, puis VIP avant Fidèle (fidélité en départage).
    // t_late : prioritaire mais temps effectif postérieur → derrière le groupe de 10:30.
    expect(sorted.map((t) => t.id)).toEqual(['t_early', 't_priority', 't_vip', 't_fidele', 't_late']);
  });

  it('sans temps effectif : repli sur l’arrivée puis la création, liste non mutée', () => {
    const input = [
      ticket('b', { createdAt: '2026-03-31T10:05:00Z' }),
      ticket('a', { createdAt: '2026-03-31T10:00:00Z' }),
    ];
    const sorted = sortQueueWaiting(input, () => null);
    expect(sorted.map((t) => t.id)).toEqual(['a', 'b']);
    expect(input.map((t) => t.id)).toEqual(['b', 'a']);
  });
});
