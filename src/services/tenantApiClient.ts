/**
 * Client HTTP des API relationnelles tenant `/api/v1/*` (RoaDV2 §4.1, §6, §7.3, §8, §11.3).
 * Utilisé par les écrans salon connectés (vérification PIN serveur, onboarding
 * persistant) ; le mode démo local reste inchangé tant qu'aucun jeton
 * utilisateur n'est présent.
 */
import type {
  BookingRecord,
  BookingStatus,
  Establishment,
  MarketplaceOrder,
  OrderStatus,
  PaymentMethod,
  ProductItem,
  SalonAudience,
  ServiceItem,
  StaffMember,
  VendorSubOrder,
} from '../types/domain';
import type { GalleryItem } from '../domain/gallery';

export type GalleryItemDto = GalleryItem;

export type StaffDto = Omit<StaffMember, 'pinHash'>;

export interface PublicProductDto extends ProductItem {
  publicPriceXof: number;
  markupPercent: number;
}

export interface OnboardingProgress {
  establishmentId: string;
  currentStep: 1 | 2 | 3;
  step1Completed: boolean;
  step2Completed: boolean;
  step3Completed: boolean;
  status: 'IN_PROGRESS' | 'COMPLETED';
  completedAt: string | null;
  stepsData: {
    step1: Record<string, unknown>;
    step2: Record<string, unknown>;
    step3: Record<string, unknown>;
  };
}

export interface AvailabilitySlot {
  startTime: string;
  endTime: string;
  staffId: string;
  staffName: string;
}

export interface OnboardingStep1Data {
  name?: string;
  description?: string;
  phone?: string;
  email?: string;
  commune?: string;
  address?: string;
  audiences?: SalonAudience[];
  seatCount?: number;
  seatLabels?: string[];
  serviceCategories?: string[];
}

export interface OnboardingStep2Service {
  id?: string;
  name: string;
  category: string;
  priceXof: number;
  durationMin: number;
  description?: string;
  active?: boolean;
}

export interface OnboardingStep2Data {
  serviceCategories?: string[];
  services?: OnboardingStep2Service[];
}

export interface OnboardingStep3Product {
  id?: string;
  name: string;
  description: string;
  category: string;
  priceXof: number;
  stockQty?: number;
  lowStockThreshold?: number;
  imageUrl?: string;
  publishedToMarketplace?: boolean;
}

export interface OnboardingStep3Data {
  products?: OnboardingStep3Product[];
}

export function describeTenantApiError(code?: string): string {
  const map: Record<string, string> = {
    UNAUTHORIZED: 'Session expirée ou absente. Reconnectez-vous pour continuer.',
    FORBIDDEN: 'Accès refusé : ce compte n’a pas les droits sur cet établissement.',
    NOT_FOUND: 'Ressource introuvable ou hors de votre périmètre.',
    INVALID_PAYLOAD: 'Données invalides. Vérifiez les champs saisis.',
    PIN_INVALID: 'PIN incorrect.',
    PIN_LOCKED: 'PIN bloqué après 3 tentatives. Contactez le propriétaire.',
    PIN_NOT_SET: 'Cet opérateur n’a pas de PIN : connexion par mot de passe du compte.',
    STATE_NOT_BASELINED: 'État serveur non initialisé. Réessayez dans un instant.',
    SLOT_UNAVAILABLE: 'Ce créneau n’est plus disponible pour cette prestation. Choisissez un autre horaire.',
    INVALID_TRANSITION: 'Cette action n’est plus possible dans l’état actuel.',
    PRODUCT_UNAVAILABLE: 'Un produit du panier n’est plus disponible à la vente.',
    INSUFFICIENT_STOCK: 'Stock insuffisant pour un produit du panier.',
    QUOTA_EXCEEDED: 'Quota du plan atteint. Passez à un plan supérieur pour continuer.',
    FEATURE_NOT_INCLUDED: 'Cette fonctionnalité n’est pas incluse dans votre plan. Passez à un plan supérieur.',
    DATABASE_NOT_CONFIGURED: 'Service indisponible (base non configurée).',
    DATABASE_UNAVAILABLE: 'Service momentanément indisponible. Réessayez dans un instant.',
    FORBIDDEN_ORIGIN: 'Requête refusée pour des raisons de sécurité.',
  };
  return map[code ?? ''] ?? 'Une erreur est survenue. Veuillez réessayer.';
}

interface ApiErrorBody {
  ok?: boolean;
  code?: string;
  reason?: string;
  message?: string;
  attemptsRemaining?: number;
}

async function parseErrorBody(res: Response): Promise<ApiErrorBody> {
  return (await res.json().catch(() => ({}))) as ApiErrorBody;
}

function toError(body: ApiErrorBody): Error {
  return new Error(body.message ?? describeTenantApiError(body.code ?? body.reason));
}

async function apiGet<T>(path: string, token?: string | null): Promise<T> {
  const res = await fetch(path, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as ApiErrorBody & Record<string, unknown>;
  if (!res.ok || !data.ok) throw toError(data as ApiErrorBody);
  return data as T;
}

async function apiSend<T>(method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, token: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'hairycut-app',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as ApiErrorBody & Record<string, unknown>;
  if (!res.ok || !data.ok) throw toError(data as ApiErrorBody);
  return data as T;
}

async function apiPostPublic<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'hairycut-app',
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as ApiErrorBody & Record<string, unknown>;
  if (!res.ok || !data.ok) throw toError(data as ApiErrorBody);
  return data as T;
}

export async function fetchPublicEstablishments(): Promise<{ establishments: Establishment[] }> {
  return apiGet('/api/v1/public/establishments');
}

export async function fetchEstablishmentServices(
  establishmentId: string,
  token?: string | null
): Promise<{ establishmentId: string; services: ServiceItem[] }> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/services`, token);
}

export async function fetchPublicProducts(
  establishmentId: string
): Promise<{ establishmentId: string; products: PublicProductDto[]; markupPercent: number }> {
  return apiGet(`/api/v1/public/establishments/${encodeURIComponent(establishmentId)}/products`);
}

export async function fetchMyEstablishments(
  token: string
): Promise<{ establishments: Establishment[] }> {
  return apiGet('/api/v1/my/establishments', token);
}

export async function fetchEstablishmentStaff(
  token: string,
  establishmentId: string
): Promise<{ establishmentId: string; staff: StaffDto[] }> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/staff`, token);
}

export async function verifyStaffPin(
  token: string,
  establishmentId: string,
  staffId: string,
  pin: string
): Promise<{ ok: true; staff: StaffDto; attemptsRemaining: number }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/staff/verify-pin`, token, {
    staffId,
    pin,
  });
}

export async function fetchAvailability(
  establishmentId: string,
  date: string,
  serviceId: string,
  opts: { staffId?: string; token?: string | null } = {}
): Promise<{
  establishmentId: string;
  date: string;
  weekday: string;
  serviceId: string;
  slots: AvailabilitySlot[];
}> {
  const qs = new URLSearchParams({ date, serviceId });
  if (opts.staffId) qs.set('staffId', opts.staffId);
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/availability?${qs.toString()}`, opts.token ?? undefined);
}

export async function fetchOnboardingProgress(
  token: string,
  establishmentId: string
): Promise<{ progress: OnboardingProgress }> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/onboarding`, token);
}

export async function saveOnboardingStep(
  token: string,
  establishmentId: string,
  step: 1 | 2 | 3,
  data: OnboardingStep1Data | OnboardingStep2Data | OnboardingStep3Data,
  markComplete = true
): Promise<{ progress: OnboardingProgress; establishment: Establishment }> {
  return apiSend('PATCH', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/onboarding`, token, {
    step,
    markComplete,
    data,
  });
}

// ---------------------------------------------------------------------------
// Réservations, commandes, encaissements, règlements, livraisons
// ---------------------------------------------------------------------------

export interface CreateBookingViaApiInput {
  serviceId: string;
  staffId?: string;
  date: string;
  startTime: string;
  customerName: string;
  customerPhone: string;
  notes?: string;
  customerUserId?: string;
}

export interface SettlementDto {
  id: string;
  reference: string;
  establishmentId: string;
  status: string;
  vendorReferenceTotalXof: number;
  platformMarkupTotalXof: number;
  netPayableXof: number;
  alreadySettledXof: number;
  settledAt: string | null;
  proofReference: string | null;
  paidMethod: string | null;
  items: {
    orderId: string;
    subOrderId: string;
    subOrderReference: string;
    vendorReferenceXof: number;
    markupXof: number;
    netXof: number;
  }[];
}

export interface DeliveryDto {
  id: string;
  orderId: string;
  establishmentId: string;
  status: string;
  feeXof: number;
  recipientName: string;
  recipientPhone: string;
  deliveryAddress: string;
  deliveredAt: string | null;
}

export interface SubOrderPaymentDto {
  id: string;
  orderId: string;
  subOrderId: string;
  expectedAmountXof: number;
  collectedAmountXof: number;
  method: string;
  status: 'CONFIRMED';
}

async function apiSendOptionalToken<T>(
  method: 'POST' | 'PATCH',
  path: string,
  token: string | null | undefined,
  body: unknown
): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'hairycut-app',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as ApiErrorBody & Record<string, unknown>;
  if (!res.ok || !data.ok) throw toError(data as ApiErrorBody);
  return data as T;
}

export async function createBookingViaApi(
  establishmentId: string,
  input: CreateBookingViaApiInput,
  token?: string | null
): Promise<{ booking: BookingRecord }> {
  return apiSendOptionalToken(
    'POST',
    `/api/v1/establishments/${encodeURIComponent(establishmentId)}/bookings`,
    token,
    input
  );
}

export async function fetchEstablishmentBookings(
  token: string,
  establishmentId: string,
  date?: string
): Promise<{ establishmentId: string; bookings: BookingRecord[] }> {
  const qs = date ? `?date=${encodeURIComponent(date)}` : '';
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/bookings${qs}`, token);
}

export async function updateBookingStatusViaApi(
  token: string,
  bookingId: string,
  status: BookingStatus,
  reason?: string
): Promise<{ booking: BookingRecord }> {
  return apiSend('PATCH', `/api/v1/bookings/${encodeURIComponent(bookingId)}/status`, token, { status, reason });
}

export async function fetchMyBookings(
  token: string
): Promise<{ bookings: BookingRecord[] }> {
  return apiGet('/api/v1/my/bookings', token);
}

export interface CreateMarketplaceOrderViaApiInput {
  items: { productId: string; qty: number }[];
  fulfillmentMode: 'pickup' | 'seller_delivery';
  deliveryAddress?: string;
  paymentMethod: Exclude<PaymentMethod, 'combined'>;
  customerName?: string;
  customerPhone?: string;
  idempotencyKey?: string;
  couponCode?: string;
  loyaltyPointsToUse?: number;
}

export async function createMarketplaceOrderViaApi(
  input: CreateMarketplaceOrderViaApiInput,
  token?: string | null
): Promise<{ order: MarketplaceOrder; idempotentReplay: boolean }> {
  return apiSendOptionalToken('POST', '/api/v1/marketplace/orders', token, input);
}

export async function fetchOrderForViewer(
  orderId: string,
  token?: string | null
): Promise<{ order: MarketplaceOrder }> {
  return apiGet(`/api/v1/marketplace/orders/${encodeURIComponent(orderId)}`, token ?? undefined);
}

export async function fetchMyOrders(
  token: string
): Promise<{ orders: MarketplaceOrder[] }> {
  return apiGet('/api/v1/my/orders', token);
}

export async function fetchVendorOrders(
  token: string,
  establishmentId: string
): Promise<{ establishmentId: string; orders: MarketplaceOrder[] }> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/orders`, token);
}

export async function updateSubOrderStatusViaApi(
  token: string,
  orderId: string,
  subOrderId: string,
  status: OrderStatus
): Promise<{ order: MarketplaceOrder; subOrder: VendorSubOrder }> {
  return apiSend(
    'PATCH',
    `/api/v1/marketplace/orders/${encodeURIComponent(orderId)}/sub-orders/${encodeURIComponent(subOrderId)}/status`,
    token,
    { status }
  );
}

export async function recordSubOrderPaymentViaApi(
  token: string,
  orderId: string,
  subOrderId: string,
  input: { method: Exclude<PaymentMethod, 'combined'>; collectedXof?: number; transactionReference?: string }
): Promise<{ payment: SubOrderPaymentDto; order: MarketplaceOrder }> {
  return apiSend(
    'POST',
    `/api/v1/marketplace/orders/${encodeURIComponent(orderId)}/sub-orders/${encodeURIComponent(subOrderId)}/payment`,
    token,
    input
  );
}

export async function createSettlementViaApi(
  token: string,
  establishmentId: string
): Promise<{ settlement: SettlementDto }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/settlements`, token, {});
}

export async function fetchSettlements(
  token: string,
  establishmentId: string
): Promise<{ establishmentId: string; settlements: SettlementDto[] }> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/settlements`, token);
}

export async function fetchEstablishmentDeliveries(
  token: string,
  establishmentId: string
): Promise<{ establishmentId: string; deliveries: DeliveryDto[] }> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/deliveries`, token);
}

// ---------------------------------------------------------------------------
// Équipe (création opérateur, PIN scrypt, déblocage) et caisse/finances
// ---------------------------------------------------------------------------

export interface CreateStaffViaApiInput {
  fullName: string;
  role: import('../types/domain').EstablishmentRole;
  specialty?: string;
  phone?: string;
  pin?: string;
  serviceCommissionRate?: number;
  productCommissionRate?: number;
}

export async function createStaffViaApi(
  token: string,
  establishmentId: string,
  input: CreateStaffViaApiInput
): Promise<{ staff: StaffDto }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/staff`, token, input);
}

export async function setStaffPinViaApi(
  token: string,
  establishmentId: string,
  staffId: string,
  pin: string
): Promise<{ staff: StaffDto }> {
  return apiSend(
    'POST',
    `/api/v1/establishments/${encodeURIComponent(establishmentId)}/staff/${encodeURIComponent(staffId)}/set-pin`,
    token,
    { pin }
  );
}

export async function unlockStaffPinViaApi(
  token: string,
  establishmentId: string,
  staffId: string
): Promise<{ staff: StaffDto }> {
  return apiSend(
    'POST',
    `/api/v1/establishments/${encodeURIComponent(establishmentId)}/staff/${encodeURIComponent(staffId)}/unlock-pin`,
    token,
    {}
  );
}

export interface CreateSaleViaApiInput {
  customerId?: string;
  customerName?: string;
  stylistId?: string;
  seatId?: string;
  items: { kind: 'service' | 'product'; refId: string; qty: number }[];
  discountXof?: number;
  payments: { method: Exclude<PaymentMethod, 'combined'>; amountXof: number; reference?: string }[];
  idempotencyKey?: string;
}

export async function createSaleViaApi(
  token: string,
  establishmentId: string,
  input: CreateSaleViaApiInput
): Promise<{ ticket: import('../types/domain').TicketRecord; idempotentReplay: boolean }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/tickets`, token, input);
}

export async function refundTicketViaApi(
  token: string,
  establishmentId: string,
  ticketId: string,
  reason?: string
): Promise<{ ticket: import('../types/domain').TicketRecord }> {
  return apiSend(
    'POST',
    `/api/v1/establishments/${encodeURIComponent(establishmentId)}/tickets/${encodeURIComponent(ticketId)}/refund`,
    token,
    { reason }
  );
}

export async function fetchEstablishmentTickets(
  token: string,
  establishmentId: string,
  date?: string
): Promise<{ establishmentId: string; tickets: import('../types/domain').TicketRecord[] }> {
  const qs = date ? `?date=${encodeURIComponent(date)}` : '';
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/tickets${qs}`, token);
}

export interface CashSessionDto {
  openedAt: string;
  openingFloatXof: number;
  operatorName: string;
}

export async function openCashSessionViaApi(
  token: string,
  establishmentId: string,
  openingFloatXof: number
): Promise<{ establishmentId: string; openSession: CashSessionDto }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/cash-session/open`, token, {
    openingFloatXof,
  });
}

export async function closeCashSessionViaApi(
  token: string,
  establishmentId: string,
  actualBalanceXof: number,
  notes?: string
): Promise<{ closing: import('../types/domain').CashClosingRecord }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/cash-session/close`, token, {
    actualBalanceXof,
    notes,
  });
}

export async function createExpenseViaApi(
  token: string,
  establishmentId: string,
  input: {
    category: string;
    label: string;
    amountXof: number;
    paymentMethod: Exclude<PaymentMethod, 'combined'>;
    date?: string;
  }
): Promise<{ expense: import('../types/domain').ExpenseRecord }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/expenses`, token, input);
}

export async function fetchEstablishmentExpenses(
  token: string,
  establishmentId: string
): Promise<{ establishmentId: string; expenses: import('../types/domain').ExpenseRecord[] }> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/expenses`, token);
}

export interface StylistCommissionTotalDto {
  stylistId: string;
  stylistName: string;
  totalXof: number;
  count: number;
}

export async function fetchCommissions(
  token: string,
  establishmentId: string
): Promise<{
  establishmentId: string;
  commissions: import('../types/domain').CommissionTransaction[];
  totalsByStylist: StylistCommissionTotalDto[];
}> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/commissions`, token);
}

export async function fetchCashClosings(
  token: string,
  establishmentId: string
): Promise<{ establishmentId: string; closings: import('../types/domain').CashClosingRecord[] }> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/cash-closings`, token);
}

// ---------------------------------------------------------------------------
// Abonnements SaaS (RoaDV2 §14), règlements admin (§13.4), CMS/blog (§18-19)
// et notifications salon — mêmes conventions que les méthodes ci-dessus :
// token requis quand la route l’exige, erreurs serveur traduites en Error
// avec message français via le parseur commun.
// ---------------------------------------------------------------------------

export interface PlanQuotaDimensionDto {
  used: number;
  /** null = illimité. */
  limit: number | null;
}

export interface OrganizationEntitlementsDto {
  planId: import('../types/domain').SubscriptionPlanId;
  planName: string | null;
  planVersion: number | null;
  effectiveStatus: import('../types/domain').SubscriptionStatus;
  isBlocked: boolean;
  features: import('../types/domain').FeatureKey[];
  unlimited: boolean;
  quotas: {
    establishments: PlanQuotaDimensionDto;
    staff: PlanQuotaDimensionDto;
    managers: PlanQuotaDimensionDto;
  };
  pendingPlanId: import('../types/domain').SubscriptionPlanId | null;
  pendingEffectiveAt: string | null;
}

export interface OrganizationSubscriptionDto {
  organizationId: string;
  organizationName: string;
  planId: import('../types/domain').SubscriptionPlanId;
  storedStatus: import('../types/domain').SubscriptionStatus;
  effectiveStatus: import('../types/domain').SubscriptionStatus;
  renewsAt: string;
  gracePeriodDays: number;
  graceEndsAt: string;
  daysRemaining: number;
  isBlocked: boolean;
  pendingPlanId?: import('../types/domain').SubscriptionPlanId | null;
  pendingEffectiveAt?: string | null;
  entitlements?: OrganizationEntitlementsDto;
}

export async function fetchOrganizationSubscription(
  token: string,
  organizationId: string
): Promise<{ subscription: OrganizationSubscriptionDto }> {
  return apiGet(`/api/v1/organizations/${encodeURIComponent(organizationId)}/subscription`, token);
}

export async function fetchOrganizationEntitlements(
  token: string,
  organizationId: string
): Promise<{ entitlements: OrganizationEntitlementsDto }> {
  return apiGet(`/api/v1/organizations/${encodeURIComponent(organizationId)}/entitlements`, token);
}

export type ManagerInvitationEmailStatus = 'pending' | 'sent' | 'failed' | 'not_configured';

export interface ManagerInvitationEmailOutcome {
  status: ManagerInvitationEmailStatus;
  provider: string;
  providerMessageId: string | null;
  error: string | null;
}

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
  /** `sent` uniquement si le prestataire e-mail a accepté le message. */
  emailStatus?: ManagerInvitationEmailStatus;
  emailProvider?: string;
  emailSentAt?: string | null;
  emailAttempts?: number;
}

export interface ManagerInvitationPreviewDto {
  organizationName: string;
  establishmentName: string;
  email: string;
  status: ManagerInvitationDto['status'];
  expiresAt: string;
}

export interface ManagerSummaryDto {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  userStatus: string;
  memberships: {
    membershipId: string;
    establishmentId: string;
    establishmentName: string;
    customPermissions: string[];
    active: boolean;
  }[];
}

export async function createManagerInvitation(
  token: string,
  organizationId: string,
  input: { establishmentId: string; email: string; customPermissions?: string[] }
): Promise<{ invitation: ManagerInvitationDto; token: string; email: ManagerInvitationEmailOutcome }> {
  return apiSend('POST', `/api/v1/organizations/${encodeURIComponent(organizationId)}/manager-invitations`, token, input);
}

export async function listManagerInvitations(
  token: string,
  organizationId: string
): Promise<{ invitations: ManagerInvitationDto[] }> {
  return apiGet(`/api/v1/organizations/${encodeURIComponent(organizationId)}/manager-invitations`, token);
}

export async function resendManagerInvitation(
  token: string,
  organizationId: string,
  invitationId: string
): Promise<{ invitation: ManagerInvitationDto; token: string; email: ManagerInvitationEmailOutcome }> {
  return apiSend(
    'POST',
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/manager-invitations/${encodeURIComponent(invitationId)}/resend`,
    token,
    {}
  );
}

export async function revokeManagerInvitation(
  token: string,
  organizationId: string,
  invitationId: string
): Promise<{ invitation: ManagerInvitationDto }> {
  return apiSend(
    'POST',
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/manager-invitations/${encodeURIComponent(invitationId)}/revoke`,
    token,
    {}
  );
}

export async function previewManagerInvitation(
  invitationToken: string
): Promise<{ preview: ManagerInvitationPreviewDto }> {
  return apiPostPublic('/api/v1/manager-invitations/preview', { token: invitationToken });
}

export async function acceptManagerInvitation(
  invitationToken: string,
  input: { fullName: string; password: string }
): Promise<{ userId: string; email: string }> {
  return apiPostPublic('/api/v1/manager-invitations/accept', { token: invitationToken, ...input });
}

export async function acceptManagerInvitationAuthenticated(
  token: string,
  invitationToken: string
): Promise<{ userId: string; email: string }> {
  return apiSend('POST', '/api/v1/manager-invitations/accept-authenticated', token, { token: invitationToken });
}

export async function fetchOrganizationManagers(
  token: string,
  organizationId: string
): Promise<{ managers: ManagerSummaryDto[] }> {
  return apiGet(`/api/v1/organizations/${encodeURIComponent(organizationId)}/managers`, token);
}

export async function setManagerMembershipActive(
  token: string,
  organizationId: string,
  userId: string,
  input: { establishmentId: string | null; active: boolean }
): Promise<{ ok: true }> {
  return apiSend(
    'POST',
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/managers/${encodeURIComponent(userId)}/active`,
    token,
    input
  );
}

export async function setManagerCustomPermissions(
  token: string,
  organizationId: string,
  userId: string,
  input: { establishmentId: string; customPermissions: string[] }
): Promise<{ ok: true }> {
  return apiSend(
    'POST',
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/managers/${encodeURIComponent(userId)}/permissions`,
    token,
    input
  );
}

export async function revokeManagerSessions(
  token: string,
  organizationId: string,
  userId: string
): Promise<{ ok: true }> {
  return apiSend(
    'POST',
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/managers/${encodeURIComponent(userId)}/revoke-sessions`,
    token,
    {}
  );
}

export async function createSubscriptionPaymentRequestViaApi(
  token: string,
  organizationId: string,
  input: {
    requestedPlanId: import('../types/domain').SubscriptionPlanId;
    provider: import('../types/domain').ManualSubscriptionPaymentRequest['provider'];
    paymentReference: string;
    amountXof?: number;
  }
): Promise<{ request: import('../types/domain').ManualSubscriptionPaymentRequest }> {
  return apiSend('POST', `/api/v1/organizations/${encodeURIComponent(organizationId)}/subscription/payment-requests`, token, input);
}

export async function fetchAdminSubscriptionPaymentRequests(
  adminToken: string
): Promise<{ requests: import('../types/domain').ManualSubscriptionPaymentRequest[] }> {
  return apiGet('/api/admin/subscription-payment-requests', adminToken);
}

export async function reviewSubscriptionPaymentViaApi(
  adminToken: string,
  requestId: string,
  decision: 'approved' | 'rejected',
  rejectionReason?: string
): Promise<{ request: import('../types/domain').ManualSubscriptionPaymentRequest }> {
  return apiSend('POST', `/api/admin/subscription-payment-requests/${encodeURIComponent(requestId)}/review`, adminToken, {
    decision,
    rejectionReason,
  });
}

export async function fetchAdminSettlements(
  adminToken: string,
  filters: { establishmentId?: string; status?: string } = {}
): Promise<{ settlements: SettlementDto[] }> {
  const params = new URLSearchParams();
  if (filters.establishmentId) params.set('establishmentId', filters.establishmentId);
  if (filters.status) params.set('status', filters.status);
  const query = params.toString();
  return apiGet(`/api/admin/settlements${query ? `?${query}` : ''}`, adminToken);
}

export async function paySettlementViaApi(
  adminToken: string,
  settlementId: string,
  input: { method: import('../types/domain').PaymentMethod; reference: string; amountXof?: number }
): Promise<{ settlement: SettlementDto }> {
  return apiSend('POST', `/api/admin/settlements/${encodeURIComponent(settlementId)}/pay`, adminToken, input);
}

export async function fetchPublicCmsContent(): Promise<{ cms: import('../types/domain').SiteCmsContent }> {
  return apiGet('/api/v1/public/cms');
}

export async function fetchAdminCmsContent(
  adminToken: string
): Promise<{ cms: import('../types/domain').SiteCmsContent | null }> {
  return apiGet('/api/admin/cms', adminToken);
}

export async function saveCmsContentViaApi(
  adminToken: string,
  content: import('../types/domain').SiteCmsContent
): Promise<{ cms: import('../types/domain').SiteCmsContent }> {
  const res = await fetch('/api/admin/cms', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'hairycut-app',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify(content),
  });
  const data = (await res.json().catch(() => ({}))) as ApiErrorBody & Record<string, unknown>;
  if (!res.ok || !data.ok) throw toError(data as ApiErrorBody);
  return data as { cms: import('../types/domain').SiteCmsContent };
}

export interface BlogPostDto {
  id: string;
  slug: string;
  title: string;
  summary: string;
  body: string;
  coverImageUrl: string;
  category: string;
  authorName: string;
  status: 'DRAFT' | 'PUBLISHED';
  publishedAt: string | null;
}

export async function fetchPublicBlogPosts(limit = 20): Promise<{ posts: BlogPostDto[] }> {
  return apiGet(`/api/v1/public/blog?limit=${Math.max(1, Math.min(100, Math.round(limit)))}`);
}

export async function fetchAdminBlogPosts(
  adminToken: string,
  limit = 100
): Promise<{ posts: BlogPostDto[] }> {
  return apiGet(`/api/admin/blog-posts?limit=${Math.max(1, Math.min(100, Math.round(limit)))}`, adminToken);
}

export interface CreateBlogPostInput {
  title: string;
  summary?: string;
  body?: string;
  tag?: string;
  coverImageUrl?: string;
  authorName?: string;
  publish?: boolean;
}

export async function createBlogPostViaApi(
  adminToken: string,
  input: CreateBlogPostInput
): Promise<{ post: BlogPostDto }> {
  return apiSend('POST', '/api/admin/blog-posts', adminToken, input);
}

export type UpdateBlogPostInput = Partial<CreateBlogPostInput>;

export async function updateBlogPostViaApi(
  adminToken: string,
  postId: string,
  patch: UpdateBlogPostInput
): Promise<{ post: BlogPostDto }> {
  return apiSend('PATCH', `/api/admin/blog-posts/${encodeURIComponent(postId)}`, adminToken, patch);
}

export async function deleteBlogPostViaApi(
  adminToken: string,
  postId: string
): Promise<{ postId: string }> {
  const res = await fetch(`/api/admin/blog-posts/${encodeURIComponent(postId)}`, {
    method: 'DELETE',
    headers: {
      Accept: 'application/json',
      'X-Requested-With': 'hairycut-app',
      Authorization: `Bearer ${adminToken}`,
    },
  });
  const data = (await res.json().catch(() => ({}))) as ApiErrorBody & Record<string, unknown>;
  if (!res.ok || !data.ok) throw toError(data as ApiErrorBody);
  return data as { postId: string };
}

export async function createNotificationViaApi(
  adminToken: string,
  input: {
    title: string;
    message: string;
    channel?: 'in_app' | 'email' | 'sms' | 'whatsapp';
    target?: 'salon' | 'superadmin' | 'customer';
    establishmentId?: string;
    userId?: string;
    phone?: string;
    senderUserId?: string;
    senderName?: string;
  }
): Promise<{ notification: import('../types/domain').AppNotification }> {
  return apiSend('POST', '/api/admin/notifications', adminToken, input);
}

export async function fetchEstablishmentNotifications(
  token: string,
  establishmentId: string
): Promise<{ establishmentId: string; notifications: import('../types/domain').AppNotification[] }> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/notifications`, token);
}

export async function markNotificationReadViaApi(
  token: string,
  establishmentId: string,
  notificationId: string
): Promise<{ notification: import('../types/domain').AppNotification }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/notifications/${encodeURIComponent(notificationId)}/read`, token, {});
}

export async function markAllNotificationsReadViaApi(
  token: string,
  establishmentId: string
): Promise<{ establishmentId: string; updatedCount: number }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/notifications/mark-all-read`, token, {});
}

// ---------------------------------------------------------------------------
// Factures d'abonnement + relances + messagerie SMS (RoaDV2 §14, §19)
// ---------------------------------------------------------------------------

export interface SubscriptionInvoiceDto {
  id: string;
  organizationId: string;
  planId: string;
  amountXof: number;
  currency: string;
  periodStart: string;
  periodEnd: string;
  dueAt: string | null;
  paymentMethod: string;
  paymentReference: string;
  status: string;
  remindersSent: number;
  lastReminderAt: string | null;
  paidAt: string | null;
  createdAt: string | null;
}

export async function fetchOrganizationInvoices(
  token: string,
  organizationId: string
): Promise<{ organizationId: string; invoices: SubscriptionInvoiceDto[] }> {
  return apiGet(`/api/v1/organizations/${encodeURIComponent(organizationId)}/subscription/invoices`, token);
}

export async function fetchAdminSubscriptionInvoices(
  adminToken: string,
  filters: { organizationId?: string; status?: string; limit?: number } = {}
): Promise<{ invoices: SubscriptionInvoiceDto[] }> {
  const params = new URLSearchParams();
  if (filters.organizationId) params.set('organizationId', filters.organizationId);
  if (filters.status) params.set('status', filters.status);
  params.set('limit', String(filters.limit ?? 50));
  return apiGet(`/api/admin/subscription-invoices?${params.toString()}`, adminToken);
}

export interface DunningSummaryDto {
  organizationsChecked: number;
  invoicesCreated: number;
  remindersSent: number;
  suspended: number;
}

export async function runSubscriptionDunning(
  adminToken: string
): Promise<{ summary: DunningSummaryDto }> {
  return apiSend('POST', '/api/admin/subscriptions/dunning/run', adminToken, {});
}

export async function sendMessageToWebmaster(
  token: string,
  input: { subject?: string; message: string; establishmentId?: string }
): Promise<{ notification: import('../types/domain').AppNotification }> {
  return apiSend('POST', '/api/v1/my/messages', token, input);
}

export async function fetchMyNotifications(
  token: string
): Promise<{ notifications: import('../types/domain').AppNotification[] }> {
  return apiGet('/api/v1/my/notifications', token);
}

export async function markMyNotificationReadViaApi(
  token: string,
  notificationId: string
): Promise<{ notification: import('../types/domain').AppNotification }> {
  return apiSend('POST', `/api/v1/my/notifications/${encodeURIComponent(notificationId)}/read`, token, {});
}

export interface NotificationLogDto {
  id: string;
  channel: string;
  recipient: string;
  subject: string;
  body: string;
  status: string;
  attempts: number;
  providerResponse: string;
  userId: string | null;
  establishmentId: string | null;
  createdAt: string | null;
  sentAt: string | null;
}

export async function fetchNotificationLogs(
  adminToken: string,
  filters: { channel?: string; status?: string; limit?: number } = {}
): Promise<{ logs: NotificationLogDto[] }> {
  const params = new URLSearchParams();
  if (filters.channel) params.set('channel', filters.channel);
  if (filters.status) params.set('status', filters.status);
  params.set('limit', String(filters.limit ?? 50));
  return apiGet(`/api/admin/notifications/log?${params.toString()}`, adminToken);
}

export async function retryFailedSmsViaApi(
  adminToken: string,
  limit = 20
): Promise<{ retried: number; sent: number; failed: number }> {
  return apiSend('POST', '/api/admin/notifications/retry-failed', adminToken, { limit });
}

// ---------------------------------------------------------------------------
// Chat interne (RoaDV2 §19) — mêmes conventions : token requis, erreurs
// traduites en Error via le parseur commun. Le token peut être celui d'un
// utilisateur connecté ou du Superadmin (participant Webmaster).
// ---------------------------------------------------------------------------

export interface ChatParticipantDto {
  userId: string;
  name: string;
  role: string;
}

export interface ChatConversationDto {
  id: string;
  kind: string;
  subject: string;
  establishmentId: string | null;
  organizationId: string | null;
  status: string;
  participants: ChatParticipantDto[];
  lastMessage: { body: string; senderName: string; createdAt: string } | null;
  unreadCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ChatMessageDto {
  id: string;
  conversationId: string;
  senderUserId: string;
  senderName: string;
  senderRole: string;
  body: string;
  createdAt: string;
  mine: boolean;
}

export async function createChatConversationViaApi(
  token: string,
  input: {
    kind?: 'support' | 'direct';
    establishmentId?: string;
    subject?: string;
    participantUserIds?: string[];
    initialMessage?: string;
  }
): Promise<{ conversation: ChatConversationDto }> {
  return apiSend('POST', '/api/v1/chat/conversations', token, input);
}

export async function fetchChatConversations(
  token: string,
  filters: { establishmentId?: string; status?: string } = {}
): Promise<{ conversations: ChatConversationDto[] }> {
  const params = new URLSearchParams();
  if (filters.establishmentId) params.set('establishmentId', filters.establishmentId);
  if (filters.status) params.set('status', filters.status);
  const query = params.toString();
  return apiGet(`/api/v1/chat/conversations${query ? `?${query}` : ''}`, token);
}

export async function fetchChatConversationViaApi(
  token: string,
  conversationId: string,
  options: { afterTs?: string | null; afterId?: string | null; waitSeconds?: number } = {}
): Promise<{ conversation: ChatConversationDto; messages: ChatMessageDto[]; unreadCount: number }> {
  const params = new URLSearchParams();
  if (options.afterTs) params.set('afterTs', options.afterTs);
  if (options.afterId) params.set('afterId', options.afterId);
  if (options.waitSeconds) params.set('wait', String(options.waitSeconds));
  const query = params.toString();
  return apiGet(`/api/v1/chat/conversations/${encodeURIComponent(conversationId)}${query ? `?${query}` : ''}`, token);
}

export async function postChatMessageViaApi(
  token: string,
  conversationId: string,
  body: string
): Promise<{ message: ChatMessageDto }> {
  return apiSend('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/messages`, token, { body });
}

export async function markChatConversationReadViaApi(
  token: string,
  conversationId: string
): Promise<{ conversationId: string; lastReadAt: string }> {
  return apiSend('POST', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/read`, token, {});
}

export async function setChatConversationStatusViaApi(
  token: string,
  conversationId: string,
  status: 'OPEN' | 'CLOSED'
): Promise<{ conversationId: string; status: string }> {
  return apiSend('PATCH', `/api/v1/chat/conversations/${encodeURIComponent(conversationId)}/status`, token, { status });
}

export async function fetchChatUnreadCount(token: string): Promise<{ total: number }> {
  return apiGet('/api/v1/chat/unread-count', token);
}

// ---------------------------------------------------------------------------
// File d'attente (RoaDV2 §19) — numérotation des clients en attente et
// suivi de leur parcours. Côté personnel : token utilisateur membre ;
// côté public : tableau des numéros appelés et prise de ticket en ligne.
// ---------------------------------------------------------------------------

export interface QueueTicketDto {
  id: string;
  label: string;
  prefix: string;
  seq: number;
  source: string;
  kind: 'walkin' | 'booking';
  status: 'EXPECTED' | 'WAITING' | 'CALLED' | 'IN_SERVICE' | 'DONE' | 'NO_SHOW' | 'CANCELLED' | 'EXPIRED';
  customerName: string;
  customerPhone: string;
  customerUserId: string | null;
  serviceId: string | null;
  serviceName: string;
  stylistId: string | null;
  stylistName: string;
  reservedStylistId: string | null;
  priority: boolean;
  bookingId: string | null;
  bookingStartAt: string | null;
  checkedInAt: string | null;
  effectiveAt: string | null;
  seatLabel: string;
  notes: string;
  callCount: number;
  position: number | null;
  waitMinutes: number;
  serviceMinutes: number | null;
  estimatedWaitMinutes: number | null;
  queueDay: string;
  createdAt: string | null;
  calledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface QueueStatsDto {
  establishmentId: string;
  day: string;
  expected: number;
  waiting: number;
  called: number;
  inService: number;
  done: number;
  noShow: number;
  cancelled: number;
  expired: number;
  issued: number;
  averageWaitMinutes: number | null;
  averageServiceMinutes: number | null;
}

export interface PublicQueueBoardDto {
  establishmentId: string;
  day: string;
  nowServing: { label: string; status: string; stylistName: string; seatLabel: string }[];
  waitingCount: number;
  inServiceCount: number;
  averageWaitMinutes: number | null;
  estimatedWaitMinutes: number;
}

export interface PublicQueueTicketDto {
  id: string;
  label: string;
  status: QueueTicketDto['status'];
  position: number | null;
  estimatedWaitMinutes: number | null;
  waitingAhead: number;
}

export async function createQueueTicketViaApi(
  token: string,
  establishmentId: string,
  input: {
    source?: 'walkin' | 'booking';
    customerName?: string;
    customerPhone?: string;
    serviceId?: string;
    serviceName?: string;
    stylistId?: string;
    stylistName?: string;
    priority?: boolean;
    bookingId?: string;
    notes?: string;
  }
): Promise<{ ticket: QueueTicketDto }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/queue-tickets`, token, input);
}

export async function fetchQueueTickets(
  token: string,
  establishmentId: string,
  filters: { day?: string; status?: string } = {}
): Promise<{ establishmentId: string; day: string; tickets: QueueTicketDto[] }> {
  const params = new URLSearchParams();
  if (filters.day) params.set('day', filters.day);
  if (filters.status) params.set('status', filters.status);
  const query = params.toString();
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/queue-tickets${query ? `?${query}` : ''}`, token);
}

export async function callNextQueueTicketViaApi(
  token: string,
  establishmentId: string,
  options: { stylistId?: string; stylistName?: string; seatLabel?: string } = {}
): Promise<{ ticket: QueueTicketDto }> {
  return apiSend('POST', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/queue-tickets/call-next`, token, options);
}

export async function transitionQueueTicketViaApi(
  token: string,
  establishmentId: string,
  ticketId: string,
  action: 'call' | 'start' | 'done' | 'noshow' | 'cancel' | 'release',
  options: { stylistId?: string; stylistName?: string; seatLabel?: string } = {}
): Promise<{ ticket: QueueTicketDto }> {
  return apiSend(
    'POST',
    `/api/v1/establishments/${encodeURIComponent(establishmentId)}/queue-tickets/${encodeURIComponent(ticketId)}/transition`,
    token,
    { action, ...options }
  );
}

export async function checkInQueueTicketViaApi(
  token: string,
  establishmentId: string,
  ticketId: string
): Promise<{ ticket: QueueTicketDto }> {
  return apiSend(
    'POST',
    `/api/v1/establishments/${encodeURIComponent(establishmentId)}/queue-tickets/${encodeURIComponent(ticketId)}/check-in`,
    token,
    {}
  );
}

export interface QueueSettingsDto {
  establishmentId: string;
  graceMinutes: number;
  earlyWindowMinutes: number;
}

export async function fetchQueueSettings(token: string, establishmentId: string): Promise<QueueSettingsDto> {
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/queue-settings`, token);
}

export async function updateQueueSettingsViaApi(
  token: string,
  establishmentId: string,
  input: { graceMinutes?: number; earlyWindowMinutes?: number }
): Promise<QueueSettingsDto> {
  return apiSend('PATCH', `/api/v1/establishments/${encodeURIComponent(establishmentId)}/queue-settings`, token, input);
}

export async function fetchQueueStats(
  token: string,
  establishmentId: string,
  day?: string
): Promise<QueueStatsDto> {
  const query = day ? `?day=${encodeURIComponent(day)}` : '';
  return apiGet(`/api/v1/establishments/${encodeURIComponent(establishmentId)}/queue-stats${query}`, token);
}

export async function createPublicQueueTicketViaApi(
  establishmentId: string,
  input: {
    customerName: string;
    customerPhone: string;
    serviceId?: string;
    serviceName?: string;
    stylistId?: string;
    stylistName?: string;
  },
  token?: string | null
): Promise<{ ticket: QueueTicketDto }> {
  return apiSendOptionalToken(
    'POST',
    `/api/v1/public/establishments/${encodeURIComponent(establishmentId)}/queue-tickets`,
    token,
    input
  );
}

// --- Galerie vitrine du salon -------------------------------------------------

export interface GalleryMutationInput {
  title?: string;
  category?: string;
  description?: string;
  imageUrl?: string;
  stylistId?: string | null;
  stylistName?: string;
  featured?: boolean;
  active?: boolean;
  sortOrder?: number;
}

export async function fetchGalleryItems(
  token: string,
  organizationId: string,
  establishmentId: string
): Promise<{ items: GalleryItemDto[]; limit: number | null; activeCount: number }> {
  return apiGet(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/establishments/${encodeURIComponent(establishmentId)}/gallery`,
    token
  );
}

export async function createGalleryItem(
  token: string,
  organizationId: string,
  establishmentId: string,
  input: Required<Pick<GalleryMutationInput, 'title' | 'category' | 'imageUrl'>> & GalleryMutationInput
): Promise<{ item: GalleryItemDto }> {
  return apiSend(
    'POST',
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/establishments/${encodeURIComponent(establishmentId)}/gallery`,
    token,
    input
  );
}

export async function updateGalleryItem(
  token: string,
  organizationId: string,
  establishmentId: string,
  itemId: string,
  input: GalleryMutationInput
): Promise<{ item: GalleryItemDto }> {
  return apiSend(
    'PUT',
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/establishments/${encodeURIComponent(establishmentId)}/gallery/${encodeURIComponent(itemId)}`,
    token,
    input
  );
}

export async function deleteGalleryItem(
  token: string,
  organizationId: string,
  establishmentId: string,
  itemId: string
): Promise<{ id: string }> {
  return apiSend(
    'DELETE',
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/establishments/${encodeURIComponent(establishmentId)}/gallery/${encodeURIComponent(itemId)}`,
    token,
    {}
  );
}

export async function fetchPublicGallery(establishmentId: string): Promise<{ items: GalleryItemDto[] }> {
  return apiGet(`/api/v1/public/establishments/${encodeURIComponent(establishmentId)}/gallery`, '');
}

export async function fetchPublicQueueBoard(establishmentId: string): Promise<PublicQueueBoardDto> {
  return apiGet(`/api/v1/public/establishments/${encodeURIComponent(establishmentId)}/queue-board`, '');
}

export async function fetchPublicQueueTicket(ticketId: string): Promise<PublicQueueTicketDto> {
  return apiGet(`/api/v1/public/queue-tickets/${encodeURIComponent(ticketId)}`, '');
}

export async function cancelPublicQueueTicketViaApi(ticketId: string, phone: string): Promise<{ id: string; status: string }> {
  return apiSendOptionalToken('POST', `/api/v1/public/queue-tickets/${encodeURIComponent(ticketId)}/cancel`, null, { phone });
}
