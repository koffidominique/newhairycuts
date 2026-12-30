/**
 * Client HTTP des demandes d'inscription salon (RoaDV2 §5.2, §5.3).
 * Les décisions Webmaster appellent les endpoints admin authentifiés
 * `/api/v1/admin/salon-applications/*` ; le propriétaire utilise
 * `/api/v1/salon-applications/me` et `.../:id/resubmit`.
 */
import type { SalonApplicationStatus } from '../domain/workflows';
import { SALON_APPLICATION_STATUSES } from '../domain/workflows';

export type { SalonApplicationStatus };
export { SALON_APPLICATION_STATUSES };

export interface SalonApplication {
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

export interface SalonApplicationEvent {
  id: string;
  applicationId: string;
  actorUserId: string | null;
  actorRole: string;
  fromStatus: string | null;
  toStatus: string;
  note: string;
  createdAt: string;
}

export interface SalonApplicationDecisionResponse {
  ok: boolean;
  application: SalonApplication;
  establishmentId: string | null;
  organizationId: string | null;
  alreadyApproved?: boolean;
  reusedEstablishment?: boolean;
}

export interface ListSalonApplicationsResponse {
  ok: boolean;
  applications: SalonApplication[];
  counts: Record<SalonApplicationStatus, number>;
  total: number;
  limit: number;
  offset: number;
}

export interface SalonApplicationDetailResponse {
  ok: boolean;
  application: SalonApplication;
  events: SalonApplicationEvent[];
}

const STATUS_LABELS: Record<SalonApplicationStatus, string> = {
  DRAFT: 'Brouillon',
  PENDING_REVIEW: 'En attente de validation',
  UNDER_REVIEW: 'En examen',
  INFORMATION_REQUESTED: 'Informations demandées',
  APPROVED: 'Approuvée',
  REJECTED: 'Refusée',
  SUSPENDED: 'Suspendue',
};

export function salonApplicationStatusLabel(status: SalonApplicationStatus): string {
  return STATUS_LABELS[status] ?? status;
}

export function describeSalonApplicationError(reason?: string): string {
  const map: Record<string, string> = {
    UNAUTHORIZED: 'Session Webmaster expirée ou absente. Reconnectez-vous pour continuer.',
    NOT_FOUND: 'Cette demande est introuvable (elle a peut-être déjà été traitée).',
    INVALID_TRANSITION:
      'Le statut actuel de la demande ne permet plus cette action. Rechargez la liste puis réessayez.',
    REASON_REQUIRED: 'Un motif est requis (au moins 3 caractères).',
    FORBIDDEN: 'Accès refusé : ce compte ne peut pas traiter cette demande.',
    INVALID_STATUS: 'Filtre de statut invalide.',
    INVALID_PAYLOAD: 'Certaines informations saisies sont invalides. Vérifiez le formulaire.',
    DATABASE_NOT_CONFIGURED: 'Service des demandes indisponible (base non configurée).',
    DATABASE_UNAVAILABLE: 'Service momentanément indisponible. Réessayez dans un instant.',
    FORBIDDEN_ORIGIN: 'Requête refusée pour des raisons de sécurité (origine non autorisée).',
  };
  return map[reason ?? ''] ?? 'Une erreur est survenue. Veuillez réessayer.';
}

interface ApiErrorBody {
  ok?: boolean;
  reason?: string;
}

async function parseBody(res: Response): Promise<ApiErrorBody> {
  return (await res.json().catch(() => ({}))) as ApiErrorBody;
}

function requireToken(token: string | null | undefined): string {
  if (!token) {
    throw new Error(describeSalonApplicationError('UNAUTHORIZED'));
  }
  return token;
}

async function adminGet<T>(path: string, token: string | null | undefined): Promise<T> {
  const res = await fetch(path, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${requireToken(token)}`,
    },
  });
  const data = await parseBody(res);
  if (!res.ok || !data.ok) {
    throw new Error(describeSalonApplicationError(data.reason));
  }
  return data as T;
}

async function adminPost<T>(
  path: string,
  token: string | null | undefined,
  body?: unknown
): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'hairycut-app',
      Authorization: `Bearer ${requireToken(token)}`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await parseBody(res);
  if (!res.ok || !data.ok) {
    throw new Error(describeSalonApplicationError(data.reason));
  }
  return data as T;
}

async function userGet<T>(path: string, token: string | null | undefined): Promise<T> {
  const res = await fetch(path, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${requireToken(token)}`,
    },
  });
  const data = await parseBody(res);
  if (!res.ok || !data.ok) {
    throw new Error(describeSalonApplicationError(data.reason));
  }
  return data as T;
}

async function userPost<T>(path: string, token: string | null | undefined, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'hairycut-app',
      Authorization: `Bearer ${requireToken(token)}`,
    },
    body: JSON.stringify(body),
  });
  const data = await parseBody(res);
  if (!res.ok || !data.ok) {
    throw new Error(describeSalonApplicationError(data.reason));
  }
  return data as T;
}

export interface ListSalonApplicationsParams {
  status?: SalonApplicationStatus;
  query?: string;
  limit?: number;
  offset?: number;
}

export async function fetchAdminSalonApplications(
  token: string | null | undefined,
  params: ListSalonApplicationsParams = {}
): Promise<ListSalonApplicationsResponse> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.query?.trim()) qs.set('q', params.query.trim());
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return adminGet<ListSalonApplicationsResponse>(`/api/v1/admin/salon-applications${suffix}`, token);
}

export async function fetchAdminSalonApplication(
  token: string | null | undefined,
  applicationId: string
): Promise<SalonApplicationDetailResponse> {
  return adminGet<SalonApplicationDetailResponse>(
    `/api/v1/admin/salon-applications/${encodeURIComponent(applicationId)}`,
    token
  );
}

export async function startSalonApplicationReview(
  token: string | null | undefined,
  applicationId: string,
  note = ''
): Promise<SalonApplicationDecisionResponse> {
  return adminPost<SalonApplicationDecisionResponse>(
    `/api/v1/admin/salon-applications/${encodeURIComponent(applicationId)}/start-review`,
    token,
    note.trim() ? { note: note.trim() } : {}
  );
}

export async function requestSalonApplicationInformation(
  token: string | null | undefined,
  applicationId: string,
  note: string
): Promise<SalonApplicationDecisionResponse> {
  return adminPost<SalonApplicationDecisionResponse>(
    `/api/v1/admin/salon-applications/${encodeURIComponent(applicationId)}/request-information`,
    token,
    { note: note.trim() }
  );
}

export async function approveSalonApplication(
  token: string | null | undefined,
  applicationId: string,
  note = ''
): Promise<SalonApplicationDecisionResponse> {
  return adminPost<SalonApplicationDecisionResponse>(
    `/api/v1/admin/salon-applications/${encodeURIComponent(applicationId)}/approve`,
    token,
    note.trim() ? { note: note.trim() } : {}
  );
}

export async function rejectSalonApplication(
  token: string | null | undefined,
  applicationId: string,
  reason: string
): Promise<SalonApplicationDecisionResponse> {
  return adminPost<SalonApplicationDecisionResponse>(
    `/api/v1/admin/salon-applications/${encodeURIComponent(applicationId)}/reject`,
    token,
    { reason: reason.trim() }
  );
}

export async function suspendSalonApplication(
  token: string | null | undefined,
  applicationId: string,
  reason = ''
): Promise<SalonApplicationDecisionResponse> {
  return adminPost<SalonApplicationDecisionResponse>(
    `/api/v1/admin/salon-applications/${encodeURIComponent(applicationId)}/suspend`,
    token,
    reason.trim() ? { reason: reason.trim() } : {}
  );
}

export async function fetchMySalonApplications(
  token: string | null | undefined
): Promise<{ ok: boolean; applications: SalonApplication[] }> {
  return userGet<{ ok: boolean; applications: SalonApplication[] }>(
    '/api/v1/salon-applications/me',
    token
  );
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

export async function resubmitSalonApplication(
  token: string | null | undefined,
  applicationId: string,
  patch: ResubmitSalonApplicationPatch
): Promise<SalonApplicationDecisionResponse> {
  return userPost<SalonApplicationDecisionResponse>(
    `/api/v1/salon-applications/${encodeURIComponent(applicationId)}/resubmit`,
    token,
    patch
  );
}
