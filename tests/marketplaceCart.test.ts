import { describe, expect, it } from 'vitest';
import { resolveCartAddition } from '../src/domain/marketplaceCart';

describe('Ajout panier marketplace en quantité (fiche produit)', () => {
  it('ajoute la quantité demandée quand le stock suffit', () => {
    expect(resolveCartAddition(0, 10, 3)).toEqual({
      requestedQty: 3,
      addedQty: 3,
      cartQty: 3,
      capped: false,
    });
    expect(resolveCartAddition(2, 10, 3).cartQty).toBe(5);
  });

  it('plafonne à ce qui reste en stock, compte tenu du panier', () => {
    const res = resolveCartAddition(8, 10, 5);
    expect(res.addedQty).toBe(2);
    expect(res.cartQty).toBe(10);
    expect(res.capped).toBe(true);
  });

  it('n’ajoute rien quand le panier a déjà tout le stock (ou stock à zéro)', () => {
    expect(resolveCartAddition(10, 10, 1).addedQty).toBe(0);
    expect(resolveCartAddition(0, 0, 2)).toEqual({
      requestedQty: 2,
      addedQty: 0,
      cartQty: 0,
      capped: true,
    });
  });

  it('sanitise les entrées (négatifs, décimaux)', () => {
    expect(resolveCartAddition(-4, 6.9, 2.7).addedQty).toBe(2);
    expect(resolveCartAddition(0, 5, -1).addedQty).toBe(0);
  });
});
