-- HAIRYCUT — Migration 001 : Identité, rôles, appartenances, validation salons, paramètres commerciaux
-- RoaDV2 §4, §5, §6, §11.3, §22, §23
-- Strictement additive : aucune suppression ni modification destructrice des tables existantes.

CREATE SCHEMA IF NOT EXISTS hairycut_app;

CREATE TABLE IF NOT EXISTS hairycut_app.schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1. Complément de la table users existante (sans rewriting ni perte de données)
ALTER TABLE hairycut_app.users ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE hairycut_app.users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
ALTER TABLE hairycut_app.users ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ;
ALTER TABLE hairycut_app.users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE hairycut_app.users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS hairycut_app.user_profiles (
  user_id TEXT PRIMARY KEY REFERENCES hairycut_app.users(id) ON DELETE CASCADE,
  avatar_url TEXT,
  preferred_language TEXT NOT NULL DEFAULT 'fr',
  timezone TEXT NOT NULL DEFAULT 'Africa/Abidjan',
  marketing_consent BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hairycut_app.user_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES hairycut_app.users(id) ON DELETE CASCADE,
  session_kind TEXT NOT NULL DEFAULT 'user' CHECK (session_kind IN ('user', 'admin')),
  admin_role TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_user_sessions_user ON hairycut_app.user_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_hc_user_sessions_expiry ON hairycut_app.user_sessions(expires_at);

CREATE TABLE IF NOT EXISTS hairycut_app.password_reset_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES hairycut_app.users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hairycut_app.email_verifications (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES hairycut_app.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hairycut_app.permissions (
  code TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('establishment', 'admin')),
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS hairycut_app.role_permissions (
  role_code TEXT NOT NULL,
  permission_code TEXT NOT NULL REFERENCES hairycut_app.permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission_code)
);

/**
 * Une personne peut appartenir à plusieurs établissements (RoaDV2 §4.2).
 * Les clients particuliers n'ont pas de membership établissement : leurs données
 * privées sont séparées des fichiers clients internes des salons.
 */
CREATE TABLE IF NOT EXISTS hairycut_app.user_tenant_memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES hairycut_app.users(id) ON DELETE CASCADE,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES hairycut_app.organizations(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL,
  custom_permissions TEXT[] NOT NULL DEFAULT '{}',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, establishment_id)
);
CREATE INDEX IF NOT EXISTS idx_hc_memberships_user ON hairycut_app.user_tenant_memberships(user_id, active);
CREATE INDEX IF NOT EXISTS idx_hc_memberships_est ON hairycut_app.user_tenant_memberships(establishment_id);

-- 2. Dossiers d'inscription et validation Webmaster (RoaDV2 §5)
CREATE TABLE IF NOT EXISTS hairycut_app.salon_applications (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL REFERENCES hairycut_app.users(id),
  organization_name TEXT NOT NULL,
  salon_name TEXT NOT NULL,
  owner_full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'Abidjan',
  commune TEXT NOT NULL DEFAULT '',
  quartier TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  main_category TEXT NOT NULL DEFAULT '',
  terms_accepted_at TIMESTAMPTZ NOT NULL,
  privacy_accepted_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW'
    CHECK (status IN ('DRAFT','PENDING_REVIEW','UNDER_REVIEW','INFORMATION_REQUESTED','APPROVED','REJECTED','SUSPENDED')),
  decision_reason TEXT,
  establishment_id TEXT REFERENCES hairycut_app.establishments(id),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_applications_status ON hairycut_app.salon_applications(status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS hairycut_app.salon_application_events (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES hairycut_app.salon_applications(id) ON DELETE CASCADE,
  actor_user_id TEXT,
  actor_role TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_application_events_app ON hairycut_app.salon_application_events(application_id, created_at);

-- 3. Progression d'onboarding 3 étapes, reprenable en base (RoaDV2 §6)
CREATE TABLE IF NOT EXISTS hairycut_app.onboarding_progress (
  establishment_id TEXT PRIMARY KEY REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  current_step SMALLINT NOT NULL DEFAULT 1 CHECK (current_step BETWEEN 1 AND 3),
  step1_completed BOOLEAN NOT NULL DEFAULT FALSE,
  step2_completed BOOLEAN NOT NULL DEFAULT FALSE,
  step3_completed BOOLEAN NOT NULL DEFAULT FALSE,
  step1_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  step2_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  step3_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  onboarding_status TEXT NOT NULL DEFAULT 'IN_PROGRESS'
    CHECK (onboarding_status IN ('IN_PROGRESS','COMPLETED')),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Paramètres commerciaux versionnés (RoaDV2 §11.3)
CREATE TABLE IF NOT EXISTS hairycut_app.price_rules (
  version INTEGER PRIMARY KEY,
  markup_percent INTEGER NOT NULL DEFAULT 40 CHECK (markup_percent >= 0 AND markup_percent <= 100),
  currency TEXT NOT NULL DEFAULT 'XOF',
  vendor_bears_delivery_fee BOOLEAN NOT NULL DEFAULT FALSE,
  vendor_bears_payment_fee BOOLEAN NOT NULL DEFAULT FALSE,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT NOT NULL DEFAULT 'system',
  notes TEXT NOT NULL DEFAULT ''
);

INSERT INTO hairycut_app.price_rules (version, markup_percent, currency, notes)
VALUES (1, 40, 'XOF', 'Règle RoaDV2 §11 : +40 % sur le prix de référence salon')
ON CONFLICT (version) DO NOTHING;

-- 5. Compléments non destructifs sur les tables métier existantes
ALTER TABLE hairycut_app.establishments ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'APPROVED';
ALTER TABLE hairycut_app.establishments ADD COLUMN IF NOT EXISTS onboarding_status TEXT NOT NULL DEFAULT 'COMPLETED';
ALTER TABLE hairycut_app.establishments ADD COLUMN IF NOT EXISTS booking_policy JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE hairycut_app.establishments ADD COLUMN IF NOT EXISTS logo_url TEXT;
ALTER TABLE hairycut_app.establishments ADD COLUMN IF NOT EXISTS cover_url TEXT;
ALTER TABLE hairycut_app.establishments ADD COLUMN IF NOT EXISTS gallery_urls JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE hairycut_app.establishments ADD COLUMN IF NOT EXISTS social_links JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE hairycut_app.establishments ADD COLUMN IF NOT EXISTS geolocation JSONB;
ALTER TABLE hairycut_app.establishments ADD COLUMN IF NOT EXISTS closed_days TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE hairycut_app.bookings ADD COLUMN IF NOT EXISTS customer_user_id TEXT;
ALTER TABLE hairycut_app.bookings ADD COLUMN IF NOT EXISTS service_price_snapshot_xof INTEGER;
ALTER TABLE hairycut_app.bookings ADD COLUMN IF NOT EXISTS service_duration_snapshot_min INTEGER;
ALTER TABLE hairycut_app.bookings ADD COLUMN IF NOT EXISTS prep_min INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hairycut_app.bookings ADD COLUMN IF NOT EXISTS cleanup_min INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hairycut_app.bookings ADD COLUMN IF NOT EXISTS workstation_id TEXT;
ALTER TABLE hairycut_app.bookings ADD COLUMN IF NOT EXISTS status_v2 TEXT NOT NULL DEFAULT 'CONFIRMED';
ALTER TABLE hairycut_app.bookings ADD COLUMN IF NOT EXISTS guest_booking BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_hc_bookings_customer_user ON hairycut_app.bookings(customer_user_id);

ALTER TABLE hairycut_app.products ADD COLUMN IF NOT EXISTS moderation_status_v2 TEXT NOT NULL DEFAULT 'PUBLISHED';
ALTER TABLE hairycut_app.products ADD COLUMN IF NOT EXISTS sku TEXT;
ALTER TABLE hairycut_app.products ADD COLUMN IF NOT EXISTS brand TEXT;
ALTER TABLE hairycut_app.products ADD COLUMN IF NOT EXISTS image_urls JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE hairycut_app.products ADD COLUMN IF NOT EXISTS stock_reserved_qty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hairycut_app.products ADD COLUMN IF NOT EXISTS price_rule_version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE hairycut_app.marketplace_orders ADD COLUMN IF NOT EXISTS status_v2 TEXT NOT NULL DEFAULT 'PENDING';
ALTER TABLE hairycut_app.marketplace_orders ADD COLUMN IF NOT EXISTS price_rule_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE hairycut_app.marketplace_orders ADD COLUMN IF NOT EXISTS vendor_reference_total_xof INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hairycut_app.marketplace_orders ADD COLUMN IF NOT EXISTS platform_markup_total_xof INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hairycut_app.marketplace_orders ADD COLUMN IF NOT EXISTS delivery_fee_xof INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hairycut_app.marketplace_orders ADD COLUMN IF NOT EXISTS payment_fee_xof INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hairycut_app.marketplace_orders ADD COLUMN IF NOT EXISTS discount_xof INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hairycut_app.marketplace_orders ADD COLUMN IF NOT EXISTS delivery_address TEXT NOT NULL DEFAULT '';
ALTER TABLE hairycut_app.marketplace_orders ADD COLUMN IF NOT EXISTS customer_phone TEXT NOT NULL DEFAULT '';
