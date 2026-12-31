import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Rectification dropshipping : le client ne voit jamais l'identité du
 * salon vendeur ni sa localisation dans la boutique (cartes, fiche
 * produit, panier, mes achats). Seul le superadmin connaît le vendeur —
 * la vue de coordination lui donne ses contacts pour vérifier la
 * disponibilité. Ces tests verrouillent les surfaces d'affichage.
 */
function source(relativePath: string): string {
  return readFileSync(join(process.cwd(), relativePath), 'utf8');
}

describe('Opacité vendeur côté client (dropshipping)', () => {
  it('boutique publique : ni nom de salon, ni commune, ni mention multi-vendeurs', () => {
    const boutique = source('src/components/public/PublicPortal.tsx');
    expect(boutique).not.toContain('selectedProductVendor');
    expect(boutique).not.toContain('{item.establishmentName}');
    expect(boutique).not.toContain('{vendor?.name');
    expect(boutique).not.toContain('{vendor?.commune');
    expect(boutique).not.toContain('Boutique multi-vendeurs');
    expect(boutique).not.toContain('Fractionnement automatique par salon vendeur');
    expect(boutique).not.toContain('Multi-vendeurs vérifiés');
  });

  it('espace client (mes achats) : la sous-commande ne nomme plus le salon', () => {
    const customer = source('src/components/customer/CustomerPortal.tsx');
    expect(customer).not.toContain('{sub.establishmentName}');
  });

  it('notifications client : aucun message ne nomme le salon vendeur', () => {
    const store = source('src/services/hairycutStore.ts');
    const server = source('server/tenantResources.ts');
    expect(store).not.toContain('(${sub.establishmentName})');
    expect(server).not.toContain('(${sub.establishmentName})');
  });

  it('superadmin : la coordination expose les contacts du vendeur à vérifier', () => {
    const admin = source('src/components/superadmin/SuperadminPortal.tsx');
    expect(admin).toContain('À contacter pour vérification de disponibilité');
    expect(admin).toContain('tel:');
    expect(admin).toContain('mailto:');
    expect(admin).toContain('so.establishmentName');
  });
});
