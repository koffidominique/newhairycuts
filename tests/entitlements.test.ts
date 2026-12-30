import { describe, expect, it } from 'vitest';
import {
  ALL_FEATURE_KEYS,
  PLAN_CATALOG,
  getPlanCatalogEntry,
  lowestPlanWithFeature,
  resolvePlanFeatures,
} from '../src/domain/featureCatalog';
import {
  countOrganizationEstablishments,
  countOrganizationManagers,
  countOrganizationStaff,
  getOrganizationEntitlements,
  isFeatureEnabled,
  isQuotaAvailable,
} from '../src/domain/entitlements';
import type { HairyCutDatabase, Organization, StaffMember, SubscriptionPlan } from '../src/types/domain';

function planFixture(overrides: Partial<SubscriptionPlan> = {}): SubscriptionPlan {
  const base = PLAN_CATALOG.find((p) => p.id === 'pro')!;
  return {
    id: base.id,
    name: base.name,
    description: base.description,
    monthlyPriceXof: base.monthlyPriceXof,
    trialDays: base.trialDays,
    maxEstablishments: base.maxEstablishments,
    maxStaff: base.maxStaff,
    maxManagerAccounts: base.maxManagerAccounts,
    marketplaceEnabled: base.marketplaceEnabled,
    advancedReportsEnabled: base.advancedReportsEnabled,
    visible: base.visible,
    sortOrder: base.sortOrder,
    features: [...base.features],
    ...overrides,
  };
}

describe('Catalogue des plans (paramètres commerciaux initiaux)', () => {
  it('expose les 4 plans avec prix, durées d’essai et quotas attendus', () => {
    expect(PLAN_CATALOG.map((p) => p.id)).toEqual(['trial', 'essentiel', 'pro', 'reseau']);
    const byId = Object.fromEntries(PLAN_CATALOG.map((p) => [p.id, p]));

    expect(byId.trial.monthlyPriceXof).toBe(0);
    expect(byId.trial.trialDays).toBe(14);
    expect(byId.trial.maxEstablishments).toBe(1);
    expect(byId.trial.maxStaff).toBe(3);
    expect(byId.trial.maxManagerAccounts).toBe(1);

    expect(byId.essentiel.monthlyPriceXof).toBe(9_900);
    expect(byId.essentiel.maxEstablishments).toBe(1);
    expect(byId.essentiel.maxStaff).toBe(6);
    expect(byId.essentiel.maxManagerAccounts).toBe(1);

    expect(byId.pro.monthlyPriceXof).toBe(29_900);
    expect(byId.pro.maxEstablishments).toBe(3);
    expect(byId.pro.maxStaff).toBe(20);
    expect(byId.pro.maxManagerAccounts).toBe(3);
    expect(byId.pro.recommended).toBe(true);

    expect(byId.reseau.monthlyPriceXof).toBe(69_900);
    expect(byId.reseau.maxEstablishments).toBe(15);
    expect(byId.reseau.maxStaff).toBe(100);
    expect(byId.reseau.maxManagerAccounts).toBe(15);
  });

  it('répartit les fonctionnalités : marketplace et rapports avancés à partir de Pro', () => {
    const trial = getPlanCatalogEntry('trial')!;
    const essentiel = getPlanCatalogEntry('essentiel')!;
    const pro = getPlanCatalogEntry('pro')!;
    const reseau = getPlanCatalogEntry('reseau')!;

    for (const entry of [trial, essentiel]) {
      expect(entry.features).not.toContain('marketplace');
      expect(entry.features).not.toContain('reports.advanced');
      expect(entry.features).not.toContain('finance.advanced');
      expect(entry.features).toContain('pos');
      expect(entry.features).toContain('team.basic');
    }
    expect(essentiel.features).toContain('commissions');
    expect(essentiel.features).toContain('permissions.custom');

    for (const feature of ['marketplace', 'reports.advanced', 'inventory.advanced', 'multi.establishment'] as const) {
      expect(pro.features).toContain(feature);
    }
    for (const feature of ['network.analytics', 'audit.advanced', 'support.priority', 'marketing.campaigns'] as const) {
      expect(reseau.features).toContain(feature);
      expect(pro.features).not.toContain(feature);
    }
  });

  it('resolvePlanFeatures : les drapeaux historiques restent honorés en union', () => {
    const legacy = planFixture({
      id: 'essentiel',
      features: undefined,
      marketplaceEnabled: true,
      advancedReportsEnabled: true,
    });
    const resolved = resolvePlanFeatures(legacy);
    expect(resolved).toContain('marketplace');
    expect(resolved).toContain('reports.advanced');
    expect(resolved).toContain('inventory.advanced');
    expect(resolved).toContain('finance.advanced');
    // Défauts du catalogue pour l’identifiant du plan.
    expect(resolved).toContain('commissions');
  });

  it('resolvePlanFeatures : features explicites font foi (hors drapeaux)', () => {
    const resolved = resolvePlanFeatures(
      planFixture({ id: 'pro', features: ['pos'], marketplaceEnabled: false, advancedReportsEnabled: false })
    );
    expect(resolved).toEqual(['pos']);
  });

  it('lowestPlanWithFeature désigne le plan d’entrée pour chaque fonctionnalité', () => {
    const plans = PLAN_CATALOG.map((entry) => planFixture({ ...entry }));
    expect(lowestPlanWithFeature('marketplace', plans)?.id).toBe('pro');
    expect(lowestPlanWithFeature('network.analytics', plans)?.id).toBe('reseau');
    expect(lowestPlanWithFeature('pos', plans)?.id).toBe('trial');
    expect(ALL_FEATURE_KEYS.length).toBeGreaterThanOrEqual(27);
  });
});

function staffFixture(id: string, role: StaffMember['role'], active = true): StaffMember {
  return {
    id,
    establishmentId: 'est_1',
    fullName: `Membre ${id}`,
    role,
    specialty: '',
    phone: '',
    pinHash: '',
    failedPinAttempts: 0,
    pinLocked: true,
    serviceCommissionRate: 0,
    productCommissionRate: 0,
    active,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

function orgFixture(overrides: Partial<Organization> = {}): Organization {
  return {
    id: 'org_1',
    name: 'Salon Test',
    ownerUserId: 'usr_owner',
    subscriptionPlanId: 'pro',
    subscriptionStatus: 'active',
    subscriptionRenewsAt: '2099-01-01T00:00:00Z',
    gracePeriodDays: 7,
    status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function dbFixture(overrides: Partial<HairyCutDatabase> = {}): HairyCutDatabase {
  const base = {
    organizations: [orgFixture()],
    establishments: [
      { id: 'est_1', organizationId: 'org_1', status: 'active' },
      { id: 'est_2', organizationId: 'org_1', status: 'active' },
      { id: 'est_3', organizationId: 'org_1', status: 'suspended' },
      { id: 'est_other', organizationId: 'org_other', status: 'active' },
    ],
    staff: [
      staffFixture('stf_owner', 'owner'),
      staffFixture('stf_mgr', 'manager'),
      staffFixture('stf_sty', 'stylist'),
      staffFixture('stf_sus', 'stylist', false),
    ],
    plans: [planFixture()],
  };
  return { ...base, ...overrides } as unknown as HairyCutDatabase;
}

describe('Comptage des quotas (organisation, owner exclu du quota staff)', () => {
  it('compte établissements actifs, staff actif hors owner, gérants actifs', () => {
    const db = dbFixture();
    expect(countOrganizationEstablishments(db, 'org_1')).toBe(2);
    // owner exclu, membre suspendu exclu ; le gérant compte dans le staff.
    expect(countOrganizationStaff(db, 'org_1')).toBe(2);
    expect(countOrganizationManagers(db, 'org_1')).toBe(1);
  });

  it('les invitations en attente réservent une place via extraPending', () => {
    const db = dbFixture({
      plans: [planFixture({ maxStaff: 2 })],
    });
    const entitlements = getOrganizationEntitlements(db, 'org_1');
    expect(entitlements.quotas?.usedStaff).toBe(2);
    expect(isQuotaAvailable(entitlements, 'maxStaff')).toBe(false);
    expect(isQuotaAvailable(entitlements, 'maxEstablishments')).toBe(true);
    expect(isQuotaAvailable(entitlements, 'maxEstablishments', 1)).toBe(false);
  });
});

describe('Moteur d’entitlements (statuts, fonctionnalités, repli illimité)', () => {
  it('organisation active sur Pro : fonctionnalités du plan et quotas exposés', () => {
    const entitlements = getOrganizationEntitlements(dbFixture(), 'org_1');
    expect(entitlements.unlimited).toBe(false);
    expect(entitlements.isBlocked).toBe(false);
    expect(entitlements.effectiveStatus).toBe('active');
    expect(entitlements.features).toContain('marketplace');
    expect(isFeatureEnabled(entitlements, 'marketplace')).toBe(true);
    expect(isFeatureEnabled(entitlements, 'network.analytics')).toBe(false);
    expect(entitlements.quotas).toMatchObject({
      maxEstablishments: 3,
      usedEstablishments: 2,
      maxStaff: 20,
      usedStaff: 2,
      maxManagerAccounts: 3,
      usedManagers: 1,
    });
  });

  it('abonnement expiré ou organisation suspendue : aucune fonctionnalité', () => {
    const expired = dbFixture({ organizations: [orgFixture({ subscriptionRenewsAt: '2020-01-01T00:00:00Z' })] });
    const entitlements = getOrganizationEntitlements(expired, 'org_1');
    expect(entitlements.effectiveStatus).toBe('expired');
    expect(entitlements.isBlocked).toBe(true);
    expect(entitlements.features).toEqual([]);

    const suspended = dbFixture({ organizations: [orgFixture({ status: 'suspended', subscriptionStatus: 'suspended' })] });
    expect(getOrganizationEntitlements(suspended, 'org_1').isBlocked).toBe(true);
  });

  it('statut effectif serveur fourni : il prime sur le calcul local', () => {
    const entitlements = getOrganizationEntitlements(dbFixture(), 'org_1', { effectiveStatus: 'past_due' });
    expect(entitlements.effectiveStatus).toBe('past_due');
    expect(entitlements.isBlocked).toBe(false);
    expect(entitlements.features).toContain('pos');
  });

  it('organisation ou plan inconnus : mode illimité (compatibilité historique)', () => {
    const unknownOrg = getOrganizationEntitlements(dbFixture(), 'org_absente');
    expect(unknownOrg.unlimited).toBe(true);
    expect(isFeatureEnabled(unknownOrg, 'network.analytics')).toBe(true);
    expect(isQuotaAvailable(unknownOrg, 'maxStaff')).toBe(true);

    const unknownPlan = dbFixture({ plans: [] });
    expect(getOrganizationEntitlements(unknownPlan, 'org_1').unlimited).toBe(true);
  });
});
