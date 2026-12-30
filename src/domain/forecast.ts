/**
 * Prévision d'activité d'un établissement (aide à la décision du
 * Propriétaire / Gérant) : projection des encaissements des 7 et 30
 * prochains jours à partir de l'historique réel (tickets soldés des
 * 56 derniers jours, saisonnalité par jour de semaine), tendance vs la
 * période précédente, et valeur du pipeline de réservations à venir.
 *
 * Méthode volontairement simple et explicable (aucune boîte noire) :
 * la prévision d'un jour futur = moyenne historique de ce jour de semaine
 * sur les 8 dernières semaines. Les jours structurellement creux
 * (< 55 % de la moyenne quotidienne) sont signalés comme opportunités
 * (promotion ciblée, sous-effectif évité…). Fonction pure testable.
 */
import type { HairyCutDatabase } from '../types/domain';

const DAY_MS = 86_400_000;
const WEEKDAY_LABELS_FR = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];

export interface ForecastResult {
  establishmentId: string;
  generatedAt: string;
  /** Encaissements des 28 derniers jours (tickets soldés). */
  last28DaysCollectedXof: number;
  /** Encaissements des 28 jours précédents. */
  previous28DaysCollectedXof: number;
  /** Évolution sur 28 j glissants, en % (null si aucune base de comparaison). */
  trendPercent: number | null;
  /** Moyenne quotidienne des 28 derniers jours. */
  dailyAverageXof: number;
  /** Projection des encaissements des 7 prochains jours. */
  next7DaysForecastXof: number;
  /** Projection des encaissements des 30 prochains jours. */
  next30DaysForecastXof: number;
  /** Réservations à venir sous 14 jours (hors annulées/terminées). */
  upcomingBookingsCount: number;
  /** Valeur du pipeline de réservations sous 14 jours. */
  upcomingBookingsValueXof: number;
  /** Jours de semaine structurellement creux (opportunités de promotion). */
  quietWeekdays: string[];
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function dateKeyOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

const UPCOMING_BOOKING_STATUSES = new Set(['pending', 'confirmed', 'in_progress']);

const WEEKDAY_SHORT_FR = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

/** Encaissements quotidiens (tickets soldés uniquement, montants réellement payés), clé = date UTC `YYYY-MM-DD`. */
function dailyCollectedMap(db: HairyCutDatabase, establishmentId: string): Map<string, number> {
  const daily = new Map<string, number>();
  for (const ticket of db.tickets) {
    if (ticket.establishmentId !== establishmentId || ticket.status !== 'paid') continue;
    const key = (ticket.paidAt ?? ticket.createdAt).slice(0, 10);
    const amount = ticket.payments.reduce((sum, p) => sum + p.amountXof, 0);
    daily.set(key, (daily.get(key) ?? 0) + amount);
  }
  return daily;
}

export interface DailyRevenuePoint {
  /** Date UTC `YYYY-MM-DD`. */
  date: string;
  /** Libellé court FR (jour de semaine + quantième). */
  label: string;
  amountXof: number;
  kind: 'actual' | 'forecast';
}

/**
 * Série quotidienne pour le graphique du Tableau de bord : encaissements
 * réels des `actualDays` derniers jours (aujourd'hui inclus) puis
 * prévision des `forecastDays` prochains jours (moyenne du jour de
 * semaine sur 56 j, même méthode que `computeForecast`).
 */
export function buildDailyRevenueSeries(
  db: HairyCutDatabase,
  establishmentId: string,
  now: Date = new Date(),
  actualDays = 14,
  forecastDays = 7
): DailyRevenuePoint[] {
  const today = startOfUtcDay(now);
  const dailyCollected = dailyCollectedMap(db, establishmentId);

  const weekdayTotals = [0, 0, 0, 0, 0, 0, 0];
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  for (let offset = -55; offset <= 0; offset += 1) {
    const day = new Date(today.getTime() + offset * DAY_MS);
    const weekday = day.getUTCDay();
    weekdayTotals[weekday] += dailyCollected.get(dateKeyOf(day)) ?? 0;
    weekdayCounts[weekday] += 1;
  }
  const weekdayAverages = weekdayTotals.map((total, i) => (weekdayCounts[i] > 0 ? total / weekdayCounts[i] : 0));

  const labelOf = (day: Date): string => `${WEEKDAY_SHORT_FR[day.getUTCDay()]} ${day.getUTCDate()}`;
  const points: DailyRevenuePoint[] = [];
  for (let offset = -(actualDays - 1); offset <= 0; offset += 1) {
    const day = new Date(today.getTime() + offset * DAY_MS);
    const key = dateKeyOf(day);
    points.push({ date: key, label: labelOf(day), amountXof: dailyCollected.get(key) ?? 0, kind: 'actual' });
  }
  for (let offset = 1; offset <= forecastDays; offset += 1) {
    const day = new Date(today.getTime() + offset * DAY_MS);
    points.push({
      date: dateKeyOf(day),
      label: labelOf(day),
      amountXof: Math.round(weekdayAverages[day.getUTCDay()]),
      kind: 'forecast',
    });
  }
  return points;
}

export function computeForecast(
  db: HairyCutDatabase,
  establishmentId: string,
  now: Date = new Date()
): ForecastResult {
  const today = startOfUtcDay(now);

  const dailyCollected = dailyCollectedMap(db, establishmentId);

  const sumRange = (fromOffsetDays: number, count: number): number => {
    let total = 0;
    for (let i = 0; i < count; i += 1) {
      const day = new Date(today.getTime() + (fromOffsetDays + i) * DAY_MS);
      total += dailyCollected.get(dateKeyOf(day)) ?? 0;
    }
    return total;
  };

  const last28 = sumRange(-27, 28);
  const previous28 = sumRange(-55, 28);
  const dailyAverage56 = sumRange(-55, 56) / 56;

  // Saisonnalité : moyenne par jour de semaine sur 8 semaines complètes.
  const weekdayTotals = [0, 0, 0, 0, 0, 0, 0];
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  for (let offset = -55; offset <= 0; offset += 1) {
    const day = new Date(today.getTime() + offset * DAY_MS);
    const weekday = day.getUTCDay();
    weekdayTotals[weekday] += dailyCollected.get(dateKeyOf(day)) ?? 0;
    weekdayCounts[weekday] += 1;
  }
  const weekdayAverages = weekdayTotals.map((total, i) =>
    weekdayCounts[i] > 0 ? total / weekdayCounts[i] : dailyAverage56
  );

  const forecastNext = (days: number): number => {
    let total = 0;
    for (let i = 1; i <= days; i += 1) {
      const day = new Date(today.getTime() + i * DAY_MS);
      total += weekdayAverages[day.getUTCDay()];
    }
    return Math.round(total);
  };

  const quietWeekdays =
    dailyAverage56 > 0
      ? weekdayAverages
          .map((average, weekday) => ({ average, label: WEEKDAY_LABELS_FR[weekday] }))
          .filter(({ average }) => average < dailyAverage56 * 0.55)
          .sort((a, b) => a.average - b.average)
          .map(({ label }) => label)
      : [];

  const fromKey = dateKeyOf(today);
  const toKey = dateKeyOf(new Date(today.getTime() + 14 * DAY_MS));
  let upcomingBookingsCount = 0;
  let upcomingBookingsValueXof = 0;
  for (const booking of db.bookings) {
    if (booking.establishmentId !== establishmentId) continue;
    if (!UPCOMING_BOOKING_STATUSES.has(booking.status)) continue;
    if (booking.date < fromKey || booking.date > toKey) continue;
    upcomingBookingsCount += 1;
    upcomingBookingsValueXof += booking.amountXof;
  }

  return {
    establishmentId,
    generatedAt: now.toISOString(),
    last28DaysCollectedXof: last28,
    previous28DaysCollectedXof: previous28,
    trendPercent: previous28 > 0 ? Math.round(((last28 - previous28) / previous28) * 100) : null,
    dailyAverageXof: Math.round(last28 / 28),
    next7DaysForecastXof: forecastNext(7),
    next30DaysForecastXof: forecastNext(30),
    upcomingBookingsCount,
    upcomingBookingsValueXof,
    quietWeekdays,
  };
}
