/**
 * Cycle de vie des demandes d'inscription salon — RoaDV2 §5.2, §5.3, §6.
 *
 * Le Webmaster peut consulter, approuver, rejeter (avec motif), demander des
 * informations complémentaires et suspendre une demande. Toute décision est
 * historisée (événement + audit). L'approbation provisionne, dans une seule
 * transaction : l'organisation en essai gratuit 14 jours, le salon (non
 * publié), la progression d'onboarding 3 étapes, le membership `owner` du
 * propriétaire et l'entrée correspondante dans l'ancien snapshot JSONB afin
 * que l'UI héritée continue de fonctionner pendant la migration progressive.
 *
 * Une fois approuvé, le salon est autonome : le Webmaster n'intervient plus
 * dans ses configurations ordinaires (§5.3, règle métier absolue).
 */
import crypto from 'crypto';
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA } from './neonDb.ts';
import {
  SALON_APPLICATION_STATUSES,
  SALON_APPLICATION_TRANSITIONS,
  canTransition,
  type SalonApplicationStatus,
} from '../src/domain/workflows.ts';
import type {
  Establishment,
  HairyCutDatabase,
  OpeningHour,
  Organization,
  UserAccount,
} from '../src/types/domain.ts';

export type { SalonApplicationStatus };

export interface SalonApplicationRecord {
  id: string;
  ownerUserId: string;
  organizationName: string;
  salonName: string;
  ownerFullName: string;
  email: string;
  phone: string;
  city: string;
  commune: string;
  quartier: string;
  address: string;
  description: string;
  mainCategory: string;
  termsAcceptedAt: string;
  privacyAcceptedAt: string;
  status: SalonApplicationStatus;
  decisionReason: string | null;
  establishmentId: string | null;
  submittedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SalonApplicationEventRecord {
  id: string;
  applicationId: string;
  actorUserId: string | null;
  actorRole: string;
  fromStatus: string | null;
  toStatus: string;
  note: string;
  createdAt: string;
}

export interface AdminActor {
  email: string;
  role: string;
}

export type SalonApplicationDecisionResult =
  | {
      ok: true;
      application: SalonApplicationRecord;
      establishmentId: string | null;
      organizationId: string | null;
      alreadyApproved?: boolean;
      reusedEstablishment?: boolean;
    }
  | {
      ok: false;
      code: 'NOT_FOUND' | 'INVALID_TRANSITION' | 'REASON_REQUIRED' | 'FORBIDDEN';
      fromStatus?: string;
      toStatus?: string;
    };

interface ApplicationRow {
  id: string;
  owner_user_id: string;
  organization_name: string;
  salon_name: string;
  owner_full_name: string;
  email: string;
  phone: string;
  city: string;
  commune: string;
  quartier: string;
  address: string;
  description: string;
  main_category: string;
  terms_accepted_at: Date | string;
  privacy_accepted_at: Date | string;
  status: string;
  decision_reason: string | null;
  establishment_id: string | null;
  submitted_at: Date | string;
  reviewed_by: string | null;
  reviewed_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface EventRow {
  id: string;
  application_id: string;
  actor_user_id: string | null;
  actor_role: string;
  from_status: string | null;
  to_status: string;
  note: string;
  created_at: Date | string;
}

const APPLICATION_COLUMNS = `
  id, owner_user_id, organization_name, salon_name, owner_full_name, email, phone,
  city, commune, quartier, address, description, main_category,
  terms_accepted_at, privacy_accepted_at, status, decision_reason, establishment_id,
  submitted_at, reviewed_by, reviewed_at, created_at, updated_at
`;

const TRIAL_DAYS = 14;
const DEFAULT_SEAT_COUNT = 4;

const DEFAULT_OPENING_HOURS: OpeningHour[] = [
  { day: 'Lundi', open: '09:00', close: '20:00', closed: false },
  { day: 'Mardi', open: '09:00', close: '20:00', closed: false },
  { day: 'Mercredi', open: '09:00', close: '20:00', closed: false },
  { day: 'Jeudi', open: '09:00', close: '20:00', closed: false },
  { day: 'Vendredi', open: '09:00', close: '21:00', closed: false },
  { day: 'Samedi', open: '09:00', close: '21:00', closed: false },
  { day: 'Dimanche', open: '11:00', close: '19:00', closed: false },
];

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function toIso(value: Date | string | null): string {
  if (!value) return new Date(0).toISOString();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toIsoOrNull(value: Date | string | null): string | null {
  return value ? toIso(value) : null;
}

function mapApplication(row: ApplicationRow): SalonApplicationRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    organizationName: row.organization_name,
    salonName: row.salon_name,
    ownerFullName: row.owner_full_name,
    email: row.email,
    phone: row.phone ?? '',
    city: row.city ?? 'Abidjan',
    commune: row.commune ?? '',
    quartier: row.quartier ?? '',
    address: row.address ?? '',
    description: row.description ?? '',
    mainCategory: row.main_category ?? '',
    termsAcceptedAt: toIso(row.terms_accepted_at),
    privacyAcceptedAt: toIso(row.privacy_accepted_at),
    status: row.status as SalonApplicationStatus,
    decisionReason: row.decision_reason ?? null,
    establishmentId: row.establishment_id ?? null,
    submittedAt: toIso(row.submitted_at),
    reviewedBy: row.reviewed_by ?? null,
    reviewedAt: toIsoOrNull(row.reviewed_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapEvent(row: EventRow): SalonApplicationEventRecord {
  return {
    id: row.id,
    applicationId: row.application_id,
    actorUserId: row.actor_user_id ?? null,
    actorRole: row.actor_role,
    fromStatus: row.from_status ?? null,
    toStatus: row.to_status,
    note: row.note ?? '',
    createdAt: toIso(row.created_at),
  };
}

async function getApplication(
  client: DbClient,
  applicationId: string,
  forUpdate = false
): Promise<ApplicationRow | null> {
  const res = await client.query<ApplicationRow>(
    `SELECT ${APPLICATION_COLUMNS}
     FROM ${NEON_SCHEMA}.salon_applications
     WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`,
    [applicationId]
  );
  return res.rows[0] ?? null;
}

async function insertApplicationEvent(
  client: DbClient,
  input: {
    applicationId: string;
    actorUserId: string | null;
    actorRole: string;
    fromStatus: string | null;
    toStatus: string;
    note: string;
  }
): Promise<string> {
  const eventId = newId('ape');
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.salon_application_events
      (id, application_id, actor_user_id, actor_role, from_status, to_status, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      eventId,
      input.applicationId,
      input.actorUserId,
      input.actorRole,
      input.fromStatus,
      input.toStatus,
      input.note,
    ]
  );
  return eventId;
}

async function insertAuditLog(
  client: DbClient,
  input: {
    actorName: string;
    actorRole: string;
    action: string;
    entityId: string;
    details: string;
    establishmentId?: string | null;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.audit_logs
      (id, actor_name, actor_role, action, entity_type, entity_id, details, establishment_id)
     VALUES ($1, $2, $3, $4, 'salon_application', $5, $6, $7)
     ON CONFLICT (id) DO NOTHING`,
    [
      newId('aud'),
      input.actorName,
      input.actorRole,
      input.action,
      input.entityId,
      input.details,
      input.establishmentId ?? null,
    ]
  );
}

async function insertNotificationLog(
  client: DbClient,
  input: {
    eventId: string;
    userId: string;
    establishmentId: string | null;
    notificationType: string;
    recipient: string;
    subject: string;
    body: string;
    deliveredInLegacy: boolean;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.notification_logs
      (id, idempotency_key, user_id, establishment_id, notification_type, channel, recipient,
       subject, body, status, attempts, sent_at)
     VALUES ($1, $2, $3, $4, $5, 'in_app', $6, $7, $8, $9, $10, $11)
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [
      newId('ntlog'),
      `${input.notificationType.toLowerCase()}:${input.eventId}`,
      input.userId,
      input.establishmentId,
      input.notificationType,
      input.recipient,
      input.subject,
      input.body,
      input.deliveredInLegacy ? 'SENT' : 'QUEUED',
      input.deliveredInLegacy ? 1 : 0,
      input.deliveredInLegacy ? new Date().toISOString() : null,
    ]
  );
}

function ensureLegacyArray<T>(payload: HairyCutDatabase, key: keyof HairyCutDatabase): T[] {
  const current = payload[key];
  if (!Array.isArray(current)) {
    (payload as unknown as Record<string, unknown>)[key] = [];
    return [] as T[];
  }
  return current as T[];
}

/**
 * Met à jour l'ancien snapshot JSONB dans la même transaction et retourne
 * `true` si le snapshot existait (la notification in-app y est alors livrée).
 */
async function updateLegacyPayload(
  client: DbClient,
  mutator: (payload: HairyCutDatabase) => void
): Promise<boolean> {
  const res = await client.query<{ payload: HairyCutDatabase }>(
    `SELECT payload FROM ${NEON_SCHEMA}.app_state WHERE id = 1 FOR UPDATE`
  );
  const payload = res.rows[0]?.payload;
  if (!payload || typeof payload !== 'object') return false;
  mutator(payload);
  await client.query(
    `UPDATE ${NEON_SCHEMA}.app_state SET payload = $1::jsonb, updated_at = NOW() WHERE id = 1`,
    [JSON.stringify(payload)]
  );
  return true;
}

function prependLegacyAudit(
  payload: HairyCutDatabase,
  entry: HairyCutDatabase['auditLogs'][number]
): void {
  const logs = ensureLegacyArray<HairyCutDatabase['auditLogs'][number]>(payload, 'auditLogs');
  payload.auditLogs = [entry, ...logs].slice(0, 200);
}

function prependLegacyNotification(
  payload: HairyCutDatabase,
  notification: HairyCutDatabase['notifications'][number]
): void {
  const notifications = ensureLegacyArray<HairyCutDatabase['notifications'][number]>(
    payload,
    'notifications'
  );
  payload.notifications = [notification, ...notifications];
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return slug || 'salon';
}

async function ensureUniqueSlug(
  client: DbClient,
  salonName: string,
  establishmentId: string
): Promise<string> {
  const suffix = establishmentId.replace(/^est_/, '').slice(0, 6).toLowerCase();
  let candidate = `${slugify(salonName)}-${suffix}`;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const res = await client.query<{ id: string }>(
      `SELECT id FROM ${NEON_SCHEMA}.establishments WHERE slug = $1 AND id <> $2 LIMIT 1`,
      [candidate, establishmentId]
    );
    if (res.rows.length === 0) return candidate;
    candidate = `${candidate}-${crypto.randomBytes(2).toString('hex')}`;
  }
  return candidate;
}

async function enableServiceBypass(client: DbClient): Promise<void> {
  await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
}

export interface ListSalonApplicationsInput {
  status?: SalonApplicationStatus;
  query?: string;
  limit?: number;
  offset?: number;
}

export interface ListSalonApplicationsResult {
  applications: SalonApplicationRecord[];
  counts: Record<SalonApplicationStatus, number>;
  total: number;
  limit: number;
  offset: number;
}

export async function listSalonApplications(
  db: Database,
  input: ListSalonApplicationsInput = {}
): Promise<ListSalonApplicationsResult> {
  const limit = Math.max(1, Math.min(100, Math.round(input.limit ?? 50)));
  const offset = Math.max(0, Math.round(input.offset ?? 0));
  const conditions: string[] = [];
  const params: unknown[] = [];
  if (input.status) {
    params.push(input.status);
    conditions.push(`status = $${params.length}`);
  }
  const search = input.query?.trim();
  if (search) {
    params.push(`%${search}%`);
    const p = params.length;
    conditions.push(
      `(salon_name ILIKE $${p} OR organization_name ILIKE $${p} OR owner_full_name ILIKE $${p}
        OR email ILIKE $${p} OR phone ILIKE $${p} OR commune ILIKE $${p} OR quartier ILIKE $${p})`
    );
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const counts: Record<SalonApplicationStatus, number> = Object.fromEntries(
    SALON_APPLICATION_STATUSES.map((s) => [s, 0])
  ) as Record<SalonApplicationStatus, number>;
  const countRes = await db.query<{ status: string; c: number }>(
    `SELECT status, COUNT(*)::int AS c FROM ${NEON_SCHEMA}.salon_applications GROUP BY status`
  );
  for (const row of countRes.rows) {
    if (row.status in counts) counts[row.status as SalonApplicationStatus] = row.c;
  }

  const totalRes = await db.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM ${NEON_SCHEMA}.salon_applications ${where}`,
    params
  );
  const pageParams = [...params, limit, offset];
  const rowsRes = await db.query<ApplicationRow>(
    `SELECT ${APPLICATION_COLUMNS}
     FROM ${NEON_SCHEMA}.salon_applications
     ${where}
     ORDER BY submitted_at DESC, created_at DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    pageParams
  );

  return {
    applications: rowsRes.rows.map(mapApplication),
    counts,
    total: totalRes.rows[0]?.c ?? 0,
    limit,
    offset,
  };
}

export async function getSalonApplication(
  db: Database,
  applicationId: string
): Promise<{ application: SalonApplicationRecord; events: SalonApplicationEventRecord[] } | null> {
  const row = await getApplication(db, applicationId);
  if (!row) return null;
  const eventsRes = await db.query<EventRow>(
    `SELECT id, application_id, actor_user_id, actor_role, from_status, to_status, note, created_at
     FROM ${NEON_SCHEMA}.salon_application_events
     WHERE application_id = $1
     ORDER BY created_at ASC`,
    [applicationId]
  );
  return { application: mapApplication(row), events: eventsRes.rows.map(mapEvent) };
}

export async function listMySalonApplications(
  db: Database,
  ownerUserId: string
): Promise<SalonApplicationRecord[]> {
  const res = await db.query<ApplicationRow>(
    `SELECT ${APPLICATION_COLUMNS}
     FROM ${NEON_SCHEMA}.salon_applications
     WHERE owner_user_id = $1
     ORDER BY submitted_at DESC, created_at DESC
     LIMIT 20`,
    [ownerUserId]
  );
  return res.rows.map(mapApplication);
}

/** Transition simple (examen, informations complémentaires, rejet, suspension). */
async function transitionSalonApplication(
  db: Database,
  input: {
    applicationId: string;
    admin: AdminActor;
    toStatus: SalonApplicationStatus;
    note: string;
    action: string;
    notification?: { type: string; subject: string; body: string };
    suspendEstablishment?: boolean;
  }
): Promise<SalonApplicationDecisionResult> {
  let result: SalonApplicationDecisionResult | null = null;
  await db.withTransaction(async (client) => {
    await enableServiceBypass(client);
    const row = await getApplication(client, input.applicationId, true);
    if (!row) {
      result = { ok: false, code: 'NOT_FOUND' };
      return;
    }
    const fromStatus = row.status as SalonApplicationStatus;
    if (!canTransition(SALON_APPLICATION_TRANSITIONS, fromStatus, input.toStatus)) {
      result = {
        ok: false,
        code: 'INVALID_TRANSITION',
        fromStatus,
        toStatus: input.toStatus,
      };
      return;
    }

    const nowIso = new Date().toISOString();
    const establishmentId = row.establishment_id ?? null;
    await client.query(
      `UPDATE ${NEON_SCHEMA}.salon_applications
       SET status = $2, decision_reason = $3, reviewed_by = $4, reviewed_at = $5, updated_at = NOW()
       WHERE id = $1`,
      [
        row.id,
        input.toStatus,
        input.note || null,
        input.admin.email,
        nowIso,
      ]
    );

    let organizationId: string | null = null;
    if (establishmentId) {
      const estRes = await client.query<{ organization_id: string }>(
        `SELECT organization_id FROM ${NEON_SCHEMA}.establishments WHERE id = $1`,
        [establishmentId]
      );
      organizationId = estRes.rows[0]?.organization_id ?? null;
      if (input.suspendEstablishment) {
        await client.query(
          `UPDATE ${NEON_SCHEMA}.organizations
           SET status = 'suspended', suspension_reason = $2, updated_at = NOW()
           WHERE id = $1`,
          [organizationId, input.note || 'Demande suspendue par le Webmaster.']
        ).catch(async () => {
          // La colonne updated_at peut ne pas exister sur les anciennes bases.
          await client.query(
            `UPDATE ${NEON_SCHEMA}.organizations
             SET status = 'suspended', suspension_reason = $2
             WHERE id = $1`,
            [organizationId, input.note || 'Demande suspendue par le Webmaster.']
          );
        });
        await client.query(
          `UPDATE ${NEON_SCHEMA}.establishments SET status = 'suspended' WHERE id = $1`,
          [establishmentId]
        );
      }
    }

    const eventId = await insertApplicationEvent(client, {
      applicationId: row.id,
      actorUserId: null,
      actorRole: input.admin.role || 'super_admin',
      fromStatus,
      toStatus: input.toStatus,
      note: input.note,
    });
    await insertAuditLog(client, {
      actorName: input.admin.email,
      actorRole: input.admin.role || 'super_admin',
      action: input.action,
      entityId: row.id,
      details: `${row.salon_name} : ${fromStatus} → ${input.toStatus}.${input.note ? ` ${input.note}` : ''}`,
      establishmentId,
    });

    const legacyUpdated = await updateLegacyPayload(client, (payload) => {
      prependLegacyAudit(payload, {
        id: newId('aud'),
        actorName: input.admin.email,
        actorRole: input.admin.role || 'super_admin',
        action: input.action,
        entityType: 'salon_application',
        entityId: row.id,
        details: `${row.salon_name} : ${fromStatus} → ${input.toStatus}.${input.note ? ` ${input.note}` : ''}`,
        ...(establishmentId ? { establishmentId } : {}),
        createdAt: nowIso,
      });
      if (input.suspendEstablishment && establishmentId) {
        const orgs = ensureLegacyArray<Organization>(payload, 'organizations');
        payload.organizations = orgs.map((o) =>
          o.id === organizationId
            ? { ...o, status: 'suspended', suspensionReason: input.note || 'Demande suspendue par le Webmaster.' }
            : o
        );
        const ests = ensureLegacyArray<Establishment>(payload, 'establishments');
        payload.establishments = ests.map((e) =>
          e.id === establishmentId ? { ...e, status: 'suspended' } : e
        );
      }
      if (input.notification) {
        prependLegacyNotification(payload, {
          id: newId('ntf'),
          title: input.notification.subject,
          message: input.notification.body,
          channel: 'in_app',
          status: 'unread',
          target: 'salon',
          ...(establishmentId ? { establishmentId } : {}),
          createdAt: nowIso,
        });
      }
    });

    if (input.notification) {
      await insertNotificationLog(client, {
        eventId,
        userId: row.owner_user_id,
        establishmentId,
        notificationType: input.notification.type,
        recipient: row.email,
        subject: input.notification.subject,
        body: input.notification.body,
        deliveredInLegacy: legacyUpdated,
      });
    }

    const updated = await getApplication(client, row.id);
    result = {
      ok: true,
      application: mapApplication(updated ?? { ...row, status: input.toStatus }),
      establishmentId,
      organizationId,
    };
  });
  return result ?? { ok: false, code: 'NOT_FOUND' };
}

export async function startSalonApplicationReview(
  db: Database,
  applicationId: string,
  admin: AdminActor,
  note = ''
): Promise<SalonApplicationDecisionResult> {
  return transitionSalonApplication(db, {
    applicationId,
    admin,
    toStatus: 'UNDER_REVIEW',
    note: note.trim(),
    action: 'SALON_APPLICATION_UNDER_REVIEW',
  });
}

export async function requestSalonApplicationInformation(
  db: Database,
  applicationId: string,
  admin: AdminActor,
  note: string
): Promise<SalonApplicationDecisionResult> {
  const cleanNote = note.trim();
  if (cleanNote.length < 3) return { ok: false, code: 'REASON_REQUIRED', toStatus: 'INFORMATION_REQUESTED' };
  return transitionSalonApplication(db, {
    applicationId,
    admin,
    toStatus: 'INFORMATION_REQUESTED',
    note: cleanNote,
    action: 'SALON_APPLICATION_INFO_REQUESTED',
    notification: {
      type: 'SALON_INFO_REQUESTED',
      subject: 'Informations complémentaires demandées',
      body: `Bonjour ${adminSalutationName(cleanNote)}, le Webmaster HairyCut a besoin d'informations complémentaires pour valider votre salon. Motif : ${cleanNote}`,
    },
  });
}

function adminSalutationName(_note: string): string {
  // Le corps est personnalisé côté appelant via le nom du propriétaire quand il est connu ;
  // ce helper reste volontairement neutre (aucune donnée inventée).
  return 'Madame/Monsieur';
}

export async function rejectSalonApplication(
  db: Database,
  applicationId: string,
  admin: AdminActor,
  reason: string
): Promise<SalonApplicationDecisionResult> {
  const cleanReason = reason.trim();
  if (cleanReason.length < 3) return { ok: false, code: 'REASON_REQUIRED', toStatus: 'REJECTED' };
  return transitionSalonApplication(db, {
    applicationId,
    admin,
    toStatus: 'REJECTED',
    note: cleanReason,
    action: 'SALON_APPLICATION_REJECTED',
    notification: {
      type: 'SALON_REJECTED',
      subject: 'Demande de salon refusée',
      body: `Votre demande d'inscription salon a été refusée. Motif : ${cleanReason}. Vous pouvez corriger votre dossier puis le resoumettre.`,
    },
  });
}

export async function suspendSalonApplication(
  db: Database,
  applicationId: string,
  admin: AdminActor,
  reason = ''
): Promise<SalonApplicationDecisionResult> {
  const cleanReason = reason.trim() || 'Demande suspendue par le Webmaster.';
  return transitionSalonApplication(db, {
    applicationId,
    admin,
    toStatus: 'SUSPENDED',
    note: cleanReason,
    action: 'SALON_APPLICATION_SUSPENDED',
    suspendEstablishment: true,
    notification: {
      type: 'SALON_SUSPENDED',
      subject: 'Demande de salon suspendue',
      body: `Votre demande de salon est suspendue. Motif : ${cleanReason}. Contactez le support HairyCut pour plus d'informations.`,
    },
  });
}

/**
 * Approbation Webmaster (§5.3) : provisionne l'organisation (essai 14 jours),
 * le salon non publié, le membership owner et l'onboarding 3 étapes.
 * Idempotent : un second appel sur une demande déjà approuvée retourne le
 * salon existant sans créer de doublon.
 */
export async function approveSalonApplication(
  db: Database,
  applicationId: string,
  admin: AdminActor,
  note = ''
): Promise<SalonApplicationDecisionResult> {
  const cleanNote = note.trim();
  let result: SalonApplicationDecisionResult | null = null;

  await db.withTransaction(async (client) => {
    await enableServiceBypass(client);
    const row = await getApplication(client, applicationId, true);
    if (!row) {
      result = { ok: false, code: 'NOT_FOUND' };
      return;
    }
    const fromStatus = row.status as SalonApplicationStatus;

    if (fromStatus === 'APPROVED' && row.establishment_id) {
      const estRes = await client.query<{ organization_id: string }>(
        `SELECT organization_id FROM ${NEON_SCHEMA}.establishments WHERE id = $1`,
        [row.establishment_id]
      );
      result = {
        ok: true,
        application: mapApplication(row),
        establishmentId: row.establishment_id,
        organizationId: estRes.rows[0]?.organization_id ?? null,
        alreadyApproved: true,
      };
      return;
    }

    if (!canTransition(SALON_APPLICATION_TRANSITIONS, fromStatus, 'APPROVED')) {
      result = {
        ok: false,
        code: 'INVALID_TRANSITION',
        fromStatus,
        toStatus: 'APPROVED',
      };
      return;
    }

    const nowIso = new Date().toISOString();
    const renewsAt = new Date(Date.now() + TRIAL_DAYS * 86_400_000).toISOString();
    const reused = Boolean(row.establishment_id);
    let organizationId: string;
    let establishmentId: string;
    let membershipId: string | null = null;

    if (row.establishment_id) {
      // Réactivation après suspension : le salon provisionné est réutilisé.
      establishmentId = row.establishment_id;
      const estRes = await client.query<{ organization_id: string }>(
        `SELECT organization_id FROM ${NEON_SCHEMA}.establishments WHERE id = $1`,
        [establishmentId]
      );
      organizationId = estRes.rows[0]?.organization_id ?? newId('org');
      await client.query(
        `UPDATE ${NEON_SCHEMA}.organizations SET status = 'active', suspension_reason = NULL WHERE id = $1`,
        [organizationId]
      );
      await client.query(
        `UPDATE ${NEON_SCHEMA}.establishments SET status = 'active' WHERE id = $1`,
        [establishmentId]
      );
      await client.query(
        `UPDATE ${NEON_SCHEMA}.user_tenant_memberships SET active = TRUE
         WHERE user_id = $1 AND establishment_id = $2`,
        [row.owner_user_id, establishmentId]
      );
    } else {
      organizationId = newId('org');
      establishmentId = newId('est');
      membershipId = newId('mem');
      const slug = await ensureUniqueSlug(client, row.salon_name, establishmentId);
      const lockedDescription =
        row.description?.trim() ||
        `Salon nouvellement inscrit à ${row.commune || 'Abidjan'}, ${row.city || 'Abidjan'}.`;

      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.organizations
          (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at,
           grace_period_days, status, suspension_reason, created_at)
         VALUES ($1,$2,$3,'trial','trial',$4,5,'active',NULL,$5)
         ON CONFLICT (id) DO NOTHING`,
        [organizationId, row.organization_name, row.owner_user_id, renewsAt, nowIso]
      );
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.establishments
          (id, organization_id, name, slug, description, phone, email, address, commune, city, country,
           seat_count, is_published, status, default_commission_rate, product_commission_rate, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Côte d''Ivoire',$11,FALSE,'active',30,10,$12)
         ON CONFLICT (id) DO NOTHING`,
        [
          establishmentId,
          organizationId,
          row.salon_name,
          slug,
          lockedDescription,
          row.phone,
          row.email,
          row.address,
          row.commune,
          row.city || 'Abidjan',
          DEFAULT_SEAT_COUNT,
          nowIso,
        ]
      );
      await client.query(
        `UPDATE ${NEON_SCHEMA}.establishments
         SET approval_status = 'APPROVED', onboarding_status = 'IN_PROGRESS' WHERE id = $1`,
        [establishmentId]
      );
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.user_tenant_memberships
          (id, user_id, establishment_id, organization_id, role_code, active)
         VALUES ($1,$2,$3,$4,'owner',TRUE)
         ON CONFLICT (user_id, establishment_id) DO UPDATE SET active = TRUE, role_code = 'owner'`,
        [membershipId, row.owner_user_id, establishmentId, organizationId]
      );
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.onboarding_progress
          (establishment_id, current_step, step1_data, onboarding_status)
         VALUES ($1, 1, $2::jsonb, 'IN_PROGRESS')
         ON CONFLICT (establishment_id) DO NOTHING`,
        [
          establishmentId,
          JSON.stringify({
            salonName: row.salon_name,
            organizationName: row.organization_name,
            phone: row.phone,
            email: row.email,
            commune: row.commune,
            quartier: row.quartier,
            address: row.address,
            city: row.city || 'Abidjan',
            mainCategory: row.main_category,
            description: row.description,
          }),
        ]
      );
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.subscription_events
          (id, organization_id, from_status, to_status, plan_id, actor_user_id, note)
         VALUES ($1,$2,NULL,'trial','trial',$3,'Essai gratuit 14 jours accordé à l''approbation du salon.')`,
        [newId('sev'), organizationId, row.owner_user_id]
      );
    }

    await client.query(
      `UPDATE ${NEON_SCHEMA}.salon_applications
       SET status = 'APPROVED', establishment_id = $2, decision_reason = $3,
           reviewed_by = $4, reviewed_at = $5, updated_at = NOW()
       WHERE id = $1`,
      [row.id, establishmentId, cleanNote || null, admin.email, nowIso]
    );

    const eventId = await insertApplicationEvent(client, {
      applicationId: row.id,
      actorUserId: null,
      actorRole: admin.role || 'super_admin',
      fromStatus,
      toStatus: 'APPROVED',
      note: cleanNote || 'Salon approuvé par le Webmaster. Essai gratuit 14 jours activé.',
    });
    await insertAuditLog(client, {
      actorName: admin.email,
      actorRole: admin.role || 'super_admin',
      action: 'SALON_APPLICATION_APPROVED',
      entityId: row.id,
      details: `${row.salon_name} approuvé (${fromStatus} → APPROVED). Organisation ${organizationId} en essai gratuit 14 jours, salon non publié en attente d'onboarding.`,
      establishmentId,
    });

    const ownerName = row.owner_full_name;
    const lockedDescription =
      row.description?.trim() ||
      `Salon nouvellement inscrit à ${row.commune || 'Abidjan'}, ${row.city || 'Abidjan'}.`;
    const legacyUpdated = await updateLegacyPayload(client, (payload) => {
      const users = ensureLegacyArray<UserAccount>(payload, 'users');
      const userIdx = users.findIndex((u) => u.id === row.owner_user_id);
      const orgForUser: Organization = {
        id: organizationId,
        name: row.organization_name,
        ownerUserId: row.owner_user_id,
        subscriptionPlanId: 'trial',
        subscriptionStatus: 'trial',
        subscriptionRenewsAt: renewsAt,
        gracePeriodDays: 5,
        status: 'active',
        createdAt: nowIso,
      };
      if (userIdx >= 0) {
        const existing = users[userIdx];
        users[userIdx] = {
          ...existing,
          fullName: existing.fullName || ownerName,
          email: existing.email || row.email,
          phone: existing.phone || row.phone,
          organizationIds: Array.from(new Set([...(existing.organizationIds ?? []), organizationId])),
          establishmentIds: Array.from(new Set([...(existing.establishmentIds ?? []), establishmentId])),
        };
      } else {
        users.unshift({
          id: row.owner_user_id,
          fullName: ownerName,
          email: row.email,
          phone: row.phone,
          globalRole: 'customer',
          status: 'active',
          createdAt: nowIso,
          organizationIds: [organizationId],
          establishmentIds: [establishmentId],
        } as UserAccount);
      }
      payload.users = users;

      const orgs = ensureLegacyArray<Organization>(payload, 'organizations');
      const orgIdx = orgs.findIndex((o) => o.id === organizationId);
      if (orgIdx >= 0) {
        orgs[orgIdx] = { ...orgs[orgIdx], status: 'active', suspensionReason: undefined };
      } else {
        orgs.unshift(orgForUser);
      }
      payload.organizations = orgs;

      const ests = ensureLegacyArray<Establishment>(payload, 'establishments');
      const estIdx = ests.findIndex((e) => e.id === establishmentId);
      if (estIdx >= 0) {
        ests[estIdx] = { ...ests[estIdx], status: 'active' };
      } else {
        ests.unshift({
          id: establishmentId,
          organizationId,
          name: row.salon_name,
          slug: `${slugify(row.salon_name)}-${establishmentId.replace(/^est_/, '').slice(0, 6).toLowerCase()}`,
          description: lockedDescription,
          phone: row.phone,
          email: row.email,
          address: row.address,
          commune: row.commune,
          city: row.city || 'Abidjan',
          country: "Côte d'Ivoire",
          rating: 0,
          reviewCount: 0,
          seatCount: DEFAULT_SEAT_COUNT,
          isPublished: false,
          status: 'active',
          openingHours: DEFAULT_OPENING_HOURS,
          onboarding: {
            infoCompleted: false,
            servicesCompleted: false,
            teamCompleted: false,
            hoursCompleted: false,
            cashCompleted: false,
            published: false,
          },
          defaultCommissionRate: 30,
          productCommissionRate: 10,
          createdAt: nowIso,
        });
      }
      payload.establishments = ests;

      const staff = ensureLegacyArray<HairyCutDatabase['staff'][number]>(payload, 'staff');
      if (!staff.some((s) => s.establishmentId === establishmentId && s.role === 'owner')) {
        staff.push({
          id: newId('stf'),
          userId: row.owner_user_id,
          establishmentId,
          fullName: ownerName,
          role: 'owner',
          specialty: 'Direction',
          phone: row.phone,
          // Aucun PIN choisi à l'inscription (compte par mot de passe) :
          // l'opérateur propriétaire se connectera par son compte dans la
          // tranche suivante ; le PIN hérité reste verrouillé d'ici là.
          pinHash: '',
          failedPinAttempts: 0,
          pinLocked: true,
          serviceCommissionRate: 0,
          productCommissionRate: 0,
          active: true,
          createdAt: nowIso,
        });
      }
      payload.staff = staff;

      const seats = ensureLegacyArray<HairyCutDatabase['seats'][number]>(payload, 'seats');
      if (!seats.some((s) => s.establishmentId === establishmentId)) {
        for (let i = 1; i <= DEFAULT_SEAT_COUNT; i += 1) {
          seats.push({
            id: newId('seat'),
            establishmentId,
            number: i,
            label: `Chaise ${String(i).padStart(2, '0')}`,
            status: 'free',
          });
        }
      }
      payload.seats = seats;

      if (payload.cashSessionOpenByEst && typeof payload.cashSessionOpenByEst === 'object') {
        payload.cashSessionOpenByEst[establishmentId] = null;
      }

      prependLegacyAudit(payload, {
        id: newId('aud'),
        actorName: admin.email,
        actorRole: admin.role || 'super_admin',
        action: 'SALON_APPLICATION_APPROVED',
        entityType: 'salon_application',
        entityId: row.id,
        details: `${row.salon_name} approuvé. Essai gratuit 14 jours, onboarding 3 étapes à compléter.`,
        establishmentId,
        createdAt: nowIso,
      });
      prependLegacyNotification(payload, {
        id: newId('ntf'),
        title: 'Salon approuvé',
        message: `${row.salon_name} est approuvé. Complétez la configuration en 3 étapes pour publier votre salon.`,
        channel: 'in_app',
        status: 'unread',
        target: 'salon',
        establishmentId,
        createdAt: nowIso,
      });
    });

    await insertNotificationLog(client, {
      eventId,
      userId: row.owner_user_id,
      establishmentId,
      notificationType: 'SALON_APPROVED',
      recipient: row.email,
      subject: 'Salon approuvé',
      body: `${row.salon_name} est approuvé. Complétez la configuration en 3 étapes pour publier votre salon.`,
      deliveredInLegacy: legacyUpdated,
    });

    const updated = await getApplication(client, row.id);
    result = {
      ok: true,
      application: mapApplication(updated ?? row),
      establishmentId,
      organizationId,
      reusedEstablishment: reused,
    };
  });

  return result ?? { ok: false, code: 'NOT_FOUND' };
}

export interface ResubmitSalonApplicationPatch {
  organizationName?: string;
  salonName?: string;
  ownerFullName?: string;
  phone?: string;
  city?: string;
  commune?: string;
  quartier?: string;
  address?: string;
  description?: string;
  mainCategory?: string;
}

/** Resoumission par le propriétaire après demande d'informations ou rejet (§5.2). */
export async function resubmitSalonApplication(
  db: Database,
  applicationId: string,
  ownerUserId: string,
  patch: ResubmitSalonApplicationPatch
): Promise<SalonApplicationDecisionResult> {
  let result: SalonApplicationDecisionResult | null = null;
  await db.withTransaction(async (client) => {
    const row = await getApplication(client, applicationId, true);
    if (!row) {
      result = { ok: false, code: 'NOT_FOUND' };
      return;
    }
    if (row.owner_user_id !== ownerUserId) {
      result = { ok: false, code: 'FORBIDDEN', fromStatus: row.status };
      return;
    }
    const fromStatus = row.status as SalonApplicationStatus;
    if (!canTransition(SALON_APPLICATION_TRANSITIONS, fromStatus, 'PENDING_REVIEW')) {
      result = {
        ok: false,
        code: 'INVALID_TRANSITION',
        fromStatus,
        toStatus: 'PENDING_REVIEW',
      };
      return;
    }

    await client.query(
      `UPDATE ${NEON_SCHEMA}.salon_applications
       SET organization_name = COALESCE($2, organization_name),
           salon_name = COALESCE($3, salon_name),
           owner_full_name = COALESCE($4, owner_full_name),
           phone = COALESCE($5, phone),
           city = COALESCE($6, city),
           commune = COALESCE($7, commune),
           quartier = COALESCE($8, quartier),
           address = COALESCE($9, address),
           description = COALESCE($10, description),
           main_category = COALESCE($11, main_category),
           status = 'PENDING_REVIEW',
           decision_reason = NULL,
           reviewed_by = NULL,
           reviewed_at = NULL,
           submitted_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [
        row.id,
        patch.organizationName?.trim() || null,
        patch.salonName?.trim() || null,
        patch.ownerFullName?.trim() || null,
        patch.phone?.trim() || null,
        patch.city?.trim() || null,
        patch.commune?.trim() || null,
        patch.quartier?.trim() || null,
        patch.address?.trim() || null,
        patch.description?.trim() || null,
        patch.mainCategory?.trim() || null,
      ]
    );
    if (patch.ownerFullName?.trim() || patch.phone?.trim()) {
      await client.query(
        `UPDATE ${NEON_SCHEMA}.users
         SET full_name = COALESCE($2, full_name), phone = COALESCE($3, phone), updated_at = NOW()
         WHERE id = $1`,
        [row.owner_user_id, patch.ownerFullName?.trim() || null, patch.phone?.trim() || null]
      );
    }

    await insertApplicationEvent(client, {
      applicationId: row.id,
      actorUserId: ownerUserId,
      actorRole: 'salon_owner',
      fromStatus,
      toStatus: 'PENDING_REVIEW',
      note: 'Dossier resoumis par le propriétaire.',
    });
    await insertAuditLog(client, {
      actorName: patch.ownerFullName?.trim() || row.owner_full_name,
      actorRole: 'salon_owner',
      action: 'SALON_APPLICATION_RESUBMITTED',
      entityId: row.id,
      details: `Dossier ${row.salon_name} resoumis (${fromStatus} → PENDING_REVIEW).`,
      establishmentId: row.establishment_id,
    });

    const updated = await getApplication(client, row.id);
    result = {
      ok: true,
      application: mapApplication(updated ?? row),
      establishmentId: row.establishment_id ?? null,
      organizationId: null,
    };
  });
  return result ?? { ok: false, code: 'NOT_FOUND' };
}
