/**
 * Client HTTP pour l'authentification réelle des comptes (RoaDV2 §4, §5).
 * Le jeton de session est conservé par l'appelant (sessionStorage côté salon/client).
 */

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  globalRole: string;
  status: string;
  createdAt: string;
}

export interface AuthMembership {
  id: string;
  establishmentId: string;
  organizationId: string;
  roleCode: string;
  customPermissions: string[];
  active: boolean;
}

export interface UserAuthResponse {
  ok: boolean;
  token?: string;
  user?: AuthUser;
  memberships?: AuthMembership[];
  applicationId?: string;
  status?: string;
  reason?: string;
}

const USER_TOKEN_KEY = 'hairycut_user_token';

export function getStoredUserToken(): string | null {
  try {
    return window.sessionStorage.getItem(USER_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function storeUserToken(token: string): void {
  try {
    window.sessionStorage.setItem(USER_TOKEN_KEY, token);
  } catch {
    // Stockage refusé (contexte restreint) : la session reste en mémoire côté appelant.
  }
}

export function clearStoredUserToken(): void {
  try {
    window.sessionStorage.removeItem(USER_TOKEN_KEY);
  } catch {
    // Ignore
  }
}

async function postJson(path: string, body: unknown): Promise<UserAuthResponse> {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'hairycut-app',
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as UserAuthResponse;
  const ok = Boolean(data.ok && res.ok);
  if (ok && data.token) {
    storeUserToken(data.token);
  }
  return { ...data, ok };
}

export async function registerCustomerAccount(input: {
  fullName: string;
  email: string;
  phone: string;
  password: string;
}): Promise<UserAuthResponse> {
  return postJson('/api/v1/auth/register', input);
}

export async function loginUserAccount(email: string, password: string): Promise<UserAuthResponse> {
  return postJson('/api/v1/auth/login', { email, password });
}

export interface RegisterSalonOwnerInput {
  organizationName: string;
  salonName: string;
  ownerFullName: string;
  email: string;
  phone: string;
  commune?: string;
  address?: string;
  password: string;
}

/**
 * Soumet le dossier d'inscription salon. Le salon n'est créé qu'après
 * validation par le Webmaster (statut PENDING_REVIEW côté serveur).
 */
export async function registerSalonOwnerApplication(
  input: RegisterSalonOwnerInput
): Promise<UserAuthResponse> {
  return postJson('/api/v1/auth/register-salon-owner', {
    ...input,
    city: 'Abidjan',
    termsAccepted: true,
    privacyAccepted: true,
  });
}

export async function fetchCurrentUser(token: string | null): Promise<UserAuthResponse> {
  const res = await fetch('/api/v1/auth/me', {
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as UserAuthResponse;
  return { ...data, ok: Boolean(data.ok && res.ok) };
}

export async function logoutUserAccount(token: string | null): Promise<void> {
  clearStoredUserToken();
  if (!token) return;
  try {
    await fetch('/api/v1/auth/logout', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'hairycut-app',
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    // Ignoré : le jeton local est déjà effacé.
  }
}

export function describeAuthError(reason?: string): string {
  const map: Record<string, string> = {
    EMAIL_TAKEN: 'Un compte existe déjà avec cet email. Connectez-vous ou utilisez un autre email.',
    WEAK_PASSWORD: 'Le mot de passe doit contenir au moins 8 caractères.',
    INVALID_CREDENTIALS: 'Email ou mot de passe incorrect.',
    ACCOUNT_SUSPENDED: 'Ce compte est suspendu. Contactez le support HairyCut.',
    INVALID_PAYLOAD: 'Certaines informations sont invalides. Vérifiez le formulaire.',
    RATE_LIMITED: 'Trop de tentatives. Réessayez dans quelques minutes.',
    DATABASE_NOT_CONFIGURED: 'Service d’authentification indisponible (base non configurée).',
    DATABASE_UNAVAILABLE: 'Service momentanément indisponible. Réessayez plus tard.',
    FORBIDDEN_ORIGIN: 'Requête refusée pour des raisons de sécurité.',
  };
  return map[reason ?? ''] ?? 'Une erreur est survenue. Veuillez réessayer.';
}
