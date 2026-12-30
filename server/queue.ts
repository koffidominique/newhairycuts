/**
 * Gestion des files d'attente (RoaDV2 §19) — modèle « agence » adapté au
 * salon (inspiré des files numérotées des grandes surfaces type
 * Orange/MTN, où les guichets appellent les numéros dans l'ordre).
 *
 * La file concerne les clients PRÉSENTS dans le salon qui attendent
 * qu'un siège et un coiffeur se libèrent. Les rendez-vous réservés en
 * ligne (date + heure) sont fusionnés à la même file :
 *
 * - un client sur place reçoit un numéro « A » à son arrivée ;
 * - un client en ligne qui s'annonce reçoit un numéro « B » ;
 * - les rendez-vous confirmés du jour apparaissent en amont (« R »,
 *   statut EXPECTED) avec leur heure réservée et leur coiffeur réservé ;
 * - quand le client de rendez-vous se présente, le personnel le marque
 *   « présent » (check-in) : il entre dans la file des présents avec
 *   pour référence son heure réservée — il passe donc devant les
 *   clients arrivés après son créneau, derrière ceux arrivés avant ;
 * - si l'heure réservée passe (+ délai de grâce réglable) sans
 *   présentation, le ticket est libéré (EXPIRED) et la place revient au
 *   client présent en tête de file. S'il se présente ensuite, il est
 *   réintégré en fin de file à son heure d'arrivée réelle.
 *
 * L'ordre de prise en charge suit le « temps effectif » de chaque
 * ticket présent (arrivée ou heure réservée honorée), départage VIP,
 * puis ancienneté. L'appel attribue un siège (guichet) et le coiffeur :
 * pour un rendez-vous, seul le coiffeur réservé peut l'appeler.
 *
 * Cycle : EXPECTED → (check-in) WAITING → CALLED → IN_SERVICE → DONE
 * (+ NO_SHOW / CANCELLED / EXPIRED). Numérotation journalière par
 * préfixe via `queue_counters` (repart à A001 chaque jour d'Abidjan).
 *
 * Accès : personnel du salon (`bookings.view`/`bookings.create`,
 * `establishment.update` pour les réglages) ; création et suivi publics
 * sans données personnelles exposées.
 */
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA } from './neonDb.ts';
import {
  fail,
  insertRelationalAudit,
  loadPayload,
  membershipFor,
  newId,
  roleHasPermission,
  type TenantResourceResult,
} from './tenantResources.ts';

export type QueuePrefix = 'A' | 'B' | 'R';
export type QueueSource = 'walkin' | 'online' | 'booking';
export type QueueKind = 'walkin' | 'booking';
export type QueueStatus =
  | 'EXPECTED'
  | 'WAITING'
  | 'CALLED'
  | 'IN_SERVICE'
  | 'DONE'
  | 'NO_SHOW'
  | 'CANCELLED'
  | 'EXPIRED';
export type QueueAction = 'call' | 'start' | 'done' | 'noshow' | 'cancel' | 'release';

export interface QueueActor {
  userId: string;
  name: string;
}

const PREFIX_BY_SOURCE: Record<QueueSource, QueuePrefix> = {
  walkin: 'A',
  online: 'B',
  booking: 'R',
};

const TERMINAL_STATUSES = new Set<QueueStatus>(['DONE', 'NO_SHOW', 'CANCELLED', 'EXPIRED']);

export interface QueueSettingsDto {
  establishmentId: string;
  graceMinutes: number;
  earlyWindowMinutes: number;
}

const DEFAULT_SETTINGS = { graceMinutes: 15, earlyWindowMinutes: 20 };

/** Jour courant au fuseau du salon (Africa/Abidjan), format AAAA-MM-JJ. */
export function abidjanDay(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Abidjan',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Instant (UTC) d'un créneau Abidjan « AAAA-MM-JJ » + « HH:mm » (GMT+0). */
export function abidjanDateTime(date: string, time: string): Date {
  return new Date(`${date}T${time}:00Z`);
}

export interface QueueTicketDto {
  id: string;
  label: string;
  prefix: string;
  seq: number;
  source: string;
  kind: QueueKind;
  status: QueueStatus;
  customerName: string;
  customerPhone: string;
  customerUserId: string | null;
  serviceId: string | null;
  serviceName: string;
  stylistId: string | null;
  stylistName: string;
  reservedStylistId: string | null;
  priority: boolean;
  bookingId: string | null;
  bookingStartAt: string | null;
  checkedInAt: string | null;
  effectiveAt: string | null;
  seatLabel: string;
  notes: string;
  callCount: number;
  /** Rang dans la file des présents (1 = prochain appelé) quand le ticket attend. */
  position: number | null;
  /** Minutes d'attente présent (depuis la présentation ou l'arrivée). */
  waitMinutes: number;
  /** Minutes de prise en charge si commencée/terminée. */
  serviceMinutes: number | null;
  /** Estimation du délai restant avant l'appel (tickets présents en attente). */
  estimatedWaitMinutes: number | null;
  queueDay: string;
  createdAt: string | null;
  calledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

interface QueueRow {
  id: string;
  establishment_id: string;
  organization_id: string | null;
  label: string;
  seq: number;
  prefix: string;
  queue_day: Date | string;
  source: string;
  kind: string;
  customer_name: string;
  customer_phone: string;
  customer_user_id: string | null;
  service_id: string | null;
  service_name: string;
  stylist_id: string | null;
  stylist_name: string;
  reserved_stylist_id: string | null;
  priority: boolean;
  status: QueueStatus;
  booking_id: string | null;
  booking_start_at: Date | string | null;
  checked_in_at: Date | string | null;
  effective_at: Date | string | null;
  seat_label: string;
  notes: string;
  call_count: number;
  created_by: string;
  called_at: Date | string | null;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

const TICKET_COLUMNS = `
  id, establishment_id, organization_id, label, seq, prefix, queue_day, source, kind,
  customer_name, customer_phone, customer_user_id, service_id, service_name,
  stylist_id, stylist_name, reserved_stylist_id, priority, status, booking_id,
  booking_start_at, checked_in_at, effective_at, seat_label, notes, call_count,
  created_by, called_at, started_at, finished_at, created_at, updated_at`;

/** Ordre des présents : temps effectif, VIP en départage, ancienneté. */
const PRESENT_ORDER = `effective_at ASC NULLS LAST, priority DESC, created_at ASC, id ASC`;

function toIso(v: Date | string | null): string | null {
  return v ? (v instanceof Date ? v.toISOString() : new Date(v).toISOString()) : null;
}

function toDate(v: Date | string | null): Date | null {
  if (!v) return null;
  return v instanceof Date ? v : new Date(v);
}

function minutesBetween(a: Date | string | null, b: Date | string | null): number | null {
  const da = toDate(a);
  const dbDate = toDate(b);
  if (!da || !dbDate) return null;
  return Math.max(0, Math.round((dbDate.getTime() - da.getTime()) / 60000));
}

function withBypassTx<T>(db: Database, fn: (client: DbClient) => Promise<T>): Promise<T> {
  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    return fn(client);
  });
}

async function organizationForEstablishment(db: Database, establishmentId: string): Promise<string | null> {
  try {
    const res = await db.query<{ organization_id: string }>(
      `SELECT organization_id FROM ${NEON_SCHEMA}.establishments WHERE id = $1 LIMIT 1`,
      [establishmentId]
    );
    return res.rows[0]?.organization_id ?? null;
  } catch {
    return null;
  }
}

async function readSettings(client: DbClient, establishmentId: string): Promise<{ graceMinutes: number; earlyWindowMinutes: number }> {
  try {
    const res = await client.query<{ queue_grace_minutes: number | null; queue_early_window_minutes: number | null }>(
      `SELECT queue_grace_minutes, queue_early_window_minutes
       FROM ${NEON_SCHEMA}.establishments WHERE id = $1 LIMIT 1`,
      [establishmentId]
    );
    const row = res.rows[0];
    return {
      graceMinutes: Number(row?.queue_grace_minutes ?? DEFAULT_SETTINGS.graceMinutes),
      earlyWindowMinutes: Number(row?.queue_early_window_minutes ?? DEFAULT_SETTINGS.earlyWindowMinutes),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function getQueueSettings(
  db: Database,
  actorUserId: string,
  establishmentId: string
): Promise<TenantResourceResult<QueueSettingsDto>> {
  const membership = await membershipFor(db, actorUserId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'bookings.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter la file d’attente.');
  }
  return db.withTenantContext([establishmentId], async (client) => {
    const settings = await readSettings(client, establishmentId);
    return { ok: true as const, establishmentId, ...settings };
  });
}

export async function updateQueueSettings(
  db: Database,
  actor: QueueActor,
  establishmentId: string,
  input: { graceMinutes?: number; earlyWindowMinutes?: number }
): Promise<TenantResourceResult<QueueSettingsDto>> {
  const membership = await membershipFor(db, actor.userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'establishment.update')) {
    return fail('FORBIDDEN', 'Accès refusé : seuls le propriétaire et le manager règlent la file d’attente.');
  }
  const clamp = (v: number | undefined, fallback: number) =>
    v === undefined ? fallback : Math.min(120, Math.max(0, Math.round(v)));
  return db.withTenantContext([establishmentId], async (client) => {
    const current = await readSettings(client, establishmentId);
    const next = {
      graceMinutes: clamp(input.graceMinutes, current.graceMinutes),
      earlyWindowMinutes: clamp(input.earlyWindowMinutes, current.earlyWindowMinutes),
    };
    await client.query(
      `UPDATE ${NEON_SCHEMA}.establishments
       SET queue_grace_minutes = $2, queue_early_window_minutes = $3
       WHERE id = $1`,
      [establishmentId, next.graceMinutes, next.earlyWindowMinutes]
    );
    await insertRelationalAudit(client, {
      actorName: actor.name,
      actorRole: 'staff',
      action: 'QUEUE_SETTINGS_UPDATED',
      entityType: 'establishment',
      entityId: establishmentId,
      details: `File d’attente : grâce ${next.graceMinutes} min, anticipation ${next.earlyWindowMinutes} min.`,
      establishmentId,
    }).catch(() => undefined);
    return { ok: true as const, establishmentId, ...next };
  });
}

async function nextSequence(client: DbClient, establishmentId: string, day: string, prefix: QueuePrefix): Promise<number> {
  const res = await client.query<{ seq: number }>(
    `INSERT INTO ${NEON_SCHEMA}.queue_counters (establishment_id, queue_day, prefix, next_seq)
     VALUES ($1, $2::date, $3, 2)
     ON CONFLICT (establishment_id, queue_day, prefix)
     DO UPDATE SET next_seq = ${NEON_SCHEMA}.queue_counters.next_seq + 1
     RETURNING next_seq - 1 AS seq`,
    [establishmentId, day, prefix]
  );
  return Number(res.rows[0]?.seq ?? 1);
}

function labelFor(prefix: QueuePrefix, seq: number): string {
  return `${prefix}${String(seq).padStart(3, '0')}`;
}

/** Durée moyenne d'une prise en charge terminée aujourd'hui (repli : prestations). */
async function averageServiceMinutes(
  client: DbClient,
  establishmentId: string,
  day: string
): Promise<number> {
  try {
    const res = await client.query<{ avg_minutes: string | null }>(
      `SELECT AVG(EXTRACT(EPOCH FROM (finished_at - started_at)) / 60)::text AS avg_minutes
       FROM ${NEON_SCHEMA}.queue_tickets
       WHERE establishment_id = $1 AND queue_day = $2::date
         AND status = 'DONE' AND started_at IS NOT NULL AND finished_at IS NOT NULL`,
      [establishmentId, day]
    );
    const avg = Number(res.rows[0]?.avg_minutes ?? NaN);
    if (Number.isFinite(avg) && avg >= 1) return Math.min(240, Math.max(5, Math.round(avg)));
  } catch {
    // repli ci-dessous
  }
  try {
    const res = await client.query<{ avg_duration: string | null }>(
      `SELECT AVG(duration_min)::text AS avg_duration FROM ${NEON_SCHEMA}.services
       WHERE establishment_id = $1 AND active = TRUE AND duration_min > 0`,
      [establishmentId]
    );
    const avg = Number(res.rows[0]?.avg_duration ?? NaN);
    if (Number.isFinite(avg) && avg >= 1) return Math.min(240, Math.max(5, Math.round(avg)));
  } catch {
    // repli final
  }
  return 25;
}

async function presentRows(client: DbClient, establishmentId: string, day: string): Promise<QueueRow[]> {
  const res = await client.query<QueueRow>(
    `SELECT ${TICKET_COLUMNS} FROM ${NEON_SCHEMA}.queue_tickets
     WHERE establishment_id = $1 AND queue_day = $2::date AND status = 'WAITING'
     ORDER BY ${PRESENT_ORDER}`,
    [establishmentId, day]
  );
  return res.rows;
}

function positionMap(rows: QueueRow[]): Map<string, number> {
  const map = new Map<string, number>();
  rows.forEach((row, index) => map.set(row.id, index + 1));
  return map;
}

function rowToDto(row: QueueRow, positions: Map<string, number>, avgService: number): QueueTicketDto {
  const presentedAt = row.checked_in_at ?? row.created_at;
  const waitMinutes =
    row.status === 'EXPECTED'
      ? 0
      : minutesBetween(presentedAt, row.called_at ?? (TERMINAL_STATUSES.has(row.status) ? row.finished_at : new Date())) ?? 0;
  const position = row.status === 'WAITING' ? positions.get(row.id) ?? null : null;
  return {
    id: row.id,
    label: row.label,
    prefix: row.prefix,
    seq: Number(row.seq),
    source: row.source,
    kind: row.kind === 'booking' ? 'booking' : 'walkin',
    status: row.status,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerUserId: row.customer_user_id,
    serviceId: row.service_id,
    serviceName: row.service_name,
    stylistId: row.stylist_id,
    stylistName: row.stylist_name,
    reservedStylistId: row.reserved_stylist_id,
    priority: row.priority === true,
    bookingId: row.booking_id,
    bookingStartAt: toIso(row.booking_start_at),
    checkedInAt: toIso(row.checked_in_at),
    effectiveAt: toIso(row.effective_at),
    seatLabel: row.seat_label ?? '',
    notes: row.notes,
    callCount: Number(row.call_count ?? 0),
    position,
    waitMinutes,
    serviceMinutes: minutesBetween(row.started_at, row.finished_at ?? (row.status === 'IN_SERVICE' ? new Date() : null)),
    estimatedWaitMinutes: position !== null ? Math.min(480, position * avgService) : null,
    queueDay: row.queue_day instanceof Date
      ? row.queue_day.toISOString().slice(0, 10)
      : String(row.queue_day).slice(0, 10),
    createdAt: toIso(row.created_at),
    calledAt: toIso(row.called_at),
    startedAt: toIso(row.started_at),
    finishedAt: toIso(row.finished_at),
  };
}

async function resolveServiceName(
  client: DbClient,
  establishmentId: string,
  serviceId?: string,
  serviceName?: string
): Promise<{ serviceId: string | null; serviceName: string }> {
  const cleanName = (serviceName?.trim() ?? '').slice(0, 120);
  if (!serviceId) return { serviceId: null, serviceName: cleanName };
  try {
    const res = await client.query<{ name: string }>(
      `SELECT name FROM ${NEON_SCHEMA}.services WHERE id = $1 AND establishment_id = $2 LIMIT 1`,
      [serviceId, establishmentId]
    );
    if (res.rows[0]) return { serviceId, serviceName: res.rows[0].name };
  } catch {
    // repli sur le nom fourni
  }
  return { serviceId, serviceName: cleanName };
}

async function resolveStylistName(
  client: DbClient,
  establishmentId: string,
  stylistId?: string,
  stylistName?: string
): Promise<{ stylistId: string | null; stylistName: string }> {
  const cleanName = (stylistName?.trim() ?? '').slice(0, 120);
  if (!stylistId) return { stylistId: null, stylistName: cleanName };
  try {
    const payload = await loadPayload(client);
    const member = payload?.staff.find(
      (s) => s.id === stylistId && s.establishmentId === establishmentId && s.active
    );
    if (member) return { stylistId, stylistName: member.fullName };
  } catch {
    // repli sur le nom fourni
  }
  return { stylistId, stylistName: cleanName };
}

/**
 * Libère les rendez-vous attendus dont le délai de grâce est écoulé :
 * la place revient aux clients présents. À exécuter avant toute lecture
 * ou décision d'appel (évaluation paresseuse, idempotente).
 */
async function expireOverdueBookings(client: DbClient, establishmentId: string, day: string): Promise<void> {
  const settings = await readSettings(client, establishmentId);
  const res = await client.query<{ id: string; label: string }>(
    `UPDATE ${NEON_SCHEMA}.queue_tickets
     SET status = 'EXPIRED', finished_at = NOW(), updated_at = NOW()
     WHERE establishment_id = $1 AND queue_day = $2::date AND kind = 'booking'
       AND status = 'EXPECTED' AND booking_start_at IS NOT NULL
       AND booking_start_at + make_interval(mins => $3) < NOW()
     RETURNING id, label`,
    [establishmentId, day, settings.graceMinutes]
  );
  for (const row of res.rows) {
    await insertRelationalAudit(client, {
      actorName: 'Système file d’attente',
      actorRole: 'staff',
      action: 'QUEUE_TICKET_EXPIRED',
      entityType: 'queue_ticket',
      entityId: row.id,
      details: `Rendez-vous ${row.label} libéré : client absent après le délai de grâce (${settings.graceMinutes} min).`,
      establishmentId,
    }).catch(() => undefined);
  }
}

/**
 * Matérialise les rendez-vous confirmés du jour en tickets EXPECTED
 * (une seule fois par réservation). Lecture seule du snapshot.
 */
async function materializeTodayBookings(client: DbClient, establishmentId: string, day: string, organizationId: string | null): Promise<void> {
  let payload;
  try {
    payload = await loadPayload(client);
  } catch {
    return;
  }
  if (!payload) return;
  const todays = payload.bookings.filter(
    (b) => b.establishmentId === establishmentId && b.date === day && b.status === 'confirmed'
  );
  for (const booking of todays) {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM ${NEON_SCHEMA}.queue_tickets WHERE booking_id = $1 LIMIT 1`,
      [booking.id]
    );
    if (existing.rows.length > 0) continue;
    const seq = await nextSequence(client, establishmentId, day, 'R');
    const startAt = abidjanDateTime(booking.date, booking.startTime).toISOString();
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.queue_tickets
         (id, establishment_id, organization_id, label, seq, prefix, queue_day, source, kind,
          customer_name, customer_phone, customer_user_id, service_id, service_name,
          stylist_id, stylist_name, reserved_stylist_id, priority, status, booking_id,
          booking_start_at, checked_in_at, effective_at, seat_label, notes, call_count,
          created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,'R',$6::date,'booking','booking',$7,$8,$9,$10,$11,$12,$13,$12,FALSE,'EXPECTED',$14,$15::timestamptz,NULL,$15::timestamptz,'',$16,0,'system',NOW(),NOW())
       ON CONFLICT (booking_id) WHERE booking_id IS NOT NULL DO NOTHING`,
      [
        newId('qticket'),
        establishmentId,
        organizationId,
        labelFor('R', seq),
        seq,
        day,
        booking.customerName,
        booking.customerPhone ?? '',
        booking.customerId ?? null,
        booking.serviceId ?? null,
        booking.serviceName ?? '',
        booking.stylistId ?? null,
        booking.stylistName ?? '',
        booking.id,
        startAt,
        booking.notes ?? '',
      ]
    );
  }
}

/** Mise à jour paresseuse complète : libération des absents + RDV du jour. */
async function refreshQueue(client: DbClient, establishmentId: string, day: string, organizationId: string | null): Promise<void> {
  await materializeTodayBookings(client, establishmentId, day, organizationId);
  await expireOverdueBookings(client, establishmentId, day);
}

async function dtoForClient(
  client: DbClient,
  establishmentId: string,
  day: string,
  row: QueueRow
): Promise<QueueTicketDto> {
  const presents = await presentRows(client, establishmentId, day);
  const avg = await averageServiceMinutes(client, establishmentId, day);
  return rowToDto(row, positionMap(presents), avg);
}

export interface CreateQueueTicketInput {
  source?: QueueSource;
  customerName?: string;
  customerPhone?: string;
  serviceId?: string;
  serviceName?: string;
  stylistId?: string;
  stylistName?: string;
  priority?: boolean;
  bookingId?: string;
  notes?: string;
}

interface InsertTicketParams {
  actorName: string;
  createdBy: string;
  organizationId: string | null;
  customerUserId: string | null;
  input: CreateQueueTicketInput;
  source: QueueSource;
  kind: QueueKind;
  status?: Extract<QueueStatus, 'WAITING' | 'EXPECTED'>;
  checkedIn?: boolean;
}

async function insertTicket(
  client: DbClient,
  establishmentId: string,
  params: InsertTicketParams
): Promise<QueueRow> {
  const day = abidjanDay();
  const prefix = PREFIX_BY_SOURCE[params.source];
  const seq = await nextSequence(client, establishmentId, day, prefix);
  const label = labelFor(prefix, seq);
  const service = await resolveServiceName(client, establishmentId, params.input.serviceId, params.input.serviceName);
  const stylist = await resolveStylistName(client, establishmentId, params.input.stylistId, params.input.stylistName);
  const id = newId('qticket');
  const nowIso = new Date().toISOString();
  const checkedIn = params.checkedIn ?? true;

  const res = await client.query<QueueRow>(
    `INSERT INTO ${NEON_SCHEMA}.queue_tickets
       (id, establishment_id, organization_id, label, seq, prefix, queue_day, source, kind,
        customer_name, customer_phone, customer_user_id, service_id, service_name,
        stylist_id, stylist_name, reserved_stylist_id, priority, status, booking_id,
        booking_start_at, checked_in_at, effective_at, seat_label, notes, call_count,
        created_by, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::date,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,NULL,$21,$22,'',$23,0,$24,NOW(),NOW())
     RETURNING ${TICKET_COLUMNS}`,
    [
      id,
      establishmentId,
      params.organizationId,
      label,
      seq,
      prefix,
      day,
      params.source,
      params.kind,
      (params.input.customerName ?? '').trim().slice(0, 120),
      (params.input.customerPhone?.trim() ?? '').slice(0, 40),
      params.customerUserId,
      service.serviceId,
      service.serviceName,
      stylist.stylistId,
      stylist.stylistName,
      params.kind === 'booking' ? stylist.stylistId : null,
      params.input.priority === true,
      params.status ?? 'WAITING',
      params.input.bookingId?.trim() || null,
      checkedIn ? nowIso : null,
      checkedIn ? nowIso : null,
      (params.input.notes?.trim() ?? '').slice(0, 500),
      params.createdBy,
    ]
  );
  const row = res.rows[0];
  await insertRelationalAudit(client, {
    actorName: params.actorName,
    actorRole: 'staff',
    action: 'QUEUE_TICKET_CREATED',
    entityType: 'queue_ticket',
    entityId: id,
    details: `Ticket ${label} créé (${params.source}) pour ${row.customer_name?.trim() || 'client de passage'}.`,
    establishmentId,
  }).catch(() => undefined);
  return row;
}

function validateCreateInput(input: CreateQueueTicketInput, requireName = true): string | null {
  const name = input.customerName?.trim() ?? '';
  if (requireName && name.length < 2) return 'Nom du client requis (min. 2 caractères).';
  const phone = input.customerPhone?.trim() ?? '';
  if (phone.length > 0 && phone.length < 6) return 'Téléphone invalide (min. 6 caractères si renseigné).';
  return null;
}

export async function createQueueTicket(
  db: Database,
  actor: QueueActor,
  establishmentId: string,
  input: CreateQueueTicketInput
): Promise<TenantResourceResult<{ ticket: QueueTicketDto }>> {
  const membership = await membershipFor(db, actor.userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'bookings.create')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas gérer la file d’attente.');
  }
  const organizationId = await organizationForEstablishment(db, establishmentId);
  const day = abidjanDay();

  // Rendez-vous existant : la création manuelle devient un check-in.
  if (input.source === 'booking' && input.bookingId?.trim()) {
    return db.withTenantContext([establishmentId], async (client) => {
      await refreshQueue(client, establishmentId, day, organizationId);
      const existing = await client.query<QueueRow>(
        `SELECT ${TICKET_COLUMNS} FROM ${NEON_SCHEMA}.queue_tickets
         WHERE booking_id = $1 AND establishment_id = $2 LIMIT 1`,
        [input.bookingId, establishmentId]
      );
      const row = existing.rows[0];
      if (row) {
        const checked = await applyCheckIn(client, actor, establishmentId, row);
        if (!checked.ok) return checked;
        return { ok: true as const, ticket: await dtoForClient(client, establishmentId, day, checked.ticket) };
      }
      const invalidMessage = validateCreateInput(input);
      if (invalidMessage) return fail('INVALID_PAYLOAD', invalidMessage);
      const created = await insertTicket(client, establishmentId, {
        actorName: actor.name,
        createdBy: actor.userId,
        organizationId,
        customerUserId: null,
        input,
        source: 'booking',
        kind: 'booking',
      });
      return { ok: true as const, ticket: await dtoForClient(client, establishmentId, day, created) };
    });
  }

  const source: QueueSource = input.source === 'online' ? 'online' : 'walkin';
  // Client de passage (walkin) : numéro seul, ni nom ni téléphone requis.
  // Les sources en ligne conservent l'identité complète (nom + téléphone).
  const invalidMessage = validateCreateInput(input, source === 'online');
  if (invalidMessage) return fail('INVALID_PAYLOAD', invalidMessage);

  return db.withTenantContext([establishmentId], async (client) => {
    await refreshQueue(client, establishmentId, day, organizationId);
    const created = await insertTicket(client, establishmentId, {
      actorName: actor.name,
      createdBy: actor.userId,
      organizationId,
      customerUserId: null,
      input,
      source,
      kind: 'walkin',
    });
    return { ok: true as const, ticket: await dtoForClient(client, establishmentId, day, created) };
  });
}

export async function createPublicQueueTicket(
  db: Database,
  establishmentId: string,
  input: CreateQueueTicketInput,
  customerUserId: string | null
): Promise<TenantResourceResult<{ ticket: QueueTicketDto }>> {
  const invalidMessage = validateCreateInput(input);
  if (invalidMessage) return fail('INVALID_PAYLOAD', invalidMessage);
  if ((input.customerPhone?.trim() ?? '').length < 6) {
    return fail('INVALID_PAYLOAD', 'Téléphone requis pour prendre un numéro en ligne (min. 6 caractères).');
  }
  const organizationId = await organizationForEstablishment(db, establishmentId);
  if (!organizationId) return fail('NOT_FOUND', 'Établissement introuvable.');
  const day = abidjanDay();

  const created = await withBypassTx(db, async (client) => {
    const estRes = await client.query<{ is_published: boolean }>(
      `SELECT is_published FROM ${NEON_SCHEMA}.establishments WHERE id = $1 LIMIT 1`,
      [establishmentId]
    );
    if (!estRes.rows[0]?.is_published) return null;
    await refreshQueue(client, establishmentId, day, organizationId);
    const row = await insertTicket(client, establishmentId, {
      actorName: (input.customerName ?? '').trim(),
      createdBy: customerUserId ?? 'public',
      organizationId,
      customerUserId,
      input,
      source: 'online',
      kind: 'walkin',
    });
    return dtoForClient(client, establishmentId, day, row);
  });
  if (!created) return fail('NOT_FOUND', 'Établissement introuvable.');
  return { ok: true, ticket: created };
}

export async function listQueueTickets(
  db: Database,
  actorUserId: string,
  establishmentId: string,
  filters: { day?: string; status?: string } = {}
): Promise<TenantResourceResult<{ establishmentId: string; day: string; tickets: QueueTicketDto[] }>> {
  const membership = await membershipFor(db, actorUserId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'bookings.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter la file d’attente.');
  }
  const day = filters.day && /^\d{4}-\d{2}-\d{2}$/.test(filters.day) ? filters.day : abidjanDay();
  const organizationId = await organizationForEstablishment(db, establishmentId);
  return db.withTenantContext([establishmentId], async (client) => {
    if (day === abidjanDay()) await refreshQueue(client, establishmentId, day, organizationId);
    const conditions: string[] = ['establishment_id = $1', 'queue_day = $2::date'];
    const params: unknown[] = [establishmentId, day];
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`status = $${params.length}`);
    }
    const res = await client.query<QueueRow>(
      `SELECT ${TICKET_COLUMNS} FROM ${NEON_SCHEMA}.queue_tickets
       WHERE ${conditions.join(' AND ')}
       ORDER BY CASE status
         WHEN 'CALLED' THEN 0 WHEN 'IN_SERVICE' THEN 1 WHEN 'WAITING' THEN 2
         WHEN 'EXPECTED' THEN 3 ELSE 4 END,
         COALESCE(effective_at, booking_start_at, created_at) ASC, id ASC
       LIMIT 300`,
      params
    );
    const presents = await presentRows(client, establishmentId, day);
    const avg = await averageServiceMinutes(client, establishmentId, day);
    const positions = positionMap(presents);
    return {
      ok: true as const,
      establishmentId,
      day,
      tickets: res.rows.map((r) => rowToDto(r, positions, avg)),
    };
  });
}

const TRANSITIONS: Record<QueueAction, { from: QueueStatus[]; to: QueueStatus }> = {
  call: { from: ['WAITING', 'CALLED'], to: 'CALLED' },
  start: { from: ['CALLED'], to: 'IN_SERVICE' },
  done: { from: ['IN_SERVICE'], to: 'DONE' },
  noshow: { from: ['WAITING', 'CALLED'], to: 'NO_SHOW' },
  cancel: { from: ['EXPECTED', 'WAITING', 'CALLED', 'IN_SERVICE'], to: 'CANCELLED' },
  release: { from: ['EXPECTED'], to: 'EXPIRED' },
};

async function requireStaff(
  db: Database,
  actor: QueueActor,
  establishmentId: string,
  permission: 'bookings.view' | 'bookings.create'
): Promise<TenantResourceResult<true>> {
  const membership = await membershipFor(db, actor.userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, permission)) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas gérer la file d’attente.');
  }
  return { ok: true } as TenantResourceResult<true>;
}

export async function transitionQueueTicket(
  db: Database,
  actor: QueueActor,
  establishmentId: string,
  ticketId: string,
  action: QueueAction,
  options: { stylistId?: string; stylistName?: string; seatLabel?: string } = {}
): Promise<TenantResourceResult<{ ticket: QueueTicketDto }>> {
  const gate = await requireStaff(db, actor, establishmentId, 'bookings.create');
  if (!gate.ok) return fail(gate.code, gate.message);
  const rule = TRANSITIONS[action];
  const day = abidjanDay();
  const organizationId = await organizationForEstablishment(db, establishmentId);

  return db.withTenantContext([establishmentId], async (client): Promise<TenantResourceResult<{ ticket: QueueTicketDto }>> => {
    await refreshQueue(client, establishmentId, day, organizationId);
    const currentRes = await client.query<QueueRow>(
      `SELECT ${TICKET_COLUMNS} FROM ${NEON_SCHEMA}.queue_tickets
       WHERE id = $1 AND establishment_id = $2 LIMIT 1`,
      [ticketId, establishmentId]
    );
    const current = currentRes.rows[0];
    if (!current) return fail('NOT_FOUND', 'Ticket de file introuvable.');
    if (!rule.from.includes(current.status)) {
      return fail('INVALID_TRANSITION', `Action impossible depuis le statut ${current.status}.`);
    }

    const stamps: string[] = ['status = $3', 'updated_at = NOW()'];
    const params: unknown[] = [ticketId, establishmentId, rule.to];
    if (action === 'call') {
      stamps.push('called_at = NOW()', 'call_count = call_count + 1');
      const stylist = await resolveStylistName(client, establishmentId, options.stylistId, options.stylistName);
      const finalStylistId = stylist.stylistId ?? current.stylist_id;
      const finalStylistName = stylist.stylistName || current.stylist_name;
      params.push(finalStylistId, finalStylistName);
      stamps.push(`stylist_id = $${params.length - 1}`, `stylist_name = $${params.length}`);
      if (options.seatLabel !== undefined) {
        params.push(options.seatLabel.trim().slice(0, 40));
        stamps.push(`seat_label = $${params.length}`);
      }
    }
    if (action === 'start') stamps.push('started_at = NOW()');
    if (TERMINAL_STATUSES.has(rule.to)) stamps.push('finished_at = NOW()');

    const res = await client.query<QueueRow>(
      `UPDATE ${NEON_SCHEMA}.queue_tickets SET ${stamps.join(', ')}
       WHERE id = $1 AND establishment_id = $2
       RETURNING ${TICKET_COLUMNS}`,
      params
    );
    const row = res.rows[0];
    await insertRelationalAudit(client, {
      actorName: actor.name,
      actorRole: 'staff',
      action: `QUEUE_TICKET_${rule.to}`,
      entityType: 'queue_ticket',
      entityId: ticketId,
      details: `Ticket ${row.label} : ${current.status} → ${rule.to}${options.seatLabel ? ` (${options.seatLabel.trim()})` : ''}.`,
      establishmentId,
    }).catch(() => undefined);

    return { ok: true, ticket: await dtoForClient(client, establishmentId, day, row) };
  });
}

/**
 * Présentation d'un client de rendez-vous à l'accueil.
 * - Dans les délais (avant fin de grâce) : il entre dans la file des
 *   présents avec son heure réservée comme temps effectif.
 * - Après libération (EXPIRED) : il est réintégré en fin de file avec
 *   son heure d'arrivée réelle.
 */
async function applyCheckIn(
  client: DbClient,
  actor: QueueActor,
  establishmentId: string,
  row: QueueRow
): Promise<TenantResourceResult<{ ticket: QueueRow }>> {
  if (row.kind !== 'booking') {
    return fail('INVALID_TRANSITION', 'Seul un ticket de rendez-vous se présente à l’accueil.');
  }
  if (row.status === 'WAITING' || row.status === 'CALLED' || row.status === 'IN_SERVICE') {
    return { ok: true, ticket: row };
  }
  if (row.status !== 'EXPECTED' && row.status !== 'EXPIRED') {
    return fail('INVALID_TRANSITION', `Présentation impossible depuis le statut ${row.status}.`);
  }
  const settings = await readSettings(client, establishmentId);
  const now = new Date();
  const start = toDate(row.booking_start_at);
  const withinGrace = start !== null && now.getTime() <= start.getTime() + settings.graceMinutes * 60000;
  const late = row.status === 'EXPIRED' || !withinGrace;
  const effectiveAt = (start && withinGrace ? start : now).toISOString();

  const res = await client.query<QueueRow>(
    `UPDATE ${NEON_SCHEMA}.queue_tickets
     SET status = 'WAITING', checked_in_at = NOW(), effective_at = $3::timestamptz,
         finished_at = NULL, updated_at = NOW()
     WHERE id = $1 AND establishment_id = $2
     RETURNING ${TICKET_COLUMNS}`,
    [row.id, establishmentId, effectiveAt]
  );
  const updated = res.rows[0];
  await insertRelationalAudit(client, {
    actorName: actor.name,
    actorRole: 'staff',
    action: late ? 'QUEUE_TICKET_LATE_CHECKIN' : 'QUEUE_TICKET_CHECKIN',
    entityType: 'queue_ticket',
    entityId: row.id,
    details: late
      ? `Client ${row.label} présenté après libération : réintégré en file à ${now.toISOString()}.`
      : `Client ${row.label} présenté : rang effectif à son heure réservée.`,
    establishmentId,
  }).catch(() => undefined);
  return { ok: true, ticket: updated };
}

export async function checkInQueueTicket(
  db: Database,
  actor: QueueActor,
  establishmentId: string,
  ticketId: string
): Promise<TenantResourceResult<{ ticket: QueueTicketDto }>> {
  const gate = await requireStaff(db, actor, establishmentId, 'bookings.create');
  if (!gate.ok) return fail(gate.code, gate.message);
  const day = abidjanDay();
  const organizationId = await organizationForEstablishment(db, establishmentId);

  return db.withTenantContext([establishmentId], async (client): Promise<TenantResourceResult<{ ticket: QueueTicketDto }>> => {
    await refreshQueue(client, establishmentId, day, organizationId);
    const currentRes = await client.query<QueueRow>(
      `SELECT ${TICKET_COLUMNS} FROM ${NEON_SCHEMA}.queue_tickets
       WHERE id = $1 AND establishment_id = $2 LIMIT 1`,
      [ticketId, establishmentId]
    );
    const current = currentRes.rows[0];
    if (!current) return fail('NOT_FOUND', 'Ticket de file introuvable.');
    const checked = await applyCheckIn(client, actor, establishmentId, current);
    if (!checked.ok) return checked;
    return { ok: true, ticket: await dtoForClient(client, establishmentId, day, checked.ticket) };
  });
}

export async function callNextQueueTicket(
  db: Database,
  actor: QueueActor,
  establishmentId: string,
  options: { stylistId?: string; stylistName?: string; seatLabel?: string } = {}
): Promise<TenantResourceResult<{ ticket: QueueTicketDto }>> {
  const gate = await requireStaff(db, actor, establishmentId, 'bookings.create');
  if (!gate.ok) return fail(gate.code, gate.message);
  const day = abidjanDay();
  const organizationId = await organizationForEstablishment(db, establishmentId);

  return db.withTenantContext([establishmentId], async (client): Promise<TenantResourceResult<{ ticket: QueueTicketDto }>> => {
    await refreshQueue(client, establishmentId, day, organizationId);
    // Avec un coiffeur choisi : ses rendez-vous réservés + les clients
    // présents sans réservation (sur place ou en ligne), dans l'ordre
    // du temps effectif. Sans choix : toute la file des présents.
    const where = options.stylistId
      ? `establishment_id = $1 AND queue_day = $2::date AND status = 'WAITING'
         AND ((kind = 'booking' AND reserved_stylist_id = $3)
              OR (kind = 'walkin' AND (stylist_id IS NULL OR stylist_id = $3)))`
      : `establishment_id = $1 AND queue_day = $2::date AND status = 'WAITING'`;
    const params: unknown[] = options.stylistId
      ? [establishmentId, day, options.stylistId]
      : [establishmentId, day];
    const nextRes = await client.query<QueueRow>(
      `SELECT ${TICKET_COLUMNS} FROM ${NEON_SCHEMA}.queue_tickets
       WHERE ${where}
       ORDER BY ${PRESENT_ORDER}
       LIMIT 1 FOR UPDATE SKIP LOCKED`,
      params
    );
    const next = nextRes.rows[0];
    if (!next) return fail('NOT_FOUND', 'Aucun client présent en attente à appeler.');

    let stylistId = next.stylist_id;
    let stylistName = next.stylist_name;
    if (next.kind === 'booking' && next.reserved_stylist_id) {
      stylistId = next.reserved_stylist_id;
      if (!stylistName) {
        const resolved = await resolveStylistName(client, establishmentId, stylistId, undefined);
        stylistName = resolved.stylistName;
      }
    }
    if (options.stylistId || options.stylistName) {
      const resolved = await resolveStylistName(client, establishmentId, options.stylistId, options.stylistName);
      if (resolved.stylistId) stylistId = resolved.stylistId;
      if (resolved.stylistName) stylistName = resolved.stylistName;
    }
    const seatLabel = (options.seatLabel?.trim() ?? '').slice(0, 40);

    const res = await client.query<QueueRow>(
      `UPDATE ${NEON_SCHEMA}.queue_tickets
       SET status = 'CALLED', called_at = NOW(), call_count = call_count + 1,
           stylist_id = $3, stylist_name = $4, seat_label = $5, updated_at = NOW()
       WHERE id = $1 AND establishment_id = $2
       RETURNING ${TICKET_COLUMNS}`,
      [next.id, establishmentId, stylistId, stylistName, seatLabel]
    );
    const row = res.rows[0];
    await insertRelationalAudit(client, {
      actorName: actor.name,
      actorRole: 'staff',
      action: 'QUEUE_TICKET_CALLED',
      entityType: 'queue_ticket',
      entityId: row.id,
      details: `Appel du ticket ${row.label}${stylistName ? ` → ${stylistName}` : ''}${seatLabel ? ` (siège ${seatLabel})` : ''}.`,
      establishmentId,
    }).catch(() => undefined);

    return { ok: true, ticket: await dtoForClient(client, establishmentId, day, row) };
  });
}

export interface QueueStatsDto {
  establishmentId: string;
  day: string;
  expected: number;
  waiting: number;
  called: number;
  inService: number;
  done: number;
  noShow: number;
  cancelled: number;
  expired: number;
  issued: number;
  averageWaitMinutes: number | null;
  averageServiceMinutes: number | null;
}

export async function getQueueStats(
  db: Database,
  actorUserId: string,
  establishmentId: string,
  dayRaw?: string
): Promise<TenantResourceResult<QueueStatsDto>> {
  const membership = await membershipFor(db, actorUserId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'bookings.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter la file d’attente.');
  }
  const day = dayRaw && /^\d{4}-\d{2}-\d{2}$/.test(dayRaw) ? dayRaw : abidjanDay();
  const organizationId = await organizationForEstablishment(db, establishmentId);
  return db.withTenantContext([establishmentId], async (client) => {
    if (day === abidjanDay()) await refreshQueue(client, establishmentId, day, organizationId);
    const counts = await client.query<{ status: QueueStatus; count: string }>(
      `SELECT status, COUNT(*)::text AS count FROM ${NEON_SCHEMA}.queue_tickets
       WHERE establishment_id = $1 AND queue_day = $2::date GROUP BY status`,
      [establishmentId, day]
    );
    const byStatus = new Map(counts.rows.map((r) => [r.status, Number(r.count)]));
    const avgRes = await client.query<{ avg_wait: string | null; avg_service: string | null }>(
      `SELECT
         AVG(EXTRACT(EPOCH FROM (called_at - COALESCE(checked_in_at, created_at))) / 60)::text AS avg_wait,
         AVG(EXTRACT(EPOCH FROM (finished_at - started_at)) / 60)::text AS avg_service
       FROM ${NEON_SCHEMA}.queue_tickets
       WHERE establishment_id = $1 AND queue_day = $2::date
         AND called_at IS NOT NULL AND created_at IS NOT NULL`,
      [establishmentId, day]
    );
    const toNullableMinutes = (value: string | null): number | null => {
      const n = Number(value ?? NaN);
      return Number.isFinite(n) ? Math.round(n) : null;
    };
    let issued = 0;
    byStatus.forEach((n) => {
      issued += n;
    });
    return {
      ok: true as const,
      establishmentId,
      day,
      expected: byStatus.get('EXPECTED') ?? 0,
      waiting: byStatus.get('WAITING') ?? 0,
      called: byStatus.get('CALLED') ?? 0,
      inService: byStatus.get('IN_SERVICE') ?? 0,
      done: byStatus.get('DONE') ?? 0,
      noShow: byStatus.get('NO_SHOW') ?? 0,
      cancelled: byStatus.get('CANCELLED') ?? 0,
      expired: byStatus.get('EXPIRED') ?? 0,
      issued,
      averageWaitMinutes: toNullableMinutes(avgRes.rows[0]?.avg_wait ?? null),
      averageServiceMinutes: toNullableMinutes(avgRes.rows[0]?.avg_service ?? null),
    };
  });
}

export interface PublicQueueBoardDto {
  establishmentId: string;
  day: string;
  nowServing: { label: string; status: QueueStatus; stylistName: string; seatLabel: string }[];
  waitingCount: number;
  inServiceCount: number;
  averageWaitMinutes: number | null;
  /** Délai estimé pour un nouveau ticket pris maintenant. */
  estimatedWaitMinutes: number;
}

export async function getPublicQueueBoard(
  db: Database,
  establishmentId: string
): Promise<TenantResourceResult<PublicQueueBoardDto>> {
  const day = abidjanDay();
  const organizationId = await organizationForEstablishment(db, establishmentId);
  const board = await withBypassTx(db, async (client): Promise<PublicQueueBoardDto | null> => {
    const estRes = await client.query<{ is_published: boolean }>(
      `SELECT is_published FROM ${NEON_SCHEMA}.establishments WHERE id = $1 LIMIT 1`,
      [establishmentId]
    );
    if (!estRes.rows[0]?.is_published) return null;
    await refreshQueue(client, establishmentId, day, organizationId);
    const servingRes = await client.query<QueueRow>(
      `SELECT ${TICKET_COLUMNS} FROM ${NEON_SCHEMA}.queue_tickets
       WHERE establishment_id = $1 AND queue_day = $2::date AND status IN ('CALLED','IN_SERVICE')
       ORDER BY CASE status WHEN 'CALLED' THEN 0 ELSE 1 END, called_at ASC, created_at ASC
       LIMIT 12`,
      [establishmentId, day]
    );
    const countRes = await client.query<{ waiting: string; in_service: string }>(
      `SELECT
         (SELECT COUNT(*) FROM ${NEON_SCHEMA}.queue_tickets WHERE establishment_id = $1 AND queue_day = $2::date AND status = 'WAITING')::text AS waiting,
         (SELECT COUNT(*) FROM ${NEON_SCHEMA}.queue_tickets WHERE establishment_id = $1 AND queue_day = $2::date AND status = 'IN_SERVICE')::text AS in_service`,
      [establishmentId, day]
    );
    const avgWaitRes = await client.query<{ avg_wait: string | null }>(
      `SELECT AVG(EXTRACT(EPOCH FROM (called_at - COALESCE(checked_in_at, created_at))) / 60)::text AS avg_wait
       FROM ${NEON_SCHEMA}.queue_tickets
       WHERE establishment_id = $1 AND queue_day = $2::date AND called_at IS NOT NULL`,
      [establishmentId, day]
    );
    const waitingCount = Number(countRes.rows[0]?.waiting ?? 0);
    const avgService = await averageServiceMinutes(client, establishmentId, day);
    const avgWaitRaw = Number(avgWaitRes.rows[0]?.avg_wait ?? NaN);
    return {
      establishmentId,
      day,
      nowServing: servingRes.rows.map((r) => ({
        label: r.label,
        status: r.status,
        stylistName: r.stylist_name,
        seatLabel: r.seat_label ?? '',
      })),
      waitingCount,
      inServiceCount: Number(countRes.rows[0]?.in_service ?? 0),
      averageWaitMinutes: Number.isFinite(avgWaitRaw) ? Math.round(avgWaitRaw) : null,
      estimatedWaitMinutes: Math.min(480, (waitingCount + 1) * avgService),
    };
  });
  if (!board) return fail('NOT_FOUND', 'Établissement introuvable.');
  return { ok: true, ...board };
}

export interface PublicQueueTicketDto {
  id: string;
  label: string;
  status: QueueStatus;
  position: number | null;
  estimatedWaitMinutes: number | null;
  waitingAhead: number;
}

export async function getPublicQueueTicket(
  db: Database,
  ticketId: string
): Promise<TenantResourceResult<PublicQueueTicketDto>> {
  const found = await withBypassTx(db, async (client): Promise<PublicQueueTicketDto | null> => {
    const res = await client.query<QueueRow>(
      `SELECT ${TICKET_COLUMNS} FROM ${NEON_SCHEMA}.queue_tickets WHERE id = $1 LIMIT 1`,
      [ticketId]
    );
    const row = res.rows[0];
    if (!row) return null;
    const day = row.queue_day instanceof Date
      ? row.queue_day.toISOString().slice(0, 10)
      : String(row.queue_day).slice(0, 10);
    const presents = await presentRows(client, row.establishment_id, day);
    const avg = await averageServiceMinutes(client, row.establishment_id, day);
    const dto = rowToDto(row, positionMap(presents), avg);
    return {
      id: row.id,
      label: row.label,
      status: row.status,
      position: dto.position,
      estimatedWaitMinutes: dto.estimatedWaitMinutes,
      waitingAhead: dto.position !== null ? dto.position - 1 : 0,
    };
  });
  if (!found) return fail('NOT_FOUND', 'Ticket introuvable.');
  return { ok: true, ...found };
}

export async function cancelPublicQueueTicket(
  db: Database,
  ticketId: string,
  customerPhone: string
): Promise<TenantResourceResult<{ id: string; status: QueueStatus }>> {
  const phoneKey = (customerPhone ?? '').replace(/\D/g, '').slice(-10);
  const updated = await withBypassTx(db, async (client): Promise<TenantResourceResult<{ id: string; status: QueueStatus }>> => {
    const res = await client.query<QueueRow>(
      `SELECT ${TICKET_COLUMNS} FROM ${NEON_SCHEMA}.queue_tickets WHERE id = $1 LIMIT 1`,
      [ticketId]
    );
    const row = res.rows[0];
    if (!row) return fail('NOT_FOUND', 'Ticket introuvable.');
    const rowPhoneKey = (row.customer_phone ?? '').replace(/\D/g, '').slice(-10);
    if (!phoneKey || !rowPhoneKey || phoneKey !== rowPhoneKey) {
      return fail('FORBIDDEN', 'Téléphone ne correspondant pas au ticket.');
    }
    if (!['WAITING', 'CALLED'].includes(row.status)) {
      return fail('INVALID_TRANSITION', 'Ce ticket ne peut plus être annulé.');
    }
    const upd = await client.query<QueueRow>(
      `UPDATE ${NEON_SCHEMA}.queue_tickets
       SET status = 'CANCELLED', finished_at = NOW(), updated_at = NOW()
       WHERE id = $1 RETURNING ${TICKET_COLUMNS}`,
      [ticketId]
    );
    const updatedRow = upd.rows[0];
    return { ok: true, id: updatedRow.id, status: updatedRow.status };
  });
  return updated;
}
