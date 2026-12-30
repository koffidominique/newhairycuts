/**
 * Authentification réelle des comptes HairyCut (RoaDV2 §4, §5, §7).
 *
 * - Mots de passe hachés scrypt (jamais en clair, jamais côté client).
 * - Sessions opaques : seul le SHA-256 du jeton est stocké en base.
 * - Une personne peut appartenir à plusieurs établissements (memberships).
 * - L'inscription salon crée un dossier PENDING_REVIEW : aucun accès salon
 *   n'est accordé avant validation par le Webmaster.
 */
import crypto from 'crypto';
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA } from './neonDb.ts';
import {
  generateRawToken,
  hashPassword,
  hashToken,
  parseBearerToken,
  verifyPassword,
} from './passwords.ts';
import {
  normalizeEstablishmentRole,
  type AccessContext,
  type TenantMembership,
} from '../src/domain/permissions.ts';
import type { GlobalRole } from '../src/types/domain.ts';

export const USER_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 jours

export interface SessionUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  globalRole: GlobalRole;
  status: 'active' | 'suspended';
  createdAt: string;
}

export interface SessionMembership {
  id: string;
  establishmentId: string;
  organizationId: string;
  roleCode: string;
  customPermissions: string[];
  active: boolean;
}

export interface UserAuthResult {
  user: SessionUser;
  memberships: SessionMembership[];
  token: string;
}

interface UserRow {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  global_role: string;
  status: string;
  password_hash: string | null;
  created_at: Date | string;
}

interface MembershipRow {
  id: string;
  establishment_id: string;
  organization_id: string;
  role_code: string;
  custom_permissions: string[] | null;
  active: boolean;
}

let dummyHash: string | null = null;
function getDummyHash(): string {
  if (!dummyHash) dummyHash = hashPassword('hairycut-timing-dummy-password');
  return dummyHash;
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function mapUser(row: UserRow): SessionUser {
  const roles: GlobalRole[] = ['super_admin', 'platform_support', 'customer'];
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone ?? '',
    globalRole: roles.includes(row.global_role as GlobalRole) ? (row.global_role as GlobalRole) : 'customer',
    status: row.status === 'suspended' ? 'suspended' : 'active',
    createdAt: toIso(row.created_at),
  };
}

function mapMembership(row: MembershipRow): SessionMembership {
  return {
    id: row.id,
    establishmentId: row.establishment_id,
    organizationId: row.organization_id,
    roleCode: row.role_code,
    customPermissions: Array.isArray(row.custom_permissions) ? row.custom_permissions : [],
    active: Boolean(row.active),
  };
}

export async function getMembershipsForUser(db: DbClient, userId: string): Promise<SessionMembership[]> {
  const res = await db.query<MembershipRow>(
    `SELECT id, establishment_id, organization_id, role_code, custom_permissions, active
     FROM ${NEON_SCHEMA}.user_tenant_memberships
     WHERE user_id = $1 AND active = TRUE
     ORDER BY created_at ASC`,
    [userId]
  );
  return res.rows.map(mapMembership);
}

/** Construit le contexte d'accès consommé par les règles de domaine (RBAC). */
export function toAccessContext(user: SessionUser, memberships: SessionMembership[]): AccessContext {
  const tenantMemberships: TenantMembership[] = [];
  for (const m of memberships) {
    if (!m.active) continue;
    try {
      tenantMemberships.push({
        establishmentId: m.establishmentId,
        organizationId: m.organizationId,
        role: normalizeEstablishmentRole(m.roleCode),
        customPermissions: m.customPermissions.length > 0
          ? (m.customPermissions as TenantMembership['customPermissions'])
          : undefined,
        active: m.active,
      });
    } catch {
      // Rôle inconnu en base : membership ignorée plutôt qu'un accès inventé.
      console.warn(`[userAuth] membership ${m.id} ignorée : rôle inconnu « ${m.roleCode} »`);
    }
  }
  return { userId: user.id, memberships: tenantMemberships };
}

async function createSession(client: DbClient, userId: string): Promise<string> {
  const rawToken = generateRawToken();
  const expiresAt = new Date(Date.now() + USER_SESSION_TTL_MS);
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.user_sessions (token_hash, user_id, session_kind, expires_at)
     VALUES ($1, $2, 'user', $3)`,
    [hashToken(rawToken), userId, expiresAt.toISOString()]
  );
  return rawToken;
}

async function findUserByEmail(client: DbClient, email: string): Promise<UserRow | null> {
  const res = await client.query<UserRow>(
    `SELECT id, full_name, email, phone, global_role, status, password_hash, created_at
     FROM ${NEON_SCHEMA}.users
     WHERE lower(email) = $1
     LIMIT 1`,
    [normalizeEmail(email)]
  );
  return res.rows[0] ?? null;
}

export interface RegisterUserInput {
  fullName: string;
  email: string;
  phone: string;
  password: string;
}

export async function registerUser(
  db: Database,
  input: RegisterUserInput
): Promise<UserAuthResult | { ok: false; code: 'EMAIL_TAKEN' | 'WEAK_PASSWORD' }> {
  if (!input.password || input.password.length < 8) return { ok: false, code: 'WEAK_PASSWORD' };
  const email = normalizeEmail(input.email);
  let result: UserAuthResult | null = null;
  await db.withTransaction(async (client) => {
    const existing = await findUserByEmail(client, email);
    if (existing) return;
    const userId = newId('usr');
    const passwordHash = hashPassword(input.password);
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.users (id, full_name, email, phone, global_role, status, password_hash)
       VALUES ($1, $2, $3, $4, 'customer', 'active', $5)`,
      [userId, input.fullName.trim(), email, input.phone.trim(), passwordHash]
    );
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.user_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );
    const token = await createSession(client, userId);
    result = {
      user: {
        id: userId,
        fullName: input.fullName.trim(),
        email,
        phone: input.phone.trim(),
        globalRole: 'customer',
        status: 'active',
        createdAt: new Date().toISOString(),
      },
      memberships: [],
      token,
    };
  });
  if (!result) return { ok: false, code: 'EMAIL_TAKEN' };
  return result;
}

export async function loginUser(
  db: Database,
  email: string,
  password: string
): Promise<
  | UserAuthResult
  | { ok: false; code: 'INVALID_CREDENTIALS' | 'ACCOUNT_SUSPENDED' }
> {
  const row = await findUserByEmail(db, normalizeEmail(email));
  const passwordOk = verifyPassword(password, row?.password_hash ?? getDummyHash());
  if (!row || !row.password_hash || !passwordOk) return { ok: false, code: 'INVALID_CREDENTIALS' };
  const user = mapUser(row);
  if (user.status !== 'active') return { ok: false, code: 'ACCOUNT_SUSPENDED' };

  let token = '';
  await db.withTransaction(async (client) => {
    await client.query(
      `DELETE FROM ${NEON_SCHEMA}.user_sessions WHERE expires_at < NOW() AND user_id = $1`,
      [user.id]
    );
    token = await createSession(client, user.id);
    await client.query(
      `UPDATE ${NEON_SCHEMA}.users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [user.id]
    );
  });
  const memberships = await getMembershipsForUser(db, user.id);
  return { user, memberships, token };
}

export async function verifyUserSession(
  db: Database,
  authHeader: string | undefined
): Promise<{ user: SessionUser; memberships: SessionMembership[] } | null> {
  const rawToken = parseBearerToken(authHeader);
  if (!rawToken) return null;
  const res = await db.query<UserRow>(
    `SELECT u.id, u.full_name, u.email, u.phone, u.global_role, u.status, u.password_hash, u.created_at
     FROM ${NEON_SCHEMA}.user_sessions s
     JOIN ${NEON_SCHEMA}.users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > NOW()`,
    [hashToken(rawToken)]
  );
  const row = res.rows[0];
  if (!row) return null;
  const user = mapUser(row);
  if (user.status !== 'active') return null;
  const memberships = await getMembershipsForUser(db, user.id);
  return { user, memberships };
}

export async function revokeUserSession(db: Database, authHeader: string | undefined): Promise<void> {
  const rawToken = parseBearerToken(authHeader);
  if (!rawToken) return;
  await db.query(
    `UPDATE ${NEON_SCHEMA}.user_sessions SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`,
    [hashToken(rawToken)]
  );
}

export interface RegisterSalonOwnerInput {
  organizationName: string;
  salonName: string;
  ownerFullName: string;
  email: string;
  phone: string;
  city?: string;
  commune?: string;
  quartier?: string;
  address?: string;
  description?: string;
  mainCategory?: string;
  password: string;
}

export type RegisterSalonOwnerResult =
  | {
      ok: true;
      user: SessionUser;
      token: string;
      applicationId: string;
      status: 'PENDING_REVIEW';
    }
  | { ok: false; code: 'EMAIL_TAKEN' | 'WEAK_PASSWORD' };

/**
 * Dossier d'inscription salon (RoaDV2 §5) : compte propriétaire créé, mais
 * aucun établissement ni membership tant que le Webmaster n'a pas approuvé.
 */
export async function registerSalonOwnerApplication(
  db: Database,
  input: RegisterSalonOwnerInput
): Promise<RegisterSalonOwnerResult> {
  if (!input.password || input.password.length < 8) return { ok: false, code: 'WEAK_PASSWORD' };
  const email = normalizeEmail(input.email);
  let result: RegisterSalonOwnerResult | null = null;
  await db.withTransaction(async (client) => {
    const existing = await findUserByEmail(client, email);
    if (existing) {
      result = { ok: false, code: 'EMAIL_TAKEN' };
      return;
    }
    const userId = newId('usr');
    const applicationId = newId('app');
    const passwordHash = hashPassword(input.password);
    const nowIso = new Date().toISOString();
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.users (id, full_name, email, phone, global_role, status, password_hash)
       VALUES ($1, $2, $3, $4, 'customer', 'active', $5)`,
      [userId, input.ownerFullName.trim(), email, input.phone.trim(), passwordHash]
    );
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.user_profiles (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.salon_applications
        (id, owner_user_id, organization_name, salon_name, owner_full_name, email, phone,
         city, commune, quartier, address, description, main_category,
         terms_accepted_at, privacy_accepted_at, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14,'PENDING_REVIEW')`,
      [
        applicationId,
        userId,
        input.organizationName.trim(),
        input.salonName.trim(),
        input.ownerFullName.trim(),
        email,
        input.phone.trim(),
        (input.city ?? 'Abidjan').trim(),
        (input.commune ?? '').trim(),
        (input.quartier ?? '').trim(),
        (input.address ?? '').trim(),
        (input.description ?? '').trim(),
        (input.mainCategory ?? '').trim(),
        nowIso,
      ]
    );
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.salon_application_events
        (id, application_id, actor_user_id, actor_role, from_status, to_status, note)
       VALUES ($1, $2, $3, 'salon_owner', NULL, 'PENDING_REVIEW', 'Dossier soumis en ligne.')`,
      [newId('ape'), applicationId, userId]
    );
    const token = await createSession(client, userId);
    result = {
      ok: true,
      user: {
        id: userId,
        fullName: input.ownerFullName.trim(),
        email,
        phone: input.phone.trim(),
        globalRole: 'customer',
        status: 'active',
        createdAt: nowIso,
      },
      token,
      applicationId,
      status: 'PENDING_REVIEW',
    };
  });
  return result ?? { ok: false, code: 'EMAIL_TAKEN' };
}
