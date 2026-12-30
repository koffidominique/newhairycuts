import type { HairyCutDatabase } from '../src/types/domain.ts';
import {
  getDatabaseUrl as getRuntimeDatabaseUrl,
  type Database,
  type DbClient,
} from './db.ts';
import { closeRuntimeDatabase, getRuntimeDatabase, isExternalDatabaseConfigured } from './runtime.ts';

export const NEON_SCHEMA = 'hairycut_app';

let schemaInitialized = false;

export function getDatabaseUrl(): string {
  return getRuntimeDatabaseUrl();
}

/** Vrai uniquement si une base PostgreSQL externe est configurée par variable d'environnement. */
export function isNeonConfigured(): boolean {
  return isExternalDatabaseConfigured();
}

/** Base de données du runtime (PostgreSQL externe ou PGlite local), si initialisée. */
export function getDb(): Database | null {
  return getRuntimeDatabase();
}

export const BOOTSTRAP_STATEMENTS: string[] = [
  `CREATE SCHEMA IF NOT EXISTS ${NEON_SCHEMA}`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.app_state (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    payload JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.subscription_plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    monthly_price_xof INTEGER NOT NULL CHECK (monthly_price_xof >= 0),
    trial_days INTEGER NOT NULL DEFAULT 0,
    max_establishments INTEGER NOT NULL DEFAULT 1,
    max_staff INTEGER NOT NULL DEFAULT 1,
    marketplace_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    advanced_reports_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    visible BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    max_manager_accounts INTEGER NOT NULL DEFAULT 1,
    features TEXT[] NOT NULL DEFAULT '{}',
    recommended BOOLEAN NOT NULL DEFAULT FALSE,
    archived BOOLEAN NOT NULL DEFAULT FALSE,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.users (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    global_role TEXT NOT NULL DEFAULT 'customer',
    status TEXT NOT NULL DEFAULT 'active',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.organizations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    subscription_plan_id TEXT NOT NULL,
    subscription_status TEXT NOT NULL,
    subscription_renews_at TIMESTAMPTZ NOT NULL,
    grace_period_days INTEGER NOT NULL DEFAULT 5,
    status TEXT NOT NULL DEFAULT 'active',
    suspension_reason TEXT,
    subscription_pending_plan_id TEXT,
    subscription_pending_effective_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.establishments (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    commune TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT 'Abidjan',
    country TEXT NOT NULL DEFAULT 'Côte d''Ivoire',
    seat_count INTEGER NOT NULL DEFAULT 4,
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    status TEXT NOT NULL DEFAULT 'active',
    default_commission_rate INTEGER NOT NULL DEFAULT 30,
    product_commission_rate INTEGER NOT NULL DEFAULT 10,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.staff (
    id TEXT PRIMARY KEY,
    establishment_id TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL,
    specialty TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    pin_hash TEXT NOT NULL,
    failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
    pin_locked BOOLEAN NOT NULL DEFAULT FALSE,
    service_commission_rate INTEGER NOT NULL DEFAULT 0,
    product_commission_rate INTEGER NOT NULL DEFAULT 0,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.services (
    id TEXT PRIMARY KEY,
    establishment_id TEXT NOT NULL,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price_xof INTEGER NOT NULL CHECK (price_xof >= 0),
    duration_min INTEGER NOT NULL CHECK (duration_min > 0),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    popular BOOLEAN NOT NULL DEFAULT FALSE
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.products (
    id TEXT PRIMARY KEY,
    establishment_id TEXT NOT NULL,
    name TEXT NOT NULL,
    slug TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    price_xof INTEGER NOT NULL CHECK (price_xof >= 0),
    promo_price_xof INTEGER,
    stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
    low_stock_threshold INTEGER NOT NULL DEFAULT 5,
    published_to_marketplace BOOLEAN NOT NULL DEFAULT FALSE,
    moderation_status TEXT NOT NULL DEFAULT 'pending',
    rejection_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.customers (
    id TEXT PRIMARY KEY,
    establishment_id TEXT NOT NULL,
    full_name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    loyalty_points INTEGER NOT NULL DEFAULT 0,
    total_visits INTEGER NOT NULL DEFAULT 0,
    total_spent_xof INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.bookings (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL,
    establishment_id TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL DEFAULT '',
    service_id TEXT NOT NULL,
    stylist_id TEXT NOT NULL,
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    duration_min INTEGER NOT NULL DEFAULT 30,
    amount_xof INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.tickets (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL,
    establishment_id TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    stylist_id TEXT,
    subtotal_xof INTEGER NOT NULL DEFAULT 0,
    discount_xof INTEGER NOT NULL DEFAULT 0,
    total_xof INTEGER NOT NULL DEFAULT 0,
    paid_xof INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    refund_reason TEXT,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.expenses (
    id TEXT PRIMARY KEY,
    establishment_id TEXT NOT NULL,
    category TEXT NOT NULL,
    label TEXT NOT NULL,
    amount_xof INTEGER NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL,
    operator_name TEXT NOT NULL,
    date TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.commission_transactions (
    id TEXT PRIMARY KEY,
    establishment_id TEXT NOT NULL,
    ticket_id TEXT NOT NULL,
    stylist_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    base_amount_xof INTEGER NOT NULL DEFAULT 0,
    rate_percent INTEGER NOT NULL DEFAULT 0,
    commission_xof INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.cash_closings (
    id TEXT PRIMARY KEY,
    establishment_id TEXT NOT NULL,
    opening_float_xof INTEGER NOT NULL DEFAULT 0,
    cash_in_xof INTEGER NOT NULL DEFAULT 0,
    cash_expenses_xof INTEGER NOT NULL DEFAULT 0,
    cash_refunds_xof INTEGER NOT NULL DEFAULT 0,
    theoretical_balance_xof INTEGER NOT NULL DEFAULT 0,
    actual_balance_xof INTEGER NOT NULL DEFAULT 0,
    variance_xof INTEGER NOT NULL DEFAULT 0,
    operator_name TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.inventory_movements (
    id TEXT PRIMARY KEY,
    establishment_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    product_name TEXT NOT NULL,
    type TEXT NOT NULL,
    delta_qty INTEGER NOT NULL,
    resulting_qty INTEGER NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    operator_name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.marketplace_orders (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL,
    customer_user_id TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    fulfillment_mode TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    payment_status TEXT NOT NULL,
    subtotal_xof INTEGER NOT NULL DEFAULT 0,
    delivery_fee_xof INTEGER NOT NULL DEFAULT 0,
    total_xof INTEGER NOT NULL DEFAULT 0,
    platform_commission_xof INTEGER NOT NULL DEFAULT 0,
    idempotency_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.marketplace_vendor_sub_orders (
    id TEXT PRIMARY KEY,
    parent_order_id TEXT NOT NULL,
    reference TEXT NOT NULL,
    establishment_id TEXT NOT NULL,
    subtotal_xof INTEGER NOT NULL DEFAULT 0,
    platform_commission_xof INTEGER NOT NULL DEFAULT 0,
    vendor_net_xof INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    fulfillment_mode TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.subscription_payment_requests (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    requested_plan_id TEXT NOT NULL,
    amount_xof INTEGER NOT NULL DEFAULT 0,
    provider TEXT NOT NULL,
    payment_reference TEXT NOT NULL,
    status TEXT NOT NULL,
    rejection_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.support_tickets (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL,
    organization_name TEXT NOT NULL DEFAULT '',
    requester_name TEXT NOT NULL,
    category TEXT NOT NULL,
    priority TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ${NEON_SCHEMA}.audit_logs (
    id TEXT PRIMARY KEY,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    establishment_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_hc_establishments_org ON ${NEON_SCHEMA}.establishments(organization_id)`,
  `CREATE INDEX IF NOT EXISTS idx_hc_staff_est ON ${NEON_SCHEMA}.staff(establishment_id)`,
  `CREATE INDEX IF NOT EXISTS idx_hc_services_est ON ${NEON_SCHEMA}.services(establishment_id)`,
  `CREATE INDEX IF NOT EXISTS idx_hc_products_est ON ${NEON_SCHEMA}.products(establishment_id)`,
  `CREATE INDEX IF NOT EXISTS idx_hc_customers_est ON ${NEON_SCHEMA}.customers(establishment_id)`,
  `CREATE INDEX IF NOT EXISTS idx_hc_bookings_est_date ON ${NEON_SCHEMA}.bookings(establishment_id, date)`,
  `CREATE INDEX IF NOT EXISTS idx_hc_tickets_est_status ON ${NEON_SCHEMA}.tickets(establishment_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_hc_sub_orders_est ON ${NEON_SCHEMA}.marketplace_vendor_sub_orders(establishment_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_hc_audit_created ON ${NEON_SCHEMA}.audit_logs(created_at DESC)`,
  // Extensions SaaS (Phase 2) — idempotentes pour les bases existantes.
  `ALTER TABLE ${NEON_SCHEMA}.subscription_plans ADD COLUMN IF NOT EXISTS max_manager_accounts INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE ${NEON_SCHEMA}.subscription_plans ADD COLUMN IF NOT EXISTS features TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE ${NEON_SCHEMA}.subscription_plans ADD COLUMN IF NOT EXISTS recommended BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE ${NEON_SCHEMA}.subscription_plans ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE ${NEON_SCHEMA}.subscription_plans ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE ${NEON_SCHEMA}.subscription_plans ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `ALTER TABLE ${NEON_SCHEMA}.organizations ADD COLUMN IF NOT EXISTS subscription_pending_plan_id TEXT`,
  `ALTER TABLE ${NEON_SCHEMA}.organizations ADD COLUMN IF NOT EXISTS subscription_pending_effective_at TIMESTAMPTZ`,
];

export async function ensureNeonSchema(client: DbClient): Promise<void> {
  if (schemaInitialized) return;
  for (const stmt of BOOTSTRAP_STATEMENTS) {
    await client.query(stmt);
  }
  schemaInitialized = true;
}

export async function checkNeonHealth(): Promise<{
  neonConfigured: boolean;
  connected: boolean;
  schema: string;
  tableCount: number;
  hasState: boolean;
}> {
  const db = getRuntimeDatabase();
  if (!db) {
    return { neonConfigured: isNeonConfigured(), connected: false, schema: NEON_SCHEMA, tableCount: 0, hasState: false };
  }
  await ensureNeonSchema(db);
  const tablesRes = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM information_schema.tables WHERE table_schema = $1`,
    [NEON_SCHEMA]
  );
  const stateRes = await db.query<{ exists: boolean }>(
    `SELECT EXISTS(SELECT 1 FROM ${NEON_SCHEMA}.app_state WHERE id = 1) AS exists`
  );
  return {
    neonConfigured: isNeonConfigured(),
    connected: true,
    schema: NEON_SCHEMA,
    tableCount: Number(tablesRes.rows[0]?.count ?? 0),
    hasState: Boolean(stateRes.rows[0]?.exists),
  };
}

export async function loadNeonState(): Promise<{ payload: HairyCutDatabase | null; updatedAt: string | null }> {
  const db = getRuntimeDatabase();
  if (!db) return { payload: null, updatedAt: null };
  await ensureNeonSchema(db);
  const res = await db.query<{ payload: HairyCutDatabase; updated_at: Date }>(
    `SELECT payload, updated_at FROM ${NEON_SCHEMA}.app_state WHERE id = 1`
  );
  if (res.rows.length === 0) {
    return { payload: null, updatedAt: null };
  }
  return {
    payload: res.rows[0].payload,
    updatedAt: res.rows[0].updated_at.toISOString(),
  };
}

export async function saveNeonState(payload: HairyCutDatabase): Promise<{ updatedAt: string }> {
  const db = getRuntimeDatabase();
  if (!db) {
    throw new Error('DATABASE_NOT_CONFIGURED');
  }
  await ensureNeonSchema(db);
  let updatedAt = '';
  await db.withTransaction(async (client) => {

    const snapshotRes = await client.query<{ updated_at: Date }>(
      `INSERT INTO ${NEON_SCHEMA}.app_state (id, payload, updated_at)
       VALUES (1, $1::jsonb, NOW())
       ON CONFLICT (id)
       DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
       RETURNING updated_at`,
      [JSON.stringify(payload)]
    );

    for (const p of payload.plans) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.subscription_plans
          (id, name, description, monthly_price_xof, trial_days, max_establishments, max_staff, marketplace_enabled, advanced_reports_enabled, visible, sort_order,
           max_manager_accounts, features, recommended, archived, version, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NOW())
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           monthly_price_xof = EXCLUDED.monthly_price_xof,
           trial_days = EXCLUDED.trial_days,
           max_establishments = EXCLUDED.max_establishments,
           max_staff = EXCLUDED.max_staff,
           marketplace_enabled = EXCLUDED.marketplace_enabled,
           advanced_reports_enabled = EXCLUDED.advanced_reports_enabled,
           visible = EXCLUDED.visible,
           sort_order = EXCLUDED.sort_order,
           max_manager_accounts = EXCLUDED.max_manager_accounts,
           features = EXCLUDED.features,
           recommended = EXCLUDED.recommended,
           archived = EXCLUDED.archived,
           version = EXCLUDED.version,
           updated_at = NOW()`,
        [
          p.id,
          p.name,
          p.description,
          Math.max(0, Math.round(p.monthlyPriceXof)),
          Math.max(0, Math.round(p.trialDays)),
          Math.max(1, Math.round(p.maxEstablishments)),
          Math.max(1, Math.round(p.maxStaff)),
          Boolean(p.marketplaceEnabled),
          Boolean(p.advancedReportsEnabled),
          Boolean(p.visible),
          Math.round(p.sortOrder),
          Math.max(1, Math.round(p.maxManagerAccounts ?? 1)),
          p.features ?? [],
          Boolean(p.recommended),
          Boolean(p.archived),
          Math.max(1, Math.round(p.version ?? 1)),
        ]
      );
    }

    for (const u of payload.users) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.users (id, full_name, email, phone, global_role, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (id) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           email = EXCLUDED.email,
           phone = EXCLUDED.phone,
           global_role = EXCLUDED.global_role,
           status = EXCLUDED.status`,
        [u.id, u.fullName, u.email, u.phone, u.globalRole, u.status, u.createdAt]
      );
    }

    for (const o of payload.organizations) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.organizations
          (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status, suspension_reason, created_at,
           subscription_pending_plan_id, subscription_pending_effective_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           subscription_plan_id = EXCLUDED.subscription_plan_id,
           subscription_status = EXCLUDED.subscription_status,
           subscription_renews_at = EXCLUDED.subscription_renews_at,
           grace_period_days = EXCLUDED.grace_period_days,
           status = EXCLUDED.status,
           suspension_reason = EXCLUDED.suspension_reason,
           subscription_pending_plan_id = EXCLUDED.subscription_pending_plan_id,
           subscription_pending_effective_at = EXCLUDED.subscription_pending_effective_at`,
        [
          o.id,
          o.name,
          o.ownerUserId,
          o.subscriptionPlanId,
          o.subscriptionStatus,
          o.subscriptionRenewsAt,
          Math.max(0, Math.round(o.gracePeriodDays)),
          o.status,
          o.suspensionReason ?? null,
          o.createdAt,
          o.subscriptionPendingPlanId ?? null,
          o.subscriptionPendingEffectiveAt ?? null,
        ]
      );
    }

    for (const e of payload.establishments) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.establishments
          (id, organization_id, name, slug, description, phone, email, address, commune, city, country, seat_count, is_published, status, default_commission_rate, product_commission_rate, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           slug = EXCLUDED.slug,
           description = EXCLUDED.description,
           phone = EXCLUDED.phone,
           email = EXCLUDED.email,
           address = EXCLUDED.address,
           commune = EXCLUDED.commune,
           seat_count = EXCLUDED.seat_count,
           is_published = EXCLUDED.is_published,
           status = EXCLUDED.status,
           default_commission_rate = EXCLUDED.default_commission_rate,
           product_commission_rate = EXCLUDED.product_commission_rate`,
        [
          e.id,
          e.organizationId,
          e.name,
          e.slug,
          e.description,
          e.phone,
          e.email,
          e.address,
          e.commune,
          e.city,
          e.country,
          Math.max(1, Math.round(e.seatCount)),
          Boolean(e.isPublished),
          e.status,
          Math.round(e.defaultCommissionRate),
          Math.round(e.productCommissionRate),
          e.createdAt,
        ]
      );
    }

    for (const s of payload.staff) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.staff
          (id, establishment_id, full_name, role, specialty, phone, pin_hash, failed_pin_attempts, pin_locked, service_commission_rate, product_commission_rate, active, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           role = EXCLUDED.role,
           specialty = EXCLUDED.specialty,
           phone = EXCLUDED.phone,
           pin_hash = EXCLUDED.pin_hash,
           failed_pin_attempts = EXCLUDED.failed_pin_attempts,
           pin_locked = EXCLUDED.pin_locked,
           service_commission_rate = EXCLUDED.service_commission_rate,
           product_commission_rate = EXCLUDED.product_commission_rate,
           active = EXCLUDED.active`,
        [
          s.id,
          s.establishmentId,
          s.fullName,
          s.role,
          s.specialty,
          s.phone,
          s.pinHash,
          Math.max(0, Math.round(s.failedPinAttempts)),
          Boolean(s.pinLocked),
          Math.round(s.serviceCommissionRate),
          Math.round(s.productCommissionRate),
          Boolean(s.active),
          s.createdAt,
        ]
      );
    }

    for (const srv of payload.services) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.services (id, establishment_id, category, name, description, price_xof, duration_min, active, popular)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET
           category = EXCLUDED.category,
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           price_xof = EXCLUDED.price_xof,
           duration_min = EXCLUDED.duration_min,
           active = EXCLUDED.active,
           popular = EXCLUDED.popular`,
        [
          srv.id,
          srv.establishmentId,
          srv.category,
          srv.name,
          srv.description,
          Math.max(0, Math.round(srv.priceXof)),
          Math.max(1, Math.round(srv.durationMin)),
          Boolean(srv.active),
          Boolean(srv.popular),
        ]
      );
    }

    for (const prd of payload.products) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.products
          (id, establishment_id, name, slug, description, category, price_xof, promo_price_xof, stock_qty, low_stock_threshold, published_to_marketplace, moderation_status, rejection_reason, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           category = EXCLUDED.category,
           price_xof = EXCLUDED.price_xof,
           promo_price_xof = EXCLUDED.promo_price_xof,
           stock_qty = EXCLUDED.stock_qty,
           low_stock_threshold = EXCLUDED.low_stock_threshold,
           published_to_marketplace = EXCLUDED.published_to_marketplace,
           moderation_status = EXCLUDED.moderation_status,
           rejection_reason = EXCLUDED.rejection_reason,
           updated_at = EXCLUDED.updated_at`,
        [
          prd.id,
          prd.establishmentId,
          prd.name,
          prd.slug,
          prd.description,
          prd.category,
          Math.max(0, Math.round(prd.priceXof)),
          prd.promoPriceXof != null ? Math.max(0, Math.round(prd.promoPriceXof)) : null,
          Math.max(0, Math.round(prd.stockQty)),
          Math.max(0, Math.round(prd.lowStockThreshold)),
          Boolean(prd.publishedToMarketplace),
          prd.moderationStatus,
          prd.rejectionReason ?? null,
          prd.createdAt,
          prd.updatedAt,
        ]
      );
    }

    for (const c of payload.customers) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.customers (id, establishment_id, full_name, phone, email, loyalty_points, total_visits, total_spent_xof, notes, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (id) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           phone = EXCLUDED.phone,
           email = EXCLUDED.email,
           loyalty_points = EXCLUDED.loyalty_points,
           total_visits = EXCLUDED.total_visits,
           total_spent_xof = EXCLUDED.total_spent_xof,
           notes = EXCLUDED.notes`,
        [
          c.id,
          c.establishmentId,
          c.fullName,
          c.phone,
          c.email,
          Math.max(0, Math.round(c.loyaltyPoints)),
          Math.max(0, Math.round(c.totalVisits)),
          Math.max(0, Math.round(c.totalSpentXof)),
          c.notes,
          c.createdAt,
        ]
      );
    }

    for (const b of payload.bookings) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.bookings
          (id, reference, establishment_id, customer_name, customer_phone, service_id, stylist_id, date, start_time, end_time, duration_min, amount_xof, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           date = EXCLUDED.date,
           start_time = EXCLUDED.start_time,
           end_time = EXCLUDED.end_time`,
        [
          b.id,
          b.reference,
          b.establishmentId,
          b.customerName,
          b.customerPhone,
          b.serviceId,
          b.stylistId,
          b.date,
          b.startTime,
          b.endTime,
          Math.max(1, Math.round(b.durationMin)),
          Math.max(0, Math.round(b.amountXof)),
          b.status,
          b.createdAt,
        ]
      );
    }

    for (const t of payload.tickets) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.tickets
          (id, reference, establishment_id, customer_name, stylist_id, subtotal_xof, discount_xof, total_xof, paid_xof, status, refund_reason, idempotency_key, created_at, paid_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           refund_reason = EXCLUDED.refund_reason,
           paid_xof = EXCLUDED.paid_xof,
           paid_at = EXCLUDED.paid_at`,
        [
          t.id,
          t.reference,
          t.establishmentId,
          t.customerName,
          t.stylistId ?? null,
          Math.max(0, Math.round(t.subtotalXof)),
          Math.max(0, Math.round(t.discountXof)),
          Math.max(0, Math.round(t.totalXof)),
          Math.max(0, Math.round(t.paidXof)),
          t.status,
          t.refundReason ?? null,
          t.idempotencyKey ?? null,
          t.createdAt,
          t.paidAt ?? null,
        ]
      );
    }

    for (const ex of payload.expenses) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.expenses
          (id, establishment_id, category, label, amount_xof, payment_method, operator_name, date, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [
          ex.id,
          ex.establishmentId,
          ex.category,
          ex.label,
          Math.max(0, Math.round(ex.amountXof)),
          ex.paymentMethod,
          ex.operatorName,
          ex.date,
          ex.createdAt,
        ]
      );
    }

    for (const cm of payload.commissions) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.commission_transactions
          (id, establishment_id, ticket_id, stylist_id, kind, base_amount_xof, rate_percent, commission_xof, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [
          cm.id,
          cm.establishmentId,
          cm.ticketId,
          cm.stylistId,
          cm.kind,
          Math.max(0, Math.round(cm.baseAmountXof)),
          Math.round(cm.ratePercent),
          Math.max(0, Math.round(cm.commissionXof)),
          cm.createdAt,
        ]
      );
    }

    for (const cls of payload.cashClosings) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.cash_closings
          (id, establishment_id, opening_float_xof, cash_in_xof, cash_expenses_xof, cash_refunds_xof, theoretical_balance_xof, actual_balance_xof, variance_xof, operator_name, notes, closed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (id) DO NOTHING`,
        [
          cls.id,
          cls.establishmentId,
          Math.round(cls.openingFloatXof),
          Math.round(cls.cashInXof),
          Math.round(cls.cashExpensesXof),
          Math.round(cls.cashRefundsXof),
          Math.round(cls.theoreticalBalanceXof),
          Math.round(cls.actualBalanceXof),
          Math.round(cls.varianceXof),
          cls.operatorName,
          cls.notes,
          cls.closedAt,
        ]
      );
    }

    for (const mov of payload.inventoryMovements) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.inventory_movements
          (id, establishment_id, product_id, product_name, type, delta_qty, resulting_qty, reason, operator_name, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (id) DO NOTHING`,
        [
          mov.id,
          mov.establishmentId,
          mov.productId,
          mov.productName,
          mov.type,
          Math.round(mov.deltaQty),
          Math.round(mov.resultingQty),
          mov.reason,
          mov.operatorName,
          mov.createdAt,
        ]
      );
    }

    for (const ord of payload.orders) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.marketplace_orders
          (id, reference, customer_user_id, customer_name, fulfillment_mode, payment_method, payment_status, subtotal_xof, delivery_fee_xof, total_xof, platform_commission_xof, idempotency_key, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO UPDATE SET payment_status = EXCLUDED.payment_status`,
        [
          ord.id,
          ord.reference,
          ord.customerUserId,
          ord.customerName,
          ord.fulfillmentMode,
          ord.paymentMethod,
          ord.paymentStatus,
          Math.max(0, Math.round(ord.subtotalXof)),
          Math.max(0, Math.round(ord.deliveryFeeXof)),
          Math.max(0, Math.round(ord.totalXof)),
          Math.max(0, Math.round(ord.platformCommissionXof)),
          ord.idempotencyKey ?? null,
          ord.createdAt,
        ]
      );
      for (const sub of ord.subOrders) {
        await client.query(
          `INSERT INTO ${NEON_SCHEMA}.marketplace_vendor_sub_orders
            (id, parent_order_id, reference, establishment_id, subtotal_xof, platform_commission_xof, vendor_net_xof, status, fulfillment_mode, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, updated_at = EXCLUDED.updated_at`,
          [
            sub.id,
            sub.parentOrderId,
            sub.reference,
            sub.establishmentId,
            Math.max(0, Math.round(sub.subtotalXof)),
            Math.max(0, Math.round(sub.platformCommissionXof)),
            Math.max(0, Math.round(sub.vendorNetXof)),
            sub.status,
            sub.fulfillmentMode,
            sub.updatedAt,
          ]
        );
      }
    }

    for (const pr of payload.paymentRequests) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.subscription_payment_requests
          (id, organization_id, requested_plan_id, amount_xof, provider, payment_reference, status, rejection_reason, created_at, reviewed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           rejection_reason = EXCLUDED.rejection_reason,
           reviewed_at = EXCLUDED.reviewed_at`,
        [
          pr.id,
          pr.organizationId,
          pr.requestedPlanId,
          Math.max(0, Math.round(pr.amountXof)),
          pr.provider,
          pr.paymentReference,
          pr.status,
          pr.rejectionReason ?? null,
          pr.createdAt,
          pr.reviewedAt ?? null,
        ]
      );
    }

    for (const st of payload.supportTickets) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.support_tickets
          (id, reference, organization_name, requester_name, category, priority, subject, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
        [
          st.id,
          st.reference,
          st.organizationName,
          st.requesterName,
          st.category,
          st.priority,
          st.subject,
          st.status,
          st.createdAt,
        ]
      );
    }

    for (const al of payload.auditLogs.slice(0, 150)) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.audit_logs
          (id, actor_name, actor_role, action, entity_type, entity_id, details, establishment_id, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [
          al.id,
          al.actorName,
          al.actorRole,
          al.action,
          al.entityType,
          al.entityId,
          al.details,
          al.establishmentId ?? null,
          al.createdAt,
        ]
      );
    }

    updatedAt = snapshotRes.rows[0].updated_at.toISOString();
  });
  return { updatedAt };
}

const SUMMARY_TABLES = [
  'organizations',
  'establishments',
  'staff',
  'services',
  'products',
  'customers',
  'bookings',
  'tickets',
  'expenses',
  'commission_transactions',
  'cash_closings',
  'inventory_movements',
  'marketplace_orders',
  'marketplace_vendor_sub_orders',
  'subscription_payment_requests',
  'support_tickets',
  'audit_logs',
] as const;

export async function getNeonSummary(): Promise<{
  connected: boolean;
  schema: string;
  tableCount: number;
  updatedAt: string | null;
  counts: Record<string, number>;
}> {
  const db = getRuntimeDatabase();
  if (!db) {
    return { connected: false, schema: NEON_SCHEMA, tableCount: 0, updatedAt: null, counts: {} };
  }
  await ensureNeonSchema(db);
  const tablesRes = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM information_schema.tables WHERE table_schema = $1`,
    [NEON_SCHEMA]
  );
  const stateMeta = await db.query<{ updated_at: Date }>(
    `SELECT updated_at FROM ${NEON_SCHEMA}.app_state WHERE id = 1`
  );
  const counts: Record<string, number> = {};
  for (const tbl of SUMMARY_TABLES) {
    const r = await db.query<{ c: number }>(`SELECT COUNT(*)::int AS c FROM ${NEON_SCHEMA}.${tbl}`);
    counts[tbl] = r.rows[0]?.c ?? 0;
  }
  return {
    connected: true,
    schema: NEON_SCHEMA,
    tableCount: Number(tablesRes.rows[0]?.count ?? 0),
    updatedAt: stateMeta.rows[0]?.updated_at?.toISOString() ?? null,
    counts,
  };
}

export async function closeNeonPool(): Promise<void> {
  schemaInitialized = false;
  await closeRuntimeDatabase();
}
