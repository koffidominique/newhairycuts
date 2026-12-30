-- Correctif additif (RoaDV2 §19) : fusion file d'attente / rendez-vous.
--
-- Modèle « agence » (type Orange/MTN) adapté au salon :
-- - la file concerne les clients PRÉSENTS qui attendent un siège/coiffeur
--   libre ; l'ordre de prise en charge suit un « temps effectif » :
--   heure d'arrivée pour un client sur place, heure réservée pour un
--   client de rendez-vous qui s'est présenté à temps ;
-- - les rendez-vous du jour apparaissent en amont (`EXPECTED`) avec leur
--   heure réservée ; s'ils ne se présentent pas avant la fin du délai de
--   grâce, ils sont libérés (`EXPIRED`) et la place revient au client
--   présent en tête ;
-- - l'appel attribue un siège (guichet) et, pour un rendez-vous, le
--   coiffeur réservé.
-- Réglages par établissement : `queue_grace_minutes` (tolérance après
-- l'heure réservée) et `queue_early_window_minutes` (anticipation
-- d'affichage/arrivée).

ALTER TABLE hairycut_app.queue_tickets
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'walkin';
ALTER TABLE hairycut_app.queue_tickets
  ADD COLUMN IF NOT EXISTS booking_start_at TIMESTAMPTZ;
ALTER TABLE hairycut_app.queue_tickets
  ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ;
ALTER TABLE hairycut_app.queue_tickets
  ADD COLUMN IF NOT EXISTS effective_at TIMESTAMPTZ;
ALTER TABLE hairycut_app.queue_tickets
  ADD COLUMN IF NOT EXISTS reserved_stylist_id TEXT;
ALTER TABLE hairycut_app.queue_tickets
  ADD COLUMN IF NOT EXISTS seat_label TEXT NOT NULL DEFAULT '';

UPDATE hairycut_app.queue_tickets
SET kind = CASE WHEN source = 'booking' THEN 'booking' ELSE 'walkin' END,
    effective_at = COALESCE(effective_at, created_at)
WHERE effective_at IS NULL OR kind = 'walkin';

ALTER TABLE hairycut_app.queue_tickets
  DROP CONSTRAINT IF EXISTS queue_tickets_status_check;
ALTER TABLE hairycut_app.queue_tickets
  ADD CONSTRAINT queue_tickets_status_check CHECK (
    status IN ('EXPECTED','WAITING','CALLED','IN_SERVICE','DONE','NO_SHOW','CANCELLED','EXPIRED')
  );

ALTER TABLE hairycut_app.queue_tickets
  DROP CONSTRAINT IF EXISTS queue_tickets_kind_check;
ALTER TABLE hairycut_app.queue_tickets
  ADD CONSTRAINT queue_tickets_kind_check CHECK (kind IN ('walkin','booking'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_hc_queue_booking_ticket
  ON hairycut_app.queue_tickets(booking_id)
  WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hc_queue_effective
  ON hairycut_app.queue_tickets(establishment_id, queue_day, status, effective_at ASC);

ALTER TABLE hairycut_app.establishments
  ADD COLUMN IF NOT EXISTS queue_grace_minutes INTEGER NOT NULL DEFAULT 15;
ALTER TABLE hairycut_app.establishments
  ADD COLUMN IF NOT EXISTS queue_early_window_minutes INTEGER NOT NULL DEFAULT 20;
