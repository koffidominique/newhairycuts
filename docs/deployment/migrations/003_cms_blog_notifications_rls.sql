-- HAIRYCUT — Migration 003 : CMS structuré, blog Conseil & Actu, notifications, avis vérifiés, RLS
-- RoaDV2 §16, §17, §18, §19, §4.1

CREATE TABLE IF NOT EXISTS hairycut_app.cms_sections (
  id TEXT PRIMARY KEY,
  section_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  subtitle TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  cta_label TEXT,
  cta_url TEXT,
  content JSONB NOT NULL DEFAULT '{}'::jsonb,
  sort_order INTEGER NOT NULL DEFAULT 0,
  visible BOOLEAN NOT NULL DEFAULT TRUE,
  editorial_status TEXT NOT NULL DEFAULT 'PUBLISHED'
    CHECK (editorial_status IN ('DRAFT','PENDING_REVIEW','PUBLISHED','SCHEDULED','ARCHIVED')),
  scheduled_at TIMESTAMPTZ,
  seo_title TEXT,
  seo_description TEXT,
  canonical_url TEXT,
  og_image_url TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hairycut_app.cms_revisions (
  id TEXT PRIMARY KEY,
  section_id TEXT REFERENCES hairycut_app.cms_sections(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  snapshot JSONB NOT NULL,
  author TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_cms_revisions_entity ON hairycut_app.cms_revisions(entity_type, entity_id, version DESC);

CREATE TABLE IF NOT EXISTS hairycut_app.redirects (
  from_path TEXT PRIMARY KEY,
  to_path TEXT NOT NULL,
  http_status INTEGER NOT NULL DEFAULT 301 CHECK (http_status IN (301, 302, 307, 308)),
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS hairycut_app.blog_categories (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS hairycut_app.blog_posts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  cover_image_url TEXT,
  gallery_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  category_id TEXT REFERENCES hairycut_app.blog_categories(id),
  author_user_id TEXT,
  author_name TEXT NOT NULL DEFAULT 'Rédaction HairyCut',
  keywords TEXT[] NOT NULL DEFAULT '{}',
  seo_title TEXT,
  seo_description TEXT,
  editorial_status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (editorial_status IN ('DRAFT','PENDING_REVIEW','PUBLISHED','SCHEDULED','ARCHIVED')),
  scheduled_at TIMESTAMPTZ,
  published_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_blog_posts_status_date ON hairycut_app.blog_posts(editorial_status, published_at DESC);

CREATE TABLE IF NOT EXISTS hairycut_app.blog_tags (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hairycut_app.blog_post_tags (
  post_id TEXT NOT NULL REFERENCES hairycut_app.blog_posts(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES hairycut_app.blog_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, tag_id)
);

CREATE TABLE IF NOT EXISTS hairycut_app.blog_comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES hairycut_app.blog_posts(id) ON DELETE CASCADE,
  user_id TEXT,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  moderation_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (moderation_status IN ('PENDING','APPROVED','REJECTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hairycut_app.newsletter_subscribers (
  email TEXT PRIMARY KEY,
  subscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unsubscribed_at TIMESTAMPTZ,
  consent_source TEXT NOT NULL DEFAULT 'site_public'
);

-- Notifications : modèles, journal réel des envois, préférences (RoaDV2 §19)
CREATE TABLE IF NOT EXISTS hairycut_app.notification_templates (
  code TEXT PRIMARY KEY,
  channel TEXT NOT NULL CHECK (channel IN ('in_app','email','sms','whatsapp')),
  locale TEXT NOT NULL DEFAULT 'fr',
  subject TEXT NOT NULL DEFAULT '',
  body_template TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS hairycut_app.notification_logs (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id TEXT,
  establishment_id TEXT,
  notification_type TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('in_app','email','sms','whatsapp')),
  recipient TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED','SENT','FAILED','SKIPPED_NO_PROVIDER')),
  attempts INTEGER NOT NULL DEFAULT 0,
  provider_response TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_hc_notif_logs_user ON hairycut_app.notification_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hc_notif_logs_est ON hairycut_app.notification_logs(establishment_id, created_at DESC);

CREATE TABLE IF NOT EXISTS hairycut_app.user_notification_preferences (
  user_id TEXT PRIMARY KEY REFERENCES hairycut_app.users(id) ON DELETE CASCADE,
  in_app BOOLEAN NOT NULL DEFAULT TRUE,
  email BOOLEAN NOT NULL DEFAULT FALSE,
  sms BOOLEAN NOT NULL DEFAULT FALSE,
  whatsapp BOOLEAN NOT NULL DEFAULT FALSE,
  booking_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  marketing BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Avis vérifiés (RoaDV2 §18)
CREATE TABLE IF NOT EXISTS hairycut_app.customer_reviews (
  id TEXT PRIMARY KEY,
  -- Toujours renseigné : pour un avis produit, il est dénormalisé depuis le
  -- salon vendeur du produit afin d'appliquer l'isolation par tenant.
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES hairycut_app.products(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES hairycut_app.users(id) ON DELETE CASCADE,
  eligibility_type TEXT NOT NULL CHECK (eligibility_type IN ('BOOKING','ORDER')),
  eligibility_reference_id TEXT NOT NULL,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  photo_consent BOOLEAN NOT NULL DEFAULT FALSE,
  moderation_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (moderation_status IN ('PENDING','APPROVED','REJECTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_reviews_est ON hairycut_app.customer_reviews(establishment_id, moderation_status);

-- ============================================================================
-- Row Level Security (défense en profondeur — RoaDV2 §4.1)
-- En production, utiliser un rôle PostgreSQL non-superuser et positionner par
-- transaction : SET LOCAL hairycut_app.tenant_ids = '{est_1,est_2}'.
-- Le contexte de service (`hairycut_app.bypass_rls = 'on'`) est réservé aux
-- migrations et traitements de fond, jamais aux requêtes utilisateur.
-- ============================================================================

CREATE OR REPLACE FUNCTION hairycut_app.current_tenant_ids()
RETURNS TEXT[] LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN NULLIF(current_setting('hairycut_app.tenant_ids', true), '') IS NULL THEN ARRAY[]::TEXT[]
    ELSE string_to_array(current_setting('hairycut_app.tenant_ids', true), ',')
  END
$$;

CREATE OR REPLACE FUNCTION hairycut_app.rls_bypass()
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT COALESCE(current_setting('hairycut_app.bypass_rls', true), 'off') = 'on'
$$;

DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'staff', 'services', 'products', 'customers', 'seats', 'tickets', 'bookings',
    'expenses', 'commission_transactions', 'cash_closings', 'inventory_movements',
    'marketplace_vendor_sub_orders', 'service_categories',
    'service_options', 'workstations', 'workstation_assignments', 'employee_schedules',
    'employee_absences', 'booking_events', 'booking_resources', 'product_moderation_events',
    'stock_reservations', 'deliveries', 'delivery_events', 'payments', 'refunds',
    'settlements', 'settlement_items', 'financial_ledger_entries', 'onboarding_progress',
    'notification_logs', 'customer_reviews'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    IF to_regclass('hairycut_app.' || tbl) IS NULL THEN
      CONTINUE;
    END IF;
    -- Filet de sécurité : ne jamais créer une politique sur une table sans
    -- colonne de rattachement au tenant (ex. commandes multi-vendeurs).
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'hairycut_app' AND table_name = tbl AND column_name = 'establishment_id'
    ) THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE hairycut_app.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE hairycut_app.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON hairycut_app.%I',
      'hairycut_tenant_isolation_' || tbl, tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON hairycut_app.%I'
      || ' USING (hairycut_app.rls_bypass() OR establishment_id = ANY(hairycut_app.current_tenant_ids()))'
      || ' WITH CHECK (hairycut_app.rls_bypass() OR establishment_id = ANY(hairycut_app.current_tenant_ids()))',
      'hairycut_tenant_isolation_' || tbl, tbl
    );
  END LOOP;
END $$;

-- Commandes marketplace multi-vendeurs : pas de establishment_id direct.
-- Un salon ne voit une commande que via l'une de ses sous-commandes vendeurs.
DO $$
BEGIN
  IF to_regclass('hairycut_app.marketplace_orders') IS NOT NULL
     AND to_regclass('hairycut_app.marketplace_vendor_sub_orders') IS NOT NULL THEN
    ALTER TABLE hairycut_app.marketplace_orders ENABLE ROW LEVEL SECURITY;
    ALTER TABLE hairycut_app.marketplace_orders FORCE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS hairycut_marketplace_orders_isolation ON hairycut_app.marketplace_orders;
    CREATE POLICY hairycut_marketplace_orders_isolation ON hairycut_app.marketplace_orders
      USING (
        hairycut_app.rls_bypass()
        OR EXISTS (
          SELECT 1 FROM hairycut_app.marketplace_vendor_sub_orders AS sub
          WHERE sub.parent_order_id = marketplace_orders.id
            AND sub.establishment_id = ANY(hairycut_app.current_tenant_ids())
        )
      )
      WITH CHECK (
        hairycut_app.rls_bypass()
        OR EXISTS (
          SELECT 1 FROM hairycut_app.marketplace_vendor_sub_orders AS sub
          WHERE sub.parent_order_id = marketplace_orders.id
            AND sub.establishment_id = ANY(hairycut_app.current_tenant_ids())
        )
      );
  END IF;
END $$;

-- Tables rattachées à une organisation plutôt qu'à un établissement
ALTER TABLE hairycut_app.user_tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.user_tenant_memberships FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_membership_isolation ON hairycut_app.user_tenant_memberships;
CREATE POLICY hairycut_membership_isolation ON hairycut_app.user_tenant_memberships
  USING (hairycut_app.rls_bypass() OR establishment_id = ANY(hairycut_app.current_tenant_ids()))
  WITH CHECK (hairycut_app.rls_bypass() OR establishment_id = ANY(hairycut_app.current_tenant_ids()));

ALTER TABLE hairycut_app.subscription_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.subscription_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_subscription_events_isolation ON hairycut_app.subscription_events;
CREATE POLICY hairycut_subscription_events_isolation ON hairycut_app.subscription_events
  USING (hairycut_app.rls_bypass() OR organization_id IN (
    SELECT organization_id FROM hairycut_app.establishments
    WHERE id = ANY(hairycut_app.current_tenant_ids())
  ))
  WITH CHECK (hairycut_app.rls_bypass() OR organization_id IN (
    SELECT organization_id FROM hairycut_app.establishments
    WHERE id = ANY(hairycut_app.current_tenant_ids())
  ));

ALTER TABLE hairycut_app.subscription_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.subscription_invoices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_subscription_invoices_isolation ON hairycut_app.subscription_invoices;
CREATE POLICY hairycut_subscription_invoices_isolation ON hairycut_app.subscription_invoices
  USING (hairycut_app.rls_bypass() OR organization_id IN (
    SELECT organization_id FROM hairycut_app.establishments
    WHERE id = ANY(hairycut_app.current_tenant_ids())
  ))
  WITH CHECK (hairycut_app.rls_bypass() OR organization_id IN (
    SELECT organization_id FROM hairycut_app.establishments
    WHERE id = ANY(hairycut_app.current_tenant_ids())
  ));
