import crypto from 'crypto';
import type pg from 'pg';
import { NEON_SCHEMA, ensureNeonSchema, getPool } from './neonDb.ts';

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

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function getEnvPasscode(): string {
  return (process.env.SUPER_ADMIN_PASSCODE || '').trim();
}

export async function ensureAuthTables(pool: pg.Pool): Promise<void> {
  if (authTablesReady) return;
  await ensureNeonSchema(pool);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.admin_credentials (
      id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      email TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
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
  const pool = getPool();
  if (!pool) {
    return { neonAvailable: false, configured: envOverride, envOverride };
  }
  await ensureAuthTables(pool);
  const res = await pool.query<{ exists: boolean }>(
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
  const pool = getPool();
  if (!pool) {
    return { ok: false, code: 'NEON_UNAVAILABLE' };
  }
  await ensureAuthTables(pool);
  const cleanEmail = email.trim().toLowerCase();
  const passwordHash = hashPassword(password);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO ${NEON_SCHEMA}.admin_credentials (id, email, password_hash)
       VALUES (1, $1, $2)
       ON CONFLICT (id) DO NOTHING
       RETURNING id`,
      [cleanEmail, passwordHash]
    );
    if (inserted.rows.length === 0) {
      await client.query('ROLLBACK');
      return { ok: false, code: 'ALREADY_CLAIMED' };
    }
    const rawToken = crypto.randomBytes(32).toString('base64url');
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
    await client.query('COMMIT');
    return { ok: true, token: rawToken, email: cleanEmail };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function loginAdmin(
  email: string,
  password: string
): Promise<{ ok: true; token: string; email: string } | { ok: false; code: 'INVALID_CREDENTIALS' | 'NOT_CONFIGURED' | 'NEON_UNAVAILABLE' }> {
  const cleanEmail = email.trim().toLowerCase();
  const envPasscode = getEnvPasscode();
  const pool = getPool();
  if (!pool) {
    return { ok: false, code: 'NEON_UNAVAILABLE' };
  }
  await ensureAuthTables(pool);

  let valid = false;
  let storedEmail = cleanEmail;

  if (envPasscode.length > 0) {
    valid = timingSafeStringEqual(password, envPasscode);
  } else {
    const res = await pool.query<{ email: string; password_hash: string }>(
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
    await pool.query(
      `INSERT INTO ${NEON_SCHEMA}.audit_logs
        (id, actor_name, actor_role, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'anonymous', 'ADMIN_LOGIN_FAILED', 'auth', 'admin_1', $3)`,
      [`aud_lf_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`, cleanEmail || 'inconnu', 'Tentative de connexion Superadmin refusée.']
    );
    return { ok: false, code: 'INVALID_CREDENTIALS' };
  }

  const rawToken = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await pool.query(
    `DELETE FROM ${NEON_SCHEMA}.auth_sessions WHERE expires_at < NOW()`
  );
  await pool.query(
    `INSERT INTO ${NEON_SCHEMA}.auth_sessions (token_hash, email, role, expires_at)
     VALUES ($1, $2, 'super_admin', $3)`,
    [hashToken(rawToken), storedEmail, expiresAt.toISOString()]
  );
  await pool.query(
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
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const rawToken = authHeader.slice(7).trim();
  if (rawToken.length < 20) return null;
  const pool = getPool();
  if (!pool) return null;
  await ensureAuthTables(pool);
  const res = await pool.query<{ email: string; role: string }>(
    `SELECT email, role FROM ${NEON_SCHEMA}.auth_sessions
     WHERE token_hash = $1 AND expires_at > NOW()`,
    [hashToken(rawToken)]
  );
  if (res.rows.length === 0) return null;
  return res.rows[0];
}

export async function revokeBearerSession(authHeader: string | undefined): Promise<void> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return;
  const rawToken = authHeader.slice(7).trim();
  if (rawToken.length < 20) return;
  const pool = getPool();
  if (!pool) return;
  await ensureAuthTables(pool);
  await pool.query(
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

