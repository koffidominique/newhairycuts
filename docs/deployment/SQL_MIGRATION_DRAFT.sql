-- HAIRYCUT — Schéma SQL initial (PostgreSQL / Neon)
-- Toutes les valeurs monétaires sont stockées en entiers XOF (INTEGER, jamais FLOAT).
-- À intégrer et versionner via Drizzle Kit avant promotion production.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Plans SaaS & Paramètres globaux
CREATE TABLE subscription_plans (
  id TEXT PRIMARY KEY CHECK (id IN ('trial', 'essentiel', 'pro', 'reseau')),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  monthly_price_xof INTEGER NOT NULL CHECK (monthly_price_xof >= 0),
  trial_days INTEGER NOT NULL DEFAULT 0 CHECK (trial_days >= 0),
  max_establishments INTEGER NOT NULL CHECK (max_establishments >= 1),
  max_staff INTEGER NOT NULL CHECK (max_staff >= 1),
  marketplace_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  advanced_reports_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  visible BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE platform_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  platform_name TEXT NOT NULL DEFAULT 'HairyCut',
  support_phone TEXT NOT NULL DEFAULT '',
  support_email TEXT NOT NULL DEFAULT '',
  default_currency TEXT NOT NULL DEFAULT 'XOF' CHECK (default_currency = 'XOF'),
  timezone TEXT NOT NULL DEFAULT 'Africa/Abidjan',
  marketplace_commission_rate INTEGER NOT NULL DEFAULT 10 CHECK (marketplace_commission_rate BETWEEN 0 AND 100),
  delivery_fee_xof INTEGER NOT NULL DEFAULT 1500 CHECK (delivery_fee_xof >= 0),
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Utilisateurs, Organisations & Établissements (multi-tenant)
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  global_role TEXT NOT NULL DEFAULT 'customer' CHECK (global_role IN ('super_admin', 'platform_support', 'customer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL REFERENCES users(id),
  subscription_plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  subscription_status TEXT NOT NULL CHECK (subscription_status IN ('trial', 'active', 'past_due', 'suspended', 'expired', 'cancelled')),
  subscription_renews_at TIMESTAMPTZ NOT NULL,
  grace_period_days INTEGER NOT NULL DEFAULT 5,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  suspension_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_organizations_owner ON organizations(owner_user_id);

CREATE TABLE establishments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  commune TEXT NOT NULL,
  city TEXT NOT NULL DEFAULT 'Abidjan',
  country TEXT NOT NULL DEFAULT 'Côte d''Ivoire',
  image_url TEXT,
  seat_count INTEGER NOT NULL DEFAULT 4 CHECK (seat_count BETWEEN 1 AND 30),
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  default_commission_rate INTEGER NOT NULL DEFAULT 30 CHECK (default_commission_rate BETWEEN 0 AND 100),
  product_commission_rate INTEGER NOT NULL DEFAULT 10 CHECK (product_commission_rate BETWEEN 0 AND 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_establishments_org ON establishments(organization_id);

-- 3. Personnel & RBAC (PIN haché côté serveur)
CREATE TABLE staff (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'supervisor', 'cashier', 'stylist', 'inventory_manager')),
  specialty TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  pin_hash TEXT NOT NULL,
  failed_pin_attempts INTEGER NOT NULL DEFAULT 0,
  pin_locked BOOLEAN NOT NULL DEFAULT FALSE,
  service_commission_rate INTEGER NOT NULL DEFAULT 0 CHECK (service_commission_rate BETWEEN 0 AND 100),
  product_commission_rate INTEGER NOT NULL DEFAULT 0 CHECK (product_commission_rate BETWEEN 0 AND 100),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_staff_est ON staff(establishment_id);

-- 4. Catalogue, Stocks & Clients
CREATE TABLE services (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_xof INTEGER NOT NULL CHECK (price_xof >= 0),
  duration_min INTEGER NOT NULL CHECK (duration_min > 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  popular BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX idx_services_est ON services(establishment_id);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  price_xof INTEGER NOT NULL CHECK (price_xof >= 0),
  promo_price_xof INTEGER CHECK (promo_price_xof IS NULL OR promo_price_xof >= 0),
  stock_qty INTEGER NOT NULL DEFAULT 0 CHECK (stock_qty >= 0),
  low_stock_threshold INTEGER NOT NULL DEFAULT 5 CHECK (low_stock_threshold >= 0),
  image_url TEXT,
  published_to_marketplace BOOLEAN NOT NULL DEFAULT FALSE,
  moderation_status TEXT NOT NULL DEFAULT 'pending' CHECK (moderation_status IN ('approved', 'pending', 'rejected', 'suspended')),
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_products_marketplace ON products(published_to_marketplace, moderation_status, category);
CREATE INDEX idx_products_est ON products(establishment_id);

CREATE TABLE inventory_movements (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('in', 'out', 'sale', 'return', 'adjustment', 'loss')),
  delta_qty INTEGER NOT NULL,
  resulting_qty INTEGER NOT NULL CHECK (resulting_qty >= 0),
  reason TEXT NOT NULL,
  reference_id TEXT,
  operator_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_inventory_movements_est_prod ON inventory_movements(establishment_id, product_id, created_at DESC);

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  loyalty_points INTEGER NOT NULL DEFAULT 0,
  total_visits INTEGER NOT NULL DEFAULT 0,
  total_spent_xof INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  last_visit_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_customers_est ON customers(establishment_id);

-- 5. Sièges, Réservations & Caisse (immuabilité + idempotence)
CREATE TABLE salon_seats (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  number INTEGER NOT NULL,
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free', 'occupied', 'waiting', 'in_progress', 'cleaning')),
  assigned_stylist_id TEXT REFERENCES staff(id),
  active_ticket_id TEXT
);
CREATE INDEX idx_seats_est ON salon_seats(establishment_id);

CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  service_id TEXT NOT NULL REFERENCES services(id),
  stylist_id TEXT NOT NULL REFERENCES staff(id),
  date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  duration_min INTEGER NOT NULL CHECK (duration_min > 0),
  amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
  deposit_xof INTEGER NOT NULL DEFAULT 0 CHECK (deposit_xof >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_bookings_est_stylist_date ON bookings(establishment_id, stylist_id, date);

CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  stylist_id TEXT REFERENCES staff(id),
  seat_id TEXT REFERENCES salon_seats(id),
  subtotal_xof INTEGER NOT NULL CHECK (subtotal_xof >= 0),
  discount_xof INTEGER NOT NULL DEFAULT 0 CHECK (discount_xof >= 0),
  total_xof INTEGER NOT NULL CHECK (total_xof >= 0),
  paid_xof INTEGER NOT NULL CHECK (paid_xof >= 0),
  status TEXT NOT NULL CHECK (status IN ('draft', 'open', 'in_progress', 'pending_payment', 'paid', 'cancelled', 'refunded')),
  refund_reason TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_at TIMESTAMPTZ
);
CREATE INDEX idx_tickets_est_status_paid_at ON tickets(establishment_id, status, paid_at DESC);

CREATE TABLE ticket_items (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(id),
  kind TEXT NOT NULL CHECK (kind IN ('service', 'product')),
  ref_id TEXT NOT NULL,
  name TEXT NOT NULL,
  unit_price_xof INTEGER NOT NULL CHECK (unit_price_xof >= 0),
  qty INTEGER NOT NULL CHECK (qty >= 1)
);
CREATE INDEX idx_ticket_items_ticket ON ticket_items(ticket_id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES tickets(id),
  method TEXT NOT NULL CHECK (method IN ('cash', 'wave', 'orange_money', 'mtn_momo', 'card')),
  amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
  reference TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_payments_ticket ON payments(ticket_id);

-- 6. Finances, Commissions figées & Clôtures
CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  category TEXT NOT NULL,
  label TEXT NOT NULL,
  amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'wave', 'orange_money', 'mtn_momo', 'card')),
  operator_name TEXT NOT NULL,
  date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_expenses_est_date ON expenses(establishment_id, date DESC);

CREATE TABLE commission_transactions (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  ticket_id TEXT NOT NULL REFERENCES tickets(id),
  stylist_id TEXT NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL CHECK (kind IN ('service', 'product')),
  base_amount_xof INTEGER NOT NULL CHECK (base_amount_xof >= 0),
  rate_percent INTEGER NOT NULL CHECK (rate_percent BETWEEN 0 AND 100),
  commission_xof INTEGER NOT NULL CHECK (commission_xof >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_commissions_est_stylist ON commission_transactions(establishment_id, stylist_id, created_at DESC);

CREATE TABLE cash_closings (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  opening_float_xof INTEGER NOT NULL,
  cash_in_xof INTEGER NOT NULL,
  cash_expenses_xof INTEGER NOT NULL,
  cash_refunds_xof INTEGER NOT NULL,
  theoretical_balance_xof INTEGER NOT NULL,
  actual_balance_xof INTEGER NOT NULL,
  variance_xof INTEGER NOT NULL,
  operator_name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  closed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_cash_closings_est ON cash_closings(establishment_id, closed_at DESC);

-- 7. Marketplace multi-vendeurs (parent + sous-commandes)
CREATE TABLE marketplace_orders (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  customer_user_id TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  delivery_address TEXT NOT NULL,
  fulfillment_mode TEXT NOT NULL CHECK (fulfillment_mode IN ('pickup', 'seller_delivery')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'wave', 'orange_money', 'mtn_momo', 'card')),
  payment_status TEXT NOT NULL CHECK (payment_status IN ('pending_verification', 'confirmed')),
  subtotal_xof INTEGER NOT NULL CHECK (subtotal_xof >= 0),
  delivery_fee_xof INTEGER NOT NULL CHECK (delivery_fee_xof >= 0),
  total_xof INTEGER NOT NULL CHECK (total_xof >= 0),
  platform_commission_xof INTEGER NOT NULL CHECK (platform_commission_xof >= 0),
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE marketplace_vendor_sub_orders (
  id TEXT PRIMARY KEY,
  parent_order_id TEXT NOT NULL REFERENCES marketplace_orders(id),
  reference TEXT NOT NULL UNIQUE,
  establishment_id TEXT NOT NULL REFERENCES establishments(id),
  subtotal_xof INTEGER NOT NULL CHECK (subtotal_xof >= 0),
  platform_commission_xof INTEGER NOT NULL CHECK (platform_commission_xof >= 0),
  vendor_net_xof INTEGER NOT NULL CHECK (vendor_net_xof >= 0),
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'preparing', 'ready', 'shipped', 'delivered', 'cancelled', 'refunded')),
  fulfillment_mode TEXT NOT NULL CHECK (fulfillment_mode IN ('pickup', 'seller_delivery')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_sub_orders_est ON marketplace_vendor_sub_orders(establishment_id, status);

CREATE TABLE marketplace_order_items (
  id TEXT PRIMARY KEY,
  sub_order_id TEXT NOT NULL REFERENCES marketplace_vendor_sub_orders(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  unit_price_xof INTEGER NOT NULL CHECK (unit_price_xof >= 0),
  qty INTEGER NOT NULL CHECK (qty >= 1),
  line_total_xof INTEGER NOT NULL CHECK (line_total_xof >= 0),
  commission_rate_percent INTEGER NOT NULL CHECK (commission_rate_percent BETWEEN 0 AND 100),
  platform_commission_xof INTEGER NOT NULL CHECK (platform_commission_xof >= 0)
);

-- 8. Abonnements manuels, Support & Audit
CREATE TABLE subscription_payment_requests (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  requested_plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
  provider TEXT NOT NULL CHECK (provider IN ('wave', 'orange_money', 'mtn_momo', 'virement')),
  payment_reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE support_tickets (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  organization_id TEXT REFERENCES organizations(id),
  requester_name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('technique', 'facturation', 'marketplace', 'compte')),
  priority TEXT NOT NULL CHECK (priority IN ('basse', 'normale', 'haute')),
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL,
  establishment_id TEXT REFERENCES establishments(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_logs_created_at ON audit_logs(created_at DESC);

CREATE TABLE notification_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'sms', 'whatsapp')),
  status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'read')),
  target TEXT NOT NULL CHECK (target IN ('salon', 'superadmin', 'customer')),
  establishment_id TEXT REFERENCES establishments(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
