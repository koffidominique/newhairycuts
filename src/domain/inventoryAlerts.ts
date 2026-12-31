/**
 * Alertes de stock bas côté salon : calculs purs partagés par le POS,
 * le checkout boutique, les mouvements manuels et l'écran inventaire.
 *
 * Sémantique : une alerte notification est émise **au franchissement**
 * du seuil à la baisse (stock d'avant > seuil ≥ stock d'après) — une
 * seule notification par épisode de stock bas, pas une à chaque vente
 * tant que le produit reste sous le seuil. La rupture (stock à 0) a
 * son propre titre, y compris quand le seuil est sauté en une vente.
 */
import type { HairyCutDatabase, ProductItem } from '../types/domain';

export type StockAlertLevel = 'ok' | 'low' | 'out';

/** Niveau d'un produit : rupture (0), stock bas (≤ seuil) ou normal. */
export function stockAlertLevel(stockQty: number, lowStockThreshold: number): StockAlertLevel {
  if (stockQty <= 0) return 'out';
  if (lowStockThreshold > 0 && stockQty <= lowStockThreshold) return 'low';
  return 'ok';
}

/**
 * Franchissement à la baisse : niveau atteint ('out' si le nouveau
 * stock est 0, 'low' sinon) ou null si aucun franchissement — déjà
 * sous le seuil avant, ou encore au-dessus du seuil après.
 */
export function crossedStockAlertLevel(
  prevQty: number,
  newQty: number,
  lowStockThreshold: number
): 'low' | 'out' | null {
  if (newQty > lowStockThreshold) return null;
  if (prevQty <= lowStockThreshold) return null;
  return newQty <= 0 ? 'out' : 'low';
}

type SalonNotification = HairyCutDatabase['notifications'][number];

/**
 * Notification salon à émettre lors d'un franchissement de seuil,
 * ou null si le mouvement ne franchit rien.
 */
export function buildStockAlertNotification(input: {
  product: Pick<ProductItem, 'name' | 'establishmentId' | 'lowStockThreshold'>;
  prevQty: number;
  newQty: number;
  id: string;
  nowIso: string;
}): SalonNotification | null {
  const level = crossedStockAlertLevel(input.prevQty, input.newQty, input.product.lowStockThreshold);
  if (!level) return null;
  return {
    id: input.id,
    title: level === 'out' ? 'Rupture de stock' : 'Alerte stock faible',
    message:
      level === 'out'
        ? `${input.product.name} est en rupture de stock (seuil : ${input.product.lowStockThreshold}).`
        : `${input.product.name} : ${input.newQty} restant(s) (seuil : ${input.product.lowStockThreshold}).`,
    channel: 'in_app',
    status: 'unread',
    target: 'salon',
    establishmentId: input.product.establishmentId,
    createdAt: input.nowIso,
  };
}

export interface LowStockProduct {
  product: ProductItem;
  level: 'low' | 'out';
}

/**
 * Produits d'un salon sous leur seuil (ou en rupture), ruptures en
 * tête puis stock le plus faible — pour le panneau d'alertes inventaire.
 */
export function listLowStockProducts(
  products: ProductItem[],
  establishmentId: string
): LowStockProduct[] {
  return products
    .filter((product) => product.establishmentId === establishmentId)
    .map((product) => ({
      product,
      level: stockAlertLevel(product.stockQty, product.lowStockThreshold),
    }))
    .filter((entry): entry is LowStockProduct => entry.level !== 'ok')
    .sort((a, b) => {
      if (a.level !== b.level) return a.level === 'out' ? -1 : 1;
      if (a.product.stockQty !== b.product.stockQty) return a.product.stockQty - b.product.stockQty;
      return a.product.name.localeCompare(b.product.name);
    });
}
