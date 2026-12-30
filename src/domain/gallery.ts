/**
 * Galerie vitrine du salon : les réalisations (coupes, coiffures,
 * colorations…) que l'établissement publie sur sa page publique pour
 * attirer la clientèle. Constantes et types partagés client/serveur —
 * l'autorité reste le serveur (`server/gallery.ts`) : fonctionnalité
 * `showcase.gallery` (Pro+) et `showcase.featured` (Réseau) requises,
 * quota de photos actives par plan appliqué à la création.
 *
 * Quotas par plan (photos actives par établissement) :
 * - Essai / Essentiel : pas de galerie (fonctionnalité absente) ;
 * - Pro : 24 photos ;
 * - Réseau : illimité + réalisations « à la une » ;
 * - plan sur mesure (SuperAdmin) : 24 photos si la fonctionnalité est
 *   incluse, sinon 0.
 */

export const GALLERY_CATEGORIES = [
  'Coupe',
  'Coiffure',
  'Coloration',
  'Balayage',
  'Tresses & Nattes',
  'Barbe',
  'Maquillage',
  'Brushing',
  'Autre',
] as const;

export type GalleryCategory = (typeof GALLERY_CATEGORIES)[number];

export interface GalleryItem {
  id: string;
  organizationId: string;
  establishmentId: string;
  title: string;
  category: string;
  description: string;
  imageUrl: string;
  stylistId: string | null;
  stylistName: string;
  featured: boolean;
  active: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

/** Plafonds de photos actives par identifiant de plan catalogue. */
export const GALLERY_LIMITS_BY_PLAN: Record<string, number> = {
  trial: 0,
  essentiel: 0,
  pro: 24,
  reseau: Number.POSITIVE_INFINITY,
};

/** Plafond pour un plan sur mesure incluant la galerie. */
export const GALLERY_DEFAULT_LIMIT = 24;

export function galleryLimitForPlan(
  planId: string | null | undefined,
  features: readonly string[]
): number {
  if (planId && Object.prototype.hasOwnProperty.call(GALLERY_LIMITS_BY_PLAN, planId)) {
    return GALLERY_LIMITS_BY_PLAN[planId];
  }
  return features.includes('showcase.gallery') ? GALLERY_DEFAULT_LIMIT : 0;
}

/** Limite sérialisable pour l'API/JSON : null = illimité. */
export function galleryLimitOrNull(planId: string | null | undefined, features: readonly string[]): number | null {
  const limit = galleryLimitForPlan(planId, features);
  return Number.isFinite(limit) ? limit : null;
}

export function isGalleryCategory(value: string): boolean {
  return (GALLERY_CATEGORIES as readonly string[]).includes(value);
}

export function isValidGalleryImageUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}
