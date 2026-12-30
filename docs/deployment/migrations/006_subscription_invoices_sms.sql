-- Correctif additif (RoaDV2 §14 + §19) : facturation des abonnements et
-- journal des SMS entrants.
--
-- 1) `subscription_invoices` (migration 002) reçoit son échéance, sa date
--    de paiement effectif et le compteur de relances d'impayés alimenté par
--    le balayage de relances (`POST /api/admin/subscriptions/dunning/run`).
-- 2) `sms_inbound_messages` journalise les SMS entrants reçus via webhook
--    des prestataires (réponses clients aux campagnes, échanges avec le
--    Webmaster). Accès restreint au Superadmin (bypass RLS applicatif).

DO $$
BEGIN
  IF to_regclass('hairycut_app.subscription_invoices') IS NOT NULL THEN
    ALTER TABLE hairycut_app.subscription_invoices
      ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS reminders_sent INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS last_reminder_at TIMESTAMPTZ;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_hc_sub_invoices_org_status
  ON hairycut_app.subscription_invoices(organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hc_sub_invoices_due
  ON hairycut_app.subscription_invoices(status, due_at);

CREATE TABLE IF NOT EXISTS hairycut_app.sms_inbound_messages (
  id TEXT PRIMARY KEY,
  from_phone TEXT NOT NULL DEFAULT '',
  to_phone TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT '',
  provider_message_id TEXT NOT NULL DEFAULT '',
  matched_user_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_sms_inbound_from
  ON hairycut_app.sms_inbound_messages(from_phone, created_at DESC);

ALTER TABLE hairycut_app.sms_inbound_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.sms_inbound_messages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_sms_inbound_admin_only ON hairycut_app.sms_inbound_messages;
CREATE POLICY hairycut_sms_inbound_admin_only ON hairycut_app.sms_inbound_messages
  USING (hairycut_app.rls_bypass())
  WITH CHECK (hairycut_app.rls_bypass());
