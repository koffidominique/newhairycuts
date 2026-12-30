export interface AdminAuthStatus {
  neonAvailable: boolean;
  configured: boolean;
  authenticated: boolean;
  email?: string;
  role?: string;
  adminRouteSource?: string;
}

export async function verifyPrivateAdminRoute(path: string): Promise<boolean> {
  if (!path || path === '/') return false;
  try {
    const res = await fetch('/api/auth/verify-route', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hairycut-app',
      },
      body: JSON.stringify({ path }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { allowed?: boolean };
    return Boolean(data.allowed);
  } catch {
    return false;
  }
}

export async function fetchAdminAuthStatus(token: string | null): Promise<AdminAuthStatus> {
  try {
    const res = await fetch('/api/auth/status', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!res.ok) {
      return { neonAvailable: false, configured: false, authenticated: false };
    }
    return (await res.json()) as AdminAuthStatus;
  } catch {
    return { neonAvailable: false, configured: false, authenticated: false };
  }
}

export async function loginAdminAccount(
  email: string,
  password: string
): Promise<{ ok: true; token: string; email: string; nextAdminPath?: string } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hairycut-app',
      },
      body: JSON.stringify({ email, password }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      token?: string;
      email?: string;
      reason?: string;
      nextAdminPath?: string;
    };
    if (!res.ok || !data.ok || !data.token || !data.email) {
      const map: Record<string, string> = {
        INVALID_CREDENTIALS: 'Email ou mot de passe incorrect.',
        NOT_CONFIGURED: 'Aucun administrateur configuré.',
        RATE_LIMITED: 'Trop de tentatives. Réessayez dans quelques minutes.',
        NEON_UNAVAILABLE: 'Base Neon indisponible.',
      };
      return { ok: false, error: map[data.reason ?? ''] ?? 'Connexion impossible.' };
    }
    return { ok: true, token: data.token, email: data.email, ...(data.nextAdminPath ? { nextAdminPath: data.nextAdminPath } : {}) };
  } catch {
    return { ok: false, error: 'Erreur réseau lors de la connexion.' };
  }
}

export async function logoutAdminAccount(token: string | null): Promise<void> {
  if (!token) return;
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'hairycut-app',
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    // Ignore network error on logout
  }
}

export async function changeAdminPassword(
  token: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch('/api/auth/password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'hairycut-app',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; reason?: string };
    if (!res.ok || !data.ok) {
      const map: Record<string, string> = {
        INVALID_CURRENT_PASSWORD: 'Le mot de passe actuel est incorrect.',
        INVALID_SESSION: 'Votre session a expiré. Reconnectez-vous.',
        SAME_PASSWORD: 'Choisissez un nouveau mot de passe différent.',
        WEAK_PASSWORD: 'Le nouveau mot de passe doit contenir au moins 12 caractères.',
        RATE_LIMITED: 'Trop de tentatives. Réessayez dans quelques minutes.',
        NEON_UNAVAILABLE: 'Base de données indisponible. Réessayez plus tard.',
      };
      return { ok: false, error: map[data.reason ?? ''] ?? 'Modification du mot de passe impossible.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Erreur réseau lors du changement de mot de passe.' };
  }
}
