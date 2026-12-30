-- 011_manager_invitations.sql
-- Phase 3 SaaS : invitations Gérant par jeton à usage unique (48 h).
-- Le jeton en clair n'est jamais stocké (SHA-256 uniquement) ; l'invitation
-- réserve une place du quota `maxManagerAccounts` tant qu'elle est pending.
-- RLS alignée sur user_tenant_memberships (migration 003) : accès tenant
-- par établissement ou bypass de service explicite côté serveur.

CREATE TABLE IF NOT EXISTS hairycut_app.manager_invitations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES hairycut_app.organizations(id) ON DELETE CASCADE,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  invited_email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  role_code TEXT NOT NULL DEFAULT 'manager',
  custom_permissions TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  invited_by_user_id TEXT NOT NULL,
  invited_by_name TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_user_id TEXT,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_mgr_inv_org_status
  ON hairycut_app.manager_invitations(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_hc_mgr_inv_email
  ON hairycut_app.manager_invitations(invited_email);

ALTER TABLE hairycut_app.manager_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.manager_invitations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_manager_invitations_isolation ON hairycut_app.manager_invitations;
CREATE POLICY hairycut_manager_invitations_isolation ON hairycut_app.manager_invitations
  USING (hairycut_app.rls_bypass() OR establishment_id = ANY(hairycut_app.current_tenant_ids()))
  WITH CHECK (hairycut_app.rls_bypass() OR establishment_id = ANY(hairycut_app.current_tenant_ids()));
