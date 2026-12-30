import { describe, expect, it } from 'vitest';
import { updatePlatformAnnouncement } from '../src/services/hairycutStore';
import type { HairyCutDatabase } from '../src/types/domain';

function dbFixture(): HairyCutDatabase {
  return {
    platformSettings: {
      platformName: 'HairyCut',
      supportPhone: '',
      supportEmail: '',
      defaultCurrency: 'XOF',
      timezone: 'Africa/Abidjan',
      marketplaceCommissionRate: 40,
      deliveryFeeXof: 1000,
      maintenanceMode: false,
    },
  } as unknown as HairyCutDatabase;
}

describe('Annonce SuperAdmin aux salons (updatePlatformAnnouncement)', () => {
  it('pose l’annonce bornée et horodatée sans toucher aux autres réglages', () => {
    const before = dbFixture();
    const after = updatePlatformAnnouncement(before, {
      title: '  Maintenance dimanche  ',
      message: 'La plateforme sera brièvement indisponible dimanche de 2h à 3h.',
      level: 'warning',
      active: true,
    });
    expect(after.platformSettings.announcement?.title).toBe('Maintenance dimanche');
    expect(after.platformSettings.announcement?.level).toBe('warning');
    expect(after.platformSettings.announcement?.active).toBe(true);
    expect(after.platformSettings.announcement?.updatedAt).toBeTruthy();
    expect(after.platformSettings.platformName).toBe('HairyCut');
    expect(after.platformSettings.marketplaceCommissionRate).toBe(40);
    // Immutabilité du snapshot d'origine.
    expect(before.platformSettings.announcement).toBeUndefined();
  });

  it('borne les textes et normalise le niveau', () => {
    const after = updatePlatformAnnouncement(dbFixture(), {
      title: 'x'.repeat(200),
      message: 'y'.repeat(900),
      // @ts-expect-error niveau hors contrat volontairement testé
      level: 'urgent',
      active: false,
    });
    expect(after.platformSettings.announcement?.title).toHaveLength(120);
    expect(after.platformSettings.announcement?.message).toHaveLength(500);
    expect(after.platformSettings.announcement?.level).toBe('info');
    expect(after.platformSettings.announcement?.active).toBe(false);
  });

  it('null retire l’annonce en conservant le reste des réglages', () => {
    const withAnnouncement = updatePlatformAnnouncement(dbFixture(), {
      title: 'Promo',
      message: 'Message',
      level: 'info',
      active: true,
    });
    const cleared = updatePlatformAnnouncement(withAnnouncement, null);
    expect(cleared.platformSettings.announcement).toBeUndefined();
    expect('announcement' in cleared.platformSettings).toBe(false);
    expect(cleared.platformSettings.deliveryFeeXof).toBe(1000);
  });
});
