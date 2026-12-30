/**
 * Comptes Gérants (utilisateurs réels) — invitations sécurisées et gestion
 * par le Propriétaire (Phase 3 SaaS).
 *
 * Distinction fondatrice : un Gérant est un COMPTE UTILISATEUR (e-mail +
 * mot de passe, membership `user_tenant_memberships`), jamais un opérateur
 * local à PIN. Ce module couvre :
 * - l'invitation par jeton à usage unique (48 h, SHA-256 stocké, réservation
 *   d'une place du quota `maxManagerAccounts`) — l'e-mail d'acceptation est
 *   réellement envoyé via le prestataire configuré (`server/email.ts` :
 *   Resend, Brevo ou passerelle générique) ; sans prestataire configuré,
 *   AUCUN envoi n'est simulé : le jeton n'est retourné qu'une fois au
 *   Propriétaire, qui transmet le lien manuellement ;
 * - l'acceptation transactionnelle (création du compte ou rattachement d'un
 *   compte existant vérifié par e-mail) ;
 * - la gestion par le Owner : suspension/réactivation des memberships,
 *   permissions personnalisées (restrictives uniquement), révocation des
 *   sessions. Chaque action est invalidée côté serveur et journalisée.
 */
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA } from './neonDb.ts';
import { getMembershipsForUser, type SessionMembership } from './userAuth.ts';
import {
  buildManagerInvitationEmail,
  getEmailConfig,
  sendEmail as sendTransactionalEmail,
  type EmailSendInput,
  type EmailSendResult,
} from './email.ts';
import { generateRawToken, hashPassword, hashToken } from './passwords.ts';
import { hasEstablishmentPermission } from '../src/domain/permissions.ts';
import {
  countManagerAccountsOnServer,
  fail,
  insertRelationalAudit,
  loadPayload,
  newId,
  type TenantActor,
  type TenantResourceResult,
} from './tenantResources.ts';
import { resolveServerEntitlements } from './entitlements.ts';
import type { Permission } from '../src/types/domain.ts';

export const MANAGER_INVITATION_TTL_MS = 48 * 3600_000;

export type ManagerInvitationEmailStatus = 'pending' | 'sent' | 'failed' | 'not_configured';

export interface ManagerInvitationDto {
  id: string;
  organizationId: string;
  establishmentId: string;
  email: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  customPermissions: string[];
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
  /** Remise e-mail : `sent` uniquement si le prestataire a accepté le message. */
  emailStatus: ManagerInvitationEmailStatus;
  emailProvider: string;
  emailSentAt: string | null;
  emailAttempts: number;
}

export interface ManagerInvitationPreviewDto {
  organizationName: string;
  establishmentName: string;
  email: string;
  status: ManagerInvitationDto['status'];
  expiresAt: string;
}

export interface ManagerMembershipSummary {
  membershipId: string;
  establishmentId: string;
  establishmentName: string;
  customPermissions: string[];
  active: boolean;
}

export interface ManagerSummaryDto {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  userStatus: string;
  memberships: ManagerMembershipSummary[];
}

interface InvitationRow {
  id: string;
  organization_id: string;
  establishment_id: string;
  invited_email: string;
  token_hash: string;
  role_code: string;
  custom_permissions: string[];
  status: string;
  invited_by_user_id: string;
  invited_by_name: string;
  expires_at: Date;
  accepted_user_id: string | null;
  accepted_at: Date | null;
  created_at: Date;
  email_delivery_status: string | null;
  email_provider: string | null;
  email_provider_message_id: string | null;
  email_sent_at: Date | null;
  email_attempted_at: Date | null;
  email_attempts: number | null;
  email_error: string | null;
}

const INVITATION_COLUMNS = `
  id, organization_id, establishment_id, invited_email, token_hash, role_code,
  custom_permissions, status, invited_by_user_id, invited_by_name,
  expires_at, accepted_user_id, accepted_at, created_at,
  email_delivery_status, email_provider, email_provider_message_id,
  email_sent_at, email_attempted_at, email_attempts, email_error`;

function withBypassTx<T>(db: Database, fn: (client: DbClient) => Promise<T>): Promise<T> {
  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    return fn(client);
  });
}

function normalizeInvitationEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function effectiveInvitationStatus(row: Pick<InvitationRow, 'status' | 'expires_at'>): ManagerInvitationDto['status'] {
  if (row.status === 'pending' && new Date(row.expires_at).getTime() < Date.now()) return 'expired';
  return (['pending', 'accepted', 'revoked', 'expired'].includes(row.status)
    ? row.status
    : 'expired') as ManagerInvitationDto['status'];
}

function invitationRowToDto(row: InvitationRow): ManagerInvitationDto {
  return {
    id: row.id,
    organizationId: row.organization_id,
    establishmentId: row.establishment_id,
    email: row.invited_email,
    status: effectiveInvitationStatus(row),
    customPermissions: Array.isArray(row.custom_permissions) ? row.custom_permissions : [],
    expiresAt: new Date(row.expires_at).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
    acceptedAt: row.accepted_at ? new Date(row.accepted_at).toISOString() : null,
    emailStatus: (['pending', 'sent', 'failed', 'not_configured'].includes(row.email_delivery_status ?? '')
      ? row.email_delivery_status
      : 'not_configured') as ManagerInvitationEmailStatus,
    emailProvider: row.email_provider ?? '',
    emailSentAt: row.email_sent_at ? new Date(row.email_sent_at).toISOString() : null,
    emailAttempts: Number(row.email_attempts ?? 0),
  };
}

/** Dépendances injectables de la remise e-mail (URL publique, tests). */
export interface ManagerInvitationDeliveryDeps {
  sendEmail?: (input: EmailSendInput) => Promise<EmailSendResult>;
  publicBaseUrl?: string;
}

export interface ManagerInvitationEmailOutcome {
  status: ManagerInvitationEmailStatus;
  provider: string;
  providerMessageId: string | null;
  error: string | null;
}

function buildManagerAcceptUrl(publicBaseUrl: string | undefined, token: string): string | null {
  const base = publicBaseUrl?.trim().replace(/\/+$/, '');
  return base ? `${base}/#/manager-invitation?t=${token}` : null;
}

/**
 * Tente l'envoi réel de l'e-mail d'invitation (hors transaction DB) puis
 * persiste le résultat sur la ligne. Un échec prestataire ne fait jamais
 * échouer la création : l'invitation reste valide et son lien est retourné
 * au Propriétaire pour transmission manuelle.
 */
async function deliverManagerInvitationEmail(
  db: Database,
  row: Pick<InvitationRow, 'id' | 'invited_email' | 'expires_at'>,
  names: { organizationName: string; establishmentName: string; invitedByName: string },
  token: string,
  deps: ManagerInvitationDeliveryDeps | undefined
): Promise<ManagerInvitationEmailOutcome> {
  const acceptUrl = buildManagerAcceptUrl(deps?.publicBaseUrl, token);
  const sender = deps?.sendEmail ?? sendTransactionalEmail;
  let result: EmailSendResult;
  if (!acceptUrl) {
    result = {
      ok: false,
      provider: 'none',
      providerMessageId: null,
      simulated: false,
      error: 'URL publique de l’application non configurée (APP_PUBLIC_URL).',
    };
  } else {
    const content = buildManagerInvitationEmail({
      organizationName: names.organizationName,
      establishmentName: names.establishmentName,
      invitedByName: names.invitedByName,
      acceptUrl,
      expiresAtLabel: new Date(row.expires_at).toLocaleString('fr-FR'),
    });
    try {
      result = await sender({
        to: row.invited_email,
        subject: content.subject,
        html: content.html,
        text: content.text,
        idempotencyKey: row.id,
      });
    } catch (err) {
      result = {
        ok: false,
        provider: getEmailConfig().provider,
        providerMessageId: null,
        simulated: false,
        error: err instanceof Error ? err.message : 'Erreur réseau inconnue lors de l’envoi e-mail.',
      };
    }
  }
  const status: ManagerInvitationEmailStatus = result.ok
    ? 'sent'
    : result.provider === 'none'
      ? 'not_configured'
      : 'failed';
  await withBypassTx(db, async (client) => {
    await client.query(
      `UPDATE ${NEON_SCHEMA}.manager_invitations
       SET email_delivery_status = $2, email_provider = $3, email_provider_message_id = $4,
           email_sent_at = $5, email_attempted_at = NOW(),
           email_attempts = email_attempts + 1, email_error = $6
       WHERE id = $1`,
      [
        row.id,
        status,
        result.provider,
        result.providerMessageId,
        result.ok ? new Date().toISOString() : null,
        result.ok ? null : (result.error ?? 'Échec d’envoi e-mail.').slice(0, 500),
      ]
    );
  });
  return {
    status,
    provider: result.provider,
    providerMessageId: result.providerMessageId,
    error: result.ok ? null : result.error,
  };
}

async function loadInvitationRowById(db: Database, invitationId: string): Promise<InvitationRow | null> {
  return withBypassTx(db, async (client) => {
    const res = await client.query<InvitationRow>(
      `SELECT ${INVITATION_COLUMNS} FROM ${NEON_SCHEMA}.manager_invitations WHERE id = $1`,
      [invitationId]
    );
    return res.rows[0] ?? null;
  });
}

async function loadInvitationNames(
  db: Database,
  row: Pick<InvitationRow, 'organization_id' | 'establishment_id'>
): Promise<{ organizationName: string; establishmentName: string }> {
  return withBypassTx(db, async (client) => {
    const res = await client.query<{ organization_name: string; establishment_name: string }>(
      `SELECT COALESCE(o.name, '') AS organization_name, COALESCE(e.name, '') AS establishment_name
       FROM ${NEON_SCHEMA}.organizations o
       LEFT JOIN ${NEON_SCHEMA}.establishments e ON e.id = $2
       WHERE o.id = $1`,
      [row.organization_id, row.establishment_id]
    );
    return {
      organizationName: res.rows[0]?.organization_name ?? '',
      establishmentName: res.rows[0]?.establishment_name ?? '',
    };
  });
}

/** Permissions personnalisées : sous-ensemble restrictif de la matrice Gérant. */
function validateManagerCustomPermissions(
  input: string[] | undefined
): { ok: true; value: Permission[] } | { ok: false; message: string } {
  if (!input) return { ok: true, value: [] };
  if (!Array.isArray(input)) return { ok: false, message: 'Permissions personnalisées invalides.' };
  const value: Permission[] = [];
  for (const permission of input) {
    let allowed = false;
    try {
      allowed = hasEstablishmentPermission('manager', permission as Permission);
    } catch {
      allowed = false;
    }
    if (!allowed) {
      return {
        ok: false,
        message: `La permission « ${permission} » ne peut pas être accordée à un Gérant (accès personnalisés restrictifs uniquement).`,
      };
    }
    if (!value.includes(permission as Permission)) value.push(permission as Permission);
  }
  return { ok: true, value };
}

/** Seul un Owner (membership `owner` active dans l'organisation) administre les Gérants. */
async function requireOrganizationOwner(
  db: Database,
  actor: TenantActor,
  organizationId: string
): Promise<SessionMembership | null> {
  const memberships = await getMembershipsForUser(db, actor.id);
  return memberships.find((m) => m.organizationId === organizationId && m.roleCode === 'owner') ?? null;
}

const FORBIDDEN_OWNER_MESSAGE = 'Accès refusé : seul le propriétaire peut gérer les comptes Gérants.';

async function countPendingInvitations(client: DbClient, organizationId: string): Promise<number> {
  const res = await client.query<{ c: number }>(
    `SELECT COUNT(*)::int AS c FROM ${NEON_SCHEMA}.manager_invitations
     WHERE organization_id = $1 AND status = 'pending' AND expires_at > NOW()`,
    [organizationId]
  );
  return Number(res.rows[0]?.c ?? 0);
}

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

export interface CreateManagerInvitationInput {
  establishmentId: string;
  email: string;
  customPermissions?: string[];
}

export async function createManagerInvitationOnServer(
  db: Database,
  organizationId: string,
  actor: TenantActor,
  input: CreateManagerInvitationInput,
  deps?: ManagerInvitationDeliveryDeps
): Promise<
  TenantResourceResult<{ invitation: ManagerInvitationDto; token: string; email: ManagerInvitationEmailOutcome }>
> {
  const owner = await requireOrganizationOwner(db, actor, organizationId);
  if (!owner) return fail('FORBIDDEN', FORBIDDEN_OWNER_MESSAGE);

  const email = normalizeInvitationEmail(input.email ?? '');
  if (!isValidEmail(email)) return fail('INVALID_PAYLOAD', 'Adresse e-mail invalide pour l’invitation.');

  const permissions = validateManagerCustomPermissions(input.customPermissions);
  if (!permissions.ok) return fail('INVALID_PAYLOAD', permissions.message);

  const payload = await loadPayload(db);
  if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
  const org = payload.organizations.find((o) => o.id === organizationId);
  if (!org) return fail('NOT_FOUND', 'Organisation introuvable.');
  const establishment = payload.establishments.find((e) => e.id === input.establishmentId);
  if (!establishment || establishment.organizationId !== organizationId) {
    return fail('NOT_FOUND', 'Établissement introuvable dans cette organisation.');
  }

  const managerAccountsUsed = await countManagerAccountsOnServer(db, organizationId);
  const entitlements = resolveServerEntitlements(payload, org, { managerAccountsUsed });
  if (entitlements.isBlocked) {
    return fail('INVALID_TRANSITION', 'Abonnement bloqué : invitation impossible tant que l’abonnement n’est pas régularisé.');
  }
  if (!entitlements.features.includes('manager.accounts')) {
    return fail('FEATURE_NOT_INCLUDED', 'Le plan actuel n’inclut pas les comptes Gérants indépendants. Passez à un plan supérieur.');
  }

  const created: TenantResourceResult<{ invitationRow: InvitationRow; token: string }> =
    await withBypassTx(db, async (client) => {
    // La place est réservée par l'invitation pending elle-même.
    const pending = await countPendingInvitations(client, organizationId);
    const used = managerAccountsUsed ?? entitlements.quotas.managers.used;
    const limit = entitlements.quotas.managers.limit;
    if (Number.isFinite(limit) && used + pending >= limit) {
      return fail(
        'QUOTA_EXCEEDED',
        `Quota de comptes Gérants atteint pour le plan ${entitlements.plan?.name ?? entitlements.planId} ` +
          `(${used} actif(s) + ${pending} invitation(s) en attente, maximum ${limit}).`
      );
    }

    const duplicate = await client.query<{ id: string }>(
      `SELECT id FROM ${NEON_SCHEMA}.manager_invitations
       WHERE organization_id = $1 AND establishment_id = $2 AND invited_email = $3
         AND status = 'pending' AND expires_at > NOW()
       LIMIT 1`,
      [organizationId, establishment.id, email]
    );
    if (duplicate.rows[0]) {
      return fail('INVALID_TRANSITION', 'Une invitation est déjà en attente pour cet e-mail dans cet établissement.');
    }

    const existingManager = await client.query<{ user_id: string }>(
      `SELECT m.user_id FROM ${NEON_SCHEMA}.user_tenant_memberships m
       JOIN ${NEON_SCHEMA}.users u ON u.id = m.user_id
       WHERE m.organization_id = $1 AND m.role_code = 'manager' AND m.active = TRUE AND u.email = $2
       LIMIT 1`,
      [organizationId, email]
    );
    if (existingManager.rows[0]) {
      return fail('INVALID_TRANSITION', 'Cette personne est déjà Gérante de l’organisation (compte actif).');
    }

    const token = generateRawToken();
    const expiresAt = new Date(Date.now() + MANAGER_INVITATION_TTL_MS);
    const row = await client.query<InvitationRow>(
      `INSERT INTO ${NEON_SCHEMA}.manager_invitations
         (id, organization_id, establishment_id, invited_email, token_hash, role_code,
          custom_permissions, status, invited_by_user_id, invited_by_name, expires_at)
       VALUES ($1,$2,$3,$4,$5,'manager',$6,'pending',$7,$8,$9)
       RETURNING ${INVITATION_COLUMNS}`,
      [
        newId('mgrinv'),
        organizationId,
        establishment.id,
        email,
        hashToken(token),
        permissions.value,
        actor.id,
        actor.fullName,
        expiresAt.toISOString(),
      ]
    );
    const invitation = invitationRowToDto(row.rows[0]);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: 'owner',
      action: 'MANAGER_INVITED',
      entityType: 'manager_invitation',
      entityId: invitation.id,
      details: `Invitation Gérante créée pour ${email} (${establishment.name}, expire le ${invitation.expiresAt}).`,
      establishmentId: establishment.id,
    });
    // Le jeton en clair n'est retourné qu'ici, une seule fois, au Propriétaire
    // (et adressé à la personne invitée par e-mail si un prestataire est configuré).
    return { ok: true as const, invitationRow: row.rows[0], token };
  });
  if (!created.ok) return created;

  const outcome = await deliverManagerInvitationEmail(
    db,
    created.invitationRow,
    {
      organizationName: org.name,
      establishmentName: establishment.name,
      invitedByName: actor.fullName,
    },
    created.token,
    deps
  );
  const freshRow = (await loadInvitationRowById(db, created.invitationRow.id)) ?? created.invitationRow;
  return { ok: true as const, invitation: invitationRowToDto(freshRow), token: created.token, email: outcome };
}

export async function listManagerInvitationsOnServer(
  db: Database,
  organizationId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ invitations: ManagerInvitationDto[] }>> {
  const owner = await requireOrganizationOwner(db, actor, organizationId);
  if (!owner) return fail('FORBIDDEN', FORBIDDEN_OWNER_MESSAGE);
  return withBypassTx(db, async (client) => {
    const res = await client.query<InvitationRow>(
      `SELECT ${INVITATION_COLUMNS} FROM ${NEON_SCHEMA}.manager_invitations
       WHERE organization_id = $1 ORDER BY created_at DESC`,
      [organizationId]
    );
    return { ok: true as const, invitations: res.rows.map(invitationRowToDto) };
  });
}

export async function revokeManagerInvitationOnServer(
  db: Database,
  organizationId: string,
  invitationId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ invitation: ManagerInvitationDto }>> {
  const owner = await requireOrganizationOwner(db, actor, organizationId);
  if (!owner) return fail('FORBIDDEN', FORBIDDEN_OWNER_MESSAGE);
  return withBypassTx(db, async (client) => {
    const res = await client.query<InvitationRow>(
      `UPDATE ${NEON_SCHEMA}.manager_invitations SET status = 'revoked'
       WHERE id = $1 AND organization_id = $2 AND status = 'pending'
       RETURNING ${INVITATION_COLUMNS}`,
      [invitationId, organizationId]
    );
    const row = res.rows[0];
    if (!row) return fail('INVALID_TRANSITION', 'Invitation introuvable ou déjà traitée.');
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: 'owner',
      action: 'MANAGER_INVITATION_REVOKED',
      entityType: 'manager_invitation',
      entityId: invitationId,
      details: `Invitation Gérante révoquée pour ${row.invited_email}.`,
      establishmentId: row.establishment_id,
    });
    return { ok: true as const, invitation: invitationRowToDto(row) };
  });
}

/**
 * Renvoie une invitation encore en attente : l'ancienne est révoquée et un
 * NOUVEAU jeton est émis (le jeton en clair n'est jamais stocké, donc il est
 * impossible de renvoyer le même lien), puis l'e-mail est relancé. La place
 * de quota est préservée (révocation + création pending dans la même
 * transaction). Réservé au Propriétaire.
 */
export async function resendManagerInvitationOnServer(
  db: Database,
  organizationId: string,
  invitationId: string,
  actor: TenantActor,
  deps?: ManagerInvitationDeliveryDeps
): Promise<
  TenantResourceResult<{ invitation: ManagerInvitationDto; token: string; email: ManagerInvitationEmailOutcome }>
> {
  const owner = await requireOrganizationOwner(db, actor, organizationId);
  if (!owner) return fail('FORBIDDEN', FORBIDDEN_OWNER_MESSAGE);

  const created: TenantResourceResult<{ invitationRow: InvitationRow; token: string }> =
    await withBypassTx(db, async (client) => {
    const res = await client.query<InvitationRow>(
      `SELECT ${INVITATION_COLUMNS} FROM ${NEON_SCHEMA}.manager_invitations
       WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
      [invitationId, organizationId]
    );
    const previous = res.rows[0];
    if (!previous) return fail('NOT_FOUND', 'Invitation introuvable dans cette organisation.');
    if (previous.status !== 'pending') {
      return fail(
        'INVALID_TRANSITION',
        'Seule une invitation en attente peut être renvoyée — créez-en une nouvelle sinon.'
      );
    }
    if (new Date(previous.expires_at).getTime() < Date.now()) {
      await client.query(
        `UPDATE ${NEON_SCHEMA}.manager_invitations SET status = 'expired' WHERE id = $1 AND status = 'pending'`,
        [previous.id]
      );
      return fail('INVALID_TRANSITION', 'Invitation expirée : créez une nouvelle invitation.');
    }

    const token = generateRawToken();
    const expiresAt = new Date(Date.now() + MANAGER_INVITATION_TTL_MS);
    await client.query(
      `UPDATE ${NEON_SCHEMA}.manager_invitations SET status = 'revoked' WHERE id = $1 AND status = 'pending'`,
      [previous.id]
    );
    const inserted = await client.query<InvitationRow>(
      `INSERT INTO ${NEON_SCHEMA}.manager_invitations
         (id, organization_id, establishment_id, invited_email, token_hash, role_code,
          custom_permissions, status, invited_by_user_id, invited_by_name, expires_at)
       VALUES ($1,$2,$3,$4,$5,'manager',$6,'pending',$7,$8,$9)
       RETURNING ${INVITATION_COLUMNS}`,
      [
        newId('mgrinv'),
        organizationId,
        previous.establishment_id,
        previous.invited_email,
        hashToken(token),
        Array.isArray(previous.custom_permissions) ? previous.custom_permissions : [],
        actor.id,
        actor.fullName,
        expiresAt.toISOString(),
      ]
    );
    const invitationRow = inserted.rows[0];
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: 'owner',
      action: 'MANAGER_INVITATION_RESENT',
      entityType: 'manager_invitation',
      entityId: invitationRow.id,
      details:
        `Invitation Gérante renvoyée à ${previous.invited_email} ` +
        `(nouveau lien à usage unique, expire le ${new Date(invitationRow.expires_at).toISOString()}). ` +
        'L’ancienne invitation a été révoquée.',
      establishmentId: previous.establishment_id,
    });
    return { ok: true as const, invitationRow, token };
  });
  if (!created.ok) return created;

  const names = await loadInvitationNames(db, created.invitationRow);
  const outcome = await deliverManagerInvitationEmail(
    db,
    created.invitationRow,
    { ...names, invitedByName: actor.fullName },
    created.token,
    deps
  );
  const freshRow = (await loadInvitationRowById(db, created.invitationRow.id)) ?? created.invitationRow;
  return { ok: true as const, invitation: invitationRowToDto(freshRow), token: created.token, email: outcome };
}

/**
 * Aperçu public d'une invitation (le jeton fait foi). Aucune donnée sensible :
 * noms publics de l'organisation/établissement, e-mail invité, échéance.
 */
export async function previewManagerInvitationOnServer(
  db: Database,
  token: string
): Promise<TenantResourceResult<{ preview: ManagerInvitationPreviewDto }>> {
  const cleanToken = token?.trim() ?? '';
  if (cleanToken.length < 10) return fail('NOT_FOUND', 'Invitation introuvable ou expirée.');
  return withBypassTx(db, async (client) => {
    const res = await client.query<InvitationRow & { organization_name: string; establishment_name: string }>(
      `SELECT ${INVITATION_COLUMNS.split(',').map((c) => `i.${c.trim()}`).join(', ')},
              COALESCE(o.name, '') AS organization_name,
              COALESCE(e.name, '') AS establishment_name
       FROM ${NEON_SCHEMA}.manager_invitations i
       LEFT JOIN ${NEON_SCHEMA}.organizations o ON o.id = i.organization_id
       LEFT JOIN ${NEON_SCHEMA}.establishments e ON e.id = i.establishment_id
       WHERE i.token_hash = $1`,
      [hashToken(cleanToken)]
    );
    const row = res.rows[0];
    if (!row) return fail('NOT_FOUND', 'Invitation introuvable ou expirée.');
    return {
      ok: true as const,
      preview: {
        organizationName: row.organization_name,
        establishmentName: row.establishment_name,
        email: row.invited_email,
        status: effectiveInvitationStatus(row),
        expiresAt: new Date(row.expires_at).toISOString(),
      },
    };
  });
}

interface AcceptInvitationRow extends InvitationRow {
  user_id: string;
}

async function loadPendingInvitationForUpdate(
  client: DbClient,
  token: string
): Promise<{ row: InvitationRow } | { error: TenantResourceResult<never> }> {
  const res = await client.query<InvitationRow>(
    `SELECT ${INVITATION_COLUMNS} FROM ${NEON_SCHEMA}.manager_invitations
     WHERE token_hash = $1 FOR UPDATE`,
    [hashToken(token)]
  );
  const row = res.rows[0];
  if (!row || row.status !== 'pending') {
    return { error: fail('INVALID_TRANSITION', 'Invitation invalide ou déjà utilisée.') };
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await client.query(
      `UPDATE ${NEON_SCHEMA}.manager_invitations SET status = 'expired' WHERE id = $1 AND status = 'pending'`,
      [row.id]
    );
    return { error: fail('INVALID_TRANSITION', 'Invitation expirée : demandez au propriétaire de vous en renvoyer une.') };
  }
  return { row };
}

async function applyInvitationAcceptance(
  client: DbClient,
  row: InvitationRow,
  userId: string,
  actorName: string
): Promise<TenantResourceResult<never> | null> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM ${NEON_SCHEMA}.user_tenant_memberships
     WHERE user_id = $1 AND establishment_id = $2 LIMIT 1`,
    [userId, row.establishment_id]
  );
  if (existing.rows[0]) {
    return fail('INVALID_TRANSITION', 'Ce compte est déjà membre de cet établissement.');
  }
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.user_tenant_memberships
       (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
     VALUES ($1,$2,$3,$4,'manager',$5,TRUE)`,
    [
      newId('mem'),
      userId,
      row.establishment_id,
      row.organization_id,
      Array.isArray(row.custom_permissions) ? row.custom_permissions : [],
    ]
  );
  await client.query(
    `UPDATE ${NEON_SCHEMA}.manager_invitations
     SET status = 'accepted', accepted_user_id = $2, accepted_at = NOW()
     WHERE id = $1 AND status = 'pending'`,
    [row.id, userId]
  );
  await insertRelationalAudit(client, {
    actorName,
    actorRole: 'manager',
    action: 'MANAGER_INVITATION_ACCEPTED',
    entityType: 'manager_invitation',
    entityId: row.id,
    details: `Invitation Gérante acceptée (${row.invited_email}) : compte Gérant actif créé.`,
    establishmentId: row.establishment_id,
  });
  return null;
}

/** Acceptation publique : crée le compte utilisateur puis le membership Gérant (transactionnel). */
export async function acceptManagerInvitationOnServer(
  db: Database,
  token: string,
  input: { fullName: string; password: string }
): Promise<TenantResourceResult<{ userId: string; email: string }>> {
  if (!input.password || input.password.length < 8) {
    return fail('INVALID_PAYLOAD', 'Mot de passe trop court (8 caractères minimum).');
  }
  const fullName = input.fullName?.trim() ?? '';
  if (fullName.length < 2) return fail('INVALID_PAYLOAD', 'Nom complet requis.');
  const cleanToken = token?.trim() ?? '';
  if (cleanToken.length < 10) return fail('INVALID_TRANSITION', 'Invitation invalide ou déjà utilisée.');

  return withBypassTx(db, async (client) => {
    const loaded = await loadPendingInvitationForUpdate(client, cleanToken);
    if ('error' in loaded) return loaded.error;
    const { row } = loaded;

    const existingUser = await client.query<AcceptInvitationRow>(
      `SELECT id AS user_id FROM ${NEON_SCHEMA}.users WHERE email = $1 LIMIT 1`,
      [row.invited_email]
    );
    if (existingUser.rows[0]) {
      return fail(
        'INVALID_TRANSITION',
        'Un compte existe déjà pour cet e-mail : connectez-vous, puis acceptez l’invitation depuis votre espace.'
      );
    }

    const userId = newId('usr');
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.users (id, full_name, email, phone, global_role, status, password_hash)
       VALUES ($1,$2,$3,'','customer','active',$4)`,
      [userId, fullName, row.invited_email, hashPassword(input.password)]
    );
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.user_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );
    const failure = await applyInvitationAcceptance(client, row, userId, fullName);
    if (failure) return failure;
    return { ok: true as const, userId, email: row.invited_email };
  });
}

/** Acceptation par un compte existant : l'e-mail du compte doit correspondre à l'invitation. */
export async function acceptManagerInvitationAsUserOnServer(
  db: Database,
  token: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ userId: string; email: string }>> {
  const cleanToken = token?.trim() ?? '';
  if (cleanToken.length < 10) return fail('INVALID_TRANSITION', 'Invitation invalide ou déjà utilisée.');
  return withBypassTx(db, async (client) => {
    const loaded = await loadPendingInvitationForUpdate(client, cleanToken);
    if ('error' in loaded) return loaded.error;
    const { row } = loaded;
    if (normalizeInvitationEmail(actor.email) !== row.invited_email) {
      return fail('FORBIDDEN', 'Cette invitation concerne un autre e-mail que celui de votre compte.');
    }
    const failure = await applyInvitationAcceptance(client, row, actor.id, actor.fullName);
    if (failure) return failure;
    return { ok: true as const, userId: actor.id, email: row.invited_email };
  });
}

// ---------------------------------------------------------------------------
// Gestion des comptes Gérants par le Propriétaire
// ---------------------------------------------------------------------------

export async function listOrganizationManagersOnServer(
  db: Database,
  organizationId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ managers: ManagerSummaryDto[] }>> {
  const owner = await requireOrganizationOwner(db, actor, organizationId);
  if (!owner) return fail('FORBIDDEN', FORBIDDEN_OWNER_MESSAGE);
  return withBypassTx(db, async (client) => {
    const res = await client.query<{
      user_id: string;
      full_name: string;
      email: string;
      phone: string;
      user_status: string;
      membership_id: string;
      establishment_id: string;
      establishment_name: string;
      custom_permissions: string[];
      membership_active: boolean;
    }>(
      `SELECT u.id AS user_id, u.full_name, u.email, u.phone, u.status AS user_status,
              m.id AS membership_id, m.establishment_id,
              COALESCE(e.name, '') AS establishment_name,
              m.custom_permissions, m.active AS membership_active
       FROM ${NEON_SCHEMA}.user_tenant_memberships m
       JOIN ${NEON_SCHEMA}.users u ON u.id = m.user_id
       LEFT JOIN ${NEON_SCHEMA}.establishments e ON e.id = m.establishment_id
       WHERE m.organization_id = $1 AND m.role_code = 'manager'
       ORDER BY u.full_name ASC, e.name ASC`,
      [organizationId]
    );
    const byUser = new Map<string, ManagerSummaryDto>();
    for (const row of res.rows) {
      let summary = byUser.get(row.user_id);
      if (!summary) {
        summary = {
          userId: row.user_id,
          fullName: row.full_name,
          email: row.email,
          phone: row.phone ?? '',
          userStatus: row.user_status,
          memberships: [],
        };
        byUser.set(row.user_id, summary);
      }
      summary.memberships.push({
        membershipId: row.membership_id,
        establishmentId: row.establishment_id,
        establishmentName: row.establishment_name,
        customPermissions: Array.isArray(row.custom_permissions) ? row.custom_permissions : [],
        active: Boolean(row.membership_active),
      });
    }
    return { ok: true as const, managers: [...byUser.values()] };
  });
}

async function assertManagerMembership(
  client: DbClient,
  organizationId: string,
  userId: string
): Promise<boolean> {
  const res = await client.query<{ id: string }>(
    `SELECT id FROM ${NEON_SCHEMA}.user_tenant_memberships
     WHERE organization_id = $1 AND user_id = $2 AND role_code = 'manager' LIMIT 1`,
    [organizationId, userId]
  );
  return Boolean(res.rows[0]);
}

/** Suspend / réactive un Gérant (un établissement ou tous). La suspension révoque ses sessions. */
export async function setManagerMembershipActiveOnServer(
  db: Database,
  organizationId: string,
  userId: string,
  establishmentId: string | null,
  active: boolean,
  actor: TenantActor
): Promise<TenantResourceResult<{ ok: true }>> {
  const owner = await requireOrganizationOwner(db, actor, organizationId);
  if (!owner || actor.id === userId) return fail('FORBIDDEN', FORBIDDEN_OWNER_MESSAGE);
  return withBypassTx(db, async (client) => {
    if (!(await assertManagerMembership(client, organizationId, userId))) {
      return fail('NOT_FOUND', 'Compte Gérant introuvable dans cette organisation.');
    }
    if (establishmentId) {
      await client.query(
        `UPDATE ${NEON_SCHEMA}.user_tenant_memberships SET active = $3
         WHERE organization_id = $1 AND user_id = $2 AND establishment_id = $4 AND role_code = 'manager'`,
        [organizationId, userId, active, establishmentId]
      );
    } else {
      await client.query(
        `UPDATE ${NEON_SCHEMA}.user_tenant_memberships SET active = $3
         WHERE organization_id = $1 AND user_id = $2 AND role_code = 'manager'`,
        [organizationId, userId, active]
      );
    }
    if (!active) {
      await client.query(
        `UPDATE ${NEON_SCHEMA}.user_sessions SET revoked_at = NOW()
         WHERE user_id = $1 AND revoked_at IS NULL`,
        [userId]
      );
    }
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: 'owner',
      action: active ? 'MANAGER_REACTIVATED' : 'MANAGER_SUSPENDED',
      entityType: 'manager_membership',
      entityId: userId,
      details: active
        ? 'Compte Gérant réactivé par le propriétaire.'
        : 'Compte Gérant suspendu par le propriétaire (sessions révoquées).',
      establishmentId: establishmentId ?? '',
    });
    return { ok: true as const };
  });
}

/** Restreint (ou libère) les permissions d'un membership Gérant — restrictif uniquement. */
export async function setManagerCustomPermissionsOnServer(
  db: Database,
  organizationId: string,
  userId: string,
  establishmentId: string,
  customPermissions: string[],
  actor: TenantActor
): Promise<TenantResourceResult<{ ok: true }>> {
  const owner = await requireOrganizationOwner(db, actor, organizationId);
  if (!owner) return fail('FORBIDDEN', FORBIDDEN_OWNER_MESSAGE);
  const permissions = validateManagerCustomPermissions(customPermissions);
  if (!permissions.ok) return fail('INVALID_PAYLOAD', permissions.message);
  return withBypassTx(db, async (client) => {
    const res = await client.query<{ id: string }>(
      `UPDATE ${NEON_SCHEMA}.user_tenant_memberships SET custom_permissions = $4
       WHERE organization_id = $1 AND user_id = $2 AND establishment_id = $3 AND role_code = 'manager'
       RETURNING id`,
      [organizationId, userId, establishmentId, permissions.value]
    );
    if (!res.rows[0]) return fail('NOT_FOUND', 'Accès Gérant introuvable pour cet établissement.');
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: 'owner',
      action: 'MANAGER_PERMISSIONS_UPDATED',
      entityType: 'manager_membership',
      entityId: userId,
      details:
        permissions.value.length === 0
          ? 'Accès personnalisés du Gérant retirés (matrice du rôle complète).'
          : `Accès personnalisés du Gérant restreints à : ${permissions.value.join(', ')}.`,
      establishmentId,
    });
    return { ok: true as const };
  });
}

/** Révoque toutes les sessions d'un Gérant de l'organisation. */
export async function revokeManagerSessionsOnServer(
  db: Database,
  organizationId: string,
  userId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ ok: true }>> {
  const owner = await requireOrganizationOwner(db, actor, organizationId);
  if (!owner) return fail('FORBIDDEN', FORBIDDEN_OWNER_MESSAGE);
  return withBypassTx(db, async (client) => {
    if (!(await assertManagerMembership(client, organizationId, userId))) {
      return fail('NOT_FOUND', 'Compte Gérant introuvable dans cette organisation.');
    }
    await client.query(
      `UPDATE ${NEON_SCHEMA}.user_sessions SET revoked_at = NOW()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId]
    );
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: 'owner',
      action: 'MANAGER_SESSIONS_REVOKED',
      entityType: 'manager_membership',
      entityId: userId,
      details: 'Toutes les sessions du Gérant ont été révoquées par le propriétaire.',
      establishmentId: '',
    });
    return { ok: true as const };
  });
}
