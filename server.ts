import 'dotenv/config';
import express from 'express';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { z } from 'zod';
import type { HairyCutDatabase } from './src/types/domain.ts';
import {
  checkNeonHealth,
  getNeonSummary,
  isNeonConfigured,
  loadNeonState,
  saveNeonState,
} from './server/neonDb.ts';
import {
  checkAuthRateLimit,
  changeAdminPassword,
  getAdminAuthStatus,
  loginAdmin,
  resetAuthRateLimit,
  revokeBearerSession,
  verifyBearerSession,
  verifyPrivateAdminRoute,
  verifyPrivateAdminRouteWithDb,
  ensurePrivateAdminRoute,
  getAdminRouteSource,
} from './server/auth.ts';
import { getRuntimeDatabase, initRuntimeDatabase, isExternalDatabaseConfigured } from './server/runtime.ts';
import {
  loginUser,
  registerSalonOwnerApplication,
  registerUser,
  revokeUserSession,
  toAccessContext,
  verifyUserSession,
  type SessionMembership,
  type SessionUser,
} from './server/userAuth.ts';
import { computeLegacyScope, filterStateForUser, mergeScopedState } from './server/stateScope.ts';
import type { AccessContext } from './src/domain/permissions.ts';
import {
  approveSalonApplication,
  getSalonApplication,
  listMySalonApplications,
  listSalonApplications,
  rejectSalonApplication,
  requestSalonApplicationInformation,
  resubmitSalonApplication,
  startSalonApplicationReview,
  suspendSalonApplication,
  type SalonApplicationDecisionResult,
} from './server/salonApplications.ts';
import { SALON_APPLICATION_STATUSES, type SalonApplicationStatus } from './src/domain/workflows.ts';
import {
  changeBookingStatus,
  closeCashSessionOnServer,
  createBooking,
  createExpenseOnServer,
  createMarketplaceOrderOnServer,
  createSaleTicketOnServer,
  createSettlement,
  createStaffMemberOnServer,
  getEstablishmentAvailability,
  getEstablishmentResource,
  getOnboardingProgress,
  getOrderForViewer,
  listCashClosings,
  listEstablishmentBookings,
  listEstablishmentCommissions,
  listEstablishmentDeliveries,
  listEstablishmentExpenses,
  listEstablishmentProducts,
  listEstablishmentServices,
  listEstablishmentStaff,
  listEstablishmentTickets,
  listMyBookings,
  listMyEstablishments,
  listMyOrders,
  listPublicEstablishments,
  listSettlements,
  listVendorOrders,
  openCashSessionOnServer,
  recordSubOrderPayment,
  refundTicketOnServer,
  saveOnboardingStep,
  setStaffPinOnServer,
  unlockStaffPinOnServer,
  updateSubOrderStatus,
  verifyStaffPin,
  type BookingActorInput,
  type TenantActor,
} from './server/tenantResources.ts';

import {
  clampMarketplacePublication,
  findScopedStateQuotaViolation,
} from './server/entitlements.ts';
import {
  acceptManagerInvitationAsUserOnServer,
  acceptManagerInvitationOnServer,
  createManagerInvitationOnServer,
  resendManagerInvitationOnServer,
  listManagerInvitationsOnServer,
  listOrganizationManagersOnServer,
  previewManagerInvitationOnServer,
  revokeManagerInvitationOnServer,
  revokeManagerSessionsOnServer,
  setManagerCustomPermissionsOnServer,
  setManagerMembershipActiveOnServer,
} from './server/managerInvitations.ts';
import {
  createGalleryItemOnServer,
  deleteGalleryItemOnServer,
  listGalleryItemsOnServer,
  listPublicGalleryOnServer,
  updateGalleryItemOnServer,
} from './server/gallery.ts';
import {
  createSubscriptionPaymentRequestOnServer,
  getOrganizationEntitlementsOnServer,
  getOrganizationSubscription,
  listAllSettlementsForAdmin,
  listSubscriptionPaymentRequestsForAdmin,
  paySettlementOnServer,
  reviewSubscriptionPaymentOnServer,
  setOrganizationSuspendedOnServer,
} from './server/tenantResources.ts';
import {
  createBlogPost,
  createNotificationOnServer,
  createUserMessageOnServer,
  deleteBlogPost,
  getPublicCmsContent,
  handleInboundSms,
  handleSmsDelivery,
  listEstablishmentNotifications,
  listMyNotifications,
  listNotificationLogsForAdmin,
  listPublicBlogPosts,
  markAllNotificationsReadOnServer,
  markMyNotificationReadOnServer,
  markNotificationReadOnServer,
  retryFailedSmsNotifications,
  saveCmsContent,
  updateBlogPost,
} from './server/cmsBlog.ts';
import {
  listOrganizationInvoices,
  listSubscriptionInvoicesForAdmin,
  runSubscriptionDunningOnServer,
} from './server/subscriptionInvoices.ts';
import { parseInboundSms, parseSmsDelivery } from './server/sms.ts';
import {
  callNextQueueTicket,
  cancelPublicQueueTicket,
  checkInQueueTicket,
  createPublicQueueTicket,
  createQueueTicket,
  getPublicQueueBoard,
  getPublicQueueTicket,
  getQueueSettings,
  getQueueStats,
  listQueueTickets,
  transitionQueueTicket,
  updateQueueSettings,
} from './server/queue.ts';
import {
  createChatConversation,
  fetchChatConversation,
  listAllChatConversationsForAdmin,
  listMyChatConversations,
  markChatConversationRead,
  postChatMessage,
  setChatConversationStatus,
  unreadChatTotal,
  WEBMASTER_CHAT_ID,
  type ChatActorIdentity,
} from './server/chat.ts';

const authCredentialsSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(8).max(200),
});

const verifyRouteSchema = z.object({
  path: z.string().min(1).max(200),
});

const changeAdminPasswordSchema = z.object({
  currentPassword: z.string().min(8).max(200),
  newPassword: z.string().min(12).max(200),
});

const registerUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().email().max(200),
  phone: z.string().trim().min(6).max(40),
  password: z.string().min(8).max(200),
});

const registerSalonOwnerSchema = z.object({
  organizationName: z.string().trim().min(2).max(160),
  salonName: z.string().trim().min(2).max(160),
  ownerFullName: z.string().trim().min(2).max(120),
  email: z.string().email().max(200),
  phone: z.string().trim().min(6).max(40),
  city: z.string().trim().max(80).optional(),
  commune: z.string().trim().max(80).optional(),
  quartier: z.string().trim().max(120).optional(),
  address: z.string().trim().max(300).optional(),
  description: z.string().trim().max(1000).optional(),
  mainCategory: z.string().trim().max(80).optional(),
  password: z.string().min(8).max(200),
  termsAccepted: z.literal(true),
  privacyAccepted: z.literal(true),
});

type RequestAuth =
  | { kind: 'admin'; email: string; role: string }
  | { kind: 'user'; user: SessionUser; memberships: SessionMembership[]; accessContext: AccessContext };

async function resolveRequestAuth(req: express.Request): Promise<RequestAuth | null> {
  const db = getRuntimeDatabase();
  if (!db) return null;
  const authHeader = req.get('authorization');
  const admin = await verifyBearerSession(authHeader).catch(() => null);
  if (admin) return { kind: 'admin', email: admin.email, role: admin.role };
  const session = await verifyUserSession(db, authHeader).catch(() => null);
  if (session) {
    return {
      kind: 'user',
      user: session.user,
      memberships: session.memberships,
      accessContext: toAccessContext(session.user, session.memberships),
    };
  }
  return null;
}

const salonApplicationNoteSchema = z
  .object({ note: z.string().trim().max(1000).optional() })
  .optional();

const salonApplicationReasonSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
});

const salonApplicationSuspendSchema = z
  .object({ reason: z.string().trim().max(1000).optional() })
  .optional();

const resubmitSalonApplicationSchema = z.object({
  organizationName: z.string().trim().min(2).max(160).optional(),
  salonName: z.string().trim().min(2).max(160).optional(),
  ownerFullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().min(6).max(40).optional(),
  city: z.string().trim().min(1).max(80).optional(),
  commune: z.string().trim().min(1).max(80).optional(),
  quartier: z.string().trim().max(120).optional(),
  address: z.string().trim().max(300).optional(),
  description: z.string().trim().max(1000).optional(),
  mainCategory: z.string().trim().max(80).optional(),
});


const verifyStaffPinSchema = z.object({
  staffId: z.string().trim().min(1).max(120),
  pin: z.string().min(4).max(16),
});

const onboardingStep1DataSchema = z.object({
  name: z.string().trim().max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  phone: z.string().trim().max(40).optional(),
  email: z.string().trim().email().max(200).optional().or(z.literal('')),
  commune: z.string().trim().max(80).optional(),
  address: z.string().trim().max(300).optional(),
  audiences: z.array(z.enum(['homme', 'dame', 'enfant'])).optional(),
  seatCount: z.number().int().min(1).max(30).optional(),
  seatLabels: z.array(z.string().trim().max(60)).max(30).optional(),
  serviceCategories: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
});

const onboardingStep2DataSchema = z.object({
  serviceCategories: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
  services: z
    .array(
      z.object({
        id: z.string().trim().max(120).optional(),
        name: z.string().trim().min(1).max(120),
        category: z.string().trim().min(1).max(60),
        priceXof: z.number().int().min(0).max(10_000_000),
        durationMin: z.number().int().min(5).max(480),
        description: z.string().trim().max(300).optional(),
        active: z.boolean().optional(),
      })
    )
    .max(20)
    .optional(),
});

const onboardingStep3DataSchema = z.object({
  products: z
    .array(
      z.object({
        id: z.string().trim().max(120).optional(),
        name: z.string().trim().min(1).max(160),
        description: z.string().trim().min(1).max(1000),
        category: z.string().trim().min(1).max(80),
        priceXof: z.number().int().min(0).max(10_000_000),
        stockQty: z.number().int().min(0).max(100_000).optional(),
        lowStockThreshold: z.number().int().min(0).max(1_000).optional(),
        imageUrl: z.string().trim().max(3_000_000).optional(),
        publishedToMarketplace: z.boolean().optional(),
      })
    )
    .max(20)
    .optional(),
});

const saveOnboardingStepSchema = z.discriminatedUnion('step', [
  z.object({ step: z.literal(1), markComplete: z.boolean().optional(), data: onboardingStep1DataSchema }),
  z.object({ step: z.literal(2), markComplete: z.boolean().optional(), data: onboardingStep2DataSchema }),
  z.object({ step: z.literal(3), markComplete: z.boolean().optional(), data: onboardingStep3DataSchema }),
]);

const bookingStatusSchema = z.enum(['pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show']);
const orderStatusSchema = z.enum(['pending', 'confirmed', 'preparing', 'ready', 'shipped', 'delivered', 'cancelled', 'refunded']);
const paymentMethodSchema = z.enum(['cash', 'wave', 'orange_money', 'mtn_momo', 'card']);

const createBookingSchema = z.object({
  serviceId: z.string().trim().min(1).max(120),
  staffId: z.string().trim().min(1).max(120).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  customerName: z.string().trim().min(2).max(120),
  customerPhone: z.string().trim().min(6).max(40),
  notes: z.string().trim().max(1000).optional(),
  customerUserId: z.string().trim().max(120).optional(),
});

const bookingStatusUpdateSchema = z.object({
  status: bookingStatusSchema,
  reason: z.string().trim().max(1000).optional(),
});

const createMarketplaceOrderSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().trim().min(1).max(120),
        qty: z.number().int().min(1).max(99),
      })
    )
    .min(1)
    .max(50),
  fulfillmentMode: z.enum(['pickup', 'seller_delivery']),
  deliveryAddress: z.string().trim().max(500).optional(),
  paymentMethod: paymentMethodSchema,
  customerName: z.string().trim().min(2).max(120).optional(),
  customerPhone: z.string().trim().max(40).optional(),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
});

const subOrderStatusUpdateSchema = z.object({
  status: orderStatusSchema,
});

const recordSubOrderPaymentSchema = z.object({
  method: paymentMethodSchema,
  collectedXof: z.number().int().min(0).max(100_000_000).optional(),
  transactionReference: z.string().trim().max(200).optional(),
});

const staffRoleSchema = z.enum([
  'owner', 'manager', 'supervisor', 'stylist', 'cashier', 'inventory_manager',
]);

const createStaffMemberSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  role: staffRoleSchema,
  specialty: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  pin: z.string().trim().min(4).max(16).optional(),
  serviceCommissionRate: z.number().int().min(0).max(100).optional(),
  productCommissionRate: z.number().int().min(0).max(100).optional(),
});

const setStaffPinSchema = z.object({
  pin: z.string().trim().min(4).max(16),
});

const createSaleSchema = z.object({
  customerId: z.string().trim().max(120).optional(),
  customerName: z.string().trim().max(120).optional(),
  stylistId: z.string().trim().max(120).optional(),
  seatId: z.string().trim().max(120).optional(),
  items: z
    .array(
      z.object({
        kind: z.enum(['service', 'product']),
        refId: z.string().trim().min(1).max(120),
        qty: z.number().int().min(1).max(99),
      })
    )
    .min(1)
    .max(100),
  discountXof: z.number().int().min(0).max(100_000_000).optional(),
  payments: z
    .array(
      z.object({
        method: paymentMethodSchema,
        amountXof: z.number().int().min(0).max(100_000_000),
        reference: z.string().trim().max(200).optional(),
      })
    )
    .min(1)
    .max(10),
  idempotencyKey: z.string().trim().min(1).max(200).optional(),
});

const refundTicketSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

const openCashSessionSchema = z.object({
  openingFloatXof: z.number().int().min(0).max(1_000_000_000),
});

const closeCashSessionSchema = z.object({
  actualBalanceXof: z.number().int().min(0).max(1_000_000_000),
  notes: z.string().trim().max(1000).optional(),
});

const createExpenseSchema = z.object({
  category: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(200),
  amountXof: z.number().int().min(1).max(100_000_000),
  paymentMethod: paymentMethodSchema,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

const subscriptionPaymentRequestSchema = z.object({
  requestedPlanId: z.enum(['trial', 'essentiel', 'pro', 'reseau']),
  provider: z.enum(['wave', 'orange_money', 'mtn_momo', 'virement']),
  paymentReference: z.string().trim().min(3).max(200),
  amountXof: z.number().int().min(0).max(100_000_000).optional(),
});

const managerInvitationCreateSchema = z.object({
  establishmentId: z.string().trim().min(1).max(120),
  email: z.string().trim().min(3).max(254),
  customPermissions: z.array(z.string().trim().min(1).max(80)).max(60).optional(),
});

const managerInvitationTokenSchema = z.object({
  token: z.string().trim().min(10).max(400),
});

const managerInvitationAcceptSchema = z.object({
  token: z.string().trim().min(10).max(400),
  fullName: z.string().trim().min(2).max(160),
  password: z.string().min(1).max(200),
});

const galleryItemCreateSchema = z.object({
  title: z.string().trim().min(2).max(80),
  category: z.string().trim().min(1).max(40),
  description: z.string().trim().max(300).optional().default(''),
  imageUrl: z.string().trim().min(1).max(500),
  stylistId: z.string().trim().max(64).nullable().optional(),
  stylistName: z.string().trim().max(80).optional().default(''),
  featured: z.boolean().optional().default(false),
  active: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(0).max(999).optional().default(0),
});

const galleryItemUpdateSchema = galleryItemCreateSchema.partial();

const managerMembershipActiveSchema = z.object({
  establishmentId: z.string().trim().min(1).max(120).nullable().optional(),
  active: z.boolean(),
});

const managerPermissionsSchema = z.object({
  establishmentId: z.string().trim().min(1).max(120),
  customPermissions: z.array(z.string().trim().min(1).max(80)).max(60),
});

const subscriptionPaymentReviewSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  rejectionReason: z.string().trim().max(1000).optional(),
});

const organizationSuspensionSchema = z.object({
  reason: z.string().trim().max(1000).optional(),
});

const paySettlementSchema = z.object({
  method: z.enum(['cash', 'wave', 'orange_money', 'mtn_momo', 'card']),
  reference: z.string().trim().min(3).max(200),
  amountXof: z.number().int().min(1).max(100_000_000).optional(),
});

const cmsContentSchema = z.record(z.string(), z.unknown());

const blogPostCreateSchema = z.object({
  title: z.string().trim().min(3).max(200),
  summary: z.string().trim().max(1000).optional(),
  body: z.string().max(100_000).optional(),
  tag: z.string().trim().max(80).optional(),
  coverImageUrl: z.string().trim().max(2000).optional(),
  authorName: z.string().trim().max(120).optional(),
  publish: z.boolean().optional(),
});

const blogPostUpdateSchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    summary: z.string().trim().max(1000).optional(),
    body: z.string().max(100_000).optional(),
    tag: z.string().trim().max(80).optional(),
    coverImageUrl: z.string().trim().max(2000).optional(),
    authorName: z.string().trim().max(120).optional(),
    publish: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'Aucun champ à mettre à jour.' });

const createNotificationSchema = z.object({
  title: z.string().trim().min(2).max(200),
  message: z.string().trim().min(2).max(5000),
  channel: z.enum(['in_app', 'email', 'sms', 'whatsapp']).optional(),
  target: z.enum(['salon', 'superadmin', 'customer']).optional(),
  establishmentId: z.string().trim().max(120).optional(),
  userId: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  senderUserId: z.string().trim().max(120).optional(),
  senderName: z.string().trim().max(200).optional(),
});

const userMessageSchema = z.object({
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().min(3).max(5000),
  establishmentId: z.string().trim().max(120).optional(),
});

const smsRetrySchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
});

const createChatConversationSchema = z.object({
  kind: z.enum(['support', 'direct']).optional(),
  establishmentId: z.string().trim().max(120).optional(),
  subject: z.string().trim().max(200).optional(),
  participantUserIds: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  initialMessage: z.string().trim().max(5000).optional(),
});

const postChatMessageSchema = z.object({
  body: z.string().trim().min(1).max(5000),
});

const chatStatusSchema = z.object({
  status: z.enum(['OPEN', 'CLOSED']),
});

const createQueueTicketSchema = z.object({
  source: z.enum(['walkin', 'booking']).optional(),
  customerName: z.string().trim().min(2).max(120).optional(),
  customerPhone: z.string().trim().max(40).optional(),
  serviceId: z.string().trim().max(120).optional(),
  serviceName: z.string().trim().max(120).optional(),
  stylistId: z.string().trim().max(120).optional(),
  stylistName: z.string().trim().max(120).optional(),
  priority: z.boolean().optional(),
  bookingId: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(500).optional(),
});

const createPublicQueueTicketSchema = z.object({
  customerName: z.string().trim().min(2).max(120),
  customerPhone: z.string().trim().min(6).max(40),
  serviceId: z.string().trim().max(120).optional(),
  serviceName: z.string().trim().max(120).optional(),
  stylistId: z.string().trim().max(120).optional(),
  stylistName: z.string().trim().max(120).optional(),
});

const callNextQueueSchema = z.object({
  stylistId: z.string().trim().max(120).optional(),
  stylistName: z.string().trim().max(120).optional(),
  seatLabel: z.string().trim().max(40).optional(),
});

const queueTransitionSchema = z.object({
  action: z.enum(['call', 'start', 'done', 'noshow', 'cancel', 'release']),
  stylistId: z.string().trim().max(120).optional(),
  stylistName: z.string().trim().max(120).optional(),
  seatLabel: z.string().trim().max(40).optional(),
});

const queueSettingsSchema = z.object({
  graceMinutes: z.number().int().min(0).max(120).optional(),
  earlyWindowMinutes: z.number().int().min(0).max(120).optional(),
});

const cancelPublicQueueSchema = z.object({
  phone: z.string().trim().min(6).max(40),
});

function toBookingActor(
  auth: RequestAuth | null
): BookingActorInput | null {
  if (!auth || auth.kind !== 'user') return null;
  return { userId: auth.user.id, fullName: auth.user.fullName, email: auth.user.email };
}

function toTenantActor(auth: RequestAuth): TenantActor {
  if (auth.kind !== 'user') throw new Error('USER_AUTH_REQUIRED');
  return { id: auth.user.id, fullName: auth.user.fullName, email: auth.user.email };
}

function sendTenantResult(
  res: express.Response,
  result: { ok: boolean; code?: string; message?: string; attemptsRemaining?: number },
  successStatus = 200
): void {
  if (!result.ok) {
    const statusCode =
      result.code === 'FORBIDDEN' ||
      result.code === 'QUOTA_EXCEEDED' ||
      result.code === 'FEATURE_NOT_INCLUDED' ||
      result.code === 'PIN_LOCKED'
        ? 403
        : result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'INVALID_PAYLOAD' || result.code === 'PIN_NOT_SET'
            ? 400
            : result.code === 'STATE_NOT_BASELINED' ||
                result.code === 'SLOT_UNAVAILABLE' ||
                result.code === 'INVALID_TRANSITION' ||
                result.code === 'PRODUCT_UNAVAILABLE' ||
                result.code === 'INSUFFICIENT_STOCK'
              ? 409
              : 401;
    res.status(statusCode).json({
      ok: false,
      reason: result.code,
      code: result.code,
      message: result.message,
      attemptsRemaining: result.attemptsRemaining,
    });
    return;
  }
  res.status(successStatus).json(result);
}

async function getSuperAdminSession(
  req: express.Request
): Promise<{ email: string; role: string } | null> {
  const session = await verifyBearerSession(req.get('authorization')).catch(() => null);
  if (!session || session.role !== 'super_admin') return null;
  return session;
}

function sendSalonApplicationResult(
  res: express.Response,
  result: SalonApplicationDecisionResult
): void {
  if (!result.ok) {
    const statusCode =
      result.code === 'NOT_FOUND'
        ? 404
        : result.code === 'REASON_REQUIRED'
          ? 400
          : result.code === 'FORBIDDEN'
            ? 403
            : 409;
    res.status(statusCode).json({ ok: false, reason: result.code, fromStatus: result.fromStatus, toStatus: result.toStatus });
    return;
  }
  res.status(200).json({
    ok: true,
    application: result.application,
    establishmentId: result.establishmentId,
    organizationId: result.organizationId,
    alreadyApproved: Boolean(result.alreadyApproved),
    reusedEstablishment: Boolean(result.reusedEstablishment),
  });
}

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const statePayloadSchema = z.object({
  users: z.array(z.record(z.string(), z.unknown())),
  organizations: z.array(z.record(z.string(), z.unknown())),
  establishments: z.array(z.record(z.string(), z.unknown())),
  staff: z.array(z.record(z.string(), z.unknown())),
  services: z.array(z.record(z.string(), z.unknown())),
  products: z.array(z.record(z.string(), z.unknown())),
  inventoryMovements: z.array(z.record(z.string(), z.unknown())),
  customers: z.array(z.record(z.string(), z.unknown())),
  seats: z.array(z.record(z.string(), z.unknown())),
  tickets: z.array(z.record(z.string(), z.unknown())),
  bookings: z.array(z.record(z.string(), z.unknown())),
  expenses: z.array(z.record(z.string(), z.unknown())),
  commissions: z.array(z.record(z.string(), z.unknown())),
  cashClosings: z.array(z.record(z.string(), z.unknown())),
  orders: z.array(z.record(z.string(), z.unknown())),
  plans: z.array(z.record(z.string(), z.unknown())),
  paymentRequests: z.array(z.record(z.string(), z.unknown())),
  supportTickets: z.array(z.record(z.string(), z.unknown())),
  auditLogs: z.array(z.record(z.string(), z.unknown())),
  notifications: z.array(z.record(z.string(), z.unknown())),
  platformSettings: z.record(z.string(), z.unknown()),
  idempotencyKeys: z.array(z.string()),
  cashSessionOpenByEst: z.record(z.string(), z.unknown()),
  cms: z.record(z.string(), z.unknown()).optional(),
  customerPreferences: z.record(z.string(), z.unknown()).optional(),
  // Tâches récurrentes & power-ups (optionnels : anciens clients sans ces collections).
  recurringTasks: z.array(z.record(z.string(), z.unknown())).optional(),
  taskCompletions: z.array(z.record(z.string(), z.unknown())).optional(),
  powerUpLedger: z.array(z.record(z.string(), z.unknown())).optional(),
  establishmentBoosts: z.array(z.record(z.string(), z.unknown())).optional(),
});

function isSameOriginOrCustomHeader(req: express.Request): boolean {
  const customHeader = req.get('x-requested-with');
  if (customHeader === 'hairycut-app') return true;
  const origin = req.get('origin');
  const host = req.get('x-forwarded-host') || req.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function createApp(): Promise<express.Express> {
  try {
    await initRuntimeDatabase();
    const runtimeDb = getRuntimeDatabase();
    if (runtimeDb) {
      try {
        const routeInit = await ensurePrivateAdminRoute(runtimeDb);
        if (routeInit.source === 'generated' && routeInit.path) {
          console.log(`[admin-route] chemin d'accès privé généré automatiquement : ${routeInit.path}`);
          console.log('[admin-route] notez ce chemin dans votre gestionnaire de mots de passe — il ne sera plus affiché. Un nouveau chemin sera généré automatiquement à chaque connexion Webmaster.');
        } else {
          console.log(`[admin-route] chemin d'accès privé actif (source : ${routeInit.source === 'env' ? 'variable SUPER_ADMIN_PATH' : 'base de données'}).`);
        }
      } catch (routeErr) {
        console.error('[admin-route] initialisation du chemin privé impossible:', routeErr instanceof Error ? routeErr.message : routeErr);
      }
    }
  } catch (err) {
    console.error('[db] initialisation impossible:', err instanceof Error ? err.message : err);
    if (isExternalDatabaseConfigured()) {
      // Base externe configurée mais injoignable : arrêt immédiat plutôt qu'un
      // mode dégradé silencieux qui masquerait une erreur de configuration
      // (mauvaise chaîne, sslmode, rôle…) et ferait diverger les données.
      console.error('[db] NEON_DATABASE_URL/DATABASE_URL est définie mais la connexion a échoué — vérifiez la chaîne de connexion Neon (hôte, mot de passe, sslmode=require, endpoint poolé) puis redémarrez.');
      throw err;
    }
    console.error('[db] démarrage en mode dégradé (base locale PGlite uniquement) :', err instanceof Error ? err.message : err);
  }
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', async (_req, res) => {
    try {
      const health = await checkNeonHealth();
      res.status(200).json({ ok: true, ...health });
    } catch {
      res.status(200).json({
        ok: true,
        neonConfigured: isNeonConfigured(),
        connected: false,
        tableCount: 0,
        hasState: false,
      });
    }
  });

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    next();
  });

  app.post('/api/auth/verify-route', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ allowed: false });
      return;
    }
    const clientKey = `route:${req.ip || 'unknown'}`;
    if (!checkAuthRateLimit(clientKey)) {
      res.status(429).json({ allowed: false });
      return;
    }
    const parsed = verifyRouteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(200).json({ allowed: false });
      return;
    }
    const allowed = await verifyPrivateAdminRouteWithDb(getRuntimeDatabase(), parsed.data.path);
    if (allowed) {
      resetAuthRateLimit(clientKey);
    }
    res.status(200).json({ allowed });
  });

  app.get('/api/auth/status', async (req, res) => {
    try {
      const authStatus = await getAdminAuthStatus();
      const session = await verifyBearerSession(req.get('authorization'));
      res.status(200).json({
        ...authStatus,
        authenticated: Boolean(session),
        email: session?.email,
        role: session?.role,
        ...(session ? { adminRouteSource: await getAdminRouteSource(getRuntimeDatabase()) } : {}),
      });
    } catch {
      res.status(200).json({
        neonAvailable: false,
        configured: false,
        authenticated: false,
      });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' });
      return;
    }
    const clientKey = `login:${req.ip || 'unknown'}`;
    if (!checkAuthRateLimit(clientKey)) {
      res.status(429).json({ ok: false, reason: 'RATE_LIMITED' });
      return;
    }
    const parsed = authCredentialsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_CREDENTIALS' });
      return;
    }
    try {
      const result = await loginAdmin(parsed.data.email, parsed.data.password);
      if (!result.ok) {
        const statusCode =
          result.code === 'NEON_UNAVAILABLE' ? 503 : result.code === 'NOT_CONFIGURED' ? 400 : 401;
        res.status(statusCode).json({ ok: false, reason: result.code });
        return;
      }
      resetAuthRateLimit(clientKey);
      res.status(200).json({ ok: true, token: result.token, email: result.email, role: 'super_admin', ...(result.nextAdminPath ? { nextAdminPath: result.nextAdminPath } : {}) });
    } catch {
      res.status(503).json({ ok: false, reason: 'NEON_UNAVAILABLE' });
    }
  });

  app.post('/api/auth/password', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' });
      return;
    }
    const clientKey = `password-change:${req.ip || 'unknown'}`;
    if (!checkAuthRateLimit(clientKey)) {
      res.status(429).json({ ok: false, reason: 'RATE_LIMITED' });
      return;
    }
    const parsed = changeAdminPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'WEAK_PASSWORD' });
      return;
    }
    const session = await verifyBearerSession(req.get('authorization')).catch(() => null);
    if (!session || session.role !== 'super_admin') {
      res.status(401).json({ ok: false, reason: 'INVALID_SESSION' });
      return;
    }
    try {
      const result = await changeAdminPassword(
        req.get('authorization'),
        parsed.data.currentPassword,
        parsed.data.newPassword
      );
      if (!result.ok) {
        const statusCode = result.code === 'NEON_UNAVAILABLE' ? 503
          : result.code === 'SAME_PASSWORD' ? 400 : 401;
        res.status(statusCode).json({ ok: false, reason: result.code });
        return;
      }
      resetAuthRateLimit(clientKey);
      res.status(200).json({ ok: true });
    } catch {
      res.status(503).json({ ok: false, reason: 'NEON_UNAVAILABLE' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' });
      return;
    }
    try {
      await revokeBearerSession(req.get('authorization'));
    } catch {
      // Ignore revocation error on unavailable DB
    }
    res.status(200).json({ ok: true });
  });

  app.post('/api/v1/auth/register', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const clientKey = `user-register:${req.ip || 'unknown'}`;
    if (!checkAuthRateLimit(clientKey)) { res.status(429).json({ ok: false, reason: 'RATE_LIMITED' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const parsed = registerUserSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD' }); return; }
    const result = await registerUser(db, parsed.data).catch(() => null);
    if (!result) { res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' }); return; }
    if ('code' in result) { res.status(409).json({ ok: false, reason: result.code }); return; }
    resetAuthRateLimit(clientKey);
    res.status(201).json({ ok: true, token: result.token, user: result.user, memberships: result.memberships });
  });

  app.post('/api/v1/auth/register-salon-owner', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const clientKey = `salon-register:${req.ip || 'unknown'}`;
    if (!checkAuthRateLimit(clientKey)) { res.status(429).json({ ok: false, reason: 'RATE_LIMITED' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const parsed = registerSalonOwnerSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD' }); return; }
    const result = await registerSalonOwnerApplication(db, parsed.data).catch(() => null);
    if (!result) { res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' }); return; }
    if (!result.ok) { res.status(409).json({ ok: false, reason: result.code }); return; }
    resetAuthRateLimit(clientKey);
    res.status(201).json({
      ok: true,
      token: result.token,
      user: result.user,
      applicationId: result.applicationId,
      status: result.status,
      memberships: [],
    });
  });

  app.post('/api/v1/auth/login', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const clientKey = `user-login:${req.ip || 'unknown'}`;
    if (!checkAuthRateLimit(clientKey)) { res.status(429).json({ ok: false, reason: 'RATE_LIMITED' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const parsed = authCredentialsSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ ok: false, reason: 'INVALID_CREDENTIALS' }); return; }
    const result = await loginUser(db, parsed.data.email, parsed.data.password).catch(() => null);
    if (!result) { res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' }); return; }
    if ('code' in result) {
      res.status(result.code === 'ACCOUNT_SUSPENDED' ? 403 : 401).json({ ok: false, reason: result.code });
      return;
    }
    resetAuthRateLimit(clientKey);
    res.status(200).json({ ok: true, token: result.token, user: result.user, memberships: result.memberships });
  });

  app.get('/api/v1/auth/me', async (req, res) => {
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    res.status(200).json({ ok: true, user: auth.user, memberships: auth.memberships });
  });

  app.post('/api/v1/auth/logout', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (db) await revokeUserSession(db, req.get('authorization')).catch(() => undefined);
    await revokeBearerSession(req.get('authorization')).catch(() => undefined);
    res.status(200).json({ ok: true });
  });


  app.get('/api/v1/admin/salon-applications', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const admin = await getSuperAdminSession(req);
    if (!admin) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const rawStatus = typeof req.query.status === 'string' ? req.query.status : undefined;
    if (rawStatus && !(SALON_APPLICATION_STATUSES as readonly string[]).includes(rawStatus)) {
      res.status(400).json({ ok: false, reason: 'INVALID_STATUS' });
      return;
    }
    const parsedLimit = Number(req.query.limit);
    const parsedOffset = Number(req.query.offset);
    try {
      const result = await listSalonApplications(db, {
        status: rawStatus as SalonApplicationStatus | undefined,
        query: typeof req.query.q === 'string' ? req.query.q : undefined,
        limit: Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 50,
        offset: Number.isFinite(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0,
      });
      res.status(200).json({ ok: true, ...result });
    } catch (err) {
      console.error('[api/v1/admin/salon-applications GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/admin/salon-applications/:id', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const admin = await getSuperAdminSession(req);
    if (!admin) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const detail = await getSalonApplication(db, req.params.id);
      if (!detail) { res.status(404).json({ ok: false, reason: 'NOT_FOUND' }); return; }
      res.status(200).json({ ok: true, ...detail });
    } catch (err) {
      console.error('[api/v1/admin/salon-applications/:id GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/admin/salon-applications/:id/start-review', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const admin = await getSuperAdminSession(req);
    if (!admin) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = salonApplicationNoteSchema.safeParse(req.body ?? {});
    if (!parsed.success) { res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD' }); return; }
    const result = await startSalonApplicationReview(db, req.params.id, admin, parsed.data?.note ?? '').catch(() => null);
    if (!result) { res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' }); return; }
    sendSalonApplicationResult(res, result);
  });

  app.post('/api/v1/admin/salon-applications/:id/request-information', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const admin = await getSuperAdminSession(req);
    if (!admin) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = z.object({ note: z.string().trim().min(3).max(1000) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ ok: false, reason: 'REASON_REQUIRED' }); return; }
    const result = await requestSalonApplicationInformation(db, req.params.id, admin, parsed.data.note).catch(() => null);
    if (!result) { res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' }); return; }
    sendSalonApplicationResult(res, result);
  });

  app.post('/api/v1/admin/salon-applications/:id/approve', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const admin = await getSuperAdminSession(req);
    if (!admin) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = salonApplicationNoteSchema.safeParse(req.body ?? {});
    if (!parsed.success) { res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD' }); return; }
    const result = await approveSalonApplication(db, req.params.id, admin, parsed.data?.note ?? '').catch((err) => {
      console.error('[api/v1/admin/salon-applications/:id/approve] error:', err instanceof Error ? err.message : 'unknown');
      return null;
    });
    if (!result) { res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' }); return; }
    sendSalonApplicationResult(res, result);
  });

  app.post('/api/v1/admin/salon-applications/:id/reject', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const admin = await getSuperAdminSession(req);
    if (!admin) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = salonApplicationReasonSchema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ ok: false, reason: 'REASON_REQUIRED' }); return; }
    const result = await rejectSalonApplication(db, req.params.id, admin, parsed.data.reason).catch(() => null);
    if (!result) { res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' }); return; }
    sendSalonApplicationResult(res, result);
  });

  app.post('/api/v1/admin/salon-applications/:id/suspend', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const admin = await getSuperAdminSession(req);
    if (!admin) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = salonApplicationSuspendSchema.safeParse(req.body ?? {});
    if (!parsed.success) { res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD' }); return; }
    const result = await suspendSalonApplication(db, req.params.id, admin, parsed.data?.reason ?? '').catch(() => null);
    if (!result) { res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' }); return; }
    sendSalonApplicationResult(res, result);
  });

  app.get('/api/v1/salon-applications/me', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const applications = await listMySalonApplications(db, auth.user.id);
      res.status(200).json({ ok: true, applications });
    } catch (err) {
      console.error('[api/v1/salon-applications/me GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/salon-applications/:id/resubmit', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = resubmitSalonApplicationSchema.safeParse(req.body ?? {});
    if (!parsed.success) { res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD' }); return; }
    const result = await resubmitSalonApplication(db, req.params.id, auth.user.id, parsed.data).catch(() => null);
    if (!result) { res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' }); return; }
    sendSalonApplicationResult(res, result);
  });


  // ---------------------------------------------------------------------------
  // API relationnelles tenant /api/v1/* (RoaDV2 §4.1, §6, §7.3, §8, §11.3, §22, §25)
  // ---------------------------------------------------------------------------

  app.get('/api/v1/public/establishments', async (_req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    try {
      const result = await listPublicEstablishments(db);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/establishments GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/public/establishments/:id', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    try {
      const result = await getEstablishmentResource(db, req.params.id, null);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/establishments/:id GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/public/establishments/:id/services', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    try {
      const result = await listEstablishmentServices(db, req.params.id, null);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/establishments/:id/services GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/public/establishments/:id/products', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    try {
      const result = await listEstablishmentProducts(db, req.params.id, null);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/establishments/:id/products GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/my/establishments', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listMyEstablishments(db, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/my/establishments GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    const userId = auth && auth.kind === 'user' ? auth.user.id : null;
    try {
      const result = await getEstablishmentResource(db, req.params.id, userId);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/services', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    const userId = auth && auth.kind === 'user' ? auth.user.id : null;
    try {
      const result = await listEstablishmentServices(db, req.params.id, userId);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/services GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/staff', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listEstablishmentStaff(db, req.params.id, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/staff GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/staff/verify-pin', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = verifyStaffPinSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'PIN ou opérateur invalide.' });
      return;
    }
    const actor: TenantActor = { id: auth.user.id, fullName: auth.user.fullName, email: auth.user.email };
    try {
      const result = await verifyStaffPin(db, req.params.id, actor, parsed.data.staffId, parsed.data.pin);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/staff/verify-pin POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/availability', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    const userId = auth && auth.kind === 'user' ? auth.user.id : null;
    try {
      const result = await getEstablishmentAvailability(
        db,
        req.params.id,
        userId,
        String(req.query.date ?? ''),
        String(req.query.serviceId ?? ''),
        req.query.staffId ? String(req.query.staffId) : undefined
      );
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/availability GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/onboarding', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const actor: TenantActor = { id: auth.user.id, fullName: auth.user.fullName, email: auth.user.email };
    try {
      const result = await getOnboardingProgress(db, req.params.id, actor);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/onboarding GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.patch('/api/v1/establishments/:id/onboarding', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = saveOnboardingStepSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Données d’étape d’onboarding invalides.' });
      return;
    }
    const actor: TenantActor = { id: auth.user.id, fullName: auth.user.fullName, email: auth.user.email };
    try {
      const result = await saveOnboardingStep(
        db,
        req.params.id,
        actor,
        parsed.data.step,
        parsed.data.data,
        parsed.data.markComplete ?? true
      );
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/onboarding PATCH] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // ---------------------------------------------------------------------------
  // Réservations, commandes marketplace, encaissements et règlements
  // (RoaDV2 §8, §11, §13.4–13.6) — prix et transitions côté serveur.
  // ---------------------------------------------------------------------------

  app.post('/api/v1/establishments/:id/bookings', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const parsed = createBookingSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Données de réservation invalides.' });
      return;
    }
    const auth = await resolveRequestAuth(req);
    try {
      const result = await createBooking(db, req.params.id, toBookingActor(auth), parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/establishments/:id/bookings POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/bookings', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listEstablishmentBookings(db, req.params.id, auth.user.id, req.query.date ? String(req.query.date) : undefined);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/bookings GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.patch('/api/v1/bookings/:bookingId/status', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = bookingStatusUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Statut de réservation invalide.' });
      return;
    }
    try {
      const result = await changeBookingStatus(db, req.params.bookingId, toTenantActor(auth), parsed.data.status, parsed.data.reason);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/bookings/:bookingId/status PATCH] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/my/bookings', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listMyBookings(db, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/my/bookings GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/marketplace/orders', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const parsed = createMarketplaceOrderSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Données de commande invalides.' });
      return;
    }
    const auth = await resolveRequestAuth(req);
    try {
      const result = await createMarketplaceOrderOnServer(db, toBookingActor(auth), parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/marketplace/orders POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/marketplace/orders/:orderId', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    const userId = auth && auth.kind === 'user' ? auth.user.id : null;
    try {
      const result = await getOrderForViewer(db, req.params.orderId, userId);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/marketplace/orders/:orderId GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/my/orders', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listMyOrders(db, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/my/orders GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/orders', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listVendorOrders(db, req.params.id, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/orders GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.patch('/api/v1/marketplace/orders/:orderId/sub-orders/:subOrderId/status', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = subOrderStatusUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Statut de sous-commande invalide.' });
      return;
    }
    try {
      const result = await updateSubOrderStatus(db, req.params.orderId, req.params.subOrderId, toTenantActor(auth), parsed.data.status);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/marketplace/orders/:orderId/sub-orders/:subOrderId/status PATCH] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/marketplace/orders/:orderId/sub-orders/:subOrderId/payment', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = recordSubOrderPaymentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Données d’encaissement invalides.' });
      return;
    }
    try {
      const result = await recordSubOrderPayment(db, req.params.orderId, req.params.subOrderId, toTenantActor(auth), parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/marketplace/orders/:orderId/sub-orders/:subOrderId/payment POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/settlements', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await createSettlement(db, req.params.id, toTenantActor(auth));
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/establishments/:id/settlements POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/settlements', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listSettlements(db, req.params.id, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/settlements GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/deliveries', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listEstablishmentDeliveries(db, req.params.id, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/deliveries GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // ---------------------------------------------------------------------------
  // Équipe (PIN scrypt, déblocage), caisse POS et finances (RoaDV2 §7, §10, §13)
  // ---------------------------------------------------------------------------

  app.post('/api/v1/establishments/:id/staff', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = createStaffMemberSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Données d’opérateur invalides.' });
      return;
    }
    try {
      const result = await createStaffMemberOnServer(db, req.params.id, toTenantActor(auth), parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/establishments/:id/staff POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/staff/:staffId/set-pin', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = setStaffPinSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'PIN invalide (4 à 16 caractères).' });
      return;
    }
    try {
      const result = await setStaffPinOnServer(db, req.params.id, req.params.staffId, toTenantActor(auth), parsed.data.pin);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/staff/:staffId/set-pin POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/staff/:staffId/unlock-pin', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await unlockStaffPinOnServer(db, req.params.id, req.params.staffId, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/staff/:staffId/unlock-pin POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/tickets', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = createSaleSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Données de vente invalides.' });
      return;
    }
    try {
      const result = await createSaleTicketOnServer(db, req.params.id, toTenantActor(auth), parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/establishments/:id/tickets POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/tickets', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listEstablishmentTickets(db, req.params.id, auth.user.id, req.query.date ? String(req.query.date) : undefined);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/tickets GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/tickets/:ticketId/refund', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = refundTicketSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Motif de remboursement invalide.' });
      return;
    }
    try {
      const result = await refundTicketOnServer(db, req.params.id, req.params.ticketId, toTenantActor(auth), parsed.data.reason ?? '');
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/tickets/:ticketId/refund POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/cash-session/open', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = openCashSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Fonds de roulement invalide.' });
      return;
    }
    try {
      const result = await openCashSessionOnServer(db, req.params.id, toTenantActor(auth), parsed.data.openingFloatXof);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/cash-session/open POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/cash-session/close', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = closeCashSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Comptage de caisse invalide.' });
      return;
    }
    try {
      const result = await closeCashSessionOnServer(db, req.params.id, toTenantActor(auth), parsed.data.actualBalanceXof, parsed.data.notes ?? '');
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/cash-session/close POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/expenses', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) { res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' }); return; }
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = createExpenseSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', code: 'INVALID_PAYLOAD', message: 'Données de dépense invalides.' });
      return;
    }
    try {
      const result = await createExpenseOnServer(db, req.params.id, toTenantActor(auth), parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/establishments/:id/expenses POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/expenses', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listEstablishmentExpenses(db, req.params.id, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/expenses GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/commissions', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listEstablishmentCommissions(db, req.params.id, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/commissions GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/cash-closings', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listCashClosings(db, req.params.id, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/cash-closings GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- Contenu public et lecture blog (sans authentification) ---
  app.get('/api/v1/public/cms', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    try {
      const result = await getPublicCmsContent(db);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/cms GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/public/blog', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    try {
      const rawLimit = Number(req.query.limit);
      const result = await listPublicBlogPosts(db, Number.isFinite(rawLimit) ? rawLimit : 20);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/blog GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- Abonnement SaaS de l’organisation du salon ---
  app.get('/api/v1/organizations/:id/subscription', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await getOrganizationSubscription(db, req.params.id, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/subscription GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/organizations/:id/entitlements', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await getOrganizationEntitlementsOnServer(db, req.params.id, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/entitlements GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // URL publique de base pour les liens d'invitation e-mail : variable
  // APP_PUBLIC_URL prioritaire, sinon en-têtes forwarded/host de la requête.
  const resolvePublicBaseUrl = (req: { get(name: string): string | undefined; protocol: string }): string => {
    const configured = (process.env.APP_PUBLIC_URL ?? process.env.PUBLIC_APP_URL ?? '').trim().replace(/\/+$/, '');
    if (configured) return configured;
    const proto = (req.get('x-forwarded-proto') ?? req.protocol ?? 'https').split(',')[0].trim();
    const host = (req.get('x-forwarded-host') ?? req.get('host') ?? '').split(',')[0].trim();
    return host ? `${proto}://${host}` : '';
  };

  // --- Invitations & comptes Gérants (Phase 3) ---
  // Création d'invitation : réservée au Propriétaire ; le jeton en clair
  // n'est retourné qu'ici (aucun e-mail simulé sans prestataire configuré).
  app.post('/api/v1/organizations/:id/manager-invitations', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = managerInvitationCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour l’invitation.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await createManagerInvitationOnServer(db, req.params.id, toTenantActor(auth), parsed.data, {
        publicBaseUrl: resolvePublicBaseUrl(req),
      });
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/organizations/:id/manager-invitations POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/organizations/:id/manager-invitations', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listManagerInvitationsOnServer(db, req.params.id, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/manager-invitations GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/organizations/:id/manager-invitations/:invitationId/revoke', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await revokeManagerInvitationOnServer(db, req.params.id, req.params.invitationId, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/manager-invitations/:invitationId/revoke POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // Renvoi d'une invitation en attente : révoque l'ancienne, émet un nouveau
  // jeton et relance l'envoi e-mail (si un prestataire est configuré).
  app.post('/api/v1/organizations/:id/manager-invitations/:invitationId/resend', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await resendManagerInvitationOnServer(db, req.params.id, req.params.invitationId, toTenantActor(auth), {
        publicBaseUrl: resolvePublicBaseUrl(req),
      });
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/organizations/:id/manager-invitations/:invitationId/resend POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // Aperçu public par jeton (aucune donnée sensible) + acceptations.
  app.post('/api/v1/manager-invitations/preview', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const parsed = managerInvitationTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Jeton manquant.' });
      return;
    }
    try {
      const result = await previewManagerInvitationOnServer(db, parsed.data.token);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/manager-invitations/preview POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/manager-invitations/accept', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const parsed = managerInvitationAcceptSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour l’acceptation.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await acceptManagerInvitationOnServer(db, parsed.data.token, {
        fullName: parsed.data.fullName,
        password: parsed.data.password,
      });
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/manager-invitations/accept POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/manager-invitations/accept-authenticated', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = managerInvitationTokenSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Jeton manquant.' });
      return;
    }
    try {
      const result = await acceptManagerInvitationAsUserOnServer(db, parsed.data.token, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/manager-invitations/accept-authenticated POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- Galerie vitrine du salon (garde-fous par plan côté serveur) ---
  app.get('/api/v1/organizations/:id/establishments/:estId/gallery', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listGalleryItemsOnServer(db, req.params.id, req.params.estId, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/establishments/:estId/gallery GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/organizations/:id/establishments/:estId/gallery', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = galleryItemCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour la réalisation.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await createGalleryItemOnServer(db, req.params.id, req.params.estId, toTenantActor(auth), parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/organizations/:id/establishments/:estId/gallery POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.put('/api/v1/organizations/:id/establishments/:estId/gallery/:itemId', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = galleryItemUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour la réalisation.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await updateGalleryItemOnServer(db, req.params.id, req.params.estId, req.params.itemId, toTenantActor(auth), parsed.data);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/establishments/:estId/gallery/:itemId PUT] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.delete('/api/v1/organizations/:id/establishments/:estId/gallery/:itemId', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await deleteGalleryItemOnServer(db, req.params.id, req.params.estId, req.params.itemId, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/establishments/:estId/gallery/:itemId DELETE] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // Lecture publique de la galerie d'un salon publié (page publique).
  app.get('/api/v1/public/establishments/:id/gallery', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    try {
      const result = await listPublicGalleryOnServer(db, req.params.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/establishments/:id/gallery GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // Gestion des comptes Gérants par le Propriétaire.
  app.get('/api/v1/organizations/:id/managers', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listOrganizationManagersOnServer(db, req.params.id, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/managers GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/organizations/:id/managers/:userId/active', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = managerMembershipActiveSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await setManagerMembershipActiveOnServer(
        db, req.params.id, req.params.userId, parsed.data.establishmentId ?? null, parsed.data.active, toTenantActor(auth)
      );
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/managers/:userId/active POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/organizations/:id/managers/:userId/permissions', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = managerPermissionsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await setManagerCustomPermissionsOnServer(
        db, req.params.id, req.params.userId, parsed.data.establishmentId, parsed.data.customPermissions, toTenantActor(auth)
      );
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/managers/:userId/permissions POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/organizations/:id/managers/:userId/revoke-sessions', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await revokeManagerSessionsOnServer(db, req.params.id, req.params.userId, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/managers/:userId/revoke-sessions POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/organizations/:id/subscription/payment-requests', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = subscriptionPaymentRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour la demande de paiement d’abonnement.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await createSubscriptionPaymentRequestOnServer(db, req.params.id, toTenantActor(auth), parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/organizations/:id/subscription/payment-requests POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- Notifications salon ---
  app.get('/api/v1/establishments/:id/notifications', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listEstablishmentNotifications(db, req.params.id, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/notifications GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/notifications/mark-all-read', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await markAllNotificationsReadOnServer(db, req.params.id, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/notifications/mark-all-read POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/notifications/:notifId/read', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await markNotificationReadOnServer(db, req.params.id, req.params.notifId, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/notifications/:notifId/read POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- Administration Superadmin : abonnements, règlements, CMS/blog ---
  app.get('/api/admin/subscription-payment-requests', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listSubscriptionPaymentRequestsForAdmin(db);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/subscription-payment-requests GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/admin/subscription-payment-requests/:id/review', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = subscriptionPaymentReviewSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour la revue de paiement.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await reviewSubscriptionPaymentOnServer(db, req.params.id, parsed.data.decision, parsed.data.rejectionReason ?? '', session.email);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/subscription-payment-requests/:id/review POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/admin/organizations/:id/suspend', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = organizationSuspensionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour la suspension.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await setOrganizationSuspendedOnServer(db, req.params.id, true, parsed.data.reason ?? '', session.email);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/organizations/:id/suspend POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/admin/organizations/:id/reactivate', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await setOrganizationSuspendedOnServer(db, req.params.id, false, '', session.email);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/organizations/:id/reactivate POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/admin/settlements', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const establishmentId = typeof req.query.establishmentId === 'string' ? req.query.establishmentId : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const result = await listAllSettlementsForAdmin(db, { establishmentId, status });
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/settlements GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/admin/settlements/:id/pay', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = paySettlementSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour le paiement du règlement.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await paySettlementOnServer(db, req.params.id, session.email, parsed.data);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/settlements/:id/pay POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/admin/cms', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await getPublicCmsContent(db);
      res.status(200).json({ ok: true, cms: result.ok ? result.cms : null });
    } catch (err) {
      console.error('[api/admin/cms GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.put('/api/admin/cms', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = cmsContentSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload CMS invalide.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await saveCmsContent(db, session.email, parsed.data);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/cms PUT] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/admin/blog-posts', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const rawLimit = Number(req.query.limit);
      const result = await listPublicBlogPosts(db, Number.isFinite(rawLimit) ? rawLimit : 100);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/blog-posts GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/admin/blog-posts', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = blogPostCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour l’article.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await createBlogPost(db, session.email, parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/admin/blog-posts POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.patch('/api/admin/blog-posts/:id', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = blogPostUpdateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour la mise à jour de l’article.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await updateBlogPost(db, session.email, req.params.id, parsed.data);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/blog-posts/:id PATCH] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.delete('/api/admin/blog-posts/:id', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await deleteBlogPost(db, session.email, req.params.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/blog-posts/:id DELETE] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/admin/notifications', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = createNotificationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour la notification.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await createNotificationOnServer(db, session.email, parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/admin/notifications POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- Factures d'abonnement du salon + messagerie utilisateur ---
  app.get('/api/v1/organizations/:id/subscription/invoices', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listOrganizationInvoices(db, req.params.id, toTenantActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/organizations/:id/subscription/invoices GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/my/notifications', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await listMyNotifications(db, auth.user.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/my/notifications GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/my/notifications/:notifId/read', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await markMyNotificationReadOnServer(db, auth.user.id, req.params.notifId);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/my/notifications/:notifId/read POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/my/messages', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = userMessageSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour le message.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await createUserMessageOnServer(
        db,
        { id: auth.user.id, fullName: auth.user.fullName },
        parsed.data
      );
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/my/messages POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- Admin : factures, relances d'impayés, journal SMS ---
  app.get('/api/admin/subscription-invoices', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const organizationId = typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const rawLimit = Number(req.query.limit);
      const result = await listSubscriptionInvoicesForAdmin(db, {
        organizationId,
        status,
        limit: Number.isFinite(rawLimit) ? rawLimit : undefined,
      });
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/subscription-invoices GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/admin/subscriptions/dunning/run', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await runSubscriptionDunningOnServer(db, session.email);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/subscriptions/dunning/run POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/admin/notifications/log', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const channel = typeof req.query.channel === 'string' ? req.query.channel : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const rawLimit = Number(req.query.limit);
      const result = await listNotificationLogsForAdmin(db, {
        channel,
        status,
        limit: Number.isFinite(rawLimit) ? rawLimit : undefined,
      });
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/notifications/log GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/admin/notifications/retry-failed', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const session = await getSuperAdminSession(req);
    if (!session) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = smsRetrySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour la relance SMS.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await retryFailedSmsNotifications(db, parsed.data.limit);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/admin/notifications/retry-failed POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- Webhooks prestataires SMS (entrants + accusés de livraison) ---
  const smsWebhookSecretOk = (req: express.Request): boolean => {
    const expected = (process.env.SMS_WEBHOOK_SECRET ?? '').trim();
    if (!expected) return true;
    const provided = req.get('x-sms-webhook-secret') ?? req.get('x-hairycut-sms-secret') ?? '';
    return provided === expected;
  };
  const parseFormBody = express.urlencoded({ extended: false });

  app.post('/api/v1/sms/inbound', parseFormBody, async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    if (!smsWebhookSecretOk(req)) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const parsed = parseInboundSms({ ...(req.body ?? {}), ...(req.query ?? {}) }, req.headers);
      const result = await handleInboundSms(db, parsed);
      res.status(200).json({ ok: true, matchedUserId: result.matchedUserId, messageId: result.messageId });
    } catch (err) {
      console.error('[api/v1/sms/inbound POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/sms/delivery', parseFormBody, async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    if (!smsWebhookSecretOk(req)) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const parsed = parseSmsDelivery({ ...(req.body ?? {}), ...(req.query ?? {}) });
      const result = await handleSmsDelivery(db, parsed);
      res.status(200).json({ ok: true, updated: result.updated });
    } catch (err) {
      console.error('[api/v1/sms/delivery POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- Chat interne (conversations salon / client / Webmaster) ---
  const resolveChatActor = (auth: RequestAuth): ChatActorIdentity =>
    auth.kind === 'admin'
      ? { userId: WEBMASTER_CHAT_ID, name: auth.email }
      : { userId: auth.user.id, name: auth.user.fullName };

  app.post('/api/v1/chat/conversations', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = createChatConversationSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour la conversation.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await createChatConversation(db, resolveChatActor(auth), parsed.data);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/chat/conversations POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/chat/conversations', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result =
        auth.kind === 'admin'
          ? await listAllChatConversationsForAdmin(db, {
              establishmentId: typeof req.query.establishmentId === 'string' ? req.query.establishmentId : undefined,
              status: typeof req.query.status === 'string' ? req.query.status : undefined,
            })
          : await listMyChatConversations(db, resolveChatActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/chat/conversations GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/chat/unread-count', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await unreadChatTotal(db, resolveChatActor(auth));
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/chat/unread-count GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/chat/conversations/:id', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const waitSeconds = Number(req.query.wait);
      const result = await fetchChatConversation(db, resolveChatActor(auth), req.params.id, {
        afterTs: typeof req.query.afterTs === 'string' ? req.query.afterTs : null,
        afterId: typeof req.query.afterId === 'string' ? req.query.afterId : null,
        waitMs: Number.isFinite(waitSeconds) ? waitSeconds * 1000 : 0,
      });
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/chat/conversations/:id GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/chat/conversations/:id/messages', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = postChatMessageSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour le message.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await postChatMessage(db, resolveChatActor(auth), req.params.id, parsed.data.body);
      if (!result.ok) {
        sendTenantResult(res, result);
        return;
      }
      res.status(201).json({ ok: true, message: result.message });
    } catch (err) {
      console.error('[api/v1/chat/conversations/:id/messages POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/chat/conversations/:id/read', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    try {
      const result = await markChatConversationRead(db, resolveChatActor(auth), req.params.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/chat/conversations/:id/read POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.patch('/api/v1/chat/conversations/:id/status', async (req, res) => {
    const db = getRuntimeDatabase();
    if (!db) { res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' }); return; }
    const auth = await resolveRequestAuth(req);
    if (!auth) { res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' }); return; }
    const parsed = chatStatusSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour le statut.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await setChatConversationStatus(db, resolveChatActor(auth), req.params.id, parsed.data.status);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/chat/conversations/:id/status PATCH] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  // --- File d'attente (numérotation + suivi des clients en attente) ---
  const queueDbOr503 = (res: ExpressResponse) => {
    const db = getRuntimeDatabase();
    if (!db) {
      res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' });
      return null;
    }
    return db;
  };
  const requireQueueUser = async (req: ExpressRequest, res: ExpressResponse) => {
    const auth = await resolveRequestAuth(req);
    if (!auth || auth.kind !== 'user') {
      res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' });
      return null;
    }
    return auth;
  };

  app.post('/api/v1/establishments/:id/queue-tickets', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const auth = await requireQueueUser(req, res);
    if (!auth) return;
    const parsed = createQueueTicketSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour le ticket.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await createQueueTicket(
        db,
        { userId: auth.user.id, name: auth.user.fullName },
        req.params.id,
        parsed.data
      );
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/establishments/:id/queue-tickets POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/queue-tickets', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const auth = await requireQueueUser(req, res);
    if (!auth) return;
    try {
      const result = await listQueueTickets(db, auth.user.id, req.params.id, {
        day: typeof req.query.day === 'string' ? req.query.day : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      });
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/queue-tickets GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/queue-tickets/call-next', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const auth = await requireQueueUser(req, res);
    if (!auth) return;
    const parsed = callNextQueueSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await callNextQueueTicket(
        db,
        { userId: auth.user.id, name: auth.user.fullName },
        req.params.id,
        parsed.data
      );
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/queue-tickets/call-next POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/queue-tickets/:ticketId/transition', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const auth = await requireQueueUser(req, res);
    if (!auth) return;
    const parsed = queueTransitionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await transitionQueueTicket(
        db,
        { userId: auth.user.id, name: auth.user.fullName },
        req.params.id,
        req.params.ticketId,
        parsed.data.action,
        parsed.data
      );
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/queue-tickets/:ticketId/transition POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/establishments/:id/queue-tickets/:ticketId/check-in', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const auth = await requireQueueUser(req, res);
    if (!auth) return;
    try {
      const result = await checkInQueueTicket(
        db,
        { userId: auth.user.id, name: auth.user.fullName },
        req.params.id,
        req.params.ticketId
      );
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/queue-tickets/:ticketId/check-in POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/queue-settings', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const auth = await requireQueueUser(req, res);
    if (!auth) return;
    try {
      const result = await getQueueSettings(db, auth.user.id, req.params.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/queue-settings GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.patch('/api/v1/establishments/:id/queue-settings', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const auth = await requireQueueUser(req, res);
    if (!auth) return;
    const parsed = queueSettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour les réglages.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await updateQueueSettings(
        db,
        { userId: auth.user.id, name: auth.user.fullName },
        req.params.id,
        parsed.data
      );
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/queue-settings PATCH] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/establishments/:id/queue-stats', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const auth = await requireQueueUser(req, res);
    if (!auth) return;
    try {
      const result = await getQueueStats(
        db,
        auth.user.id,
        req.params.id,
        typeof req.query.day === 'string' ? req.query.day : undefined
      );
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/establishments/:id/queue-stats GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/public/establishments/:id/queue-tickets', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const parsed = createPublicQueueTicketSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide pour le ticket.', issues: parsed.error.issues });
      return;
    }
    const auth = await resolveRequestAuth(req).catch(() => null);
    const customerUserId = auth && auth.kind === 'user' ? auth.user.id : null;
    try {
      const result = await createPublicQueueTicket(db, req.params.id, parsed.data, customerUserId);
      sendTenantResult(res, result, 201);
    } catch (err) {
      console.error('[api/v1/public/establishments/:id/queue-tickets POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/public/establishments/:id/queue-board', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    try {
      const result = await getPublicQueueBoard(db, req.params.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/establishments/:id/queue-board GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/v1/public/queue-tickets/:id', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    try {
      const result = await getPublicQueueTicket(db, req.params.id);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/queue-tickets/:id GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.post('/api/v1/public/queue-tickets/:id/cancel', async (req, res) => {
    const db = queueDbOr503(res);
    if (!db) return;
    const parsed = cancelPublicQueueSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD', message: 'Payload invalide.', issues: parsed.error.issues });
      return;
    }
    try {
      const result = await cancelPublicQueueTicket(db, req.params.id, parsed.data.phone);
      sendTenantResult(res, result);
    } catch (err) {
      console.error('[api/v1/public/queue-tickets/:id/cancel POST] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.get('/api/neon/summary', async (req, res) => {
    const session = await verifyBearerSession(req.get('authorization'));
    if (!session || session.role !== 'super_admin') {
      res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' });
      return;
    }
    if (!getRuntimeDatabase()) {
      res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' });
      return;
    }
    try {
      const summary = await getNeonSummary();
      res.status(200).json({ ok: true, ...summary });
    } catch (err) {
      console.error('[api/neon/summary GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'NEON_UNAVAILABLE' });
    }
  });

  app.get('/api/state', async (req, res) => {
    if (!getRuntimeDatabase()) {
      res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' });
      return;
    }
    const auth = await resolveRequestAuth(req);
    if (!auth) {
      res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' });
      return;
    }
    try {
      const { payload, updatedAt } = await loadNeonState();
      if (!payload || auth.kind === 'admin') {
        res.status(200).json({ ok: true, payload, updatedAt });
        return;
      }
      const scope = computeLegacyScope(payload, auth.user.id, auth.accessContext.memberships);
      res.status(200).json({ ok: true, payload: filterStateForUser(payload, scope), updatedAt });
    } catch (err) {
      console.error('[api/state GET] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'DATABASE_UNAVAILABLE' });
    }
  });

  app.put('/api/state', async (req, res) => {
    if (!isSameOriginOrCustomHeader(req)) {
      res.status(403).json({ ok: false, reason: 'FORBIDDEN_ORIGIN' });
      return;
    }
    if (!getRuntimeDatabase()) {
      res.status(503).json({ ok: false, reason: 'DATABASE_NOT_CONFIGURED' });
      return;
    }
    const auth = await resolveRequestAuth(req);
    if (!auth) {
      res.status(401).json({ ok: false, reason: 'UNAUTHORIZED' });
      return;
    }
    const parsed = statePayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, reason: 'INVALID_PAYLOAD' });
      return;
    }
    try {
      const incoming = parsed.data as unknown as HairyCutDatabase;
      let toSave = incoming;
      if (auth.kind === 'user') {
        const current = await loadNeonState();
        if (!current.payload) {
          res.status(409).json({ ok: false, reason: 'NO_BASELINE_STATE' });
          return;
        }
        const scope = computeLegacyScope(current.payload, auth.user.id, auth.accessContext.memberships);
        toSave = mergeScopedState(current.payload, incoming, scope);
        // Gardes plan serveur sur la synchronisation d'état : croissance
        // au-delà des quotas rejetée, publication marketplace forcée selon
        // le plan (le navigateur ne fait jamais foi).
        const quotaViolation = findScopedStateQuotaViolation(current.payload, toSave, scope.organizationIds);
        if (quotaViolation) {
          res.status(403).json({
            ok: false,
            reason: quotaViolation.code,
            code: quotaViolation.code,
            message: quotaViolation.message,
          });
          return;
        }
        clampMarketplacePublication(toSave);
      }
      const result = await saveNeonState(toSave);
      res.status(200).json({ ok: true, updatedAt: result.updatedAt });
    } catch (err) {
      console.error('[api/state PUT] error:', err instanceof Error ? err.message : 'unknown');
      res.status(503).json({ ok: false, reason: 'NEON_WRITE_FAILED' });
    }
  });

  if (!isProduction) {
    // Import paresseux via une variable : Vite (dev uniquement) ne doit pas
    // être embarqué dans le bundle production ni dans les fonctions serverless.
    const viteSpecifier: string = 'vite';
    const { createServer: createViteServer } = (await import(viteSpecifier)) as typeof import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // Dev uniquement : autoriser l'hôte de prévisualisation Arena (proxy e2b).
        allowedHosts: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // Vite 8 client still invokes transport.connect() with hmrPort=24678 even when
    // hmr/ws are false in middlewareMode. Stub only the WS connect call so CSS/module
    // helpers remain intact with zero failing WebSocket errors in the browser.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result?.code) {
          next();
          return;
        }
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled in server middlewareMode */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.status(200).send(patched);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    // Deux dispositions possibles : source exécutée par tsx (racine/dist)
    // ou bundle compilé dist-server/server.js (dist-server/../dist).
    const distDir = [path.resolve(import.meta.dirname, 'dist'), path.resolve(import.meta.dirname, '..', 'dist')]
      .find((candidate) => fs.existsSync(path.join(candidate, 'index.html'))) ?? path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ ok: false, reason: 'NOT_FOUND' });
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build introuvable.');
      }
    });
  }

  return app;
}

async function startServer() {
  const app = await createApp();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[hairycut] server listening on http://0.0.0.0:${PORT} (db=${getRuntimeDatabase()?.kind ?? 'none'}, neon=${isNeonConfigured()})`);
  });
}

// Le serveur HTTP ne démarre que lorsque ce fichier est exécuté directement
// (`tsx server.ts` en dev, `node dist-server/server.js` en production).
// Importé par la fonction serverless (api/index.ts), il expose simplement
// createApp() — aucune écoute de port dans ce contexte. En mode long-running,
// createApp() rejette quand la base externe configurée est injoignable :
// l'arrêt immédiat (fail-fast) est donc conservé ici via process.exit(1).
const entryPoint = process.argv[1];
const isMainModule = entryPoint !== undefined && import.meta.url === pathToFileURL(path.resolve(entryPoint)).href;
if (isMainModule) {
  startServer().catch((err) => {
    console.error('[hairycut] fatal startup error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}

export { createApp };
