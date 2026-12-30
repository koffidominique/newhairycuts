/**
 * Primitives de sécurité partagées : hachage scrypt des mots de passe,
 * jetons de session opaques (stockés hachés en base) et comparaisons constantes.
 */
import crypto from 'crypto';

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
  if (expected.length === 0) return false;
  const actual = crypto.scryptSync(password, salt, expected.length);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateRawToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Empreinte PIN opérateur moderne (`pin_v2_…`) : scrypt avec sel aléatoire,
 * même construction que les mots de passe (`hashPassword`). Tous les PIN
 * définis côté serveur (création d'opérateur, réinitialisation) utilisent ce
 * format ; les empreintes historiques `pin_v1_…` sont migrées
 * automatiquement vers `pin_v2_…` lors de la première vérification réussie.
 */
export const PIN_HASH_V2_PREFIX = 'pin_v2_';

export function hashPin(pin: string): string {
  return `${PIN_HASH_V2_PREFIX}${hashPassword(pin.trim())}`;
}

export function isLegacyPinHash(storedHash: string): boolean {
  return storedHash.startsWith('pin_v1_');
}

export function verifyPinHash(pin: string, storedHash: string): boolean {
  if (storedHash.startsWith(PIN_HASH_V2_PREFIX)) {
    return verifyPassword(pin.trim(), storedHash.slice(PIN_HASH_V2_PREFIX.length));
  }
  if (isLegacyPinHash(storedHash)) {
    return timingSafeStringEqual(hashLegacyPin(pin), storedHash);
  }
  return false;
}

/**
 * Empreinte PIN opérateur historique (`pin_v1_…`), identique à
 * `hashPinLocal` côté client : les PIN existants en base restent vérifiables
 * pendant la migration vers la vérification serveur (mise à jour transparente
 * vers scrypt dès la première vérification réussie).
 */
export function hashLegacyPin(pin: string): string {
  const normalized = pin.trim();
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `pin_v1_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export function parseBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const rawToken = authHeader.slice(7).trim();
  return rawToken.length >= 20 ? rawToken : null;
}
