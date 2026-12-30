import { describe, expect, it } from 'vitest';
import { createSeedDatabase } from '../src/data/seedData';
import {
  PERMISSION_CATALOG,
  canAccessSalonSection,
  getEffectivePermissions,
  hasPermission,
} from '../src/config/permissions';
import { updateStaffPermissionGrants } from '../src/services/hairycutStore';
import type { Permission } from '../src/types/domain';

const asStaff = (customPermissions?: Permission[]) => ({ customPermissions });

describe('Rôle Gérant : matrice par défaut', () => {
  it('le gérant a les droits opérationnels, sauf la gestion de l’abonnement', () => {
    expect(hasPermission('manager', 'finance.view')).toBe(true);
    expect(hasPermission('manager', 'staff.create')).toBe(true);
    expect(hasPermission('manager', 'sales.discount')).toBe(true);
    expect(hasPermission('manager', 'subscriptions.manage')).toBe(false);
    expect(hasPermission('owner', 'subscriptions.manage')).toBe(true);
  });

  it('le catalogue couvre toutes les permissions de la matrice du rôle', () => {
    const catalogPermissions = new Set(PERMISSION_CATALOG.map((c) => c.permission));
    expect(catalogPermissions.size).toBe(PERMISSION_CATALOG.length);
    expect(catalogPermissions.has('finance.view')).toBe(true);
    expect(catalogPermissions.has('subscriptions.manage')).toBe(true);
  });
});

describe('Accès personnalisés définis par le propriétaire', () => {
  it('restreignent la matrice du rôle (moindre privilège)', () => {
    const staff = asStaff(['dashboard.view', 'sales.view']);
    expect(hasPermission('manager', 'dashboard.view', staff)).toBe(true);
    expect(hasPermission('manager', 'sales.view', staff)).toBe(true);
    expect(hasPermission('manager', 'finance.view', staff)).toBe(false);
    expect(hasPermission('manager', 'staff.view', staff)).toBe(false);
  });

  it('ne peuvent jamais étendre au-delà de la matrice du rôle', () => {
    const staff = asStaff(['subscriptions.manage', 'dashboard.view']);
    expect(hasPermission('manager', 'subscriptions.manage', staff)).toBe(false);
    expect(hasPermission('manager', 'dashboard.view', staff)).toBe(true);
  });

  it('un tableau vide accordé par l’owner signifie aucun accès', () => {
    expect(hasPermission('manager', 'dashboard.view', asStaff([]))).toBe(false);
    expect(getEffectivePermissions('manager', asStaff([]))).toEqual([]);
  });

  it('getEffectivePermissions reflète la restriction dans l’ordre de la matrice', () => {
    expect(getEffectivePermissions('manager', asStaff(['sales.view', 'dashboard.view']))).toEqual([
      'dashboard.view',
      'sales.view',
    ]);
    expect(getEffectivePermissions('manager')).toContain('finance.view');
  });
});

describe('Filtrage des sections du dashboard pour le Gérant', () => {
  const restricted = asStaff(['dashboard.view', 'bookings.view']);

  it('masque les sections non accordées, garde les essentiels', () => {
    expect(canAccessSalonSection('manager', 'overview', restricted)).toBe(true);
    expect(canAccessSalonSection('manager', 'calendar', restricted)).toBe(true);
    expect(canAccessSalonSection('manager', 'finance', restricted)).toBe(false);
    expect(canAccessSalonSection('manager', 'team', restricted)).toBe(false);
    expect(canAccessSalonSection('manager', 'settings', restricted)).toBe(false);
    // Toujours ouverts à toute l’équipe
    expect(canAccessSalonSection('manager', 'tasks', restricted)).toBe(true);
    expect(canAccessSalonSection('manager', 'chat', restricted)).toBe(true);
  });

  it('sans restriction personnalisée, le gérant voit ses sections de rôle', () => {
    expect(canAccessSalonSection('manager', 'finance', null)).toBe(true);
    expect(canAccessSalonSection('manager', 'settings', null)).toBe(true); // subscriptions.view
  });

  it('les autres rôles ne sont pas filtrés par cette règle', () => {
    expect(canAccessSalonSection('owner', 'finance', restricted)).toBe(true);
    expect(canAccessSalonSection('stylist', 'finance', restricted)).toBe(true);
  });
});

describe('updateStaffPermissionGrants', () => {
  it('enregistre les accès sur le membre gérant, avec audit', () => {
    const seed = createSeedDatabase();
    const gerante = seed.staff.find((m) => m.id === 'stf_8');
    expect(gerante?.role).toBe('manager');
    const db = updateStaffPermissionGrants(
      seed,
      'stf_8',
      ['dashboard.view', 'sales.create'],
      'Yao Franck Konan',
      'owner'
    );
    const updated = db.staff.find((m) => m.id === 'stf_8');
    expect(updated?.customPermissions).toEqual(['dashboard.view', 'sales.create']);
    expect(hasPermission('manager', 'sales.create', updated)).toBe(true);
    expect(hasPermission('manager', 'finance.view', updated)).toBe(false);
    const audit = db.auditLogs.find((a) => a.action === 'STAFF_PERMISSIONS_UPDATED');
    expect(audit?.details).toContain('2 fonctionnalité(s)');
  });

  it('refuse tout acteur qui n’est pas le propriétaire', () => {
    const seed = createSeedDatabase();
    expect(() =>
      updateStaffPermissionGrants(seed, 'stf_8', ['dashboard.view'], 'Nadia Grah', 'manager')
    ).toThrow(/Seul le propriétaire/);
  });

  it('refuse les membres qui ne sont pas gérants, et les identifiants inconnus', () => {
    const seed = createSeedDatabase();
    expect(() =>
      updateStaffPermissionGrants(seed, 'stf_1', ['dashboard.view'], 'Yao Franck Konan', 'owner')
    ).toThrow(/rôle Gérant/);
    expect(() =>
      updateStaffPermissionGrants(seed, 'stf_inconnu', ['dashboard.view'], 'Yao Franck Konan', 'owner')
    ).toThrow(/introuvable/);
  });
});
