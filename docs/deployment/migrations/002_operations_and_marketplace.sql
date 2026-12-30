-- HAIRYCUT — Migration 002 : Postes, plannings, réservations, stocks, livraisons, paiements, reversements, abonnements
-- RoaDV2 §6, §7, §8, §10, §13, §14

-- Prestations : catégories et options
CREATE TABLE IF NOT EXISTS hairycut_app.service_categories (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (establishment_id, name)
);

CREATE TABLE IF NOT EXISTS hairycut_app.service_options (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  service_id TEXT NOT NULL REFERENCES hairycut_app.services(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  price_xof INTEGER NOT NULL CHECK (price_xof >= 0),
  duration_min INTEGER NOT NULL DEFAULT 0 CHECK (duration_min >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE
);

-- Organisation interne : postes, plannings, absences
CREATE TABLE IF NOT EXISTS hairycut_app.workstations (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'fauteuil',
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available','occupied','preparing','unavailable','maintenance')),
  capacity INTEGER NOT NULL DEFAULT 1 CHECK (capacity > 0),
  assigned_staff_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_workstations_est ON hairycut_app.workstations(establishment_id, active);

CREATE TABLE IF NOT EXISTS hairycut_app.workstation_assignments (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  workstation_id TEXT NOT NULL REFERENCES hairycut_app.workstations(id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS hairycut_app.employee_schedules (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  off BOOLEAN NOT NULL DEFAULT FALSE,
  UNIQUE (staff_id, day_of_week)
);

CREATE TABLE IF NOT EXISTS hairycut_app.employee_absences (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  staff_id TEXT NOT NULL,
  date TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_absences_staff_date ON hairycut_app.employee_absences(staff_id, date);

-- Réservations : historique des statuts et ressources engagées
CREATE TABLE IF NOT EXISTS hairycut_app.booking_events (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  booking_id TEXT NOT NULL REFERENCES hairycut_app.bookings(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_user_id TEXT,
  actor_role TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_booking_events_booking ON hairycut_app.booking_events(booking_id, created_at);

CREATE TABLE IF NOT EXISTS hairycut_app.booking_resources (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  booking_id TEXT NOT NULL REFERENCES hairycut_app.bookings(id) ON DELETE CASCADE,
  staff_id TEXT,
  workstation_id TEXT REFERENCES hairycut_app.workstations(id),
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_booking_resources_slot ON hairycut_app.booking_resources(establishment_id, workstation_id, start_min, end_min);

-- Modération des produits (RoaDV2 §10.3)
CREATE TABLE IF NOT EXISTS hairycut_app.product_moderation_events (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES hairycut_app.products(id) ON DELETE CASCADE,
  actor_user_id TEXT,
  actor_role TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_product_moderation_product ON hairycut_app.product_moderation_events(product_id, created_at);

-- Stock réservé et mouvements de stock dédiés marketplace (RoaDV2 §13.2)
CREATE TABLE IF NOT EXISTS hairycut_app.stock_reservations (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES hairycut_app.products(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  status TEXT NOT NULL DEFAULT 'HELD'
    CHECK (status IN ('HELD','CONSUMED','RELEASED','RETURNED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_stock_res_product ON hairycut_app.stock_reservations(product_id, status);

-- Livraisons et zones tarifaires (RoaDV2 §13.4)
CREATE TABLE IF NOT EXISTS hairycut_app.delivery_zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  communes TEXT[] NOT NULL DEFAULT '{}',
  fee_xof INTEGER NOT NULL DEFAULT 0 CHECK (fee_xof >= 0),
  estimated_delay_min INTEGER NOT NULL DEFAULT 60,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS hairycut_app.deliveries (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES hairycut_app.marketplace_orders(id) ON DELETE CASCADE,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  zone_id TEXT REFERENCES hairycut_app.delivery_zones(id),
  assigned_to TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','COLLECT_SCHEDULED','COLLECTED','OUT_FOR_DELIVERY','DELIVERED','FAILED')),
  fee_xof INTEGER NOT NULL DEFAULT 0 CHECK (fee_xof >= 0),
  recipient_name TEXT NOT NULL DEFAULT '',
  recipient_phone TEXT NOT NULL DEFAULT '',
  delivery_address TEXT NOT NULL DEFAULT '',
  incident_note TEXT NOT NULL DEFAULT '',
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_deliveries_est ON hairycut_app.deliveries(establishment_id, status);

CREATE TABLE IF NOT EXISTS hairycut_app.delivery_events (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  delivery_id TEXT NOT NULL REFERENCES hairycut_app.deliveries(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_user_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Encaissements, transactions, remboursements (RoaDV2 §13.5, §13.7)
CREATE TABLE IF NOT EXISTS hairycut_app.payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES hairycut_app.marketplace_orders(id) ON DELETE CASCADE,
  establishment_id TEXT,
  expected_amount_xof INTEGER NOT NULL CHECK (expected_amount_xof >= 0),
  collected_amount_xof INTEGER NOT NULL CHECK (collected_amount_xof >= 0),
  method TEXT NOT NULL,
  transaction_reference TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION'
    CHECK (status IN ('PENDING_VERIFICATION','CONFIRMED','FAILED','REFUNDED')),
  collected_by TEXT NOT NULL,
  proof_url TEXT,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reconciled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_payments_order ON hairycut_app.payments(order_id, status);

CREATE TABLE IF NOT EXISTS hairycut_app.payment_transactions (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES hairycut_app.payments(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  provider TEXT NOT NULL,
  provider_reference TEXT,
  status TEXT NOT NULL,
  raw_response JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hairycut_app.refunds (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES hairycut_app.marketplace_orders(id) ON DELETE CASCADE,
  establishment_id TEXT,
  amount_xof INTEGER NOT NULL CHECK (amount_xof > 0),
  reason TEXT NOT NULL,
  restock_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','APPROVED','REJECTED','COMPLETED')),
  approved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

-- Reversements aux salons (RoaDV2 §13.6)
CREATE TABLE IF NOT EXISTS hairycut_app.settlements (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING_SETTLEMENT'
    CHECK (status IN ('PENDING_SETTLEMENT','READY_FOR_SETTLEMENT','PARTIALLY_SETTLED','SETTLED','DISPUTED')),
  vendor_reference_total_xof INTEGER NOT NULL DEFAULT 0,
  platform_markup_total_xof INTEGER NOT NULL DEFAULT 0,
  delivery_fee_xof INTEGER NOT NULL DEFAULT 0,
  payment_fee_xof INTEGER NOT NULL DEFAULT 0,
  deductions_xof INTEGER NOT NULL DEFAULT 0,
  net_payable_xof INTEGER NOT NULL DEFAULT 0,
  already_settled_xof INTEGER NOT NULL DEFAULT 0,
  proof_reference TEXT,
  validated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_hc_settlements_est_status ON hairycut_app.settlements(establishment_id, status);

CREATE TABLE IF NOT EXISTS hairycut_app.settlement_items (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  settlement_id TEXT NOT NULL REFERENCES hairycut_app.settlements(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES hairycut_app.marketplace_orders(id) ON DELETE CASCADE,
  vendor_reference_xof INTEGER NOT NULL,
  markup_xof INTEGER NOT NULL,
  fees_xof INTEGER NOT NULL DEFAULT 0,
  refunds_xof INTEGER NOT NULL DEFAULT 0,
  net_xof INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hairycut_app.financial_ledger_entries (
  id TEXT PRIMARY KEY,
  establishment_id TEXT,
  order_id TEXT,
  settlement_id TEXT,
  entry_kind TEXT NOT NULL,
  amount_xof INTEGER NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('DEBIT','CREDIT')),
  currency TEXT NOT NULL DEFAULT 'XOF',
  actor_user_id TEXT,
  justification TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_ledger_est ON hairycut_app.financial_ledger_entries(establishment_id, created_at DESC);

-- Cycle de vie des abonnements (RoaDV2 §14)
CREATE TABLE IF NOT EXISTS hairycut_app.subscription_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES hairycut_app.organizations(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  plan_id TEXT,
  actor_user_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  effective_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_sub_events_org ON hairycut_app.subscription_events(organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS hairycut_app.subscription_invoices (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES hairycut_app.organizations(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL,
  amount_xof INTEGER NOT NULL CHECK (amount_xof >= 0),
  currency TEXT NOT NULL DEFAULT 'XOF',
  period_start TIMESTAMPTZ NOT NULL,
  period_end TIMESTAMPTZ NOT NULL,
  payment_method TEXT NOT NULL DEFAULT '',
  payment_reference TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
