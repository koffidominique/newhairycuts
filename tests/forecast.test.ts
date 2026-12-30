import { describe, expect, it } from 'vitest';
import { computeForecast } from '../src/domain/forecast';
import type { HairyCutDatabase } from '../src/types/domain';

const NOW = new Date('2026-03-31T12:00:00Z'); // mardi 31 mars 2026 (UTC)
const DAY_MS = 86_400_000;

function dateKeyOffset(days: number): string {
  return new Date(NOW.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

function paidTicket(id: string, offsetDays: number, amount: number, establishmentId = 'est_1') {
  const day = dateKeyOffset(offsetDays);
  return {
    id,
    reference: id.toUpperCase(),
    establishmentId,
    customerName: 'Cliente',
    items: [],
    subtotalXof: amount,
    discountXof: 0,
    totalXof: amount,
    paidXof: amount,
    payments: [{ method: 'cash', amountXof: amount }],
    status: 'paid',
    createdAt: `${day}T10:00:00Z`,
    paidAt: `${day}T11:00:00Z`,
  };
}

function bookingFixture(id: string, offsetDays: number, status: string, amount: number, establishmentId = 'est_1') {
  return {
    id,
    reference: id.toUpperCase(),
    establishmentId,
    customerName: 'Cliente',
    customerPhone: '',
    serviceId: 'srv_1',
    serviceName: 'Coupe',
    stylistId: 'stf_1',
    stylistName: 'Awa',
    date: dateKeyOffset(offsetDays),
    startTime: '10:00',
    endTime: '11:00',
    durationMin: 60,
    amountXof: amount,
    depositXof: 0,
    status,
    createdAt: `${dateKeyOffset(-1)}T09:00:00Z`,
  };
}

function dbWith(tickets: unknown[], bookings: unknown[] = []): HairyCutDatabase {
  return { tickets, bookings } as unknown as HairyCutDatabase;
}

describe('Prévision d’activité (computeForecast)', () => {
  it('aucune donnée : zéros propres, tendance null', () => {
    const forecast = computeForecast(dbWith([]), 'est_1', NOW);
    expect(forecast.last28DaysCollectedXof).toBe(0);
    expect(forecast.trendPercent).toBeNull();
    expect(forecast.next7DaysForecastXof).toBe(0);
    expect(forecast.next30DaysForecastXof).toBe(0);
    expect(forecast.quietWeekdays).toEqual([]);
    expect(forecast.upcomingBookingsCount).toBe(0);
  });

  it('activité uniforme : tendance vs période précédente et projections plates', () => {
    const tickets: unknown[] = [];
    for (let offset = -27; offset <= 0; offset += 1) tickets.push(paidTicket(`last_${offset}`, offset, 10_000));
    for (let offset = -55; offset <= -28; offset += 1) tickets.push(paidTicket(`prev_${offset}`, offset, 5_000));
    // Ticket ouvert et autre établissement : ignorés.
    tickets.push({ ...paidTicket('open_1', -1, 99_000), status: 'open', payments: [] });
    tickets.push(paidTicket('other_1', -1, 77_000, 'est_2'));

    const forecast = computeForecast(dbWith(tickets), 'est_1', NOW);
    expect(forecast.last28DaysCollectedXof).toBe(280_000);
    expect(forecast.previous28DaysCollectedXof).toBe(140_000);
    expect(forecast.trendPercent).toBe(100);
    expect(forecast.dailyAverageXof).toBe(10_000);
    // Moyennes par jour de semaine sur 56 j : (10 000 + 5 000) / 2 = 7 500 / jour.
    expect(forecast.next7DaysForecastXof).toBe(52_500);
    expect(forecast.next30DaysForecastXof).toBe(225_000);
    expect(forecast.quietWeekdays).toEqual([]);
  });

  it('saisonnalité : seuls les samedis vendent — les jours creux sont signalés', () => {
    const tickets: unknown[] = [];
    let n = 0;
    for (let offset = -55; offset <= 0; offset += 1) {
      const day = new Date(NOW.getTime() + offset * DAY_MS);
      if (day.getUTCDay() === 6) tickets.push(paidTicket(`sat_${n}`, offset, 70_000));
      n += 1;
    }
    const forecast = computeForecast(dbWith(tickets), 'est_1', NOW);
    // 4 samedis dans les 28 derniers jours × 70 000.
    expect(forecast.last28DaysCollectedXof).toBe(280_000);
    expect(forecast.quietWeekdays).toContain('Lundi');
    expect(forecast.quietWeekdays).not.toContain('Samedi');
    // Les 7 prochains jours contiennent exactement un samedi.
    expect(forecast.next7DaysForecastXof).toBe(70_000);
  });

  it('pipeline de réservations : futur 14 j uniquement, annulées exclues', () => {
    const bookings = [
      bookingFixture('bk_future', 3, 'confirmed', 15_000),
      bookingFixture('bk_future2', 14, 'pending', 9_000),
      bookingFixture('bk_cancelled', 2, 'cancelled', 50_000),
      bookingFixture('bk_far', 20, 'confirmed', 50_000),
      bookingFixture('bk_past', -2, 'confirmed', 50_000),
      bookingFixture('bk_other', 3, 'confirmed', 50_000, 'est_2'),
    ];
    const forecast = computeForecast(dbWith([], bookings), 'est_1', NOW);
    expect(forecast.upcomingBookingsCount).toBe(2);
    expect(forecast.upcomingBookingsValueXof).toBe(24_000);
  });
});
