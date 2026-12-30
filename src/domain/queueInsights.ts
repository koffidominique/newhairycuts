/**
 * Lecture client de la file d'attente : niveau de fidélité d'une cliente
 * (VIP / Fidèle / Régulier / Nouveau) déduit de son historique enregistré,
 * et estimation du temps d'attente selon la charge du salon. Fonctions
 * pures, utilisées par l'écran File d'attente (badge VIP, priorité
 * automatique suggérée, temps estimé affiché à la réception).
 */
import type { CustomerRecord } from '../types/domain';

export type CustomerTier = 'VIP' | 'Fidèle' | 'Régulier' | 'Nouveau';

/** Seuils de fidélité (visites, dépenses cumulées, points) — grille salon v1. */
export function getCustomerTier(
  customer: Pick<CustomerRecord, 'totalVisits' | 'totalSpentXof' | 'loyaltyPoints'>
): CustomerTier {
  if (customer.totalVisits >= 8 || customer.totalSpentXof >= 100_000 || customer.loyaltyPoints >= 500) {
    return 'VIP';
  }
  if (customer.totalVisits >= 4 || customer.totalSpentXof >= 40_000 || customer.loyaltyPoints >= 200) {
    return 'Fidèle';
  }
  if (customer.totalVisits >= 2 || customer.totalSpentXof >= 15_000) {
    return 'Régulier';
  }
  return 'Nouveau';
}

export function isVipCustomer(
  customer: Pick<CustomerRecord, 'totalVisits' | 'totalSpentXof' | 'loyaltyPoints'>
): boolean {
  return getCustomerTier(customer) === 'VIP';
}

/** Clé de comparaison téléphonique tolérante (10 derniers chiffres, formats CI inclus). */
function phoneKey(phone: string): string {
  return phone.replace(/\D/g, '').slice(-10);
}

export function findCustomerByPhone(
  customers: CustomerRecord[],
  phone: string | null | undefined
): CustomerRecord | null {
  if (!phone) return null;
  const key = phoneKey(phone);
  if (key.length < 8) return null;
  return customers.find((c) => phoneKey(c.phone) === key) ?? null;
}

export function findCustomerByName(
  customers: CustomerRecord[],
  fullName: string | null | undefined
): CustomerRecord | null {
  const clean = fullName?.trim().toLowerCase();
  if (!clean) return null;
  return customers.find((c) => c.fullName.trim().toLowerCase() === clean) ?? null;
}

/** Retrouve la fiche cliente (téléphone d'abord, puis nom exact) et son niveau. */
export function resolveQueueCustomerTier(
  customers: CustomerRecord[],
  input: { phone?: string | null; fullName?: string | null }
): { customer: CustomerRecord; tier: CustomerTier } | null {
  const customer = findCustomerByPhone(customers, input.phone) ?? findCustomerByName(customers, input.fullName);
  return customer ? { customer, tier: getCustomerTier(customer) } : null;
}

export interface QueueSortableTicket {
  priority?: boolean;
  effectiveAt?: string | null;
  checkedInAt?: string | null;
  createdAt?: string | null;
}

function tierRank(tier: CustomerTier | null): number {
  switch (tier) {
    case 'VIP':
      return 0;
    case 'Fidèle':
      return 1;
    case 'Régulier':
      return 2;
    default:
      return 3;
  }
}

/**
 * Ordre d'appel des clientes présentes, aligné sur l'ordre serveur
 * (temps effectif d'abord, puis priorité) avec le niveau de fidélité en
 * départage : une cliente VIP/Fidèle passe devant à temps effectif égal,
 * avant l'ancienneté d'arrivée. Le premier de cette liste est celui que
 * le bouton « Appeler le prochain » appelle côté serveur.
 */
export function sortQueueWaiting<T extends QueueSortableTicket>(
  tickets: T[],
  tierOf: (ticket: T) => CustomerTier | null
): T[] {
  const effectiveOf = (t: T): string => t.effectiveAt ?? t.checkedInAt ?? t.createdAt ?? '';
  return [...tickets].sort((a, b) => {
    const ea = effectiveOf(a);
    const eb = effectiveOf(b);
    if (ea && eb && ea !== eb) return ea < eb ? -1 : 1;
    if (!ea && eb) return 1;
    if (ea && !eb) return -1;
    const pa = a.priority === true ? 0 : 1;
    const pb = b.priority === true ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const ta = tierRank(tierOf(a));
    const tb = tierRank(tierOf(b));
    if (ta !== tb) return ta - tb;
    const ca = a.createdAt ?? '';
    const cb = b.createdAt ?? '';
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });
}

/**
 * Estimation du temps d'attente pour la personne en position `waitingAhead`
 * (nombre de clientes déjà en attente devant elle) : le salon sert en
 * parallèle (`parallelStylists` coiffeurs occupés), chaque prestation
 * dure en moyenne `averageServiceMinutes`. Retourne null si l'historique
 * ne permet pas d'estimer (aucune prestation terminée aujourd'hui).
 */
export function estimateQueueWaitMinutes(input: {
  waitingAhead: number;
  averageServiceMinutes: number | null;
  parallelStylists: number;
}): number | null {
  const average = input.averageServiceMinutes;
  if (!average || average <= 0) return null;
  const ahead = Math.max(0, Math.floor(input.waitingAhead));
  const parallel = Math.max(1, Math.floor(input.parallelStylists) || 1);
  return Math.ceil(((ahead + 1) / parallel) * average);
}
