import crypto from 'crypto';
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA, ensureNeonSchema } from './neonDb.ts';
import { getRuntimeDatabase } from './runtime.ts';
import {
  generateRawToken,
  hashPassword,
  hashToken,
  parseBearerToken,
  timingSafeStringEqual,
  verifyPassword,
} from './passwords.ts';

export { hashPassword, verifyPassword };

const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const RATE_WINDOW_MS = 5 * 60 * 1000; // 5 min
const RATE_MAX_ATTEMPTS = 8;

const attemptBuckets = new Map<string, { count: number; resetAt: number }>();

let authTablesReady = false;

export function checkAuthRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = attemptBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    attemptBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_MAX_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

export function resetAuthRateLimit(key: string): void {
  attemptBuckets.delete(key);
}

function getBootstrapAdminEmail(): string {
  return (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
}

function getBootstrapAdminPassword(): string {
  // SUPER_ADMIN_PASSCODE reste accepté temporairement pour les anciens déploiements.
  return process.env.SUPER_ADMIN_INITIAL_PASSWORD || process.env.SUPER_ADMIN_PASSCODE || '';
}

export async function ensureAuthTables(db: DbClient): Promise<void> {
  if (authTablesReady) return;
  await ensureNeonSchema(db);
  await db.query(`
    CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.admin_credentials (
      id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      bootstrap_password_applied_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(
    `ALTER TABLE ${NEON_SCHEMA}.admin_credentials
     ADD COLUMN IF NOT EXISTS bootstrap_password_applied_at TIMESTAMPTZ`
  );
  await db.query(`
    CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.auth_sessions (
      token_hash TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  // Provisionnement serveur à usage unique : le secret initial est appliqué une
  // seule fois, y compris sur un ancien compte créé avant cette migration. Le
  // marqueur persistant empêche tout retour au mot de passe provisoire ultérieurement.
  const bootstrapEmail = getBootstrapAdminEmail();
  const bootstrapPassword = getBootstrapAdminPassword();
  if (bootstrapEmail && bootstrapPassword.length >= 8) {
    await db.query(
      `INSERT INTO ${NEON_SCHEMA}.admin_credentials AS current_admin
        (id, email, password_hash, bootstrap_password_applied_at)
       VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE SET
         email = EXCLUDED.email,
         password_hash = CASE
           WHEN current_admin.bootstrap_password_applied_at IS NULL THEN EXCLUDED.password_hash
           ELSE current_admin.password_hash
         END,
         bootstrap_password_applied_at = COALESCE(
           current_admin.bootstrap_password_applied_at,
           EXCLUDED.bootstrap_password_applied_at
         )`,
      [bootstrapEmail, hashPassword(bootstrapPassword)]
    );
  } else if (bootstrapEmail) {
    await db.query(
      `UPDATE ${NEON_SCHEMA}.admin_credentials SET email = $1 WHERE id = 1`,
      [bootstrapEmail]
    );
  }
  authTablesReady = true;
}

export async function getAdminAuthStatus(): Promise<{
  neonAvailable: boolean;
  configured: boolean;
  envOverride: boolean;
}> {
  const db = getRuntimeDatabase();
  if (!db) {
    return { neonAvailable: false, configured: false, envOverride: false };
  }
  await ensureAuthTables(db);
  const res = await db.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM ${NEON_SCHEMA}.admin_credentials WHERE id = 1) AS exists`
  );
  return {
    neonAvailable: true,
    configured: Boolean(res.rows[0]?.exists),
    envOverride: false,
  };
}

export async function loginAdmin(
  email: string,
  password: string
): Promise<{ ok: true; token: string; email: string } | { ok: false; code: 'INVALID_CREDENTIALS' | 'NOT_CONFIGURED' | 'NEON_UNAVAILABLE' }> {
  const cleanEmail = email.trim().toLowerCase();
  const db: Database | null = getRuntimeDatabase();
  if (!db) {
    return { ok: false, code: 'NEON_UNAVAILABLE' };
  }
  await ensureAuthTables(db);

  const res = await db.query<{ email: string; password_hash: string }>(
    `SELECT email, password_hash FROM ${NEON_SCHEMA}.admin_credentials WHERE id = 1`
  );
  if (res.rows.length === 0) {
    return { ok: false, code: 'NOT_CONFIGURED' };
  }
  const storedEmail = res.rows[0].email;
  const emailMatches = cleanEmail === storedEmail.toLowerCase();
  const passwordMatches = verifyPassword(password, res.rows[0].password_hash);
  if (!emailMatches || !passwordMatches) {
    await db.query(
      `INSERT INTO ${NEON_SCHEMA}.audit_logs
        (id, actor_name, actor_role, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'anonymous', 'ADMIN_LOGIN_FAILED', 'auth', 'admin_1', $3)`,
      [`aud_lf_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`, cleanEmail || 'inconnu', 'Tentative de connexion Superadmin refusée.']
    );
    return { ok: false, code: 'INVALID_CREDENTIALS' };
  }

  const rawToken = generateRawToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.query(
    `DELETE FROM ${NEON_SCHEMA}.auth_sessions WHERE expires_at < NOW()`
  );
  await db.query(
    `INSERT INTO ${NEON_SCHEMA}.auth_sessions (token_hash, email, role, expires_at)
     VALUES ($1, $2, 'super_admin', $3)`,
    [hashToken(rawToken), storedEmail, expiresAt.toISOString()]
  );
  await db.query(
    `INSERT INTO ${NEON_SCHEMA}.audit_logs
      (id, actor_name, actor_role, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'super_admin', 'ADMIN_LOGIN_OK', 'auth', 'admin_1', $3)`,
    [`aud_ok_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`, storedEmail, 'Connexion Superadmin réussie.']
  );

  return { ok: true, token: rawToken, email: storedEmail };
}

export async function changeAdminPassword(
  authHeader: string | undefined,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: true } | { ok: false; code: 'INVALID_SESSION' | 'INVALID_CURRENT_PASSWORD' | 'SAME_PASSWORD' | 'NEON_UNAVAILABLE' }> {
  const rawToken = parseBearerToken(authHeader);
  if (!rawToken) return { ok: false, code: 'INVALID_SESSION' };
  if (newPassword.length < 12 || newPassword.length > 200) {
    return { ok: false, code: 'SAME_PASSWORD' };
  }
  if (currentPassword === newPassword) return { ok: false, code: 'SAME_PASSWORD' };

  const db = getRuntimeDatabase();
  if (!db) return { ok: false, code: 'NEON_UNAVAILABLE' };
  await ensureAuthTables(db);
  const tokenHash = hashToken(rawToken);

  const updated = await db.withTransaction(async (client) => {
    const session = await client.query<{ email: string }>(
      `SELECT email FROM ${NEON_SCHEMA}.auth_sessions
       WHERE token_hash = $1 AND role = 'super_admin' AND expires_at > NOW()
       FOR UPDATE`,
      [tokenHash]
    );
    if (session.rows.length === 0) return false;

    const credentials = await client.query<{ email: string; password_hash: string }>(
      `SELECT email, password_hash FROM ${NEON_SCHEMA}.admin_credentials
       WHERE id = 1 FOR UPDATE`
    );
    if (credentials.rows.length === 0) return false;
    if (session.rows[0].email.toLowerCase() !== credentials.rows[0].email.toLowerCase()) return false;
    if (!verifyPassword(currentPassword, credentials.rows[0].password_hash)) return false;

    await client.query(
      `UPDATE ${NEON_SCHEMA}.admin_credentials SET password_hash = $1 WHERE id = 1`,
      [hashPassword(newPassword)]
    );
    // Conserve la session utilisée pour ce changement et révoque toutes les autres.
    await client.query(
      `DELETE FROM ${NEON_SCHEMA}.auth_sessions
       WHERE email = $1 AND token_hash <> $2`,
      [credentials.rows[0].email, tokenHash]
    );
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.audit_logs
        (id, actor_name, actor_role, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'super_admin', 'ADMIN_PASSWORD_CHANGED', 'auth', 'admin_1', $3)`,
      [`aud_pwd_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`, credentials.rows[0].email, 'Mot de passe administrateur modifié depuis les paramètres webmaster.']
    );
    return true;
  });

  return updated ? { ok: true } : { ok: false, code: 'INVALID_CURRENT_PASSWORD' };
}

export async function verifyBearerSession(
  authHeader: string | undefined
): Promise<{ email: string; role: string } | null> {
  const rawToken = parseBearerToken(authHeader);
  if (!rawToken) return null;
  const db = getRuntimeDatabase();
  if (!db) return null;
  await ensureAuthTables(db);
  const res = await db.query<{ email: string; role: string }>(
    `SELECT email, role FROM ${NEON_SCHEMA}.auth_sessions
     WHERE token_hash = $1 AND expires_at > NOW()`,
    [hashToken(rawToken)]
  );
  if (res.rows.length === 0) return null;
  return res.rows[0];
}

export async function revokeBearerSession(authHeader: string | undefined): Promise<void> {
  const rawToken = parseBearerToken(authHeader);
  if (!rawToken) return;
  const db = getRuntimeDatabase();
  if (!db) return;
  await ensureAuthTables(db);
  await db.query(
    `DELETE FROM ${NEON_SCHEMA}.auth_sessions WHERE token_hash = $1`,
    [hashToken(rawToken)]
  );
}

function normalizeRoutePath(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '/';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function getPrivateAdminPath(): string {
  const envPath = (process.env.SUPER_ADMIN_PATH || '').trim();
  return envPath ? normalizeRoutePath(envPath) : '';
}

export function verifyPrivateAdminRoute(candidatePath: string): boolean {
  if (!candidatePath || typeof candidatePath !== 'string') return false;
  const normalizedCandidate = normalizeRoutePath(candidatePath);
  const expected = getPrivateAdminPath();
  if (normalizedCandidate === '/' || !expected || expected === '/') return false;
  return timingSafeStringEqual(normalizedCandidate, expected);
}

