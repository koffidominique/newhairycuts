-- 012_manager_invitation_email.sql
-- Envoi réel des invitations Gérants par e-mail (prestataire branché côté
-- serveur, voir server/email.ts) : journalisation de la tentative et du
-- résultat sur chaque invitation. Aucune donnée existante n'est modifiée ;
-- les anciennes lignes passent en `not_configured` (comportement historique :
-- le lien n'était transmis que manuellement par le Propriétaire).
-- Migration strictement additive et idempotente.

ALTER TABLE hairycut_app.manager_invitations
  ADD COLUMN IF NOT EXISTS email_delivery_status TEXT NOT NULL DEFAULT 'not_configured'
    CHECK (email_delivery_status IN ('pending', 'sent', 'failed', 'not_configured'));
ALTER TABLE hairycut_app.manager_invitations
  ADD COLUMN IF NOT EXISTS email_provider TEXT NOT NULL DEFAULT '';
ALTER TABLE hairycut_app.manager_invitations
  ADD COLUMN IF NOT EXISTS email_provider_message_id TEXT;
ALTER TABLE hairycut_app.manager_invitations
  ADD COLUMN IF NOT EXISTS email_sent_at TIMESTAMPTZ;
ALTER TABLE hairycut_app.manager_invitations
  ADD COLUMN IF NOT EXISTS email_attempted_at TIMESTAMPTZ;
ALTER TABLE hairycut_app.manager_invitations
  ADD COLUMN IF NOT EXISTS email_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hairycut_app.manager_invitations
  ADD COLUMN IF NOT EXISTS email_error TEXT;
