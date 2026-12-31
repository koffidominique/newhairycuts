/**
 * API relationnelles tenant `/api/v1/*` — RoaDV2 §4.1, §6, §7.3, §8, §11.3, §22, §25.
 *
 * Modèle d'accès (défense en profondeur) :
 * 1. La session utilisateur est résolue côté serveur (`verifyUserSession` dans
 *    les routes) et l'appartenance au tenant est vérifiée explicitement via
 *    `user_tenant_memberships` (table relationnelle, source de vérité des droits).
 * 2. Toutes les écritures et les lectures membre s'exécutent ensuite dans
 *    `withTenantContext([establishmentId])` : le contexte RLS
 *    (`hairycut_app.tenant_ids`) est donc positionné par transaction, et les
 *    politiques PostgreSQL filtrent les tables relationnelles en production
 *    (rôle non-superuser sans BYPASSRLS).
 *
 * Pendant la migration progressive, le snapshot hérité `app_state` reste le
 * support de lecture des ressources déjà affichées par l'UI (catalogue,
 * horaires…), mais chaque ressource est filtrée explicitement par
 * `establishmentId` après contrôle de membership, et les écritures de cette
 * tranche (PIN, onboarding, services/produits d'onboarding) sont persistées
 * dans les tables relationnelles **et** mirées dans le snapshot dans la même
 * transaction, pour ne pas casser les écrans hérités.
 */
import crypto from 'crypto';
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA } from './neonDb.ts';
import { getMembershipsForUser, type SessionMembership } from './userAuth.ts';
import { hashPin, isLegacyPinHash, verifyPinHash } from './passwords.ts';
import {
  DEFAULT_BOOKING_POLICY,
  canTransitionBooking,
  checkSlotAvailability,
  dayNameIso,
  listAvailableSlots,
  minutesToTime,
  timeToMinutes,
  type OccupiedInterval,
} from '../src/domain/availability.ts';
import { computeMarketplacePrice } from '../src/domain/pricing.ts';
import {
  discountLineAmounts,
  normalizeCouponCode,
  quoteCoupon,
  type CouponQuote,
} from '../src/domain/marketplacePromotions.ts';
import {
  computeEarnedPoints,
  loyaltyCustomerKey,
  postLoyaltyTransaction,
  quoteLoyaltyRedemption,
  resolveLoyaltySettings,
  type LoyaltyQuote,
} from '../src/domain/marketplaceLoyalty.ts';
import { buildStockAlertNotification } from '../src/domain/inventoryAlerts.ts';
import {
  hasEstablishmentPermission,
  normalizeEstablishmentRole,
} from '../src/domain/permissions.ts';
import {
  applyDuePendingPlan,
  computeEffectiveSubscription,
  isPlanDowngrade,
  resolveServerEntitlements,
  resolveServerPlan,
  type EffectiveSubscriptionStatus,
  type ServerEntitlements,
} from './entitlements.ts';

export { computeEffectiveSubscription } from './entitlements.ts';
export type { EffectiveSubscriptionStatus } from './entitlements.ts';
import type {
  BookingRecord,
  BookingStatus,
  CashClosingRecord,
  CommissionTransaction,
  Establishment,
  EstablishmentRole,
  ExpenseRecord,
  FeatureKey,
  HairyCutDatabase,
  ManualSubscriptionPaymentRequest,
  MarketplaceOrder,
  Organization,
  SubscriptionPlanId,
  SubscriptionStatus,
  OrderStatus,
  PaymentEntry,
  PaymentMethod,
  ProductItem,
  SalonAudience,
  ServiceItem,
  StaffMember,
  TicketLineItem,
  TicketRecord,
  VendorSubOrder,
} from '../src/types/domain.ts';

export interface TenantActor {
  id: string;
  fullName: string;
  email: string;
}

export type StaffDto = Omit<StaffMember, 'pinHash'>;

export type TenantResourceErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'INVALID_PAYLOAD'
  | 'PIN_INVALID'
  | 'PIN_LOCKED'
  | 'PIN_NOT_SET'
  | 'STATE_NOT_BASELINED'
  | 'SLOT_UNAVAILABLE'
  | 'INVALID_TRANSITION'
  | 'PRODUCT_UNAVAILABLE'
  | 'QUOTA_EXCEEDED'
  | 'FEATURE_NOT_INCLUDED'
  | 'INSUFFICIENT_STOCK'
  | 'INVALID_COUPON'
  | 'INVALID_LOYALTY_REDEMPTION';

export type TenantResourceResult<T> =
  | ({ ok: true } & T)
  | { ok: false; code: TenantResourceErrorCode; message: string; attemptsRemaining?: number };

export function fail<T>(code: TenantResourceErrorCode, message: string): TenantResourceResult<T> {
  return { ok: false, code, message };
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function legacyArray<T>(payload: HairyCutDatabase, key: keyof HairyCutDatabase): T[] {
  const current = payload[key];
  if (!Array.isArray(current)) {
    (payload as unknown as Record<string, unknown>)[key] = [];
    return [] as T[];
  }
  return current as T[];
}

export async function loadPayload(client: DbClient): Promise<HairyCutDatabase | null> {
  const res = await client.query<{ payload: HairyCutDatabase }>(
    `SELECT payload FROM ${NEON_SCHEMA}.app_state WHERE id = 1`
  );
  const payload = res.rows[0]?.payload;
  return payload && typeof payload === 'object' ? payload : null;
}

export async function loadPayloadForUpdate(client: DbClient): Promise<HairyCutDatabase | null> {
  const res = await client.query<{ payload: HairyCutDatabase }>(
    `SELECT payload FROM ${NEON_SCHEMA}.app_state WHERE id = 1 FOR UPDATE`
  );
  const payload = res.rows[0]?.payload;
  return payload && typeof payload === 'object' ? payload : null;
}

export async function savePayload(client: DbClient, payload: HairyCutDatabase): Promise<void> {
  await client.query(
    `UPDATE ${NEON_SCHEMA}.app_state SET payload = $1::jsonb, updated_at = NOW() WHERE id = 1`,
    [JSON.stringify(payload)]
  );
}

function findEstablishment(payload: HairyCutDatabase, establishmentId: string): Establishment | undefined {
  return payload.establishments.find((e) => e.id === establishmentId);
}

function isPublicEstablishment(est: Establishment): boolean {
  return est.isPublished && est.status === 'active';
}

export async function membershipFor(
  db: Database,
  userId: string,
  establishmentId: string
): Promise<SessionMembership | null> {
  const memberships = await getMembershipsForUser(db, userId);
  return memberships.find((m) => m.establishmentId === establishmentId && m.active) ?? null;
}

function toStaffDto(member: StaffMember): StaffDto {
  const { pinHash: _pinHash, ...rest } = member;
  return rest;
}

export function appendLegacyAudit(
  payload: HairyCutDatabase,
  entry: HairyCutDatabase['auditLogs'][number]
): void {
  const logs = legacyArray<HairyCutDatabase['auditLogs'][number]>(payload, 'auditLogs');
  payload.auditLogs = [entry, ...logs].slice(0, 1000);
}

export async function insertRelationalAudit(
  client: DbClient,
  input: {
    actorName: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    details: string;
    establishmentId: string;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.audit_logs
       (id, actor_name, actor_role, action, entity_type, entity_id, details, establishment_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (id) DO NOTHING`,
    [
      newId('aud'),
      input.actorName,
      input.actorRole,
      input.action,
      input.entityType,
      input.entityId,
      input.details,
      input.establishmentId,
    ]
  );
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return slug || 'produit';
}

// ---------------------------------------------------------------------------
// Lecture publique / membre : établissements, services, produits, staff
// ---------------------------------------------------------------------------

export async function listPublicEstablishments(
  db: Database
): Promise<TenantResourceResult<{ establishments: Establishment[] }>> {
  const payload = await loadPayload(db);
  if (!payload) return { ok: true, establishments: [] };
  return {
    ok: true,
    establishments: payload.establishments.filter(isPublicEstablishment).map((e) => ({ ...e })),
  };
}

export async function listMyEstablishments(
  db: Database,
  userId: string
): Promise<TenantResourceResult<{ establishments: Establishment[] }>> {
  const memberships = await getMembershipsForUser(db, userId);
  const ids = new Set(memberships.map((m) => m.establishmentId));
  if (ids.size === 0) return { ok: true, establishments: [] };
  return db.withTenantContext([...ids], async (client) => {
    const payload = await loadPayload(client);
    if (!payload) return { ok: true, establishments: [] };
    return {
      ok: true,
      establishments: payload.establishments.filter((e) => ids.has(e.id)).map((e) => ({ ...e })),
    };
  });
}

async function resolveReadableEstablishment(
  db: Database,
  establishmentId: string,
  userId: string | null
): Promise<
  | { ok: true; establishment: Establishment; access: 'public' | 'member'; roleCode: string | null; payload: HairyCutDatabase | null }
  | { ok: false; code: TenantResourceErrorCode; message: string }
> {
  const membership = userId ? await membershipFor(db, userId, establishmentId) : null;
  if (membership) {
    const payload = await db.withTenantContext([establishmentId], (client) => loadPayload(client));
    const establishment = payload ? findEstablishment(payload, establishmentId) : undefined;
    if (!establishment) {
      return { ok: false, code: 'NOT_FOUND', message: 'Établissement introuvable.' };
    }
    return { ok: true, establishment, access: 'member', roleCode: membership.roleCode, payload };
  }
  const payload = await loadPayload(db);
  const establishment = payload ? findEstablishment(payload, establishmentId) : undefined;
  if (!establishment || !isPublicEstablishment(establishment)) {
    return { ok: false, code: 'NOT_FOUND', message: 'Établissement introuvable.' };
  }
  return { ok: true, establishment, access: 'public', roleCode: null, payload };
}

export async function getEstablishmentResource(
  db: Database,
  establishmentId: string,
  userId: string | null
): Promise<
  TenantResourceResult<{
    establishment: Establishment;
    access: 'public' | 'member';
    roleCode: string | null;
  }>
> {
  const resolved = await resolveReadableEstablishment(db, establishmentId, userId);
  if (!resolved.ok) return fail(resolved.code, resolved.message);
  return { ok: true, establishment: { ...resolved.establishment }, access: resolved.access, roleCode: resolved.roleCode };
}

export async function listEstablishmentServices(
  db: Database,
  establishmentId: string,
  userId: string | null
): Promise<TenantResourceResult<{ establishmentId: string; services: ServiceItem[] }>> {
  const resolved = await resolveReadableEstablishment(db, establishmentId, userId);
  if (!resolved.ok) return fail(resolved.code, resolved.message);
  const payload = resolved.payload;
  const services = payload
    ? payload.services
        .filter((s) => s.establishmentId === establishmentId && s.active)
        .map((s) => ({ ...s }))
    : [];
  return { ok: true, establishmentId, services };
}

export interface PublicProductDto extends ProductItem {
  publicPriceXof: number;
  markupPercent: number;
}

export async function listEstablishmentProducts(
  db: Database,
  establishmentId: string,
  userId: string | null
): Promise<TenantResourceResult<{ establishmentId: string; products: PublicProductDto[]; markupPercent: number }>> {
  const resolved = await resolveReadableEstablishment(db, establishmentId, userId);
  if (!resolved.ok) return fail(resolved.code, resolved.message);
  const payload = resolved.payload;
  if (!payload) return { ok: true, establishmentId, products: [], markupPercent: 40 };
  const markupPercent = payload.platformSettings?.marketplaceCommissionRate ?? 40;
  const products = payload.products
    .filter(
      (p) =>
        p.establishmentId === establishmentId &&
        p.publishedToMarketplace &&
        p.moderationStatus === 'approved'
    )
    .map((p) => ({
      ...p,
      publicPriceXof: computeMarketplacePrice(p.priceXof, { markupPercent, version: 1 }).publicPriceXof,
      markupPercent,
    }));
  return { ok: true, establishmentId, products, markupPercent };
}

export async function listEstablishmentStaff(
  db: Database,
  establishmentId: string,
  userId: string
): Promise<TenantResourceResult<{ establishmentId: string; staff: StaffDto[] }>> {
  const membership = await membershipFor(db, userId, establishmentId);
  if (!membership) {
    return fail('NOT_FOUND', 'Établissement introuvable.');
  }
  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayload(client);
    if (!payload) return fail('NOT_FOUND', 'Établissement introuvable.');
    const staff = payload.staff
      .filter((s) => s.establishmentId === establishmentId)
      .map(toStaffDto);
    return { ok: true, establishmentId, staff };
  });
}

// ---------------------------------------------------------------------------
// Vérification PIN opérateur côté serveur (RoaDV2 §7.3)
// ---------------------------------------------------------------------------

export type VerifyStaffPinResult =
  | { ok: true; staff: StaffDto; attemptsRemaining: number }
  | { ok: false; code: TenantResourceErrorCode; message: string; attemptsRemaining?: number };

export async function verifyStaffPin(
  db: Database,
  establishmentId: string,
  actor: TenantActor,
  staffId: string,
  pin: string
): Promise<VerifyStaffPinResult> {
  const membership = await membershipFor(db, actor.id, establishmentId);
  if (!membership) {
    return {
      ok: false,
      code: 'FORBIDDEN',
      message: 'Accès refusé : votre compte n’appartient pas à cet établissement.',
    };
  }

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) {
      return { ok: false, code: 'STATE_NOT_BASELINED' as const, message: 'État du serveur non initialisé.' };
    }
    const establishment = findEstablishment(payload, establishmentId);
    if (!establishment) {
      return { ok: false, code: 'NOT_FOUND' as const, message: 'Établissement introuvable.' };
    }
    const staff = legacyArray<StaffMember>(payload, 'staff');
    const member = staff.find((s) => s.id === staffId && s.establishmentId === establishmentId);
    if (!member) {
      return { ok: false, code: 'NOT_FOUND' as const, message: 'Opérateur introuvable dans cet établissement.' };
    }
    if (!member.pinHash) {
      // Propriétaire seedé à l'approbation : PIN vide + verrouillé d'origine.
      // Le refus utile est « pas de PIN », pas un verrouillage après échecs.
      return {
        ok: false,
        code: 'PIN_NOT_SET' as const,
        message: 'Cet opérateur n’a pas de PIN : la connexion se fait par mot de passe du compte.',
      };
    }
    if (member.pinLocked) {
      return {
        ok: false,
        code: 'PIN_LOCKED' as const,
        message: 'PIN bloqué après 3 tentatives. Contactez le propriétaire.',
        attemptsRemaining: 0,
      };
    }

    const nowIso = new Date().toISOString();
    if (verifyPinHash(pin, member.pinHash)) {
      member.failedPinAttempts = 0;
      const upgraded = isLegacyPinHash(member.pinHash);
      if (upgraded) {
        // Migration transparente de l'empreinte historique vers scrypt.
        member.pinHash = hashPin(pin);
        await client.query(
          `UPDATE ${NEON_SCHEMA}.staff SET pin_hash = $2 WHERE id = $1`,
          [member.id, member.pinHash]
        );
        appendLegacyAudit(payload, {
          id: newId('aud'),
          actorName: actor.fullName,
          actorRole: membership.roleCode,
          action: 'PIN_UPGRADED',
          entityType: 'staff',
          entityId: member.id,
          details: `Empreinte PIN migrée vers scrypt pour ${member.fullName} (vérification serveur).`,
          establishmentId,
          createdAt: nowIso,
        });
      }
      appendLegacyAudit(payload, {
        id: newId('aud'),
        actorName: actor.fullName,
        actorRole: membership.roleCode,
        action: 'STAFF_PIN_VERIFIED',
        entityType: 'staff',
        entityId: member.id,
        details: `PIN vérifié côté serveur pour ${member.fullName} (session ${actor.email}).`,
        establishmentId,
        createdAt: nowIso,
      });
      await savePayload(client, payload);
      await insertRelationalAudit(client, {
        actorName: actor.fullName,
        actorRole: membership.roleCode,
        action: 'STAFF_PIN_VERIFIED',
        entityType: 'staff',
        entityId: member.id,
        details: `PIN vérifié côté serveur pour ${member.fullName}.`,
        establishmentId,
      });
      return { ok: true, staff: toStaffDto(member), attemptsRemaining: 3 };
    }

    const attempts = (member.failedPinAttempts ?? 0) + 1;
    const locked = attempts >= 3;
    member.failedPinAttempts = attempts;
    member.pinLocked = locked;
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: member.fullName,
      actorRole: member.role,
      action: locked ? 'PIN_LOCKED' : 'PIN_FAILED',
      entityType: 'staff',
      entityId: member.id,
      details: locked
        ? 'Compte opérateur verrouillé après 3 échecs PIN (vérification serveur).'
        : `Tentative PIN échouée (${attempts}/3, vérification serveur).`,
      establishmentId,
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: locked ? 'PIN_LOCKED' : 'PIN_FAILED',
      entityType: 'staff',
      entityId: member.id,
      details: locked
        ? `PIN verrouillé pour ${member.fullName} après 3 échecs.`
        : `Tentative PIN échouée pour ${member.fullName} (${attempts}/3).`,
      establishmentId,
    });
    return {
      ok: false,
      code: locked ? ('PIN_LOCKED' as const) : ('PIN_INVALID' as const),
      message: locked ? 'PIN bloqué après 3 tentatives.' : `PIN incorrect (${attempts}/3).`,
      attemptsRemaining: Math.max(0, 3 - attempts),
    };
  });
}

// ---------------------------------------------------------------------------
// Onboarding 3 étapes persistant (RoaDV2 §6) — table onboarding_progress
// ---------------------------------------------------------------------------

export interface OnboardingProgressDto {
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

interface OnboardingRow {
  current_step: number;
  step1_completed: boolean;
  step2_completed: boolean;
  step3_completed: boolean;
  step1_data: Record<string, unknown> | null;
  step2_data: Record<string, unknown> | null;
  step3_data: Record<string, unknown> | null;
  onboarding_status: string;
  completed_at: Date | string | null;
}

function deriveProgress(
  establishment: Establishment,
  row: OnboardingRow | null
): OnboardingProgressDto {
  if (row) {
    const step1Completed = Boolean(row.step1_completed);
    const step2Completed = Boolean(row.step2_completed);
    const step3Completed = Boolean(row.step3_completed);
    const completed = row.onboarding_status === 'COMPLETED' && step3Completed;
    return {
      establishmentId: establishment.id,
      currentStep: completed ? 3 : !step1Completed ? 1 : !step2Completed ? 2 : 3,
      step1Completed,
      step2Completed,
      step3Completed,
      status: completed ? 'COMPLETED' : 'IN_PROGRESS',
      completedAt: row.completed_at
        ? row.completed_at instanceof Date
          ? row.completed_at.toISOString()
          : new Date(row.completed_at).toISOString()
        : null,
      stepsData: {
        step1: row.step1_data ?? {},
        step2: row.step2_data ?? {},
        step3: row.step3_data ?? {},
      },
    };
  }
  const step1Completed = establishment.onboarding.infoCompleted;
  const step2Completed = establishment.onboarding.servicesCompleted;
  const step3Completed = establishment.onboarding.published;
  const completed = step1Completed && step2Completed && step3Completed;
  return {
    establishmentId: establishment.id,
    currentStep: completed ? 3 : !step1Completed ? 1 : !step2Completed ? 2 : 3,
    step1Completed,
    step2Completed,
    step3Completed,
    status: completed ? 'COMPLETED' : 'IN_PROGRESS',
    completedAt: null,
    stepsData: {
      step1: {
        name: establishment.name,
        description: establishment.description,
        phone: establishment.phone,
        email: establishment.email,
        commune: establishment.commune,
        address: establishment.address,
        audiences: establishment.audiences ?? [],
        seatCount: establishment.seatCount,
        serviceCategories: establishment.serviceCategories ?? [],
      },
      step2: {},
      step3: {},
    },
  };
}

async function loadOnboardingRow(
  client: DbClient,
  establishmentId: string
): Promise<OnboardingRow | null> {
  const res = await client.query<OnboardingRow>(
    `SELECT current_step, step1_completed, step2_completed, step3_completed,
            step1_data, step2_data, step3_data, onboarding_status, completed_at
     FROM ${NEON_SCHEMA}.onboarding_progress
     WHERE establishment_id = $1`,
    [establishmentId]
  );
  return res.rows[0] ?? null;
}

async function requireOnboardingManager(
  db: Database,
  establishmentId: string,
  actor: TenantActor
): Promise<{ membership: SessionMembership } | { error: TenantResourceResult<never> }> {
  const membership = await membershipFor(db, actor.id, establishmentId);
  if (!membership) {
    return {
      error: fail('NOT_FOUND', 'Établissement introuvable.'),
    };
  }
  let allowed = false;
  try {
    allowed = hasEstablishmentPermission(
      normalizeEstablishmentRole(membership.roleCode),
      'establishment.update'
    );
  } catch {
    allowed = false;
  }
  if (!allowed) {
    return {
      error: fail('FORBIDDEN', 'Accès refusé : seuls le propriétaire et le manager peuvent configurer le salon.'),
    };
  }
  return { membership };
}

export async function getOnboardingProgress(
  db: Database,
  establishmentId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ progress: OnboardingProgressDto }>> {
  const gate = await requireOnboardingManager(db, establishmentId, actor);
  if ('error' in gate) return gate.error;
  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayload(client);
    const establishment = payload ? findEstablishment(payload, establishmentId) : undefined;
    if (!establishment) return fail('NOT_FOUND', 'Établissement introuvable.');
    const row = await loadOnboardingRow(client, establishmentId);
    return { ok: true, progress: deriveProgress(establishment, row) };
  });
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

export type OnboardingStepNumber = 1 | 2 | 3;
export type OnboardingStepData = OnboardingStep1Data | OnboardingStep2Data | OnboardingStep3Data;

function clampSeatCount(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(30, Math.round(value)));
}

export async function saveOnboardingStep(
  db: Database,
  establishmentId: string,
  actor: TenantActor,
  step: OnboardingStepNumber,
  data: OnboardingStepData,
  markComplete: boolean
): Promise<
  TenantResourceResult<{ progress: OnboardingProgressDto; establishment: Establishment }>
> {
  const gate = await requireOnboardingManager(db, establishmentId, actor);
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) {
      return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    }
    const establishment = findEstablishment(payload, establishmentId);
    if (!establishment) {
      return fail('NOT_FOUND', 'Établissement introuvable.');
    }

    const services = legacyArray<ServiceItem>(payload, 'services');
    const products = legacyArray<ProductItem>(payload, 'products');
    const seats = legacyArray<HairyCutDatabase['seats'][number]>(payload, 'seats');

    // --- Pré-validations avant toute mutation (la transaction ne commit rien si refus) ---
    if (step === 1 && markComplete) {
      const d = data as OnboardingStep1Data;
      const finalName = d.name?.trim() || establishment.name;
      const finalPhone = d.phone?.trim() || establishment.phone;
      const finalAddress = d.address?.trim() || establishment.address;
      if (!finalName.trim() || !finalPhone.trim() || !finalAddress.trim()) {
        return fail('INVALID_PAYLOAD', 'Nom, téléphone et adresse sont requis pour valider l’étape 1.');
      }
    }
    if (step === 2 && markComplete) {
      const d = data as OnboardingStep2Data;
      const existingCount = services.filter(
        (s) => s.establishmentId === establishmentId && s.active
      ).length;
      const incoming = d.services ?? [];
      const newCount = incoming.filter(
        (s) => !s.id || !services.some((x) => x.id === s.id)
      ).length;
      if (existingCount + newCount === 0) {
        return fail('INVALID_PAYLOAD', 'Au moins une prestation active est requise pour valider l’étape 2.');
      }
    }

    const nowIso = new Date().toISOString();
    const updatedServices: ServiceItem[] = [];
    const updatedProducts: ProductItem[] = [];

    // --- Application au snapshot hérité (miroir) ---
    if (step === 1) {
      const d = data as OnboardingStep1Data;
      const nextSeatCount = clampSeatCount(d.seatCount, establishment.seatCount);
      if (d.seatCount !== undefined || d.seatLabels !== undefined) {
        const currentSeats = seats
          .filter((s) => s.establishmentId === establishmentId)
          .sort((a, b) => a.number - b.number);
        const rebuilt = Array.from({ length: nextSeatCount }, (_, idx) => {
          const existing = currentSeats[idx];
          const customLabel = d.seatLabels?.[idx]?.trim();
          if (existing) {
            return { ...existing, number: idx + 1, label: customLabel || existing.label };
          }
          return {
            id: newId(`seat_${idx + 1}`),
            establishmentId,
            number: idx + 1,
            label: customLabel || `Siège ${String(idx + 1).padStart(2, '0')}`,
            status: 'free' as const,
          };
        });
        payload.seats = [...seats.filter((s) => s.establishmentId !== establishmentId), ...rebuilt];
      }
      establishment.name = d.name?.trim() || establishment.name;
      establishment.description = d.description?.trim() ?? establishment.description;
      establishment.phone = d.phone?.trim() ?? establishment.phone;
      establishment.email = d.email?.trim() ?? establishment.email;
      establishment.commune = d.commune?.trim() || establishment.commune;
      establishment.address = d.address?.trim() || establishment.address;
      if (d.audiences) establishment.audiences = d.audiences;
      if (d.serviceCategories) establishment.serviceCategories = d.serviceCategories;
      establishment.seatCount = nextSeatCount;
      if (markComplete) establishment.onboarding.infoCompleted = true;
    }

    if (step === 2) {
      const d = data as OnboardingStep2Data;
      if (d.serviceCategories) establishment.serviceCategories = d.serviceCategories;
      for (const input of d.services ?? []) {
        const existing = input.id
          ? services.find((s) => s.id === input.id && s.establishmentId === establishmentId)
          : undefined;
        if (existing) {
          existing.name = input.name;
          existing.category = input.category;
          existing.priceXof = input.priceXof;
          existing.durationMin = input.durationMin;
          existing.description = input.description ?? existing.description;
          existing.active = input.active ?? existing.active;
          updatedServices.push(existing);
        } else {
          const created: ServiceItem = {
            id: input.id ?? newId('srv'),
            establishmentId,
            category: input.category,
            name: input.name,
            description: input.description ?? `${input.category} · ${input.durationMin} min`,
            priceXof: input.priceXof,
            durationMin: input.durationMin,
            active: input.active ?? true,
          };
          services.push(created);
          updatedServices.push(created);
        }
      }
      payload.services = services;
      if (markComplete) establishment.onboarding.servicesCompleted = true;
    }

    if (step === 3) {
      const d = data as OnboardingStep3Data;
      // Publication marketplace : uniquement si le plan de l'organisation
      // inclut la fonctionnalité (sinon le produit reste non publié).
      const step3Organization = payload.organizations.find((o) => o.id === establishment.organizationId);
      const marketplaceAllowed = step3Organization
        ? resolveServerEntitlements(payload, step3Organization).features.includes('marketplace')
        : false;
      for (const input of d.products ?? []) {
        const existing = input.id
          ? products.find((p) => p.id === input.id && p.establishmentId === establishmentId)
          : undefined;
        if (existing) {
          existing.name = input.name;
          existing.description = input.description;
          existing.category = input.category;
          existing.priceXof = input.priceXof;
          existing.stockQty = input.stockQty ?? existing.stockQty;
          existing.lowStockThreshold = input.lowStockThreshold ?? existing.lowStockThreshold;
          existing.imageUrl = input.imageUrl ?? existing.imageUrl;
          existing.publishedToMarketplace =
            (input.publishedToMarketplace ?? existing.publishedToMarketplace) && marketplaceAllowed;
          existing.updatedAt = nowIso;
          updatedProducts.push(existing);
        } else {
          const created: ProductItem = {
            id: input.id ?? newId('prd'),
            establishmentId,
            name: input.name,
            slug: `${slugify(input.name)}-${newId('').slice(0, 6)}`,
            description: input.description,
            category: input.category,
            priceXof: input.priceXof,
            stockQty: input.stockQty ?? 0,
            lowStockThreshold: input.lowStockThreshold ?? 3,
            imageUrl: input.imageUrl ?? '',
            publishedToMarketplace: (input.publishedToMarketplace ?? true) && marketplaceAllowed,
            moderationStatus: 'pending',
            rating: 0,
            reviewCount: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          products.push(created);
          updatedProducts.push(created);
        }
      }
      payload.products = products;
      if (markComplete) {
        establishment.onboarding = {
          infoCompleted: true,
          servicesCompleted: true,
          teamCompleted: true,
          hoursCompleted: true,
          cashCompleted: true,
          published: true,
        };
        establishment.isPublished = true;
      }
    }

    payload.establishments = payload.establishments.map((e) =>
      e.id === establishmentId ? establishment : e
    );

    const action = markComplete && step === 3 ? 'ONBOARDING_COMPLETED' : 'ONBOARDING_STEP_SAVED';
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action,
      entityType: 'establishment',
      entityId: establishmentId,
      details:
        step === 3 && markComplete
          ? `Onboarding terminé et salon publié par ${actor.fullName}.`
          : `Étape ${step} ${markComplete ? 'validée' : 'enregistrée'} (onboarding serveur) par ${actor.fullName}.`,
      establishmentId,
      createdAt: nowIso,
    });

    // --- Persistance relationnelle (si l'établissement existe en table) ---
    const relEst = await client.query<{ id: string }>(
      `SELECT id FROM ${NEON_SCHEMA}.establishments WHERE id = $1`,
      [establishmentId]
    );
    const hasRelationalEstablishment = relEst.rows.length > 0;

    const previousRow = hasRelationalEstablishment
      ? await loadOnboardingRow(client, establishmentId)
      : null;

    if (hasRelationalEstablishment) {
      if (step === 1) {
        await client.query(
          `UPDATE ${NEON_SCHEMA}.establishments
           SET name = $2, description = $3, phone = $4, email = $5,
               address = $6, commune = $7, seat_count = $8
           WHERE id = $1`,
          [
            establishmentId,
            establishment.name,
            establishment.description ?? '',
            establishment.phone ?? '',
            establishment.email ?? '',
            establishment.address ?? '',
            establishment.commune ?? '',
            establishment.seatCount,
          ]
        );
      }
      for (const service of updatedServices) {
        await client.query(
          `INSERT INTO ${NEON_SCHEMA}.services
             (id, establishment_id, category, name, description, price_xof, duration_min, active, popular)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE)
           ON CONFLICT (id) DO UPDATE SET
             category = EXCLUDED.category, name = EXCLUDED.name,
             description = EXCLUDED.description, price_xof = EXCLUDED.price_xof,
             duration_min = EXCLUDED.duration_min, active = EXCLUDED.active`,
          [
            service.id,
            establishmentId,
            service.category,
            service.name,
            service.description ?? '',
            service.priceXof,
            service.durationMin,
            service.active,
          ]
        );
      }
      for (const product of updatedProducts) {
        await client.query(
          `INSERT INTO ${NEON_SCHEMA}.products
             (id, establishment_id, name, slug, description, category, price_xof,
              promo_price_xof, stock_qty, low_stock_threshold, published_to_marketplace,
              moderation_status, rejection_reason, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$10,$11,NULL,NOW(),NOW())
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name, description = EXCLUDED.description,
             category = EXCLUDED.category, price_xof = EXCLUDED.price_xof,
             stock_qty = EXCLUDED.stock_qty, low_stock_threshold = EXCLUDED.low_stock_threshold,
             published_to_marketplace = EXCLUDED.published_to_marketplace,
             moderation_status = EXCLUDED.moderation_status, updated_at = NOW()`,
          [
            product.id,
            establishmentId,
            product.name,
            product.slug,
            product.description,
            product.category,
            product.priceXof,
            product.stockQty,
            product.lowStockThreshold,
            product.publishedToMarketplace,
            product.moderationStatus,
          ]
        );
      }
      if (step === 3 && markComplete) {
        await client.query(
          `UPDATE ${NEON_SCHEMA}.establishments
           SET is_published = TRUE, onboarding_status = 'COMPLETED'
           WHERE id = $1`,
          [establishmentId]
        );
      }

      const step1Completed = establishment.onboarding.infoCompleted;
      const step2Completed = establishment.onboarding.servicesCompleted;
      const step3Completed = establishment.onboarding.published;
      const completed = step1Completed && step2Completed && step3Completed;
      const currentStep = completed ? 3 : !step1Completed ? 1 : !step2Completed ? 2 : 3;
      const dataColumn = step === 1 ? 'step1_data' : step === 2 ? 'step2_data' : 'step3_data';
      const previousData =
        (step === 1 ? previousRow?.step1_data : step === 2 ? previousRow?.step2_data : previousRow?.step3_data) ??
        {};
      const mergedStepData = { ...previousData, ...(data as Record<string, unknown>) };

      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.onboarding_progress
           (establishment_id, current_step, step1_completed, step2_completed, step3_completed,
            step1_data, step2_data, step3_data, onboarding_status, completed_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,$9,$10,NOW())
         ON CONFLICT (establishment_id) DO UPDATE SET
           current_step = EXCLUDED.current_step,
           step1_completed = EXCLUDED.step1_completed,
           step2_completed = EXCLUDED.step2_completed,
           step3_completed = EXCLUDED.step3_completed,
           ${dataColumn} = EXCLUDED.${dataColumn},
           onboarding_status = EXCLUDED.onboarding_status,
           completed_at = COALESCE(${NEON_SCHEMA}.onboarding_progress.completed_at, EXCLUDED.completed_at),
           updated_at = NOW()`,
        [
          establishmentId,
          currentStep,
          step1Completed,
          step2Completed,
          step3Completed,
          JSON.stringify(step === 1 ? mergedStepData : {}),
          JSON.stringify(step === 2 ? mergedStepData : {}),
          JSON.stringify(step === 3 ? mergedStepData : {}),
          completed ? 'COMPLETED' : 'IN_PROGRESS',
          completed ? nowIso : null,
        ]
      );
      // Les colonnes stepN_completed de l'upsert sont calculées depuis l'état
      // final de l'établissement (EXCLUDED), seule la colonne de données de
      // l'étape courante est remplacée.
    }

    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action,
      entityType: 'establishment',
      entityId: establishmentId,
      details:
        step === 3 && markComplete
          ? 'Onboarding terminé et salon publié.'
          : `Étape ${step} ${markComplete ? 'validée' : 'enregistrée'} (API onboarding).`,
      establishmentId,
    });

    const finalRow = hasRelationalEstablishment
      ? await loadOnboardingRow(client, establishmentId)
      : null;
    return {
      ok: true,
      progress: deriveProgress(establishment, finalRow),
      establishment: { ...establishment },
    };
  });
}

// ---------------------------------------------------------------------------
// Disponibilités calculées côté serveur (RoaDV2 §8.2)
// ---------------------------------------------------------------------------

export interface AvailabilitySlotDto {
  startTime: string;
  endTime: string;
  staffId: string;
  staffName: string;
}

export async function getEstablishmentAvailability(
  db: Database,
  establishmentId: string,
  userId: string | null,
  date: string,
  serviceId: string,
  staffId?: string
): Promise<
  TenantResourceResult<{
    establishmentId: string;
    date: string;
    weekday: string;
    serviceId: string;
    slots: AvailabilitySlotDto[];
  }>
> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !serviceId) {
    return fail('INVALID_PAYLOAD', 'Paramètres invalides : date (YYYY-MM-DD) et serviceId requis.');
  }
  const resolved = await resolveReadableEstablishment(db, establishmentId, userId);
  if (!resolved.ok) return fail(resolved.code, resolved.message);
  const payload = resolved.payload;
  if (!payload) return fail('NOT_FOUND', 'Établissement introuvable.');

  const service = payload.services.find(
    (s) => s.id === serviceId && s.establishmentId === establishmentId && s.active
  );
  if (!service) {
    return fail('NOT_FOUND', 'Prestation introuvable ou inactive dans cet établissement.');
  }

  const estStaff = payload.staff.filter(
    (s) => s.establishmentId === establishmentId && s.active
  );
  const candidates = staffId ? estStaff.filter((s) => s.id === staffId) : estStaff;
  if (staffId && candidates.length === 0) {
    return fail('NOT_FOUND', 'Membre d’équipe introuvable ou inactif dans cet établissement.');
  }

  const occupied: OccupiedInterval[] = payload.bookings
    .filter(
      (b) =>
        b.establishmentId === establishmentId &&
        b.date === date &&
        b.status !== 'cancelled' &&
        b.status !== 'no_show'
    )
    .map((b) => ({
      id: b.id,
      date: b.date,
      startMin: timeToMinutes(b.startTime),
      endMin: timeToMinutes(b.endTime),
      staffId: b.stylistId,
    }));

  const weekday = dayNameIso(date);
  const slots: AvailabilitySlotDto[] = [];
  for (const member of candidates) {
    const found = listAvailableSlots({
      date,
      service: { name: service.name, durationMin: service.durationMin },
      openingHours: resolved.establishment.openingHours,
      staffSchedules: [],
      absences: [],
      workstations: [],
      existingBookings: occupied.filter((o) => o.staffId === member.id),
      policy: { ...DEFAULT_BOOKING_POLICY, minAdvanceMinutes: 0, maxAdvanceDays: 3650 },
      staffId: member.id,
    });
    for (const slot of found) {
      slots.push({
        startTime: slot.startTime,
        endTime: slot.endTime,
        staffId: member.id,
        staffName: member.fullName,
      });
    }
  }
  slots.sort((a, b) => a.startTime.localeCompare(b.startTime) || a.staffName.localeCompare(b.staffName));
  return { ok: true, establishmentId, date, weekday, serviceId, slots };
}

// ---------------------------------------------------------------------------
// Réservations (RoaDV2 §8) — création avec contrôle de disponibilité serveur,
// transitions d'état validées, annulation par le client ou le salon.
// ---------------------------------------------------------------------------

export interface BookingActorInput {
  userId: string | null;
  fullName: string;
  email: string;
}

export interface CreateBookingInput {
  serviceId: string;
  staffId?: string;
  date: string;
  startTime: string;
  customerName: string;
  customerPhone: string;
  notes?: string;
  /** Réservation créée par le salon pour un client enregistré. */
  customerUserId?: string;
}

function generateRefCode(prefix: string): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${num}`;
}

export function roleHasPermission(roleCode: string, permission: Parameters<typeof hasEstablishmentPermission>[1]): boolean {
  try {
    return hasEstablishmentPermission(normalizeEstablishmentRole(roleCode), permission);
  } catch {
    return false;
  }
}

/**
 * Permission effective d'un membre utilisateur : matrice du rôle, restreinte
 * par les `customPermissions` du membership quand elles sont définies
 * (non vides). Le Owner n'est jamais restreint. Convention alignée sur
 * `toAccessContext` (userAuth) : tableau vide = rôle complet.
 */
export function membershipHasPermission(
  membership: Pick<SessionMembership, 'roleCode' | 'customPermissions'>,
  permission: Parameters<typeof hasEstablishmentPermission>[1]
): boolean {
  if (!roleHasPermission(membership.roleCode, permission)) return false;
  if (membership.roleCode === 'owner') return true;
  const custom = membership.customPermissions ?? [];
  return custom.length === 0 || custom.includes(permission);
}

function occupiedIntervalsFor(
  payload: HairyCutDatabase,
  establishmentId: string,
  date: string,
  staffId: string
): OccupiedInterval[] {
  return payload.bookings
    .filter(
      (b) =>
        b.establishmentId === establishmentId &&
        b.date === date &&
        b.stylistId === staffId &&
        b.status !== 'cancelled' &&
        b.status !== 'no_show'
    )
    .map((b) => ({
      id: b.id,
      date: b.date,
      startMin: timeToMinutes(b.startTime),
      endMin: timeToMinutes(b.endTime),
      staffId: b.stylistId,
    }));
}

export async function createBooking(
  db: Database,
  establishmentId: string,
  actor: BookingActorInput | null,
  input: CreateBookingInput
): Promise<TenantResourceResult<{ booking: BookingRecord }>> {
  const customerName = input.customerName?.trim() ?? '';
  const customerPhone = input.customerPhone?.trim() ?? '';
  if (!input.serviceId || !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !/^\d{2}:\d{2}$/.test(input.startTime)) {
    return fail('INVALID_PAYLOAD', 'Date, heure ou prestation invalide.');
  }
  if (customerName.length < 2 || customerPhone.length < 6) {
    return fail('INVALID_PAYLOAD', 'Nom et téléphone du client sont requis (min. 2 / 6 caractères).');
  }

  const membership = actor?.userId ? await membershipFor(db, actor.userId, establishmentId) : null;
  if (membership && !roleHasPermission(membership.roleCode, 'bookings.create')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas créer de réservation.');
  }

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const establishment = findEstablishment(payload, establishmentId);
    if (!establishment) return fail('NOT_FOUND', 'Établissement introuvable.');
    if (!membership && !isPublicEstablishment(establishment)) {
      return fail('NOT_FOUND', 'Établissement introuvable.');
    }

    const service = payload.services.find(
      (s) => s.id === input.serviceId && s.establishmentId === establishmentId && s.active
    );
    if (!service) {
      return fail('NOT_FOUND', 'Prestation introuvable ou inactive dans cet établissement.');
    }

    const allStaff = payload.staff.filter(
      (s) => s.establishmentId === establishmentId && s.active
    );
    let candidates: StaffMember[];
    if (input.staffId) {
      const chosen = allStaff.find((s) => s.id === input.staffId);
      if (!chosen) {
        return fail('NOT_FOUND', 'Opérateur introuvable ou inactif dans cet établissement.');
      }
      candidates = [chosen];
    } else {
      candidates = allStaff.filter((s) =>
        ['stylist', 'owner', 'manager'].includes(s.role)
      );
      if (candidates.length === 0) candidates = allStaff;
    }

    const policy = { ...DEFAULT_BOOKING_POLICY, minAdvanceMinutes: 0, maxAdvanceDays: 3650 };
    let chosenStaff: StaffMember | undefined;
    let endTime = '';
    let lastReasons: string[] = [];
    for (const candidate of candidates) {
      let check: ReturnType<typeof checkSlotAvailability>;
      try {
        check = checkSlotAvailability({
          date: input.date,
          requestedStart: input.startTime,
          service: { name: service.name, durationMin: service.durationMin },
          openingHours: establishment.openingHours,
          staffSchedules: [],
          absences: [],
          workstations: [],
          existingBookings: occupiedIntervalsFor(payload, establishmentId, input.date, candidate.id),
          policy,
          staffId: candidate.id,
        });
      } catch {
        return fail('INVALID_PAYLOAD', 'Date ou heure invalide.');
      }
      if (check.available) {
        chosenStaff = candidate;
        endTime = minutesToTime(check.serviceEndMin);
        break;
      }
      lastReasons = check.reasons;
    }
    if (!chosenStaff) {
      const detail = lastReasons.length > 0 ? ` ${lastReasons.join(' ')}` : '';
      return fail('SLOT_UNAVAILABLE', `Créneau indisponible pour cette prestation.${detail}`);
    }

    const nowIso = new Date().toISOString();
    const booking: BookingRecord = {
      id: newId('bkg'),
      reference: generateRefCode('RDV'),
      establishmentId,
      customerId: membership
        ? (input.customerUserId ?? undefined)
        : actor?.userId ?? undefined,
      customerName,
      customerPhone,
      serviceId: service.id,
      serviceName: service.name,
      stylistId: chosenStaff.id,
      stylistName: chosenStaff.fullName,
      date: input.date,
      startTime: input.startTime,
      endTime,
      durationMin: service.durationMin,
      amountXof: service.priceXof,
      depositXof: 0,
      status: membership ? 'confirmed' : 'pending',
      notes: input.notes?.trim() || undefined,
      createdAt: nowIso,
    };

    const bookings = legacyArray<BookingRecord>(payload, 'bookings');
    payload.bookings = [booking, ...bookings];
    const notifications = legacyArray<HairyCutDatabase['notifications'][number]>(payload, 'notifications');
    payload.notifications = [
      {
        id: newId('ntf'),
        title: 'Nouvelle réservation',
        message: `${booking.customerName} — ${booking.serviceName} le ${booking.date} à ${booking.startTime}.`,
        channel: 'in_app',
        status: 'unread',
        target: 'salon',
        establishmentId,
        createdAt: nowIso,
      },
      ...notifications,
    ];
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: membership ? (actor?.fullName ?? 'Salon') : customerName,
      actorRole: membership?.roleCode ?? 'customer',
      action: 'BOOKING_CREATED',
      entityType: 'booking',
      entityId: booking.reference,
      details: `${booking.customerName} avec ${chosenStaff.fullName} (${booking.date} ${booking.startTime}-${booking.endTime}, créé via API serveur).`,
      establishmentId,
      createdAt: nowIso,
    });

    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.bookings
         (id, reference, establishment_id, customer_name, customer_phone, service_id, stylist_id,
          date, start_time, end_time, duration_min, amount_xof, status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        booking.id,
        booking.reference,
        establishmentId,
        booking.customerName,
        booking.customerPhone,
        booking.serviceId,
        booking.stylistId,
        booking.date,
        booking.startTime,
        booking.endTime,
        booking.durationMin,
        booking.amountXof,
        booking.status,
      ]
    );

    await savePayload(client, payload);
    return { ok: true, booking: { ...booking } };
  });
}

export async function changeBookingStatus(
  db: Database,
  bookingId: string,
  actor: TenantActor,
  status: BookingStatus,
  reason?: string
): Promise<TenantResourceResult<{ booking: BookingRecord }>> {
  const previewPayload = await loadPayload(db);
  const preview = previewPayload?.bookings.find((b) => b.id === bookingId);
  if (!preview) return fail('NOT_FOUND', 'Réservation introuvable.');

  const membership = await membershipFor(db, actor.id, preview.establishmentId);
  const isBookingCustomer = preview.customerId === actor.id;
  if (status === 'cancelled') {
    if (!membership && !isBookingCustomer) {
      return fail('FORBIDDEN', 'Accès refusé : seuls le salon et le client peuvent annuler cette réservation.');
    }
  } else {
    if (!membership) {
      return fail('FORBIDDEN', 'Accès refusé : votre compte n’appartient pas à cet établissement.');
    }
    if (!roleHasPermission(membership.roleCode, 'bookings.update')) {
      return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas modifier les réservations.');
    }
  }

  const establishmentId = preview.establishmentId;
  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const bookings = legacyArray<BookingRecord>(payload, 'bookings');
    const booking = bookings.find((b) => b.id === bookingId);
    if (!booking) return fail('NOT_FOUND', 'Réservation introuvable.');
    if (!canTransitionBooking(booking.status, status)) {
      return fail(
        'INVALID_TRANSITION',
        `Transition interdite : ${booking.status} → ${status}.`
      );
    }
    const previous = booking.status;
    booking.status = status;
    payload.bookings = bookings;
    const nowIso = new Date().toISOString();
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership?.roleCode ?? 'customer',
      action: status === 'cancelled' ? 'BOOKING_CANCELLED' : 'BOOKING_STATUS_UPDATED',
      entityType: 'booking',
      entityId: booking.reference,
      details: `Statut changé : ${previous} → ${status}.${reason?.trim() ? ` Motif : ${reason.trim()}` : ''}`,
      establishmentId,
      createdAt: nowIso,
    });
    await client.query(
      `UPDATE ${NEON_SCHEMA}.bookings SET status = $2 WHERE id = $1`,
      [bookingId, status]
    );
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership?.roleCode ?? 'customer',
      action: status === 'cancelled' ? 'BOOKING_CANCELLED' : 'BOOKING_STATUS_UPDATED',
      entityType: 'booking',
      entityId: booking.reference,
      details: `Statut réservation : ${previous} → ${status}.`,
      establishmentId,
    });
    return { ok: true, booking: { ...booking } };
  });
}

export async function listEstablishmentBookings(
  db: Database,
  establishmentId: string,
  userId: string,
  date?: string
): Promise<TenantResourceResult<{ establishmentId: string; bookings: BookingRecord[] }>> {
  const membership = await membershipFor(db, userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'bookings.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter l’agenda.');
  }
  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayload(client);
    const bookings = (payload?.bookings ?? [])
      .filter((b) => b.establishmentId === establishmentId && (!date || b.date === date))
      .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`))
      .map((b) => ({ ...b }));
    return { ok: true, establishmentId, bookings };
  });
}

export async function listMyBookings(
  db: Database,
  userId: string
): Promise<TenantResourceResult<{ bookings: BookingRecord[] }>> {
  const payload = await loadPayload(db);
  const bookings = (payload?.bookings ?? [])
    .filter((b) => b.customerId === userId)
    .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`))
    .map((b) => ({ ...b }));
  return { ok: true, bookings };
}

// ---------------------------------------------------------------------------
// Commandes marketplace (RoaDV2 §11) — prix +40 % calculés serveur à la
// création, répartition vendeurs, stock et idempotence côté serveur.
// ---------------------------------------------------------------------------

export interface CreateMarketplaceOrderInput {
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

function relationalOrderStatus(status: OrderStatus): string {
  return status.toUpperCase();
}

async function relationalEstablishmentExists(client: DbClient, establishmentId: string): Promise<boolean> {
  const res = await client.query<{ id: string }>(
    `SELECT id FROM ${NEON_SCHEMA}.establishments WHERE id = $1`,
    [establishmentId]
  );
  return res.rows.length > 0;
}

export async function createMarketplaceOrderOnServer(
  db: Database,
  actor: BookingActorInput | null,
  input: CreateMarketplaceOrderInput
): Promise<TenantResourceResult<{ order: MarketplaceOrder; idempotentReplay: boolean }>> {
  const customerName = (input.customerName?.trim() || actor?.fullName || '').trim();
  const customerPhone = (input.customerPhone?.trim() || '').trim();
  if (!input.items || input.items.length === 0) {
    return fail('INVALID_PAYLOAD', 'Votre panier est vide.');
  }
  if (customerName.length < 2) {
    return fail('INVALID_PAYLOAD', 'Nom du client requis.');
  }
  const aggregated = new Map<string, number>();
  for (const item of input.items) {
    if (!item.productId || !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 99) {
      return fail('INVALID_PAYLOAD', 'Ligne de panier invalide.');
    }
    aggregated.set(item.productId, (aggregated.get(item.productId) ?? 0) + item.qty);
  }

  const preview = await loadPayload(db);
  if (!preview) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
  if (input.idempotencyKey && preview.idempotencyKeys.includes(input.idempotencyKey)) {
    const existing = preview.orders.find((o) => o.idempotencyKey === input.idempotencyKey);
    if (existing) return { ok: true, order: existing, idempotentReplay: true };
  }
  const vendorIds = new Set<string>();
  for (const productId of aggregated.keys()) {
    const product = preview.products.find((p) => p.id === productId);
    if (product) vendorIds.add(product.establishmentId);
  }
  const tenantIds = vendorIds.size > 0 ? [...vendorIds] : ['__none__'];

  return db.withTenantContext(tenantIds, async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

    if (input.idempotencyKey && payload.idempotencyKeys.includes(input.idempotencyKey)) {
      const existing = payload.orders.find((o) => o.idempotencyKey === input.idempotencyKey);
      if (existing) return { ok: true, order: existing, idempotentReplay: true };
    }

    const commRate = payload.platformSettings?.marketplaceCommissionRate ?? 40;
    const deliveryFeeXof =
      input.fulfillmentMode === 'seller_delivery' ? (payload.platformSettings?.deliveryFeeXof ?? 0) : 0;

    // Validation complète avant toute mutation.
    interface ValidatedLine {
      product: ProductItem;
      establishment: Establishment;
      qty: number;
      vendorUnitPriceXof: number;
      unitPriceXof: number;
      platformCommissionXof: number;
    }
    const lines: ValidatedLine[] = [];
    for (const [productId, qty] of aggregated.entries()) {
      const product = payload.products.find((p) => p.id === productId);
      if (!product) return fail('NOT_FOUND', 'Un produit du panier est introuvable.');
      if (!product.publishedToMarketplace || product.moderationStatus !== 'approved') {
        return fail('PRODUCT_UNAVAILABLE', `Produit indisponible à la vente : ${product.name}.`);
      }
      if (product.stockQty < qty) {
        return fail('INSUFFICIENT_STOCK', `Stock insuffisant pour ${product.name} (disponible : ${product.stockQty}).`);
      }
      const establishment = findEstablishment(payload, product.establishmentId);
      if (!establishment) return fail('NOT_FOUND', 'Salon vendeur introuvable.');
      const vendorUnitPriceXof = Math.round(product.promoPriceXof ?? product.priceXof);
      const priced = computeMarketplacePrice(vendorUnitPriceXof, { markupPercent: commRate, version: 1 });
      lines.push({
        product,
        establishment,
        qty,
        vendorUnitPriceXof,
        unitPriceXof: priced.publicPriceXof,
        platformCommissionXof: priced.markupXof * qty,
      });
    }

    // Code promo (même calcul que le checkout local) : validé sur le
    // snapshot chargé pour mise à jour, avant toute mutation.
    let couponQuote: CouponQuote | null = null;
    let loyaltyQuote: LoyaltyQuote | null = null;
    const requestedCouponCode = input.couponCode ? normalizeCouponCode(input.couponCode) : '';
    if (requestedCouponCode && (input.loyaltyPointsToUse ?? 0) > 0) {
      return fail(
        'INVALID_LOYALTY_REDEMPTION',
        'Le code promo et les points de fidélité ne se cumulent pas sur une même commande.'
      );
    }
    if (requestedCouponCode) {
      const result = quoteCoupon(
        payload,
        lines.map((line) => ({
          productId: line.product.id,
          establishmentId: line.establishment.id,
          qty: line.qty,
          lineTotalXof: line.unitPriceXof * line.qty,
        })),
        requestedCouponCode,
        new Date().toISOString()
      );
      if (!result.ok) return fail('INVALID_COUPON', result.reason);
      couponQuote = result.quote;
    }
    if (!couponQuote && (input.loyaltyPointsToUse ?? 0) > 0) {
      const loyaltyResult = quoteLoyaltyRedemption(
        payload,
        { customerUserId: actor?.userId ?? undefined, customerPhone, customerName },
        lines.map((line) => ({
          productId: line.product.id,
          establishmentId: line.establishment.id,
          qty: line.qty,
          lineTotalXof: line.unitPriceXof * line.qty,
        })),
        input.loyaltyPointsToUse ?? 0
      );
      if (!loyaltyResult.ok) return fail('INVALID_LOYALTY_REDEMPTION', loyaltyResult.reason);
      loyaltyQuote = loyaltyResult.quote;
    }

    const nowIso = new Date().toISOString();
    const orderId = newId('ord');
    const orderRef = generateRefCode('CMD');
    const products = legacyArray<ProductItem>(payload, 'products');
    const movements = legacyArray<HairyCutDatabase['inventoryMovements'][number]>(payload, 'inventoryMovements');

    const stockAlerts: Array<NonNullable<ReturnType<typeof buildStockAlertNotification>>> = [];
    const byVendor = new Map<string, MarketplaceOrder['subOrders'][number]['items']>();
    for (const [lineIndex, line] of lines.entries()) {
      const idx = products.findIndex((p) => p.id === line.product.id);
      products[idx] = { ...line.product, stockQty: line.product.stockQty - line.qty, updatedAt: nowIso };
      const stockAlert = buildStockAlertNotification({
        product: line.product,
        prevQty: line.product.stockQty,
        newQty: line.product.stockQty - line.qty,
        id: newId('ntf'),
        nowIso,
      });
      if (stockAlert) stockAlerts.push(stockAlert);
      movements.unshift({
        id: newId('mov'),
        establishmentId: line.establishment.id,
        productId: line.product.id,
        productName: line.product.name,
        type: 'sale',
        deltaQty: -line.qty,
        resultingQty: line.product.stockQty - line.qty,
        reason: `Commande marketplace ${orderRef} (API serveur)`,
        referenceId: orderId,
        operatorName: customerName,
        createdAt: nowIso,
      });
      const lineDiscountXof =
        couponQuote?.allocations[lineIndex]?.discountXof ??
        loyaltyQuote?.allocations[lineIndex]?.discountXof ??
        0;
      const lineAmounts = discountLineAmounts({
        lineTotalXof: line.unitPriceXof * line.qty,
        platformCommissionXof: line.platformCommissionXof,
        discountXof: lineDiscountXof,
      });
      const list = byVendor.get(line.establishment.id) ?? [];
      list.push({
        productId: line.product.id,
        productName: line.product.name,
        establishmentId: line.establishment.id,
        establishmentName: line.establishment.name,
        vendorUnitPriceXof: line.vendorUnitPriceXof,
        unitPriceXof: line.unitPriceXof,
        qty: line.qty,
        lineTotalXof: lineAmounts.discountedLineTotalXof,
        commissionRatePercent: commRate,
        platformCommissionXof: lineAmounts.discountedCommissionXof,
        discountXof: lineDiscountXof > 0 ? lineDiscountXof : undefined,
      });
      byVendor.set(line.establishment.id, list);
    }

    const subOrders: VendorSubOrder[] = [];
    let letterCode = 65;
    for (const [estId, items] of byVendor.entries()) {
      const establishment = findEstablishment(payload, estId)!;
      const subtotalXof = items.reduce((sum, i) => sum + i.lineTotalXof, 0);
      const platformCommissionXof = items.reduce((sum, i) => sum + i.platformCommissionXof, 0);
      subOrders.push({
        id: newId('sub'),
        parentOrderId: orderId,
        reference: `${orderRef}-${String.fromCharCode(letterCode++)}`,
        establishmentId: estId,
        establishmentName: establishment.name,
        items,
        subtotalXof,
        platformCommissionXof,
        vendorNetXof: subtotalXof - platformCommissionXof,
        discountXof: items.reduce((sum, i) => sum + (i.discountXof ?? 0), 0),
        status: 'pending',
        fulfillmentMode: input.fulfillmentMode,
        updatedAt: nowIso,
      });
    }

    const subtotalXof = subOrders.reduce((sum, s) => sum + s.subtotalXof, 0);
    const platformCommissionXof = subOrders.reduce((sum, s) => sum + s.platformCommissionXof, 0);
    const order: MarketplaceOrder = {
      id: orderId,
      reference: orderRef,
      customerUserId: actor?.userId ?? 'usr_client_1',
      customerName,
      customerPhone,
      deliveryAddress:
        input.fulfillmentMode === 'pickup' ? 'Retrait en salon' : (input.deliveryAddress?.trim() ?? ''),
      fulfillmentMode: input.fulfillmentMode,
      paymentMethod: input.paymentMethod,
      paymentStatus: 'pending_verification',
      subtotalXof,
      deliveryFeeXof,
      totalXof: subtotalXof + deliveryFeeXof,
      platformCommissionXof,
      couponCode: couponQuote ? couponQuote.coupon.code : undefined,
      discountXof: couponQuote ? couponQuote.discountXof : loyaltyQuote?.discountXof,
      loyaltyPointsUsed: loyaltyQuote ? loyaltyQuote.pointsUsed : undefined,
      loyaltyDiscountXof: loyaltyQuote ? loyaltyQuote.discountXof : undefined,
      subOrders,
      idempotencyKey: input.idempotencyKey,
      createdAt: nowIso,
    };

    if (couponQuote) {
      payload.marketplaceCoupons = (payload.marketplaceCoupons ?? []).map((coupon) =>
        coupon.id === couponQuote!.coupon.id
          ? { ...coupon, usedCount: coupon.usedCount + 1 }
          : coupon
      );
    }
    if (loyaltyQuote) {
      const posted = postLoyaltyTransaction({
        accounts: payload.loyaltyAccounts ?? [],
        transactions: payload.loyaltyTransactions ?? [],
        identity: { customerUserId: actor?.userId ?? undefined, customerPhone, customerName },
        customerKey: loyaltyCustomerKey({ customerUserId: actor?.userId ?? undefined, customerPhone, customerName }),
        deltaPoints: -loyaltyQuote.pointsUsed,
        type: 'redeem',
        label: `Points échangés — commande ${orderRef}`,
        orderId,
        reference: orderRef,
        id: newId('loy'),
        nowIso,
      });
      payload.loyaltyAccounts = posted.accounts;
      payload.loyaltyTransactions = posted.transactions;
    }
    payload.products = products;
    payload.inventoryMovements = movements;
    payload.orders = [order, ...legacyArray<MarketplaceOrder>(payload, 'orders')];
    const notifications = legacyArray<HairyCutDatabase['notifications'][number]>(payload, 'notifications');
    payload.notifications = [
      ...stockAlerts,
      ...subOrders.map((so) => ({
        id: newId('ntf'),
        title: 'Nouvelle commande vendeur',
        message: `${so.reference} (${so.subtotalXof} FCFA) reçue de ${order.customerName}.`,
        channel: 'in_app' as const,
        status: 'unread' as const,
        target: 'salon' as const,
        establishmentId: so.establishmentId,
        createdAt: nowIso,
      })),
      ...notifications,
    ];
    if (input.idempotencyKey) {
      payload.idempotencyKeys = [...payload.idempotencyKeys, input.idempotencyKey];
    }
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: customerName,
      actorRole: 'customer',
      action: 'MARKETPLACE_ORDER_CREATED',
      entityType: 'order',
      entityId: order.reference,
      details: `${subOrders.length} sous-commande(s) vendeur, total ${order.totalXof} FCFA (commission plateforme serveur +${commRate} % : ${platformCommissionXof} FCFA)${couponQuote ? ` — code promo ${couponQuote.coupon.code} : −${couponQuote.discountXof} FCFA` : ''}.`,
      createdAt: nowIso,
    });

    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.marketplace_orders
         (id, reference, customer_user_id, customer_name, fulfillment_mode, payment_method,
          payment_status, subtotal_xof, delivery_fee_xof, total_xof, platform_commission_xof, idempotency_key, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        order.id,
        order.reference,
        order.customerUserId,
        order.customerName,
        order.fulfillmentMode,
        order.paymentMethod,
        order.paymentStatus,
        order.subtotalXof,
        order.deliveryFeeXof,
        order.totalXof,
        order.platformCommissionXof,
        order.idempotencyKey ?? null,
      ]
    );
    for (const sub of subOrders) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.marketplace_vendor_sub_orders
           (id, parent_order_id, reference, establishment_id, subtotal_xof, platform_commission_xof, vendor_net_xof, status, fulfillment_mode, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
         ON CONFLICT (id) DO NOTHING`,
        [
          sub.id,
          sub.parentOrderId,
          sub.reference,
          sub.establishmentId,
          sub.subtotalXof,
          sub.platformCommissionXof,
          sub.vendorNetXof,
          relationalOrderStatus(sub.status),
          sub.fulfillmentMode,
        ]
      );
    }
    for (const line of lines) {
      await client.query(
        `UPDATE ${NEON_SCHEMA}.products SET stock_qty = stock_qty - $2, updated_at = NOW() WHERE id = $1`,
        [line.product.id, line.qty]
      );
    }

    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: customerName,
      actorRole: 'customer',
      action: 'MARKETPLACE_ORDER_CREATED',
      entityType: 'order',
      entityId: order.reference,
      details: `${subOrders.length} sous-commande(s) vendeur, total ${order.totalXof} FCFA (prix serveur)${couponQuote ? ` — code promo ${couponQuote.coupon.code} : −${couponQuote.discountXof} FCFA` : ''}.`,
      establishmentId: subOrders[0]?.establishmentId ?? vendorIds.values().next().value ?? '',
    });
    return { ok: true, order, idempotentReplay: false };
  });
}

function filteredOrderForVendor(order: MarketplaceOrder, establishmentId: string): MarketplaceOrder {
  const subOrders = order.subOrders.filter((s) => s.establishmentId === establishmentId);
  const subtotalXof = subOrders.reduce((sum, s) => sum + s.subtotalXof, 0);
  const platformCommissionXof = subOrders.reduce((sum, s) => sum + s.platformCommissionXof, 0);
  const deliveryFeeXof = subOrders.length === order.subOrders.length ? order.deliveryFeeXof : 0;
  const discountXof = subOrders.reduce((sum, sub) => sum + (sub.discountXof ?? 0), 0);
  return {
    ...order,
    subOrders,
    subtotalXof,
    platformCommissionXof,
    deliveryFeeXof,
    totalXof: subtotalXof + deliveryFeeXof,
    discountXof: discountXof > 0 ? discountXof : undefined,
    couponCode: discountXof > 0 ? order.couponCode : undefined,
  };
}

export async function getOrderForViewer(
  db: Database,
  orderId: string,
  userId: string | null
): Promise<TenantResourceResult<{ order: MarketplaceOrder }>> {
  const payload = await loadPayload(db);
  const order = payload?.orders.find((o) => o.id === orderId);
  if (!order) return fail('NOT_FOUND', 'Commande introuvable.');
  if (userId && order.customerUserId === userId) {
    return { ok: true, order: structuredClone(order) };
  }
  if (!userId) return fail('NOT_FOUND', 'Commande introuvable.');
  const memberships = await getMembershipsForUser(db, userId);
  const vendorEst = memberships.find((m) =>
    order.subOrders.some((s) => s.establishmentId === m.establishmentId)
  );
  if (!vendorEst) return fail('NOT_FOUND', 'Commande introuvable.');
  return { ok: true, order: filteredOrderForVendor(structuredClone(order), vendorEst.establishmentId) };
}

export async function listMyOrders(
  db: Database,
  userId: string
): Promise<TenantResourceResult<{ orders: MarketplaceOrder[] }>> {
  const payload = await loadPayload(db);
  const orders = (payload?.orders ?? [])
    .filter((o) => o.customerUserId === userId)
    .map((o) => structuredClone(o));
  return { ok: true, orders };
}

export async function listVendorOrders(
  db: Database,
  establishmentId: string,
  userId: string
): Promise<TenantResourceResult<{ establishmentId: string; orders: MarketplaceOrder[] }>> {
  const membership = await membershipFor(db, userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayload(client);
    const orders = (payload?.orders ?? [])
      .filter((o) => o.subOrders.some((s) => s.establishmentId === establishmentId))
      .map((o) => filteredOrderForVendor(structuredClone(o), establishmentId));
    return { ok: true, establishmentId, orders };
  });
}

const SUBORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready', 'shipped', 'cancelled'],
  ready: ['shipped', 'delivered', 'cancelled'],
  shipped: ['delivered'],
  delivered: ['return_requested', 'refunded'],
  return_requested: ['refunded', 'delivered'],
  cancelled: [],
  refunded: [],
};

const SUBORDER_STATUS_LABELS_FR: Record<OrderStatus, string> = {
  pending: 'En attente',
  confirmed: 'Confirmée',
  preparing: 'En préparation',
  ready: 'Prête',
  shipped: 'Expédiée',
  delivered: 'Livrée',
  return_requested: 'Retour demandé',
  cancelled: 'Annulée',
  refunded: 'Remboursée',
};

async function ensureDeliveryForSubOrder(
  client: DbClient,
  order: MarketplaceOrder,
  sub: VendorSubOrder,
  actor: TenantActor,
  status: OrderStatus,
  previousStatus: OrderStatus
): Promise<void> {
  if (order.fulfillmentMode !== 'seller_delivery') return;
  if (status !== 'shipped' && status !== 'delivered') return;
  if (!(await relationalEstablishmentExists(client, sub.establishmentId))) return;

  const existing = await client.query<{ id: string; establishment_id: string }>(
    `SELECT id, establishment_id FROM ${NEON_SCHEMA}.deliveries WHERE order_id = $1`,
    [order.id]
  );
  let deliveryId = existing.rows[0]?.id;
  const deliveryStatus = status === 'delivered' ? 'DELIVERED' : 'OUT_FOR_DELIVERY';
  if (!deliveryId) {
    deliveryId = newId('del');
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.deliveries
         (id, order_id, establishment_id, status, fee_xof, recipient_name, recipient_phone,
          delivery_address, delivered_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),NOW())
       ON CONFLICT (order_id) DO NOTHING`,
      [
        deliveryId,
        order.id,
        sub.establishmentId,
        deliveryStatus,
        order.deliveryFeeXof,
        order.customerName,
        order.customerPhone,
        order.deliveryAddress,
        status === 'delivered' ? new Date().toISOString() : null,
      ]
    );
    const after = await client.query<{ id: string }>(
      `SELECT id FROM ${NEON_SCHEMA}.deliveries WHERE order_id = $1`,
      [order.id]
    );
    deliveryId = after.rows[0]?.id ?? deliveryId;
  } else if (existing.rows[0].establishment_id === sub.establishmentId) {
    await client.query(
      `UPDATE ${NEON_SCHEMA}.deliveries
       SET status = $2, delivered_at = CASE WHEN $2 = 'DELIVERED' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
           updated_at = NOW()
       WHERE id = $1`,
      [deliveryId, deliveryStatus]
    );
  }
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.delivery_events
       (id, establishment_id, delivery_id, from_status, to_status, actor_user_id, note, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())
     ON CONFLICT (id) DO NOTHING`,
    [
      newId('dlev'),
      sub.establishmentId,
      deliveryId,
      relationalOrderStatus(previousStatus),
      deliveryStatus,
      actor.id,
      `Avancement vendeur ${sub.reference} → ${status} (API serveur).`,
    ]
  );
}

export async function updateSubOrderStatus(
  db: Database,
  orderId: string,
  subOrderId: string,
  actor: TenantActor,
  status: OrderStatus
): Promise<TenantResourceResult<{ order: MarketplaceOrder; subOrder: VendorSubOrder }>> {
  const previewPayload = await loadPayload(db);
  const previewOrder = previewPayload?.orders.find((o) => o.id === orderId);
  const previewSub = previewOrder?.subOrders.find((s) => s.id === subOrderId);
  if (!previewOrder || !previewSub) return fail('NOT_FOUND', 'Sous-commande introuvable.');
  const establishmentId = previewSub.establishmentId;
  const membership = await membershipFor(db, actor.id, establishmentId);
  if (!membership) {
    return fail('FORBIDDEN', 'Accès refusé : seuls les membres du salon vendeur peuvent faire avancer cette sous-commande.');
  }

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const orders = legacyArray<MarketplaceOrder>(payload, 'orders');
    const order = orders.find((o) => o.id === orderId);
    const sub = order?.subOrders.find((s) => s.id === subOrderId);
    if (!order || !sub) return fail('NOT_FOUND', 'Sous-commande introuvable.');
    if (!(SUBORDER_TRANSITIONS[sub.status] ?? []).includes(status)) {
      return fail('INVALID_TRANSITION', `Transition interdite pour la sous-commande : ${sub.status} → ${status}.`);
    }
    // Dropshipping : préparation bloquée sans disponibilité vérifiée
    // (webmaster ou confirmation du salon) — parité avec le store client.
    if (status === 'preparing' && sub.availabilityOutcome !== 'available') {
      return fail(
        'INVALID_TRANSITION',
        'Disponibilité non vérifiée : la boutique doit d’abord être contactée pour confirmer le stock avant la préparation.'
      );
    }
    const previous = sub.status;
    if (status === 'confirmed' && sub.availabilityOutcome !== 'available') {
      sub.availabilityOutcome = 'available';
      sub.availabilityCheckedAt = new Date().toISOString();
      sub.availabilityCheckedBy = actor.fullName;
      sub.availabilityNote = 'Confirmée par le salon vendeur.';
    }
    sub.status = status;
    sub.updatedAt = new Date().toISOString();
    payload.orders = orders;

    // Annulation : restitution du stock (payload + table relationnelle) —
    // parité avec `updateVendorSubOrderStatus` côté client.
    if (status === 'cancelled') {
      const products = legacyArray<ProductItem>(payload, 'products');
      const movements = legacyArray<HairyCutDatabase['inventoryMovements'][number]>(payload, 'inventoryMovements');
      for (const item of sub.items) {
        const idx = products.findIndex((prod) => prod.id === item.productId);
        if (idx !== -1) {
          const resultingQty = products[idx].stockQty + item.qty;
          products[idx] = { ...products[idx], stockQty: resultingQty, updatedAt: sub.updatedAt };
          movements.unshift({
            id: newId('mov'),
            establishmentId: sub.establishmentId,
            productId: item.productId,
            productName: item.productName,
            type: 'return',
            deltaQty: item.qty,
            resultingQty,
            reason: `Annulation sous-commande ${sub.reference} (stock restitué, API serveur)`,
            referenceId: order.id,
            operatorName: actor.fullName,
            createdAt: sub.updatedAt,
          });
        }
        await client.query(
          `UPDATE ${NEON_SCHEMA}.products SET stock_qty = stock_qty + $2, updated_at = NOW() WHERE id = $1`,
          [item.productId, item.qty]
        );
      }
      payload.inventoryMovements = movements;
    }

    // Client notifié à chaque avancement de sa sous-commande.
    const notifications = legacyArray<HairyCutDatabase['notifications'][number]>(payload, 'notifications');
    notifications.unshift({
      id: newId('notif'),
      title: 'Commande mise à jour',
      message: `Sous-commande ${sub.reference} : ${SUBORDER_STATUS_LABELS_FR[status]}.`,
      channel: 'in_app',
      status: 'unread',
      target: 'customer',
      userId: order.customerUserId,
      establishmentId,
      createdAt: sub.updatedAt,
    });
    payload.notifications = notifications;

    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'SUBORDER_STATUS_UPDATED',
      entityType: 'sub_order',
      entityId: sub.reference,
      details: `Statut sous-commande : ${previous} → ${status} (API serveur).`,
      establishmentId,
      createdAt: sub.updatedAt,
    });

    await client.query(
      `UPDATE ${NEON_SCHEMA}.marketplace_vendor_sub_orders SET status = $2, updated_at = NOW() WHERE id = $1`,
      [subOrderId, relationalOrderStatus(status)]
    );
    if (status === 'delivered' && !sub.loyaltyCreditedAt) {
      const points = computeEarnedPoints(sub.subtotalXof, resolveLoyaltySettings(payload));
      sub.loyaltyCreditedAt = sub.updatedAt;
      sub.loyaltyPointsCredited = points;
      if (points > 0) {
        const identity = {
          customerUserId: order.customerUserId,
          customerPhone: order.customerPhone,
          customerName: order.customerName,
        };
        const posted = postLoyaltyTransaction({
          accounts: payload.loyaltyAccounts ?? [],
          transactions: payload.loyaltyTransactions ?? [],
          identity,
          customerKey: loyaltyCustomerKey(identity),
          deltaPoints: points,
          type: 'earn',
          label: `Points boutique — ${sub.reference}`,
          orderId: order.id,
          subOrderId: sub.id,
          reference: sub.reference,
          id: newId('loy'),
          nowIso: sub.updatedAt,
        });
        payload.loyaltyAccounts = posted.accounts;
        payload.loyaltyTransactions = posted.transactions;
        const notificationsAfterEarn = legacyArray<HairyCutDatabase['notifications'][number]>(payload, 'notifications');
        notificationsAfterEarn.unshift({
          id: newId('notif'),
          title: 'Points fidélité crédités',
          message: `+${points} pts pour la commande ${order.reference} — solde boutique : ${posted.account.balancePoints} pts.`,
          channel: 'in_app',
          status: 'unread',
          target: 'customer',
          userId: order.customerUserId,
          establishmentId,
          createdAt: sub.updatedAt,
        });
        payload.notifications = notificationsAfterEarn;
        appendLegacyAudit(payload, {
          id: newId('aud'),
          actorName: actor.fullName,
          actorRole: membership.roleCode,
          action: 'LOYALTY_POINTS_EARNED',
          entityType: 'sub_order',
          entityId: sub.reference,
          details: `+${points} pts crédités pour la livraison de ${sub.reference} (solde boutique : ${posted.account.balancePoints} pts, API serveur).`,
          establishmentId,
          createdAt: sub.updatedAt,
        });
      }
    }
    await ensureDeliveryForSubOrder(client, order, sub, actor, status, previous);

    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'SUBORDER_STATUS_UPDATED',
      entityType: 'sub_order',
      entityId: sub.reference,
      details: `Statut sous-commande : ${previous} → ${status}.`,
      establishmentId,
    });
    return { ok: true, order: filteredOrderForVendor(structuredClone(order), establishmentId), subOrder: { ...sub } };
  });
}

// ---------------------------------------------------------------------------
// Encaissements, livraisons et règlements vendeurs (RoaDV2 §13.5, §13.6, §13.4)
// ---------------------------------------------------------------------------

export interface RecordPaymentInput {
  method: Exclude<PaymentMethod, 'combined'>;
  collectedXof?: number;
  transactionReference?: string;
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

function subOrderPaidIds(payload: HairyCutDatabase): Set<string> {
  return new Set(
    payload.auditLogs
      .filter((a) => a.action === 'PAYMENT_RECORDED' && a.entityType === 'sub_order')
      .map((a) => a.entityId)
  );
}

export async function recordSubOrderPayment(
  db: Database,
  orderId: string,
  subOrderId: string,
  actor: TenantActor,
  input: RecordPaymentInput
): Promise<TenantResourceResult<{ payment: SubOrderPaymentDto; order: MarketplaceOrder }>> {
  const previewPayload = await loadPayload(db);
  const previewOrder = previewPayload?.orders.find((o) => o.id === orderId);
  const previewSub = previewOrder?.subOrders.find((s) => s.id === subOrderId);
  if (!previewOrder || !previewSub) return fail('NOT_FOUND', 'Sous-commande introuvable.');
  const establishmentId = previewSub.establishmentId;
  const membership = await membershipFor(db, actor.id, establishmentId);
  if (!membership) {
    return fail('FORBIDDEN', 'Accès refusé : seuls les membres du salon vendeur peuvent encaisser cette sous-commande.');
  }

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const orders = legacyArray<MarketplaceOrder>(payload, 'orders');
    const order = orders.find((o) => o.id === orderId);
    const sub = order?.subOrders.find((s) => s.id === subOrderId);
    if (!order || !sub) return fail('NOT_FOUND', 'Sous-commande introuvable.');

    const expectedAmountXof = sub.subtotalXof;
    const collectedAmountXof = input.collectedXof ?? expectedAmountXof;
    if (!Number.isInteger(collectedAmountXof) || collectedAmountXof < expectedAmountXof) {
      return fail(
        'INVALID_PAYLOAD',
        `Montant encaissé insuffisant : ${collectedAmountXof} FCFA reçu, ${expectedAmountXof} FCFA attendus pour ${sub.reference}.`
      );
    }
    if (subOrderPaidIds(payload).has(sub.id)) {
      return fail('INVALID_TRANSITION', `Paiement déjà enregistré pour ${sub.reference}.`);
    }

    const paymentId = newId('pay');
    const nowIso = new Date().toISOString();
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'PAYMENT_RECORDED',
      entityType: 'sub_order',
      entityId: sub.id,
      details: `Encaissement ${collectedAmountXof} FCFA (${input.method}) pour ${sub.reference}${input.transactionReference?.trim() ? `, réf. ${input.transactionReference.trim()}` : ''} (API serveur).`,
      establishmentId,
      createdAt: nowIso,
    });
    const paidIds = subOrderPaidIds(payload);
    if (order.subOrders.every((s) => paidIds.has(s.id))) {
      order.paymentStatus = 'confirmed';
    }
    payload.orders = orders;

    const relOrder = await client.query<{ id: string }>(
      `SELECT id FROM ${NEON_SCHEMA}.marketplace_orders WHERE id = $1`,
      [orderId]
    );
    if (relOrder.rows.length > 0) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.payments
           (id, order_id, establishment_id, expected_amount_xof, collected_amount_xof, method,
            transaction_reference, status, collected_by, collected_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'CONFIRMED',$8,NOW(),NOW())
         ON CONFLICT (id) DO NOTHING`,
        [
          paymentId,
          orderId,
          establishmentId,
          expectedAmountXof,
          collectedAmountXof,
          input.method,
          input.transactionReference?.trim() || null,
          actor.fullName,
        ]
      );
    }

    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'PAYMENT_RECORDED',
      entityType: 'sub_order',
      entityId: sub.id,
      details: `Encaissement ${collectedAmountXof} FCFA (${input.method}) pour ${sub.reference}.`,
      establishmentId,
    });
    return {
      ok: true,
      payment: {
        id: paymentId,
        orderId,
        subOrderId: sub.id,
        expectedAmountXof,
        collectedAmountXof,
        method: input.method,
        status: 'CONFIRMED',
      },
      order: filteredOrderForVendor(structuredClone(order), establishmentId),
    };
  });
}

export interface SettlementDto {
  id: string;
  reference: string;
  establishmentId: string;
  status: string;
  vendorReferenceTotalXof: number;
  platformMarkupTotalXof: number;
  netPayableXof: number;
  /** Montant déjà reversé au vendeur (rapprochement, migration 005). */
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

async function requireSettlementManager(
  db: Database,
  establishmentId: string,
  actor: TenantActor
): Promise<{ membership: SessionMembership } | { error: TenantResourceResult<never> }> {
  const membership = await membershipFor(db, actor.id, establishmentId);
  if (!membership) return { error: fail('NOT_FOUND', 'Établissement introuvable.') };
  let role = '';
  try {
    role = normalizeEstablishmentRole(membership.roleCode);
  } catch {
    role = '';
  }
  if (role !== 'owner' && role !== 'manager') {
    return {
      error: fail('FORBIDDEN', 'Accès refusé : seuls le propriétaire et le manager peuvent gérer les règlements.'),
    };
  }
  return { membership };
}

export async function createSettlement(
  db: Database,
  establishmentId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ settlement: SettlementDto }>> {
  const gate = await requireSettlementManager(db, establishmentId, actor);
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    if (!(await relationalEstablishmentExists(client, establishmentId))) {
      return fail('NOT_FOUND', 'Établissement introuvable dans le référentiel relationnel.');
    }
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

    const settled = await client.query<{ order_id: string }>(
      `SELECT order_id FROM ${NEON_SCHEMA}.settlement_items WHERE establishment_id = $1`,
      [establishmentId]
    );
    const settledOrderIds = new Set(settled.rows.map((r) => r.order_id));
    const paidIds = subOrderPaidIds(payload);

    interface Candidate { order: MarketplaceOrder; sub: VendorSubOrder }
    const candidates: Candidate[] = [];
    for (const order of payload.orders) {
      for (const sub of order.subOrders) {
        if (sub.establishmentId !== establishmentId) continue;
        if (sub.status !== 'delivered') continue;
        if (settledOrderIds.has(order.id)) continue;
        let paid = paidIds.has(sub.id);
        if (!paid) {
          const relPaid = await client.query<{ id: string }>(
            `SELECT id FROM ${NEON_SCHEMA}.payments
             WHERE order_id = $1 AND establishment_id = $2 AND status = 'CONFIRMED' LIMIT 1`,
            [order.id, establishmentId]
          );
          paid = relPaid.rows.length > 0;
        }
        if (paid) candidates.push({ order, sub });
      }
    }
    if (candidates.length === 0) {
      return fail('INVALID_TRANSITION', 'Aucune sous-commande livrée et payée en attente de règlement.');
    }

    const vendorReferenceTotalXof = candidates.reduce((sum, c) => sum + c.sub.subtotalXof, 0);
    const platformMarkupTotalXof = candidates.reduce((sum, c) => sum + c.sub.platformCommissionXof, 0);
    const netPayableXof = candidates.reduce((sum, c) => sum + c.sub.vendorNetXof, 0);

    let reference = generateRefCode('REG');
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const dup = await client.query<{ id: string }>(
        `SELECT id FROM ${NEON_SCHEMA}.settlements WHERE reference = $1`,
        [reference]
      );
      if (dup.rows.length === 0) break;
      reference = generateRefCode('REG');
    }

    const settlementId = newId('stl');
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.settlements
         (id, establishment_id, reference, status, vendor_reference_total_xof, platform_markup_total_xof,
          delivery_fee_xof, payment_fee_xof, deductions_xof, net_payable_xof, already_settled_xof, created_at)
       VALUES ($1,$2,$3,'READY_FOR_SETTLEMENT',$4,$5,0,0,0,$6,0,NOW())`,
      [settlementId, establishmentId, reference, vendorReferenceTotalXof, platformMarkupTotalXof, netPayableXof]
    );
    for (const candidate of candidates) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.settlement_items
           (id, establishment_id, settlement_id, order_id, vendor_reference_xof, markup_xof, fees_xof, refunds_xof, net_xof, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,0,0,$7,NOW())
         ON CONFLICT (id) DO NOTHING`,
        [
          newId('sti'),
          establishmentId,
          settlementId,
          candidate.order.id,
          candidate.sub.subtotalXof,
          candidate.sub.platformCommissionXof,
          candidate.sub.vendorNetXof,
        ]
      );
    }

    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'SETTLEMENT_CREATED',
      entityType: 'settlement',
      entityId: reference,
      details: `Règlement ${reference} créé : net vendeur ${netPayableXof} FCFA sur ${candidates.length} sous-commande(s) livrée(s) et payée(s).`,
      establishmentId,
      createdAt: new Date().toISOString(),
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'SETTLEMENT_CREATED',
      entityType: 'settlement',
      entityId: reference,
      details: `Règlement ${reference} : net ${netPayableXof} FCFA (${candidates.length} sous-commande(s)).`,
      establishmentId,
    });

    return {
      ok: true,
      settlement: {
        id: settlementId,
        reference,
        establishmentId,
        status: 'READY_FOR_SETTLEMENT',
        vendorReferenceTotalXof,
        platformMarkupTotalXof,
        netPayableXof,
        alreadySettledXof: 0,
        settledAt: null,
        proofReference: null,
        paidMethod: null,
        items: candidates.map((c) => ({
          orderId: c.order.id,
          subOrderId: c.sub.id,
          subOrderReference: c.sub.reference,
          vendorReferenceXof: c.sub.subtotalXof,
          markupXof: c.sub.platformCommissionXof,
          netXof: c.sub.vendorNetXof,
        })),
      },
    };
  });
}

export async function listSettlements(
  db: Database,
  establishmentId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ establishmentId: string; settlements: SettlementDto[] }>> {
  const gate = await requireSettlementManager(db, establishmentId, actor);
  if ('error' in gate) return gate.error;
  return db.withTenantContext([establishmentId], async (client) => {
    const res = await client.query<{
      id: string;
      reference: string;
      status: string;
      vendor_reference_total_xof: number;
      platform_markup_total_xof: number;
      net_payable_xof: number;
      already_settled_xof: number;
      settled_at: Date | string | null;
      proof_reference: string | null;
      paid_method: string | null;
    }>(
      `SELECT id, reference, status, vendor_reference_total_xof, platform_markup_total_xof, net_payable_xof,
              already_settled_xof, settled_at, proof_reference, paid_method
       FROM ${NEON_SCHEMA}.settlements
       WHERE establishment_id = $1
       ORDER BY created_at DESC`,
      [establishmentId]
    );
    const settlements: SettlementDto[] = [];
    for (const row of res.rows) {
      const items = await client.query<{ order_id: string; vendor_reference_xof: number; markup_xof: number; net_xof: number }>(
        `SELECT order_id, vendor_reference_xof, markup_xof, net_xof
         FROM ${NEON_SCHEMA}.settlement_items WHERE settlement_id = $1`,
        [row.id]
      );
      settlements.push({
        id: row.id,
        reference: row.reference,
        establishmentId,
        status: row.status,
        vendorReferenceTotalXof: Number(row.vendor_reference_total_xof),
        platformMarkupTotalXof: Number(row.platform_markup_total_xof),
        netPayableXof: Number(row.net_payable_xof),
        alreadySettledXof: Number(row.already_settled_xof ?? 0),
        settledAt: row.settled_at ? (row.settled_at instanceof Date ? row.settled_at.toISOString() : new Date(row.settled_at).toISOString()) : null,
        proofReference: row.proof_reference ?? null,
        paidMethod: row.paid_method ?? null,
        items: items.rows.map((item) => ({
          orderId: item.order_id,
          subOrderId: '',
          subOrderReference: '',
          vendorReferenceXof: Number(item.vendor_reference_xof),
          markupXof: Number(item.markup_xof),
          netXof: Number(item.net_xof),
        })),
      });
    }
    return { ok: true, establishmentId, settlements };
  });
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

export async function listEstablishmentDeliveries(
  db: Database,
  establishmentId: string,
  userId: string
): Promise<TenantResourceResult<{ establishmentId: string; deliveries: DeliveryDto[] }>> {
  const membership = await membershipFor(db, userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  return db.withTenantContext([establishmentId], async (client) => {
    const res = await client.query<{
      id: string;
      order_id: string;
      status: string;
      fee_xof: number;
      recipient_name: string;
      recipient_phone: string;
      delivery_address: string;
      delivered_at: Date | string | null;
    }>(
      `SELECT id, order_id, status, fee_xof, recipient_name, recipient_phone, delivery_address, delivered_at
       FROM ${NEON_SCHEMA}.deliveries
       WHERE establishment_id = $1
       ORDER BY created_at DESC`,
      [establishmentId]
    );
    return {
      ok: true,
      establishmentId,
      deliveries: res.rows.map((row) => ({
        id: row.id,
        orderId: row.order_id,
        establishmentId,
        status: row.status,
        feeXof: Number(row.fee_xof),
        recipientName: row.recipient_name,
        recipientPhone: row.recipient_phone,
        deliveryAddress: row.delivery_address,
        deliveredAt: row.delivered_at
          ? row.delivered_at instanceof Date
            ? row.delivered_at.toISOString()
            : new Date(row.delivered_at).toISOString()
          : null,
      })),
    };
  });
}

// ---------------------------------------------------------------------------
// Équipe : création d'opérateurs, PIN scrypt, déblocage propriétaire
// (RoaDV2 §7, §13.2) — les écritures passent par les memberships et
// `withTenantContext`, avec miroir snapshot dans la même transaction.
// ---------------------------------------------------------------------------

export interface CreateStaffMemberInput {
  fullName: string;
  role: EstablishmentRole;
  specialty?: string;
  phone?: string;
  pin?: string;
  serviceCommissionRate?: number;
  productCommissionRate?: number;
}

async function requireStaffPermission(
  db: Database,
  establishmentId: string,
  actor: TenantActor,
  permission: Parameters<typeof hasEstablishmentPermission>[1]
): Promise<{ membership: SessionMembership } | { error: TenantResourceResult<never> }> {
  const membership = await membershipFor(db, actor.id, establishmentId);
  if (!membership) return { error: fail('NOT_FOUND', 'Établissement introuvable.') };
  if (!membershipHasPermission(membership, permission)) {
    return {
      error: fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas gérer les opérateurs.'),
    };
  }
  return { membership };
}

export async function createStaffMemberOnServer(
  db: Database,
  establishmentId: string,
  actor: TenantActor,
  input: CreateStaffMemberInput
): Promise<TenantResourceResult<{ staff: StaffDto }>> {
  const fullName = input.fullName?.trim() ?? '';
  if (fullName.length < 2) return fail('INVALID_PAYLOAD', 'Nom complet de l’opérateur requis (min. 2 caractères).');
  const pin = input.pin?.trim() ?? '';
  if (pin && (pin.length < 4 || pin.length > 16)) {
    return fail('INVALID_PAYLOAD', 'Le PIN doit contenir entre 4 et 16 caractères.');
  }
  const serviceCommissionRate = Math.round(input.serviceCommissionRate ?? 0);
  const productCommissionRate = Math.round(input.productCommissionRate ?? 0);
  if (serviceCommissionRate < 0 || serviceCommissionRate > 100 || productCommissionRate < 0 || productCommissionRate > 100) {
    return fail('INVALID_PAYLOAD', 'Taux de commission invalides (0 à 100 %).');
  }

  const gate = await requireStaffPermission(db, establishmentId, actor, 'staff.create');
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const establishment = findEstablishment(payload, establishmentId);
    if (!establishment) return fail('NOT_FOUND', 'Établissement introuvable.');

    // Quota d'équipe du plan (organisation globale, owner exclu) — vérifié
    // serveur dans la transaction, jamais seulement dans le navigateur.
    const staffOrganization = payload.organizations.find((o) => o.id === establishment.organizationId);
    if (staffOrganization) {
      const entitlements = resolveServerEntitlements(payload, staffOrganization);
      if (!entitlements.unlimited && entitlements.quotas.staff.used >= entitlements.quotas.staff.limit) {
        return fail(
          'QUOTA_EXCEEDED',
          `Quota d’équipe atteint pour le plan ${entitlements.plan?.name ?? entitlements.planId} ` +
            `(${entitlements.quotas.staff.used}/${entitlements.quotas.staff.limit} collaborateurs actifs). ` +
            'Passez à un plan supérieur pour ajouter un opérateur.'
        );
      }
    }

    const nowIso = new Date().toISOString();
    const member: StaffMember = {
      id: newId('stf'),
      establishmentId,
      fullName,
      role: input.role,
      specialty: input.specialty?.trim() ?? '',
      phone: input.phone?.trim() ?? '',
      pinHash: pin ? hashPin(pin) : '',
      failedPinAttempts: 0,
      pinLocked: !pin,
      serviceCommissionRate,
      productCommissionRate,
      active: true,
      createdAt: nowIso,
    };

    const staff = legacyArray<StaffMember>(payload, 'staff');
    payload.staff = [member, ...staff];

    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.staff
         (id, establishment_id, full_name, role, specialty, phone, pin_hash, failed_pin_attempts, pin_locked,
          service_commission_rate, product_commission_rate, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10,TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [
        member.id,
        establishmentId,
        member.fullName,
        member.role,
        member.specialty,
        member.phone,
        member.pinHash,
        member.pinLocked,
        serviceCommissionRate,
        productCommissionRate,
      ]
    );

    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'STAFF_CREATED',
      entityType: 'staff',
      entityId: member.id,
      details: `Opérateur ${member.fullName} créé (${member.role})${pin ? ' avec PIN scrypt' : ' sans PIN'} via API serveur.`,
      establishmentId,
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'STAFF_CREATED',
      entityType: 'staff',
      entityId: member.id,
      details: `Opérateur ${member.fullName} créé (${member.role}) via API serveur.`,
      establishmentId,
    });
    return { ok: true, staff: toStaffDto(member) };
  });
}

export async function setStaffPinOnServer(
  db: Database,
  establishmentId: string,
  staffId: string,
  actor: TenantActor,
  pin: string
): Promise<TenantResourceResult<{ staff: StaffDto }>> {
  const cleanPin = pin?.trim() ?? '';
  if (cleanPin.length < 4 || cleanPin.length > 16) {
    return fail('INVALID_PAYLOAD', 'Le PIN doit contenir entre 4 et 16 caractères.');
  }
  const gate = await requireStaffPermission(db, establishmentId, actor, 'staff.update');
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const staff = legacyArray<StaffMember>(payload, 'staff');
    const member = staff.find((s) => s.id === staffId && s.establishmentId === establishmentId);
    if (!member) return fail('NOT_FOUND', 'Opérateur introuvable dans cet établissement.');

    member.pinHash = hashPin(cleanPin);
    member.failedPinAttempts = 0;
    member.pinLocked = false;
    payload.staff = staff;

    await client.query(
      `UPDATE ${NEON_SCHEMA}.staff SET pin_hash = $2, failed_pin_attempts = 0, pin_locked = FALSE WHERE id = $1`,
      [member.id, member.pinHash]
    );
    const nowIso = new Date().toISOString();
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'PIN_SET',
      entityType: 'staff',
      entityId: member.id,
      details: `PIN (ré)initialisé en scrypt pour ${member.fullName} via API serveur.`,
      establishmentId,
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'PIN_SET',
      entityType: 'staff',
      entityId: member.id,
      details: `PIN (ré)initialisé pour ${member.fullName} via API serveur.`,
      establishmentId,
    });
    return { ok: true, staff: toStaffDto(member) };
  });
}

export async function unlockStaffPinOnServer(
  db: Database,
  establishmentId: string,
  staffId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ staff: StaffDto }>> {
  const gate = await requireStaffPermission(db, establishmentId, actor, 'staff.update');
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const staff = legacyArray<StaffMember>(payload, 'staff');
    const member = staff.find((s) => s.id === staffId && s.establishmentId === establishmentId);
    if (!member) return fail('NOT_FOUND', 'Opérateur introuvable dans cet établissement.');

    member.failedPinAttempts = 0;
    member.pinLocked = false;
    payload.staff = staff;

    await client.query(
      `UPDATE ${NEON_SCHEMA}.staff SET failed_pin_attempts = 0, pin_locked = FALSE WHERE id = $1`,
      [member.id]
    );
    const nowIso = new Date().toISOString();
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'PIN_UNLOCKED',
      entityType: 'staff',
      entityId: member.id,
      details: `PIN débloqué pour ${member.fullName} par ${actor.fullName} (API serveur).`,
      establishmentId,
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'PIN_UNLOCKED',
      entityType: 'staff',
      entityId: member.id,
      details: `PIN débloqué pour ${member.fullName} via API serveur.`,
      establishmentId,
    });
    return { ok: true, staff: toStaffDto(member) };
  });
}

// ---------------------------------------------------------------------------
// Caisse POS, remboursements, sessions, dépenses et commissions
// (RoaDV2 §10, §13) — prix relus depuis le catalogue serveur, aucune
// confiance aux montants envoyés par le client.
// ---------------------------------------------------------------------------

export interface SalePaymentInput {
  method: Exclude<PaymentMethod, 'combined'>;
  amountXof: number;
  reference?: string;
}

export interface CreateSaleInputOnServer {
  customerId?: string;
  customerName?: string;
  stylistId?: string;
  seatId?: string;
  items: { kind: 'service' | 'product'; refId: string; qty: number }[];
  discountXof?: number;
  payments: SalePaymentInput[];
  idempotencyKey?: string;
}

async function requireEstablishmentPermission(
  db: Database,
  establishmentId: string,
  actor: TenantActor,
  permission: Parameters<typeof hasEstablishmentPermission>[1],
  forbiddenMessage: string
): Promise<{ membership: SessionMembership } | { error: TenantResourceResult<never> }> {
  const membership = await membershipFor(db, actor.id, establishmentId);
  if (!membership) return { error: fail('NOT_FOUND', 'Établissement introuvable.') };
  if (!membershipHasPermission(membership, permission)) {
    return { error: fail('FORBIDDEN', forbiddenMessage) };
  }
  return { membership };
}

export async function createSaleTicketOnServer(
  db: Database,
  establishmentId: string,
  actor: TenantActor,
  input: CreateSaleInputOnServer
): Promise<TenantResourceResult<{ ticket: TicketRecord; idempotentReplay: boolean }>> {
  if (!input.items || input.items.length === 0) {
    return fail('INVALID_PAYLOAD', 'Ajoutez au moins une prestation ou un produit au ticket.');
  }
  const aggregated = new Map<string, { kind: 'service' | 'product'; refId: string; qty: number }>();
  for (const item of input.items) {
    if (!item.refId || (item.kind !== 'service' && item.kind !== 'product') || !Number.isInteger(item.qty) || item.qty < 1 || item.qty > 99) {
      return fail('INVALID_PAYLOAD', 'Ligne de ticket invalide.');
    }
    const key = `${item.kind}:${item.refId}`;
    const prev = aggregated.get(key);
    aggregated.set(key, { kind: item.kind, refId: item.refId, qty: (prev?.qty ?? 0) + item.qty });
  }

  const gate = await requireEstablishmentPermission(
    db,
    establishmentId,
    actor,
    'sales.create',
    'Accès refusé : ce rôle ne peut pas encaisser de vente.'
  );
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const establishment = findEstablishment(payload, establishmentId);
    if (!establishment) return fail('NOT_FOUND', 'Établissement introuvable.');

    if (input.idempotencyKey && payload.idempotencyKeys.includes(input.idempotencyKey)) {
      const existing = payload.tickets.find((t) => t.idempotencyKey === input.idempotencyKey);
      if (existing) return { ok: true, ticket: structuredClone(existing), idempotentReplay: true };
    }

    const products = legacyArray<ProductItem>(payload, 'products');
    const movements = legacyArray<HairyCutDatabase['inventoryMovements'][number]>(payload, 'inventoryMovements');
    const nowIso = new Date().toISOString();

    const resolvedItems: TicketLineItem[] = [];
    const stockUpdates: { product: ProductItem; qty: number }[] = [];
    for (const line of aggregated.values()) {
      if (line.kind === 'service') {
        const srv = payload.services.find((s) => s.id === line.refId && s.establishmentId === establishmentId);
        if (!srv) return fail('NOT_FOUND', 'Prestation introuvable pour cet établissement.');
        resolvedItems.push({
          id: newId('li'),
          kind: 'service',
          refId: srv.id,
          name: srv.name,
          unitPriceXof: Math.round(srv.priceXof),
          qty: line.qty,
        });
      } else {
        const prod = products.find((p) => p.id === line.refId && p.establishmentId === establishmentId);
        if (!prod) return fail('NOT_FOUND', 'Produit introuvable pour cet établissement.');
        if (prod.stockQty < line.qty) {
          return fail('INSUFFICIENT_STOCK', `Stock insuffisant pour ${prod.name} (disponible : ${prod.stockQty}).`);
        }
        resolvedItems.push({
          id: newId('li'),
          kind: 'product',
          refId: prod.id,
          name: prod.name,
          unitPriceXof: Math.round(prod.promoPriceXof ?? prod.priceXof),
          qty: line.qty,
        });
        stockUpdates.push({ product: prod, qty: line.qty });
      }
    }

    const subtotalXof = resolvedItems.reduce((sum, i) => sum + i.unitPriceXof * i.qty, 0);
    const discountXof = Math.max(0, Math.min(subtotalXof, Math.round(input.discountXof ?? 0)));
    if (discountXof > 0 && !roleHasPermission(membership.roleCode, 'sales.discount')) {
      return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas appliquer de remise.');
    }
    const totalXof = subtotalXof - discountXof;

    const paymentEntries: PaymentEntry[] = (input.payments ?? [])
      .filter((p) => Number.isFinite(p.amountXof) && Math.round(p.amountXof) > 0)
      .map((p) => ({
        id: newId('pay'),
        method: p.method,
        amountXof: Math.round(p.amountXof),
        reference: p.reference?.trim() || undefined,
        createdAt: nowIso,
      }));
    const paidXof = paymentEntries.reduce((sum, p) => sum + p.amountXof, 0);
    if (paidXof < totalXof) {
      return fail('INVALID_PAYLOAD', `Montant insuffisant : reste ${totalXof - paidXof} FCFA à encaisser.`);
    }

    let stylist: StaffMember | undefined;
    if (input.stylistId) {
      stylist = payload.staff.find((s) => s.id === input.stylistId && s.establishmentId === establishmentId);
      if (!stylist) return fail('NOT_FOUND', 'Opérateur introuvable pour cet établissement.');
    }

    const ticket: TicketRecord = {
      id: newId('tkt'),
      reference: generateRefCode('HC'),
      establishmentId,
      customerId: input.customerId,
      customerName: input.customerName?.trim() || 'Client de passage',
      stylistId: stylist?.id,
      stylistName: stylist?.fullName,
      seatId: input.seatId,
      items: resolvedItems,
      subtotalXof,
      discountXof,
      totalXof,
      paidXof,
      payments: paymentEntries,
      status: 'paid',
      idempotencyKey: input.idempotencyKey,
      createdAt: nowIso,
      paidAt: nowIso,
    };

    // Commissions : snapshot figé au taux de l'opérateur au moment de la vente.
    const commissions: CommissionTransaction[] = [];
    if (stylist) {
      const serviceTotal = resolvedItems.filter((i) => i.kind === 'service').reduce((s, i) => s + i.unitPriceXof * i.qty, 0);
      const productTotal = resolvedItems.filter((i) => i.kind === 'product').reduce((s, i) => s + i.unitPriceXof * i.qty, 0);
      const effectiveServiceBase = serviceTotal > 0 ? Math.max(0, serviceTotal - Math.min(serviceTotal, discountXof)) : 0;
      if (effectiveServiceBase > 0 && stylist.serviceCommissionRate > 0) {
        commissions.push({
          id: newId('com'),
          establishmentId,
          ticketId: ticket.id,
          ticketReference: ticket.reference,
          stylistId: stylist.id,
          stylistName: stylist.fullName,
          kind: 'service',
          baseAmountXof: effectiveServiceBase,
          ratePercent: stylist.serviceCommissionRate,
          commissionXof: Math.round((effectiveServiceBase * stylist.serviceCommissionRate) / 100),
          createdAt: nowIso,
        });
      }
      if (productTotal > 0 && stylist.productCommissionRate > 0) {
        commissions.push({
          id: newId('com'),
          establishmentId,
          ticketId: ticket.id,
          ticketReference: ticket.reference,
          stylistId: stylist.id,
          stylistName: stylist.fullName,
          kind: 'product',
          baseAmountXof: productTotal,
          ratePercent: stylist.productCommissionRate,
          commissionXof: Math.round((productTotal * stylist.productCommissionRate) / 100),
          createdAt: nowIso,
        });
      }
    }

    // Stock, mouvements, fidélité, siège, alertes stock faible : même sémantique que le POS local.
    const notifications = legacyArray<HairyCutDatabase['notifications'][number]>(payload, 'notifications');
    const nextNotifications = [...notifications];
    for (const upd of stockUpdates) {
      const idx = products.findIndex((p) => p.id === upd.product.id);
      const resultingQty = upd.product.stockQty - upd.qty;
      products[idx] = { ...upd.product, stockQty: resultingQty, updatedAt: nowIso };
      movements.unshift({
        id: newId('mov'),
        establishmentId,
        productId: upd.product.id,
        productName: upd.product.name,
        type: 'sale',
        deltaQty: -upd.qty,
        resultingQty,
        reason: 'Vente caisse POS (API serveur)',
        referenceId: ticket.id,
        operatorName: actor.fullName,
        createdAt: nowIso,
      });
      const stockAlert = buildStockAlertNotification({
        product: upd.product,
        prevQty: upd.product.stockQty,
        newQty: resultingQty,
        id: newId('ntf'),
        nowIso,
      });
      if (stockAlert) nextNotifications.unshift(stockAlert);
    }

    payload.products = products;
    payload.inventoryMovements = movements;
    payload.notifications = nextNotifications;
    payload.tickets = [ticket, ...legacyArray<TicketRecord>(payload, 'tickets')];
    if (commissions.length > 0) {
      payload.commissions = [...commissions, ...legacyArray<CommissionTransaction>(payload, 'commissions')];
    }
    if (input.customerId) {
      payload.customers = payload.customers.map((c) =>
        c.id === input.customerId && c.establishmentId === establishmentId
          ? {
              ...c,
              totalVisits: c.totalVisits + 1,
              totalSpentXof: c.totalSpentXof + totalXof,
              loyaltyPoints: c.loyaltyPoints + Math.floor(totalXof / 500),
              lastVisitAt: nowIso,
            }
          : c
      );
    }
    if (input.seatId) {
      payload.seats = payload.seats.map((seat) =>
        seat.id === input.seatId && seat.establishmentId === establishmentId
          ? { ...seat, status: 'cleaning' as const, activeTicketId: undefined }
          : seat
      );
    }
    if (input.idempotencyKey) {
      payload.idempotencyKeys = [...payload.idempotencyKeys, input.idempotencyKey];
    }

    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'SALE_VALIDATED',
      entityType: 'ticket',
      entityId: ticket.reference,
      details: `Ticket ${ticket.reference} payé : ${totalXof} FCFA (${paymentEntries.map((p) => p.method).join(' + ')}, API serveur).`,
      establishmentId,
      createdAt: nowIso,
    });

    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.tickets
         (id, reference, establishment_id, customer_name, stylist_id, subtotal_xof, discount_xof,
          total_xof, paid_xof, status, refund_reason, idempotency_key, created_at, paid_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'paid',NULL,$10,NOW(),NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        ticket.id,
        ticket.reference,
        establishmentId,
        ticket.customerName,
        ticket.stylistId ?? null,
        ticket.subtotalXof,
        ticket.discountXof,
        ticket.totalXof,
        ticket.paidXof,
        ticket.idempotencyKey ?? null,
      ]
    );
    for (const upd of stockUpdates) {
      await client.query(
        `UPDATE ${NEON_SCHEMA}.products SET stock_qty = stock_qty - $2, updated_at = NOW() WHERE id = $1`,
        [upd.product.id, upd.qty]
      );
    }
    for (const com of commissions) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.commission_transactions
           (id, establishment_id, ticket_id, stylist_id, kind, base_amount_xof, rate_percent, commission_xof, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
         ON CONFLICT (id) DO NOTHING`,
        [com.id, com.establishmentId, com.ticketId, com.stylistId, com.kind, com.baseAmountXof, com.ratePercent, com.commissionXof]
      );
    }

    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'SALE_VALIDATED',
      entityType: 'ticket',
      entityId: ticket.reference,
      details: `Ticket ${ticket.reference} payé : ${totalXof} FCFA (API serveur).`,
      establishmentId,
    });
    return { ok: true, ticket: structuredClone(ticket), idempotentReplay: false };
  });
}

export async function refundTicketOnServer(
  db: Database,
  establishmentId: string,
  ticketId: string,
  actor: TenantActor,
  reason: string
): Promise<TenantResourceResult<{ ticket: TicketRecord }>> {
  const gate = await requireEstablishmentPermission(
    db,
    establishmentId,
    actor,
    'sales.refund',
    'Accès refusé : ce rôle ne peut pas rembourser un ticket.'
  );
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const tickets = legacyArray<TicketRecord>(payload, 'tickets');
    const ticket = tickets.find((t) => t.id === ticketId && t.establishmentId === establishmentId);
    if (!ticket) return fail('NOT_FOUND', 'Ticket introuvable pour cet établissement.');
    if (ticket.status !== 'paid') {
      return fail('INVALID_TRANSITION', 'Seul un ticket payé peut être remboursé.');
    }

    const nowIso = new Date().toISOString();
    const cleanReason = reason?.trim() || 'Correction autorisée';
    const products = legacyArray<ProductItem>(payload, 'products');
    const movements = legacyArray<HairyCutDatabase['inventoryMovements'][number]>(payload, 'inventoryMovements');
    for (const item of ticket.items) {
      if (item.kind !== 'product') continue;
      const idx = products.findIndex((p) => p.id === item.refId);
      if (idx === -1) continue;
      const prod = products[idx];
      products[idx] = { ...prod, stockQty: prod.stockQty + item.qty, updatedAt: nowIso };
      movements.unshift({
        id: newId('mov'),
        establishmentId,
        productId: prod.id,
        productName: prod.name,
        type: 'return',
        deltaQty: item.qty,
        resultingQty: prod.stockQty + item.qty,
        reason: `Remboursement ticket ${ticket.reference} : ${cleanReason}`,
        referenceId: ticket.id,
        operatorName: actor.fullName,
        createdAt: nowIso,
      });
      await client.query(
        `UPDATE ${NEON_SCHEMA}.products SET stock_qty = stock_qty + $2, updated_at = NOW() WHERE id = $1`,
        [prod.id, item.qty]
      );
    }

    ticket.status = 'refunded';
    ticket.refundReason = cleanReason;
    payload.tickets = tickets;
    payload.products = products;
    payload.inventoryMovements = movements;

    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'TICKET_REFUNDED',
      entityType: 'ticket',
      entityId: ticket.reference,
      details: `Remboursement ${ticket.totalXof} FCFA — Motif : ${cleanReason} (API serveur).`,
      establishmentId,
      createdAt: nowIso,
    });
    await client.query(
      `UPDATE ${NEON_SCHEMA}.tickets SET status = 'refunded', refund_reason = $2 WHERE id = $1`,
      [ticketId, cleanReason]
    );
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'TICKET_REFUNDED',
      entityType: 'ticket',
      entityId: ticket.reference,
      details: `Remboursement ${ticket.totalXof} FCFA : ${cleanReason}.`,
      establishmentId,
    });
    return { ok: true, ticket: structuredClone(ticket) };
  });
}

export async function listEstablishmentTickets(
  db: Database,
  establishmentId: string,
  userId: string,
  date?: string
): Promise<TenantResourceResult<{ establishmentId: string; tickets: TicketRecord[] }>> {
  const membership = await membershipFor(db, userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'sales.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter les tickets.');
  }
  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayload(client);
    const tickets = (payload?.tickets ?? [])
      .filter((t) => t.establishmentId === establishmentId)
      .filter((t) => !date || (t.paidAt ?? t.createdAt).slice(0, 10) === date)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((t) => structuredClone(t));
    return { ok: true, establishmentId, tickets };
  });
}

export type CashSessionState = { openedAt: string; openingFloatXof: number; operatorName: string };

export async function openCashSessionOnServer(
  db: Database,
  establishmentId: string,
  actor: TenantActor,
  openingFloatXof: number
): Promise<TenantResourceResult<{ establishmentId: string; openSession: CashSessionState }>> {
  const gate = await requireEstablishmentPermission(
    db,
    establishmentId,
    actor,
    'cash.open',
    'Accès refusé : ce rôle ne peut pas ouvrir la caisse.'
  );
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    if (!findEstablishment(payload, establishmentId)) return fail('NOT_FOUND', 'Établissement introuvable.');

    const openSession: CashSessionState = {
      openedAt: new Date().toISOString(),
      openingFloatXof: Math.max(0, Math.round(openingFloatXof)),
      operatorName: actor.fullName,
    };
    payload.cashSessionOpenByEst = { ...payload.cashSessionOpenByEst, [establishmentId]: openSession };
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'CASH_OPENED',
      entityType: 'cash_session',
      entityId: establishmentId,
      details: `Caisse ouverte avec un fonds de roulement de ${openSession.openingFloatXof} FCFA (API serveur).`,
      establishmentId,
      createdAt: openSession.openedAt,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'CASH_OPENED',
      entityType: 'cash_session',
      entityId: establishmentId,
      details: `Caisse ouverte : fonds ${openSession.openingFloatXof} FCFA.`,
      establishmentId,
    });
    return { ok: true, establishmentId, openSession };
  });
}

export async function closeCashSessionOnServer(
  db: Database,
  establishmentId: string,
  actor: TenantActor,
  actualBalanceXof: number,
  notes: string
): Promise<TenantResourceResult<{ closing: CashClosingRecord }>> {
  const gate = await requireEstablishmentPermission(
    db,
    establishmentId,
    actor,
    'cash.close',
    'Accès refusé : ce rôle ne peut pas clôturer la caisse.'
  );
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    if (!findEstablishment(payload, establishmentId)) return fail('NOT_FOUND', 'Établissement introuvable.');

    const today = new Date().toISOString().slice(0, 10);
    const openingFloatXof = payload.cashSessionOpenByEst[establishmentId]?.openingFloatXof ?? 0;
    const cashOf = (t: TicketRecord) => t.payments.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amountXof, 0);
    const cashInXof = payload.tickets
      .filter((t) => t.establishmentId === establishmentId && t.status === 'paid' && (t.paidAt ?? '').slice(0, 10) === today)
      .reduce((s, t) => s + cashOf(t), 0);
    const cashRefundsXof = payload.tickets
      .filter((t) => t.establishmentId === establishmentId && t.status === 'refunded' && (t.paidAt ?? '').slice(0, 10) === today)
      .reduce((s, t) => s + cashOf(t), 0);
    const cashExpensesXof = payload.expenses
      .filter((e) => e.establishmentId === establishmentId && e.paymentMethod === 'cash' && e.date === today)
      .reduce((s, e) => s + e.amountXof, 0);
    const theoreticalBalanceXof = openingFloatXof + cashInXof - cashExpensesXof - cashRefundsXof;
    const actual = Math.round(actualBalanceXof);
    const varianceXof = actual - theoreticalBalanceXof;
    const nowIso = new Date().toISOString();

    const closing: CashClosingRecord = {
      id: newId('cls'),
      establishmentId,
      openingFloatXof,
      cashInXof,
      cashExpensesXof,
      cashRefundsXof,
      theoreticalBalanceXof,
      actualBalanceXof: actual,
      varianceXof,
      operatorName: actor.fullName,
      notes: notes?.trim() ?? '',
      closedAt: nowIso,
    };

    payload.cashClosings = [closing, ...legacyArray<CashClosingRecord>(payload, 'cashClosings')];
    payload.cashSessionOpenByEst = { ...payload.cashSessionOpenByEst, [establishmentId]: null };
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'CASH_CLOSED',
      entityType: 'cash_closing',
      entityId: establishmentId,
      details: `Théorique ${theoreticalBalanceXof} FCFA, Réel ${actual} FCFA, Écart ${varianceXof} FCFA (API serveur).`,
      establishmentId,
      createdAt: nowIso,
    });
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.cash_closings
         (id, establishment_id, opening_float_xof, cash_in_xof, cash_expenses_xof, cash_refunds_xof,
          theoretical_balance_xof, actual_balance_xof, variance_xof, operator_name, notes, closed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        closing.id,
        establishmentId,
        closing.openingFloatXof,
        closing.cashInXof,
        closing.cashExpensesXof,
        closing.cashRefundsXof,
        closing.theoreticalBalanceXof,
        closing.actualBalanceXof,
        closing.varianceXof,
        closing.operatorName,
        closing.notes,
      ]
    );
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'CASH_CLOSED',
      entityType: 'cash_closing',
      entityId: establishmentId,
      details: `Clôture caisse : théorique ${theoreticalBalanceXof}, réel ${actual}, écart ${varianceXof} FCFA.`,
      establishmentId,
    });
    return { ok: true, closing: structuredClone(closing) };
  });
}

export interface CreateExpenseInputOnServer {
  category: string;
  label: string;
  amountXof: number;
  paymentMethod: Exclude<PaymentMethod, 'combined'>;
  date?: string;
}

export async function createExpenseOnServer(
  db: Database,
  establishmentId: string,
  actor: TenantActor,
  input: CreateExpenseInputOnServer
): Promise<TenantResourceResult<{ expense: ExpenseRecord }>> {
  const category = input.category?.trim() ?? '';
  const label = input.label?.trim() ?? '';
  const amountXof = Math.round(input.amountXof);
  if (!category || !label) return fail('INVALID_PAYLOAD', 'Catégorie et libellé de la dépense sont requis.');
  if (!Number.isInteger(amountXof) || amountXof <= 0) return fail('INVALID_PAYLOAD', 'Montant de dépense invalide.');

  const gate = await requireEstablishmentPermission(
    db,
    establishmentId,
    actor,
    'finance.expenses.manage',
    'Accès refusé : ce rôle ne peut pas enregistrer de dépense.'
  );
  if ('error' in gate) return gate.error;
  const membership = gate.membership;

  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    if (!findEstablishment(payload, establishmentId)) return fail('NOT_FOUND', 'Établissement introuvable.');

    const nowIso = new Date().toISOString();
    const expense: ExpenseRecord = {
      id: newId('exp'),
      establishmentId,
      category,
      label,
      amountXof,
      paymentMethod: input.paymentMethod,
      operatorName: actor.fullName,
      date: input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : nowIso.slice(0, 10),
      createdAt: nowIso,
    };
    payload.expenses = [expense, ...legacyArray<ExpenseRecord>(payload, 'expenses')];
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'EXPENSE_CREATED',
      entityType: 'expense',
      entityId: expense.id,
      details: `${label} : ${amountXof} FCFA (${category}, API serveur).`,
      establishmentId,
      createdAt: nowIso,
    });
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.expenses
         (id, establishment_id, category, label, amount_xof, payment_method, operator_name, date, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
       ON CONFLICT (id) DO NOTHING`,
      [expense.id, establishmentId, category, label, amountXof, expense.paymentMethod, expense.operatorName, expense.date]
    );
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'EXPENSE_CREATED',
      entityType: 'expense',
      entityId: expense.id,
      details: `${label} : ${amountXof} FCFA (${category}).`,
      establishmentId,
    });
    return { ok: true, expense: structuredClone(expense) };
  });
}

export async function listEstablishmentExpenses(
  db: Database,
  establishmentId: string,
  userId: string
): Promise<TenantResourceResult<{ establishmentId: string; expenses: ExpenseRecord[] }>> {
  const membership = await membershipFor(db, userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'finance.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter les dépenses.');
  }
  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayload(client);
    const expenses = (payload?.expenses ?? [])
      .filter((e) => e.establishmentId === establishmentId)
      .sort((a, b) => `${b.date}${b.createdAt}`.localeCompare(`${a.date}${a.createdAt}`))
      .map((e) => structuredClone(e));
    return { ok: true, establishmentId, expenses };
  });
}

export interface StylistCommissionTotal {
  stylistId: string;
  stylistName: string;
  totalXof: number;
  count: number;
}

export async function listEstablishmentCommissions(
  db: Database,
  establishmentId: string,
  userId: string
): Promise<TenantResourceResult<{ establishmentId: string; commissions: CommissionTransaction[]; totalsByStylist: StylistCommissionTotal[] }>> {
  const membership = await membershipFor(db, userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'finance.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter les commissions.');
  }
  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayload(client);
    const commissions = (payload?.commissions ?? [])
      .filter((c) => c.establishmentId === establishmentId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((c) => structuredClone(c));
    const byStylist = new Map<string, StylistCommissionTotal>();
    for (const com of commissions) {
      const cur = byStylist.get(com.stylistId) ?? { stylistId: com.stylistId, stylistName: com.stylistName, totalXof: 0, count: 0 };
      cur.totalXof += com.commissionXof;
      cur.count += 1;
      byStylist.set(com.stylistId, cur);
    }
    return { ok: true, establishmentId, commissions, totalsByStylist: [...byStylist.values()].sort((a, b) => b.totalXof - a.totalXof) };
  });
}

export async function listCashClosings(
  db: Database,
  establishmentId: string,
  userId: string
): Promise<TenantResourceResult<{ establishmentId: string; closings: CashClosingRecord[] }>> {
  const membership = await membershipFor(db, userId, establishmentId);
  if (!membership) return fail('NOT_FOUND', 'Établissement introuvable.');
  if (!roleHasPermission(membership.roleCode, 'cash.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter les clôtures de caisse.');
  }
  return db.withTenantContext([establishmentId], async (client) => {
    const payload = await loadPayload(client);
    const closings = (payload?.cashClosings ?? [])
      .filter((c) => c.establishmentId === establishmentId)
      .sort((a, b) => b.closedAt.localeCompare(a.closedAt))
      .map((c) => structuredClone(c));
    return { ok: true, establishmentId, closings };
  });
}

// ---------------------------------------------------------------------------
// Abonnements SaaS (RoaDV2 §14) — essai 14 j, grâce 5 j, suspension.
// Le statut stocké reste trial/active/suspended ; le statut effectif
// (past_due pendant la grâce, expired au-delà) est calculé à la lecture.
// ---------------------------------------------------------------------------

export interface PlanQuotaDimensionDto {
  used: number;
  /** null = illimité (plan inconnu) — jamais fourni par le client. */
  limit: number | null;
}

export interface OrganizationEntitlementsDto {
  planId: SubscriptionPlanId;
  planName: string | null;
  planVersion: number | null;
  effectiveStatus: EffectiveSubscriptionStatus;
  isBlocked: boolean;
  features: FeatureKey[];
  unlimited: boolean;
  quotas: {
    establishments: PlanQuotaDimensionDto;
    staff: PlanQuotaDimensionDto;
    managers: PlanQuotaDimensionDto;
  };
  pendingPlanId: SubscriptionPlanId | null;
  pendingEffectiveAt: string | null;
}

export interface OrganizationSubscriptionDto {
  organizationId: string;
  organizationName: string;
  planId: SubscriptionPlanId;
  storedStatus: SubscriptionStatus;
  effectiveStatus: EffectiveSubscriptionStatus;
  renewsAt: string;
  gracePeriodDays: number;
  graceEndsAt: string;
  daysRemaining: number;
  isBlocked: boolean;
  pendingPlanId: SubscriptionPlanId | null;
  pendingEffectiveAt: string | null;
  entitlements: OrganizationEntitlementsDto;
}

function toQuotaDimensionDto(dimension: ServerEntitlements['quotas']['staff']): PlanQuotaDimensionDto {
  return {
    used: dimension.used,
    limit: Number.isFinite(dimension.limit) ? dimension.limit : null,
  };
}

function toEntitlementsDto(entitlements: ServerEntitlements): OrganizationEntitlementsDto {
  return {
    planId: entitlements.planId,
    planName: entitlements.plan?.name ?? null,
    planVersion: entitlements.plan?.version ?? null,
    effectiveStatus: entitlements.effectiveStatus,
    isBlocked: entitlements.isBlocked,
    features: entitlements.features,
    unlimited: entitlements.unlimited,
    quotas: {
      establishments: toQuotaDimensionDto(entitlements.quotas.establishments),
      staff: toQuotaDimensionDto(entitlements.quotas.staff),
      managers: toQuotaDimensionDto(entitlements.quotas.managers),
    },
    pendingPlanId: entitlements.pendingPlanId,
    pendingEffectiveAt: entitlements.pendingEffectiveAt,
  };
}

export async function membershipForOrganization(
  db: Database,
  userId: string,
  organizationId: string
): Promise<SessionMembership | null> {
  const memberships = await getMembershipsForUser(db, userId);
  return memberships.find((m) => m.organizationId === organizationId && m.active) ?? null;
}

function toOrganizationSubscriptionDto(
  org: Organization,
  entitlements: ServerEntitlements
): OrganizationSubscriptionDto {
  const computed = computeEffectiveSubscription(org);
  return {
    organizationId: org.id,
    organizationName: org.name,
    planId: org.subscriptionPlanId,
    storedStatus: org.subscriptionStatus,
    effectiveStatus: computed.effectiveStatus,
    renewsAt: org.subscriptionRenewsAt,
    gracePeriodDays: org.gracePeriodDays,
    graceEndsAt: computed.graceEndsAt,
    daysRemaining: computed.daysRemaining,
    isBlocked: computed.isBlocked,
    pendingPlanId: entitlements.pendingPlanId,
    pendingEffectiveAt: entitlements.pendingEffectiveAt,
    entitlements: toEntitlementsDto(entitlements),
  };
}

/** Nombre de comptes Gérants actifs de l'organisation (memberships distincts). Exporté pour les invitations. */
export async function countManagerAccountsOnServer(
  db: Database,
  organizationId: string
): Promise<number | undefined> {
  try {
    return await db.withTransaction(async (client) => {
      await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
      const res = await client.query<{ c: number }>(
        `SELECT COUNT(DISTINCT user_id)::int AS c
         FROM ${NEON_SCHEMA}.user_tenant_memberships
         WHERE organization_id = $1 AND role_code = 'manager' AND active = TRUE`,
        [organizationId]
      );
      return Number(res.rows[0]?.c ?? 0);
    });
  } catch {
    return undefined;
  }
}

/**
 * Applique un downgrade programmé échu (persistance snapshot + SQL +
 * événement). Appelé paresseusement à chaque lecture d'abonnement/droits et
 * par le dunning — aucune donnée n'est supprimée, seuls les quotas futurs
 * et les fonctionnalités du nouveau plan s'appliquent.
 */
export async function applyDuePendingPlanOnServer(
  db: Database,
  organizationId: string
): Promise<boolean> {
  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return false;
    const orgs = legacyArray<Organization>(payload, 'organizations');
    const org = orgs.find((o) => o.id === organizationId);
    if (!org) return false;
    const applied = applyDuePendingPlan(org);
    if (!applied) return false;
    payload.organizations = orgs;
    await client.query(
      `UPDATE ${NEON_SCHEMA}.organizations
       SET subscription_plan_id = $2, subscription_status = 'active', subscription_renews_at = $3,
           status = 'active', subscription_pending_plan_id = NULL, subscription_pending_effective_at = NULL
       WHERE id = $1`,
      [org.id, org.subscriptionPlanId, org.subscriptionRenewsAt]
    );
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.subscription_events
         (id, organization_id, from_status, to_status, plan_id, actor_user_id, note, effective_at, created_at)
       VALUES ($1,$2,$3,'active',$4,NULL,$5,$6,NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        newId('subevt'),
        org.id,
        applied.fromPlanId,
        applied.toPlanId,
        `Downgrade appliqué : plan ${applied.fromPlanId} → ${applied.toPlanId} depuis le ${applied.effectiveAt}.`,
        applied.effectiveAt,
      ]
    );
    await savePayload(client, payload);
    return true;
  });
}

export async function getOrganizationSubscription(
  db: Database,
  organizationId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ subscription: OrganizationSubscriptionDto }>> {
  const membership = await membershipForOrganization(db, actor.id, organizationId);
  if (!membership) return fail('NOT_FOUND', 'Organisation introuvable.');
  if (!membershipHasPermission(membership, 'subscriptions.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter l’abonnement.');
  }
  await applyDuePendingPlanOnServer(db, organizationId);
  const payload = await loadPayload(db);
  const org = payload?.organizations.find((o) => o.id === organizationId);
  if (!payload || !org) return fail('NOT_FOUND', 'Organisation introuvable.');
  const managerAccountsUsed = await countManagerAccountsOnServer(db, organizationId);
  const entitlements = resolveServerEntitlements(payload, org, { managerAccountsUsed });
  return { ok: true, subscription: toOrganizationSubscriptionDto(org, entitlements) };
}

/**
 * Droits effectifs d'une organisation (fonctionnalités + quotas) — calculés
 * serveur uniquement, jamais depuis le navigateur. Consultation réservée
 * aux membres disposant de `subscriptions.view` effectif.
 */
export async function getOrganizationEntitlementsOnServer(
  db: Database,
  organizationId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ entitlements: OrganizationEntitlementsDto }>> {
  const membership = await membershipForOrganization(db, actor.id, organizationId);
  if (!membership) return fail('NOT_FOUND', 'Organisation introuvable.');
  if (!membershipHasPermission(membership, 'subscriptions.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter les droits du plan.');
  }
  await applyDuePendingPlanOnServer(db, organizationId);
  const payload = await loadPayload(db);
  const org = payload?.organizations.find((o) => o.id === organizationId);
  if (!payload || !org) return fail('NOT_FOUND', 'Organisation introuvable.');
  const managerAccountsUsed = await countManagerAccountsOnServer(db, organizationId);
  const entitlements = resolveServerEntitlements(payload, org, { managerAccountsUsed });
  return { ok: true, entitlements: toEntitlementsDto(entitlements) };
}

export interface CreateSubscriptionPaymentRequestInput {
  requestedPlanId: SubscriptionPlanId;
  provider: ManualSubscriptionPaymentRequest['provider'];
  paymentReference: string;
  /** Ignoré : le montant est déterminé serveur depuis le plan demandé. */
  amountXof?: number;
}

export async function createSubscriptionPaymentRequestOnServer(
  db: Database,
  organizationId: string,
  actor: TenantActor,
  input: CreateSubscriptionPaymentRequestInput
): Promise<TenantResourceResult<{ request: ManualSubscriptionPaymentRequest }>> {
  const paymentReference = input.paymentReference?.trim() ?? '';
  if (paymentReference.length < 3) {
    return fail('INVALID_PAYLOAD', 'Référence de paiement requise (min. 3 caractères).');
  }
  const membership = await membershipForOrganization(db, actor.id, organizationId);
  if (!membership) return fail('NOT_FOUND', 'Organisation introuvable.');
  if (!roleHasPermission(membership.roleCode, 'subscriptions.manage')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas gérer l’abonnement.');
  }

  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const org = payload.organizations.find((o) => o.id === organizationId);
    if (!org) return fail('NOT_FOUND', 'Organisation introuvable.');

    const requests = legacyArray<ManualSubscriptionPaymentRequest>(payload, 'paymentRequests');
    if (requests.some((r) => r.organizationId === organizationId && r.status === 'pending')) {
      return fail('INVALID_TRANSITION', 'Une demande de paiement est déjà en attente de validation pour cette organisation.');
    }

    // Prix déterminé SERVEUR depuis le plan persisté (repli catalogue) :
    // le montant éventuellement envoyé par le client est ignoré.
    const plan = resolveServerPlan(payload, input.requestedPlanId);
    if (!plan) {
      return fail('INVALID_PAYLOAD', 'Plan de facturation introuvable.');
    }
    const amountXof = Math.round(plan.monthlyPriceXof);
    if (amountXof <= 0) {
      return fail('INVALID_PAYLOAD', 'Ce plan est gratuit (période d’essai) : aucun paiement n’est requis.');
    }

    const nowIso = new Date().toISOString();
    const request: ManualSubscriptionPaymentRequest = {
      id: newId('subpay'),
      organizationId,
      organizationName: org.name,
      requestedPlanId: input.requestedPlanId,
      planVersion: plan.version,
      planName: plan.name,
      amountXof,
      provider: input.provider,
      paymentReference,
      status: 'pending',
      createdAt: nowIso,
    };
    payload.paymentRequests = [request, ...requests];

    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.subscription_payment_requests
         (id, organization_id, requested_plan_id, amount_xof, provider, payment_reference, status, rejection_reason, created_at, reviewed_at)
       VALUES ($1,$2,$3,$4,$5,$6,'pending',NULL,NOW(),NULL)
       ON CONFLICT (id) DO NOTHING`,
      [request.id, organizationId, request.requestedPlanId, amountXof, request.provider, paymentReference]
    );
    // Facture d'abonnement en attente pour la période demandée (RoaDV2 §14).
    await ensurePendingSubscriptionInvoice(client, organizationId, {
      planId: request.requestedPlanId,
      amountXof,
      periodStart: nowIso,
      periodEnd: new Date(Date.now() + 30 * 86400_000).toISOString(),
      dueAt: nowIso,
    });
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'SUBSCRIPTION_PAYMENT_REQUESTED',
      entityType: 'organization',
      entityId: organizationId,
      details: `Demande de paiement abonnement ${input.requestedPlanId} (${amountXof} FCFA, ${input.provider}, réf. ${paymentReference}) transmise au Webmaster.`,
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: actor.fullName,
      actorRole: membership.roleCode,
      action: 'SUBSCRIPTION_PAYMENT_REQUESTED',
      entityType: 'organization',
      entityId: organizationId,
      details: `Demande de paiement abonnement ${input.requestedPlanId} (${amountXof} FCFA, réf. ${paymentReference}).`,
      establishmentId: '',
    });
    return { ok: true, request: structuredClone(request) };
  });
}

export async function listSubscriptionPaymentRequestsForAdmin(
  db: Database
): Promise<TenantResourceResult<{ requests: ManualSubscriptionPaymentRequest[] }>> {
  const payload = await loadPayload(db);
  const requests = (payload?.paymentRequests ?? [])
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((r) => structuredClone(r));
  return { ok: true, requests };
}

export async function reviewSubscriptionPaymentOnServer(
  db: Database,
  requestId: string,
  decision: 'approved' | 'rejected',
  rejectionReason: string,
  reviewerName: string
): Promise<TenantResourceResult<{ request: ManualSubscriptionPaymentRequest }>> {
  const cleanReason = rejectionReason?.trim() ?? '';
  if (decision === 'rejected' && cleanReason.length < 3) {
    return fail('INVALID_PAYLOAD', 'Motif de rejet requis (min. 3 caractères).');
  }

  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

    const requests = legacyArray<ManualSubscriptionPaymentRequest>(payload, 'paymentRequests');
    const request = requests.find((r) => r.id === requestId);
    if (!request) return fail('NOT_FOUND', 'Demande de paiement introuvable.');
    if (request.status !== 'pending') {
      return fail('INVALID_TRANSITION', 'Cette demande a déjà été traitée.');
    }

    const nowIso = new Date().toISOString();
    request.status = decision;
    request.reviewedAt = nowIso;
    request.rejectionReason = decision === 'rejected' ? cleanReason : undefined;
    payload.paymentRequests = requests;

    await client.query(
      `UPDATE ${NEON_SCHEMA}.subscription_payment_requests
       SET status = $2, rejection_reason = $3, reviewed_at = NOW() WHERE id = $1`,
      [request.id, decision, decision === 'rejected' ? cleanReason : null]
    );

    let approvalDetail = '';
    if (decision === 'approved') {
      const orgs = legacyArray<Organization>(payload, 'organizations');
      const org = orgs.find((o) => o.id === request.organizationId);
      const fromStatus = org?.subscriptionStatus ?? null;
      const targetPlan = resolveServerPlan(payload, request.requestedPlanId);
      // Downgrade pendant une période payée en cours : le plan inférieur est
      // PROGRAMMÉ à la fin de la période (jamais de perte sèche d'accès) ;
      // il prendra effet via applyDuePendingPlanOnServer. Upgrade ou
      // réactivation après expiration : application immédiate.
      const periodRunning = org
        ? (org.subscriptionStatus === 'active' ||
            org.subscriptionStatus === 'trial' ||
            org.subscriptionStatus === 'past_due') &&
          new Date(org.subscriptionRenewsAt).getTime() > Date.now()
        : false;
      const downgrade = org ? isPlanDowngrade(payload, org.subscriptionPlanId, request.requestedPlanId) : false;

      if (org && downgrade && periodRunning) {
        const effectiveAt = org.subscriptionRenewsAt;
        org.subscriptionPendingPlanId = request.requestedPlanId;
        org.subscriptionPendingEffectiveAt = effectiveAt;
        payload.organizations = orgs;
        await client.query(
          `UPDATE ${NEON_SCHEMA}.organizations
           SET subscription_pending_plan_id = $2, subscription_pending_effective_at = $3
           WHERE id = $1`,
          [request.organizationId, request.requestedPlanId, effectiveAt]
        );
        await client.query(
          `INSERT INTO ${NEON_SCHEMA}.subscription_events
             (id, organization_id, from_status, to_status, plan_id, actor_user_id, note, effective_at, created_at)
           VALUES ($1,$2,$3,$3,$4,NULL,$5,NOW(),NOW())
           ON CONFLICT (id) DO NOTHING`,
          [
            newId('subevt'),
            request.organizationId,
            fromStatus,
            request.requestedPlanId,
            `Paiement ${request.provider} ${request.paymentReference} validé par ${reviewerName} — ` +
              `downgrade vers ${targetPlan?.name ?? request.requestedPlanId} programmé au ${effectiveAt} (fin de la période en cours).`,
          ]
        );
        // Facture soldée pour la période à venir au nouveau plan (le dunning
        // ne doit pas relancer une organisation ayant déjà payé).
        await markSubscriptionInvoicePaid(client, request.organizationId, {
          planId: request.requestedPlanId,
          amountXof: request.amountXof,
          provider: request.provider,
          paymentReference: request.paymentReference,
          renewsAt: new Date(new Date(effectiveAt).getTime() + 30 * 86400_000).toISOString(),
        });
        approvalDetail =
          `${request.organizationName} — paiement ${request.paymentReference} validé ; ` +
          `plan ${targetPlan?.name ?? request.requestedPlanId} programmé au ${effectiveAt}.`;
      } else {
        const renewsAt = new Date(Date.now() + 30 * 86400_000).toISOString();
        if (org) {
          org.subscriptionPlanId = request.requestedPlanId;
          org.subscriptionStatus = 'active';
          org.subscriptionRenewsAt = renewsAt;
          if (org.status === 'suspended') org.status = 'active';
          delete org.subscriptionPendingPlanId;
          delete org.subscriptionPendingEffectiveAt;
          payload.organizations = orgs;
        }
        await client.query(
          `UPDATE ${NEON_SCHEMA}.organizations
           SET subscription_plan_id = $2, subscription_status = 'active', subscription_renews_at = $3, status = 'active',
               subscription_pending_plan_id = NULL, subscription_pending_effective_at = NULL
           WHERE id = $1`,
          [request.organizationId, request.requestedPlanId, renewsAt]
        );
        await client.query(
          `INSERT INTO ${NEON_SCHEMA}.subscription_events
             (id, organization_id, from_status, to_status, plan_id, actor_user_id, note, effective_at, created_at)
           VALUES ($1,$2,$3,'active',$4,NULL,$5,NOW(),NOW())
           ON CONFLICT (id) DO NOTHING`,
          [
            newId('subevt'),
            request.organizationId,
            fromStatus,
            request.requestedPlanId,
            `Paiement ${request.provider} ${request.paymentReference} validé par ${reviewerName}.`,
          ]
        );
        // La facture en attente (ou impayée) est soldée par ce paiement validé.
        await markSubscriptionInvoicePaid(client, request.organizationId, {
          planId: request.requestedPlanId,
          amountXof: request.amountXof,
          provider: request.provider,
          paymentReference: request.paymentReference,
          renewsAt,
        });
        approvalDetail = `${request.organizationName} — plan ${request.requestedPlanId} activé suite au paiement ${request.paymentReference} validé.`;
      }
    }

    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName: reviewerName,
      actorRole: 'super_admin',
      action: decision === 'approved' ? 'SUBSCRIPTION_APPROVED' : 'SUBSCRIPTION_REJECTED',
      entityType: 'organization',
      entityId: request.organizationId,
      details:
        decision === 'approved'
          ? approvalDetail
          : `${request.organizationName} — paiement ${request.paymentReference} refusé (${cleanReason}).`,
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName: reviewerName,
      actorRole: 'super_admin',
      action: decision === 'approved' ? 'SUBSCRIPTION_APPROVED' : 'SUBSCRIPTION_REJECTED',
      entityType: 'organization',
      entityId: request.organizationId,
      details: `${request.organizationName} : demande ${decision} (${request.paymentReference}).`,
      establishmentId: '',
    });
    return { ok: true, request: structuredClone(request) };
  });
}

export async function setOrganizationSuspendedOnServer(
  db: Database,
  organizationId: string,
  suspended: boolean,
  reason: string,
  actorName: string
): Promise<TenantResourceResult<{ subscription: OrganizationSubscriptionDto }>> {
  const cleanReason = reason?.trim() ?? '';
  if (suspended && cleanReason.length < 3) {
    return fail('INVALID_PAYLOAD', 'Motif de suspension requis (min. 3 caractères).');
  }

  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    const payload = await loadPayloadForUpdate(client);
    if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
    const orgs = legacyArray<Organization>(payload, 'organizations');
    const org = orgs.find((o) => o.id === organizationId);
    if (!org) return fail('NOT_FOUND', 'Organisation introuvable.');

    const fromStatus = org.subscriptionStatus;
    if (suspended) {
      org.status = 'suspended';
      org.subscriptionStatus = 'suspended';
      org.suspensionReason = cleanReason;
    } else {
      org.status = 'active';
      org.suspensionReason = undefined;
      const now = new Date();
      const renewsAt = new Date(org.subscriptionRenewsAt);
      const graceEndsAt = new Date(renewsAt.getTime() + (org.gracePeriodDays || 0) * 86400_000);
      org.subscriptionStatus = now.getTime() > graceEndsAt.getTime() ? 'expired' : now.getTime() > renewsAt.getTime() ? 'past_due' : 'active';
    }
    payload.organizations = orgs;

    await client.query(
      `UPDATE ${NEON_SCHEMA}.organizations
       SET status = $2, subscription_status = $3, suspension_reason = $4 WHERE id = $1`,
      [organizationId, org.status, org.subscriptionStatus, suspended ? cleanReason : null]
    );
    if (!suspended) {
      // Réactivation : les factures impayées redeviennent exigibles (PENDING).
      await client.query(
        `UPDATE ${NEON_SCHEMA}.subscription_invoices SET status = 'PENDING' WHERE organization_id = $1 AND status = 'OVERDUE'`,
        [organizationId]
      );
    }
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.subscription_events
         (id, organization_id, from_status, to_status, plan_id, actor_user_id, note, effective_at, created_at)
       VALUES ($1,$2,$3,$4,$5,NULL,$6,NOW(),NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        newId('subevt'),
        organizationId,
        fromStatus,
        org.subscriptionStatus,
        org.subscriptionPlanId,
        suspended ? `Suspension par ${actorName} : ${cleanReason}` : `Réactivation par ${actorName}.`,
      ]
    );

    const nowIso = new Date().toISOString();
    appendLegacyAudit(payload, {
      id: newId('aud'),
      actorName,
      actorRole: 'super_admin',
      action: suspended ? 'ORGANIZATION_SUSPENDED' : 'ORGANIZATION_REACTIVATED',
      entityType: 'organization',
      entityId: organizationId,
      details: suspended ? `Organisation suspendue : ${cleanReason}.` : 'Organisation réactivée par le Webmaster.',
      createdAt: nowIso,
    });
    await savePayload(client, payload);
    await insertRelationalAudit(client, {
      actorName,
      actorRole: 'super_admin',
      action: suspended ? 'ORGANIZATION_SUSPENDED' : 'ORGANIZATION_REACTIVATED',
      entityType: 'organization',
      entityId: organizationId,
      details: suspended ? `Suspension : ${cleanReason}.` : 'Réactivation.',
      establishmentId: '',
    });
    return {
      ok: true,
      subscription: toOrganizationSubscriptionDto(org, resolveServerEntitlements(payload, org)),
    };
  });
}

// ---------------------------------------------------------------------------
// Rapprochement des règlements vendeur (RoaDV2 §13.4) — le Webmaster
// constate le paiement du net vendeur ; chaque versement est journalisé
// dans `financial_ledger_entries`. États : READY → PARTIALLY → SETTLED.
// ---------------------------------------------------------------------------

interface SettlementRow {
  id: string;
  establishment_id: string;
  reference: string;
  status: string;
  vendor_reference_total_xof: number;
  platform_markup_total_xof: number;
  net_payable_xof: number;
  already_settled_xof: number;
  settled_at: Date | string | null;
  proof_reference: string | null;
  paid_method: string | null;
}

const SETTLEMENT_ROW_COLUMNS = `
  id, establishment_id, reference, status, vendor_reference_total_xof, platform_markup_total_xof,
  net_payable_xof, already_settled_xof, settled_at, proof_reference, paid_method`;

async function settlementItemsFor(
  client: DbClient,
  settlementId: string
): Promise<SettlementDto['items']> {
  const items = await client.query<{ order_id: string; vendor_reference_xof: number; markup_xof: number; net_xof: number }>(
    `SELECT order_id, vendor_reference_xof, markup_xof, net_xof
     FROM ${NEON_SCHEMA}.settlement_items WHERE settlement_id = $1`,
    [settlementId]
  );
  return items.rows.map((item) => ({
    orderId: item.order_id,
    subOrderId: '',
    subOrderReference: '',
    vendorReferenceXof: Number(item.vendor_reference_xof),
    markupXof: Number(item.markup_xof),
    netXof: Number(item.net_xof),
  }));
}

function settlementRowToDto(row: SettlementRow, items: SettlementDto['items']): SettlementDto {
  return {
    id: row.id,
    reference: row.reference,
    establishmentId: row.establishment_id,
    status: row.status,
    vendorReferenceTotalXof: Number(row.vendor_reference_total_xof),
    platformMarkupTotalXof: Number(row.platform_markup_total_xof),
    netPayableXof: Number(row.net_payable_xof),
    alreadySettledXof: Number(row.already_settled_xof ?? 0),
    settledAt: row.settled_at ? (row.settled_at instanceof Date ? row.settled_at.toISOString() : new Date(row.settled_at).toISOString()) : null,
    proofReference: row.proof_reference ?? null,
    paidMethod: row.paid_method ?? null,
    items,
  };
}

export async function listAllSettlementsForAdmin(
  db: Database,
  filters: { establishmentId?: string; status?: string } = {}
): Promise<TenantResourceResult<{ settlements: SettlementDto[] }>> {
  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.establishmentId) {
      params.push(filters.establishmentId);
      conditions.push(`establishment_id = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`status = $${params.length}`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await client.query<SettlementRow>(
      `SELECT ${SETTLEMENT_ROW_COLUMNS} FROM ${NEON_SCHEMA}.settlements ${where} ORDER BY created_at DESC`,
      params
    );
    const settlements: SettlementDto[] = [];
    for (const row of res.rows) {
      settlements.push(settlementRowToDto(row, await settlementItemsFor(client, row.id)));
    }
    return { ok: true, settlements };
  });
}

export interface PaySettlementInput {
  method: Exclude<PaymentMethod, 'combined'>;
  reference: string;
  amountXof?: number;
}

export async function paySettlementOnServer(
  db: Database,
  settlementId: string,
  actorName: string,
  input: PaySettlementInput
): Promise<TenantResourceResult<{ settlement: SettlementDto }>> {
  const reference = input.reference?.trim() ?? '';
  if (reference.length < 3) {
    return fail('INVALID_PAYLOAD', 'Référence de paiement requise (min. 3 caractères).');
  }

  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    const res = await client.query<SettlementRow>(
      `SELECT ${SETTLEMENT_ROW_COLUMNS} FROM ${NEON_SCHEMA}.settlements WHERE id = $1 FOR UPDATE`,
      [settlementId]
    );
    const row = res.rows[0];
    if (!row) return fail('NOT_FOUND', 'Règlement introuvable.');

    const netPayableXof = Number(row.net_payable_xof);
    const alreadySettledXof = Number(row.already_settled_xof ?? 0);
    const remainingXof = Math.max(0, netPayableXof - alreadySettledXof);

    if (row.status === 'SETTLED' || remainingXof <= 0) {
      return fail('INVALID_TRANSITION', `Le règlement ${row.reference} est déjà soldé.`);
    }
    if (row.status !== 'READY_FOR_SETTLEMENT' && row.status !== 'PARTIALLY_SETTLED') {
      return fail('INVALID_TRANSITION', `État ${row.status} incompatible avec un paiement (règlement ${row.reference}).`);
    }

    const amountXof = Math.round(input.amountXof ?? remainingXof);
    if (!Number.isInteger(amountXof) || amountXof <= 0 || amountXof > remainingXof) {
      return fail('INVALID_PAYLOAD', `Montant invalide : reste ${remainingXof} FCFA à reverser pour ${row.reference}.`);
    }

    const newAlready = alreadySettledXof + amountXof;
    const fullySettled = newAlready >= netPayableXof;
    const newStatus = fullySettled ? 'SETTLED' : 'PARTIALLY_SETTLED';

    await client.query(
      `UPDATE ${NEON_SCHEMA}.settlements
       SET already_settled_xof = $2, status = $3, proof_reference = $4, paid_method = $5, validated_by = $6,
           settled_at = CASE WHEN $3 = 'SETTLED' THEN NOW() ELSE settled_at END
       WHERE id = $1`,
      [settlementId, newAlready, newStatus, reference, input.method, actorName]
    );

    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.financial_ledger_entries
         (id, establishment_id, settlement_id, entry_kind, amount_xof, direction, currency, actor_user_id, justification, created_at)
       VALUES ($1,$2,$3,'SETTLEMENT_PAYOUT',$4,'DEBIT','XOF',NULL,$5,NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        newId('led'),
        row.establishment_id,
        settlementId,
        amountXof,
        `Versement règlement ${row.reference} au salon (${input.method}, réf. ${reference}) par ${actorName} — solde ${newAlready}/${netPayableXof} FCFA.`,
      ]
    );

    const payload = await loadPayloadForUpdate(client);
    const nowIso = new Date().toISOString();
    if (payload) {
      appendLegacyAudit(payload, {
        id: newId('aud'),
        actorName,
        actorRole: 'super_admin',
        action: 'SETTLEMENT_PAID',
        entityType: 'settlement',
        entityId: row.reference,
        details: `Versement ${amountXof} FCFA (${input.method}, réf. ${reference}) sur le règlement ${row.reference} — statut ${newStatus}.`,
        establishmentId: row.establishment_id,
        createdAt: nowIso,
      });
      const notifications = legacyArray<HairyCutDatabase['notifications'][number]>(payload, 'notifications');
      payload.notifications = [
        {
          id: newId('ntf'),
          title: 'Règlement reçu',
          message: `Le règlement ${row.reference} a reçu un versement de ${amountXof} FCFA (${input.method}). Solde : ${newAlready}/${netPayableXof} FCFA.`,
          channel: 'in_app',
          status: 'unread',
          target: 'salon',
          establishmentId: row.establishment_id,
          createdAt: nowIso,
        },
        ...notifications,
      ];
      await savePayload(client, payload);
    }
    await insertRelationalAudit(client, {
      actorName,
      actorRole: 'super_admin',
      action: 'SETTLEMENT_PAID',
      entityType: 'settlement',
      entityId: row.reference,
      details: `Versement ${amountXof} FCFA (${input.method}, réf. ${reference}) — ${newStatus}.`,
      establishmentId: row.establishment_id,
    });

    const updated = await client.query<SettlementRow>(
      `SELECT ${SETTLEMENT_ROW_COLUMNS} FROM ${NEON_SCHEMA}.settlements WHERE id = $1`,
      [settlementId]
    );
    const updatedRow = updated.rows[0] ?? { ...row, already_settled_xof: newAlready, status: newStatus, proof_reference: reference, paid_method: input.method };
    return { ok: true, settlement: settlementRowToDto(updatedRow, await settlementItemsFor(client, settlementId)) };
  });
}

// ---------------------------------------------------------------------------
// Factures d'abonnement (RoaDV2 §14) — helpers transactionnels partagés par
// les demandes de paiement, la revue Webmaster et le balayage de relances
// (`subscriptionInvoices.ts`). Aucun helper n'ouvre sa propre transaction.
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

export interface SubscriptionInvoiceRow {
  id: string;
  organization_id: string;
  plan_id: string;
  amount_xof: number;
  currency: string;
  period_start: Date | string;
  period_end: Date | string;
  due_at: Date | string | null;
  payment_method: string;
  payment_reference: string;
  status: string;
  reminders_sent: number;
  last_reminder_at: Date | string | null;
  paid_at: Date | string | null;
  created_at: Date | string | null;
}

export const SUBSCRIPTION_INVOICE_COLUMNS = `
  id, organization_id, plan_id, amount_xof, currency, period_start, period_end,
  due_at, payment_method, payment_reference, status, reminders_sent,
  last_reminder_at, paid_at, created_at`;

export function subscriptionInvoiceRowToDto(row: SubscriptionInvoiceRow): SubscriptionInvoiceDto {
  const toIso = (v: Date | string | null): string | null =>
    v ? (v instanceof Date ? v.toISOString() : new Date(v).toISOString()) : null;
  return {
    id: row.id,
    organizationId: row.organization_id,
    planId: row.plan_id,
    amountXof: Number(row.amount_xof),
    currency: row.currency ?? 'XOF',
    periodStart: toIso(row.period_start) ?? '',
    periodEnd: toIso(row.period_end) ?? '',
    dueAt: toIso(row.due_at),
    paymentMethod: row.payment_method ?? '',
    paymentReference: row.payment_reference ?? '',
    status: row.status,
    remindersSent: Number(row.reminders_sent ?? 0),
    lastReminderAt: toIso(row.last_reminder_at),
    paidAt: toIso(row.paid_at),
    createdAt: toIso(row.created_at),
  };
}

export interface EnsurePendingInvoiceInput {
  planId: string;
  amountXof: number;
  periodStart: string;
  periodEnd: string;
  dueAt: string;
}

/**
 * Garantit une facture PENDING pour l'organisation : réutilise la plus
 * récente facture ouverte (PENDING/OVERDUE) en l'alignant sur la période,
 * sinon en crée une. Retourne la ligne facture.
 */
export async function ensurePendingSubscriptionInvoice(
  client: DbClient,
  organizationId: string,
  input: EnsurePendingInvoiceInput
): Promise<SubscriptionInvoiceRow> {
  const existing = await client.query<SubscriptionInvoiceRow>(
    `SELECT ${SUBSCRIPTION_INVOICE_COLUMNS} FROM ${NEON_SCHEMA}.subscription_invoices
     WHERE organization_id = $1 AND status IN ('PENDING','OVERDUE')
     ORDER BY created_at DESC LIMIT 1`,
    [organizationId]
  );
  const current = existing.rows[0];
  if (current) {
    const periodStartMs = new Date(current.period_start).getTime();
    const inputStartMs = new Date(input.periodStart).getTime();
    if (current.plan_id === input.planId && Number(current.amount_xof) === input.amountXof && periodStartMs === inputStartMs) {
      return current;
    }
    await client.query(
      `UPDATE ${NEON_SCHEMA}.subscription_invoices
       SET plan_id = $2, amount_xof = $3, period_start = $4, period_end = $5, due_at = $6
       WHERE id = $1`,
      [current.id, input.planId, input.amountXof, input.periodStart, input.periodEnd, input.dueAt]
    );
    return { ...current, plan_id: input.planId, amount_xof: input.amountXof, period_start: input.periodStart, period_end: input.periodEnd, due_at: input.dueAt };
  }

  const invoiceId = newId('subinv');
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.subscription_invoices
       (id, organization_id, plan_id, amount_xof, currency, period_start, period_end, due_at,
        payment_method, payment_reference, status, reminders_sent, created_at)
     VALUES ($1,$2,$3,$4,'XOF',$5,$6,$7,'','','PENDING',0,NOW())
     ON CONFLICT (id) DO NOTHING`,
    [invoiceId, organizationId, input.planId, input.amountXof, input.periodStart, input.periodEnd, input.dueAt]
  );
  const created = await client.query<SubscriptionInvoiceRow>(
    `SELECT ${SUBSCRIPTION_INVOICE_COLUMNS} FROM ${NEON_SCHEMA}.subscription_invoices WHERE id = $1 LIMIT 1`,
    [invoiceId]
  );
  return (
    created.rows[0] ?? {
      id: invoiceId,
      organization_id: organizationId,
      plan_id: input.planId,
      amount_xof: input.amountXof,
      currency: 'XOF',
      period_start: input.periodStart,
      period_end: input.periodEnd,
      due_at: input.dueAt,
      payment_method: '',
      payment_reference: '',
      status: 'PENDING',
      reminders_sent: 0,
      last_reminder_at: null,
      paid_at: null,
      created_at: input.periodStart,
    }
  );
}

export interface MarkInvoicePaidInput {
  planId: string;
  amountXof: number;
  provider: string;
  paymentReference: string;
  renewsAt: string;
}

/**
 * Solde la facture ouverte la plus récente de l'organisation (PENDING ou
 * OVERDUE) avec la référence validée ; crée la facture payée si aucune
 * n'existe. La période payée couvre [maintenant, renewsAt].
 */
export async function markSubscriptionInvoicePaid(
  client: DbClient,
  organizationId: string,
  input: MarkInvoicePaidInput
): Promise<SubscriptionInvoiceRow> {
  const nowIso = new Date().toISOString();
  const existing = await client.query<SubscriptionInvoiceRow>(
    `SELECT ${SUBSCRIPTION_INVOICE_COLUMNS} FROM ${NEON_SCHEMA}.subscription_invoices
     WHERE organization_id = $1 AND status IN ('PENDING','OVERDUE')
     ORDER BY created_at DESC LIMIT 1`,
    [organizationId]
  );
  const current = existing.rows[0];
  if (current) {
    await client.query(
      `UPDATE ${NEON_SCHEMA}.subscription_invoices
       SET status = 'PAID', plan_id = $2, amount_xof = $3, period_start = $4, period_end = $5,
           payment_method = $6, payment_reference = $7, paid_at = NOW()
       WHERE id = $1`,
      [current.id, input.planId, input.amountXof, nowIso, input.renewsAt, input.provider, input.paymentReference]
    );
    return {
      ...current,
      status: 'PAID',
      plan_id: input.planId,
      amount_xof: input.amountXof,
      period_start: nowIso,
      period_end: input.renewsAt,
      payment_method: input.provider,
      payment_reference: input.paymentReference,
      paid_at: nowIso,
    };
  }

  const invoiceId = newId('subinv');
  await client.query(
    `INSERT INTO ${NEON_SCHEMA}.subscription_invoices
       (id, organization_id, plan_id, amount_xof, currency, period_start, period_end, due_at,
        payment_method, payment_reference, status, reminders_sent, paid_at, created_at)
     VALUES ($1,$2,$3,$4,'XOF',$5,$6,$5,$7,$8,'PAID',0,NOW(),NOW())
     ON CONFLICT (id) DO NOTHING`,
    [invoiceId, organizationId, input.planId, input.amountXof, nowIso, input.renewsAt, input.provider, input.paymentReference]
  );
  return {
    id: invoiceId,
    organization_id: organizationId,
    plan_id: input.planId,
    amount_xof: input.amountXof,
    currency: 'XOF',
    period_start: nowIso,
    period_end: input.renewsAt,
    due_at: nowIso,
    payment_method: input.provider,
    payment_reference: input.paymentReference,
    status: 'PAID',
    reminders_sent: 0,
    last_reminder_at: null,
    paid_at: nowIso,
    created_at: nowIso,
  };
}

/** Passe les factures PENDING d'une organisation en OVERDUE (suspension pour impayés). */
export async function markOpenInvoicesOverdue(client: DbClient, organizationId: string): Promise<number> {
  const res = await client.query<{ id: string }>(
    `UPDATE ${NEON_SCHEMA}.subscription_invoices SET status = 'OVERDUE'
     WHERE organization_id = $1 AND status = 'PENDING' RETURNING id`,
    [organizationId]
  );
  return res.rows.length;
}

/** Incrémente le compteur de relances d'une facture (balayage d'impayés). */
export async function recordInvoiceReminder(client: DbClient, invoiceId: string): Promise<void> {
  await client.query(
    `UPDATE ${NEON_SCHEMA}.subscription_invoices
     SET reminders_sent = reminders_sent + 1, last_reminder_at = NOW()
     WHERE id = $1`,
    [invoiceId]
  );
}
