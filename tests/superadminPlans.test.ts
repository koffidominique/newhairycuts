import { describe, expect, it } from 'vitest';
import { createSeedDatabase } from '../src/data/seedData';
import { updateSubscriptionPlan } from '../src/services/hairycutStore';
import { lowestPlanWithFeature, resolvePlanFeatures } from '../src/domain/featureCatalog';

describe('Catalogue SuperAdmin : édition versionnée et journalisée (Phase 5)', () => {
  it('chaque modification incrémente la version, horodate et journalise (audit)', () => {
    const seed = createSeedDatabase();
    const proBefore = seed.plans.find((p) => p.id === 'pro')!;
    expect(proBefore.version ?? 1).toBe(1);

    const updated = updateSubscriptionPlan(seed, 'pro', { monthlyPriceXof: 31_000 });
    const proAfter = updated.plans.find((p) => p.id === 'pro')!;
    expect(proAfter.monthlyPriceXof).toBe(31_000);
    expect(proAfter.version).toBe((proBefore.version ?? 1) + 1);
    expect(proAfter.updatedAt).toBeTruthy();

    const audit = updated.auditLogs.find(
      (entry) => entry.action === 'PLAN_UPDATED' && entry.entityId === 'pro'
    );
    expect(audit).toBeDefined();
    expect(audit?.actorRole).toBe('super_admin');

    const updatedAgain = updateSubscriptionPlan(updated, 'pro', { maxManagerAccounts: 5 });
    expect(updatedAgain.plans.find((p) => p.id === 'pro')?.version).toBe((proBefore.version ?? 1) + 2);
  });

  it('la matrice de fonctionnalités éditée fait foi (drapeaux legacy synchronisés par l’UI)', () => {
    const seed = createSeedDatabase();
    const updated = updateSubscriptionPlan(seed, 'essentiel', {
      features: ['pos', 'team.basic', 'marketplace'],
      marketplaceEnabled: true,
      advancedReportsEnabled: false,
    });
    const essentiel = updated.plans.find((p) => p.id === 'essentiel')!;
    expect(resolvePlanFeatures(essentiel)).toContain('marketplace');
    expect(resolvePlanFeatures(essentiel)).not.toContain('reports.advanced');
  });

  it('un plan archivé ou masqué n’est jamais proposé comme plan d’entrée d’une fonctionnalité', () => {
    const seed = createSeedDatabase();
    const archived = updateSubscriptionPlan(
      updateSubscriptionPlan(seed, 'pro', { archived: true }),
      'reseau',
      {}
    );
    // Pro archivé → l’entrée marketplace devient Réseau.
    expect(lowestPlanWithFeature('marketplace', archived.plans)?.id).toBe('reseau');

    const proHidden = updateSubscriptionPlan(seed, 'pro', { visible: false });
    expect(lowestPlanWithFeature('marketplace', proHidden.plans)?.id).toBe('reseau');
  });

  it('le seed expose les paramètres commerciaux initiaux du catalogue', () => {
    const seed = createSeedDatabase();
    const byId = Object.fromEntries(seed.plans.map((p) => [p.id, p]));
    expect(byId.trial.monthlyPriceXof).toBe(0);
    expect(byId.trial.trialDays).toBe(14);
    expect(byId.trial.maxStaff).toBe(3);
    expect(byId.essentiel.monthlyPriceXof).toBe(9_900);
    expect(byId.pro.monthlyPriceXof).toBe(29_900);
    expect(byId.pro.recommended).toBe(true);
    expect(byId.reseau.monthlyPriceXof).toBe(69_900);
    expect(byId.reseau.maxManagerAccounts).toBe(15);
  });
});
