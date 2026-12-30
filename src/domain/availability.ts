/**
 * Moteur de disponibilités de réservation — RoaDV2 §8.2 et §8.3.
 * Pur et déterministe : utilisé par le serveur (autorité) et le frontend (affichage).
 */

export const WEEKDAY_LABELS = [
  'Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi',
] as const;

export interface OpeningHourRule {
  day: string; // 'Lundi' ... 'Dimanche'
  open: string; // HH:mm
  close: string; // HH:mm
  closed: boolean;
}

export interface EmployeeScheduleRule {
  staffId: string;
  dayOfWeek: number; // 0 = Dimanche ... 6 = Samedi
  start: string; // HH:mm
  end: string; // HH:mm
  off: boolean;
}

export interface EmployeeAbsence {
  staffId: string;
  date: string; // YYYY-MM-DD
  start?: string; // HH:mm, absent toute la journée si omis
  end?: string;
  reason: string;
}

export interface WorkstationResource {
  id: string;
  establishmentId: string;
  name: string;
  type: string;
  status: 'available' | 'occupied' | 'preparing' | 'unavailable' | 'maintenance';
  requiredServiceCategory?: string;
}

export interface BookingPolicy {
  minAdvanceMinutes: number;
  maxAdvanceDays: number;
  guestBookingAllowed: boolean;
  manualConfirmation: boolean;
  cancellationHours: number;
  timezone: string;
}

export const DEFAULT_BOOKING_POLICY: BookingPolicy = {
  minAdvanceMinutes: 60,
  maxAdvanceDays: 60,
  guestBookingAllowed: false,
  manualConfirmation: false,
  cancellationHours: 12,
  timezone: 'Africa/Abidjan',
};

export interface ServiceTiming {
  name: string;
  durationMin: number;
  prepMin?: number;
  cleanupMin?: number;
  requiredWorkstationId?: string;
  allowedStaffIds?: string[];
}

export interface OccupiedInterval {
  id: string;
  date: string;
  startMin: number;
  endMin: number;
  staffId?: string;
  workstationId?: string;
}

export interface AvailabilityInput {
  date: string; // YYYY-MM-DD
  requestedStart: string; // HH:mm
  service: ServiceTiming;
  openingHours: OpeningHourRule[];
  staffSchedules: EmployeeScheduleRule[];
  absences: EmployeeAbsence[];
  workstations: WorkstationResource[];
  existingBookings: OccupiedInterval[];
  policy: BookingPolicy;
  staffId?: string;
  workstationId?: string;
  now?: Date;
  slotStepMin?: number;
}

export interface SlotAvailability {
  available: boolean;
  reasons: string[];
  /** Intervalle occupé incluant préparation, prestation et nettoyage. */
  occupiedStartMin: number;
  occupiedEndMin: number;
  serviceEndMin: number;
}

export function timeToMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) throw new Error(`Format d'heure invalide: ${hhmm}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new Error(`Heure hors bornes: ${hhmm}`);
  return h * 60 + min;
}

export function minutesToTime(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function dayOfWeekIso(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) throw new Error(`Date invalide: ${date}`);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function dayNameIso(date: string): string {
  return WEEKDAY_LABELS[dayOfWeekIso(date)];
}

export function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export class AvailabilityError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'AvailabilityError';
  }
}

/** Calcule l'intervalle réellement occupé : [début - préparation, fin + nettoyage]. */
export function computeOccupiedRange(requestedStart: string, service: ServiceTiming): {
  serviceStartMin: number;
  serviceEndMin: number;
  occupiedStartMin: number;
  occupiedEndMin: number;
} {
  const serviceStartMin = timeToMinutes(requestedStart);
  const duration = Math.max(1, Math.round(service.durationMin));
  const prep = Math.max(0, Math.round(service.prepMin ?? 0));
  const cleanup = Math.max(0, Math.round(service.cleanupMin ?? 0));
  const serviceEndMin = serviceStartMin + duration;
  return {
    serviceStartMin,
    serviceEndMin,
    occupiedStartMin: serviceStartMin - prep,
    occupiedEndMin: serviceEndMin + cleanup,
  };
}

export function checkSlotAvailability(input: AvailabilityInput): SlotAvailability {
  const reasons: string[] = [];
  const { serviceStartMin, serviceEndMin, occupiedStartMin, occupiedEndMin } =
    computeOccupiedRange(input.requestedStart, input.service);
  const day = dayNameIso(input.date);
  const dow = dayOfWeekIso(input.date);
  const policy = input.policy;

  // 1. Délai minimum et maximum de réservation
  const now = input.now ?? new Date();
  const requestedAt = new Date(`${input.date}T${minutesToTime(serviceStartMin)}:00Z`);
  // Comparaison en UTC : la politique s'applique dans le fuseau du salon (Africa/Abidjan = UTC+0).
  const diffMinutes = (requestedAt.getTime() - now.getTime()) / 60000;
  if (diffMinutes < policy.minAdvanceMinutes) {
    reasons.push(`Délai minimum de réservation non respecté (${policy.minAdvanceMinutes} min).`);
  }
  if (diffMinutes > policy.maxAdvanceDays * 24 * 60) {
    reasons.push(`Réservation au-delà de ${policy.maxAdvanceDays} jours à l'avance.`);
  }

  // 2. Horaires d'ouverture du salon
  const hours = input.openingHours.find((h) => h.day === day);
  if (!hours || hours.closed) {
    reasons.push(`Le salon est fermé le ${day}.`);
  } else {
    const open = timeToMinutes(hours.open);
    const close = timeToMinutes(hours.close);
    if (occupiedStartMin < open || occupiedEndMin > close) {
      reasons.push(`Créneau hors horaires d'ouverture (${hours.open}–${hours.close}).`);
    }
  }

  // 3. Poste de travail requis / sélectionné
  const workstation = input.workstationId
    ? input.workstations.find((w) => w.id === input.workstationId)
    : input.service.requiredWorkstationId
      ? input.workstations.find((w) => w.id === input.service.requiredWorkstationId)
      : undefined;
  if ((input.workstationId || input.service.requiredWorkstationId) && !workstation) {
    reasons.push('Poste de travail introuvable.');
  }
  if (workstation && (workstation.status === 'maintenance' || workstation.status === 'unavailable')) {
    reasons.push(`Le poste « ${workstation.name} » n'est pas disponible.`);
  }
  if (workstation?.requiredServiceCategory && workstation.requiredServiceCategory !== input.service.name) {
    // Réservé aux postes spécialisés : contrôle de compatibilité laissé à la Configuration.
  }

  // 4. Planning et(absences du coiffeur
  if (input.staffId) {
    const schedule = input.staffSchedules.find((s) => s.staffId === input.staffId && s.dayOfWeek === dow);
    if (schedule?.off) {
      reasons.push('Le collaborateur est en jour de repos.');
    } else if (schedule) {
      const sStart = timeToMinutes(schedule.start);
      const sEnd = timeToMinutes(schedule.end);
      if (occupiedStartMin < sStart || occupiedEndMin > sEnd) {
        reasons.push(`Hors horaires de travail du collaborateur (${schedule.start}–${schedule.end}).`);
      }
    }
    const absence = input.absences.find(
      (a) =>
        a.staffId === input.staffId &&
        a.date === input.date &&
        intervalsOverlap(
          occupiedStartMin,
          occupiedEndMin,
          a.start ? timeToMinutes(a.start) : 0,
          a.end ? timeToMinutes(a.end) : 24 * 60
        )
    );
    if (absence) {
      reasons.push(`Collaborateur absent (${absence.reason}).`);
    }
    if (input.service.allowedStaffIds && !input.service.allowedStaffIds.includes(input.staffId)) {
      reasons.push('Ce collaborateur n’est pas habilité à réaliser cette prestation.');
    }
  }

  // 5. Conflits avec les réservations existantes (même coiffeur OU même poste)
  for (const booking of input.existingBookings) {
    if (booking.date !== input.date) continue;
    if (!intervalsOverlap(occupiedStartMin, occupiedEndMin, booking.startMin, booking.endMin)) continue;
    if (input.staffId && booking.staffId === input.staffId) {
      reasons.push('Le coiffeur est déjà occupé sur ce créneau.');
      break;
    }
    if (workstation && booking.workstationId === workstation.id) {
      reasons.push(`Le poste « ${workstation.name} » est déjà occupé sur ce créneau.`);
      break;
    }
    // Capacité globale : sans ressource nommée, on bloque uniquement les conflits de ressource explicite.
  }

  return {
    available: reasons.length === 0,
    reasons,
    occupiedStartMin,
    occupiedEndMin,
    serviceEndMin,
  };
}

export function assertSlotAvailable(input: AvailabilityInput): SlotAvailability {
  const result = checkSlotAvailability(input);
  if (!result.available) {
    throw new AvailabilityError(result.reasons.join(' '));
  }
  return result;
}

export interface AvailableSlot {
  startTime: string;
  endTime: string;
  staffId?: string;
  workstationId?: string;
}

export function listAvailableSlots(
  input: Omit<AvailabilityInput, 'requestedStart'>
): AvailableSlot[] {
  const day = dayNameIso(input.date);
  const hours = input.openingHours.find((h) => h.day === day);
  if (!hours || hours.closed) return [];
  const open = timeToMinutes(hours.open);
  const close = timeToMinutes(hours.close);
  const prep = Math.max(0, Math.round(input.service.prepMin ?? 0));
  const cleanup = Math.max(0, Math.round(input.service.cleanupMin ?? 0));
  const duration = Math.max(1, Math.round(input.service.durationMin));
  const step = Math.max(5, Math.round(input.slotStepMin ?? 30));
  const slots: AvailableSlot[] = [];

  for (let start = open + prep; start + duration + cleanup <= close; start += step) {
    const startTime = minutesToTime(start);
    const availability = checkSlotAvailability({ ...input, requestedStart: startTime });
    if (availability.available) {
      slots.push({
        startTime,
        endTime: minutesToTime(availability.serviceEndMin),
        staffId: input.staffId,
        workstationId: input.workstationId ?? input.service.requiredWorkstationId,
      });
    }
  }
  return slots;
}

/** Transitions autorisées d'un rendez-vous (RoaDV2 §8.3). */
export const BOOKING_STATUS_TRANSITIONS: Record<string, string[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['arrived', 'in_progress', 'completed', 'cancelled', 'no_show'],
  arrived: ['in_progress', 'completed', 'cancelled', 'no_show'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
  no_show: [],
};

export function canTransitionBooking(from: string, to: string): boolean {
  return BOOKING_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}
