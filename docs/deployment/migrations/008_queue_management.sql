-- Correctif additif (RoaDV2 §19) : gestion des files d'attente.
--
-- Chaque client en attente reçoit un numéro de ticket horodaté :
-- - préfixe par canal : `A` = accueil sur place, `B` = en ligne (portail
--   public), `R` = rendez-vous présenté à l'accueil ;
-- - séquence journalière par établissement et par préfixe, portée par
--   `queue_counters` (réinitialisation naturelle chaque jour) ;
-- - cycle de vie : WAITING → CALLED → IN_SERVICE → DONE, avec
--   NO_SHOW (client absent) et CANCELLED.
-- Le suivi professionnel repose sur les horodatages (création, appel,
-- début de prise en charge, fin) : temps d'attente et de service
-- calculés côté service. RLS tenant classique.

CREATE TABLE IF NOT EXISTS hairycut_app.queue_tickets (
  id TEXT PRIMARY KEY,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  organization_id TEXT,
  label TEXT NOT NULL,
  seq INTEGER NOT NULL,
  prefix TEXT NOT NULL CHECK (prefix IN ('A','B','R')),
  queue_day DATE NOT NULL,
  source TEXT NOT NULL DEFAULT 'walkin' CHECK (source IN ('walkin','online','booking')),
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  customer_user_id TEXT,
  service_id TEXT,
  service_name TEXT NOT NULL DEFAULT '',
  stylist_id TEXT,
  stylist_name TEXT NOT NULL DEFAULT '',
  priority BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'WAITING'
    CHECK (status IN ('WAITING','CALLED','IN_SERVICE','DONE','NO_SHOW','CANCELLED')),
  booking_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  call_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL DEFAULT '',
  called_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_queue_est_day
  ON hairycut_app.queue_tickets(establishment_id, queue_day, status, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_hc_queue_est_label
  ON hairycut_app.queue_tickets(establishment_id, queue_day, label);

CREATE TABLE IF NOT EXISTS hairycut_app.queue_counters (
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  queue_day DATE NOT NULL,
  prefix TEXT NOT NULL CHECK (prefix IN ('A','B','R')),
  next_seq INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (establishment_id, queue_day, prefix)
);

ALTER TABLE hairycut_app.queue_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.queue_tickets FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_queue_tickets_isolation ON hairycut_app.queue_tickets;
CREATE POLICY hairycut_queue_tickets_isolation ON hairycut_app.queue_tickets
  USING (
    hairycut_app.rls_bypass()
    OR establishment_id = ANY(hairycut_app.current_tenant_ids())
  )
  WITH CHECK (
    hairycut_app.rls_bypass()
    OR establishment_id = ANY(hairycut_app.current_tenant_ids())
  );

ALTER TABLE hairycut_app.queue_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.queue_counters FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_queue_counters_isolation ON hairycut_app.queue_counters;
CREATE POLICY hairycut_queue_counters_isolation ON hairycut_app.queue_counters
  USING (
    hairycut_app.rls_bypass()
    OR establishment_id = ANY(hairycut_app.current_tenant_ids())
  )
  WITH CHECK (
    hairycut_app.rls_bypass()
    OR establishment_id = ANY(hairycut_app.current_tenant_ids())
  );
