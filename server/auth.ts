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

function getEnvPasscode(): string {
  return (process.env.SUPER_ADMIN_PASSCODE || '').trim();
}

export async function ensureAuthTables(db: DbClient): Promise<void> {
  if (authTablesReady) return;
  await ensureNeonSchema(db);
  await db.query(`
    CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.admin_credentials (
      id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.auth_sessions (
      token_hash TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  authTablesReady = true;
}

export async function getAdminAuthStatus(): Promise<{
  neonAvailable: boolean;
  configured: boolean;
  envOverride: boolean;
}> {
  const envOverride = getEnvPasscode().length > 0;
  const db = getRuntimeDatabase();
  if (!db) {
    return { neonAvailable: false, configured: envOverride, envOverride };
  }
  await ensureAuthTables(db);
  const res = await db.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM ${NEON_SCHEMA}.admin_credentials WHERE id = 1) AS exists`
  );
  return {
    neonAvailable: true,
    configured: envOverride || Boolean(res.rows[0]?.exists),
    envOverride,
  };
}

export async function claimInitialAdmin(
  email: string,
  password: string
): Promise<{ ok: true; token: string; email: string } | { ok: false; code: 'ALREADY_CLAIMED' | 'ENV_OVERRIDE' | 'NEON_UNAVAILABLE' }> {
  if (getEnvPasscode().length > 0) {
    return { ok: false, code: 'ENV_OVERRIDE' };
  }
  const db: Database | null = getRuntimeDatabase();
  if (!db) {
    return { ok: false, code: 'NEON_UNAVAILABLE' };
  }
  await ensureAuthTables(db);
  const cleanEmail = email.trim().toLowerCase();
  const passwordHash = hashPassword(password);

  let claimedToken: string | null = null;
  await db.withTransaction(async (client) => {
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO ${NEON_SCHEMA}.admin_credentials (id, email, password_hash)
       VALUES (1, $1, $2)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [cleanEmail, passwordHash]
    );
    if (inserted.rows.length === 0) {
      return;
    }
    const rawToken = generateRawToken();
    claimedToken = rawToken;
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.auth_sessions (token_hash, email, role, expires_at)
       VALUES ($1, $2, 'super_admin', $3)`,
      [hashToken(rawToken), cleanEmail, expiresAt.toISOString()]
    );
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.audit_logs
        (id, actor_name, actor_role, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'super_admin', 'ADMIN_CLAIMED', 'auth', 'admin_1', $3)`,
      [`aud_claim_${Date.now()}`, cleanEmail, 'Initialisation du mot de passe Superadmin (scrypt).']
    );
  });
  if (!claimedToken) {
    return { ok: false, code: 'ALREADY_CLAIMED' };
  }
  return { ok: true, token: claimedToken, email: cleanEmail };
}

export async function loginAdmin(
  email: string,
  password: string
): Promise<{ ok: true; token: string; email: string } | { ok: false; code: 'INVALID_CREDENTIALS' | 'NOT_CONFIGURED' | 'NEON_UNAVAILABLE' }> {
  const cleanEmail = email.trim().toLowerCase();
  const envPasscode = getEnvPasscode();
  const db: Database | null = getRuntimeDatabase();
  if (!db) {
    return { ok: false, code: 'NEON_UNAVAILABLE' };
  }
  await ensureAuthTables(db);

  let valid = false;
  let storedEmail = cleanEmail;

  if (envPasscode.length > 0) {
    valid = timingSafeStringEqual(password, envPasscode);
  } else {
    const res = await db.query<{ email: string; password_hash: string }>(
      `SELECT email, password_hash FROM ${NEON_SCHEMA}.admin_credentials WHERE id = 1`
    );
    if (res.rows.length === 0) {
      return { ok: false, code: 'NOT_CONFIGURED' };
    }
    storedEmail = res.rows[0].email;
    const emailMatches = cleanEmail === storedEmail.toLowerCase();
    const passwordMatches = verifyPassword(password, res.rows[0].password_hash);
    valid = emailMatches && passwordMatches;
  }

  if (!valid) {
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
  return normalizeRoutePath(envPath || '/webmaster-hc225');
}

export function verifyPrivateAdminRoute(candidatePath: string): boolean {
  if (!candidatePath || typeof candidatePath !== 'string') return false;
  const normalizedCandidate = normalizeRoutePath(candidatePath);
  const expected = getPrivateAdminPath();
  if (normalizedCandidate === '/' || expected === '/') return false;
  return timingSafeStringEqual(normalizedCandidate, expected);
}

