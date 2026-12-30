-- 013_gallery_items.sql
-- Galerie vitrine du salon : réalisations publiées par l'établissement
-- (coupes, coiffures, modèles…) et affichées sur sa page publique pour
-- attirer la clientèle. L'accès est gardé côté serveur par plan :
-- fonctionnalité `showcase.gallery` (Pro+, quota de photos actives) et
-- `showcase.featured` (Réseau, réalisations « à la une »).
-- RLS alignée sur manager_invitations (migration 011) : accès tenant par
-- établissement ou bypass de service explicite côté serveur.
-- Migration strictement additive et idempotente.

CREATE TABLE IF NOT EXISTS hairycut_app.gallery_items (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES hairycut_app.organizations(id) ON DELETE CASCADE,
  establishment_id TEXT NOT NULL REFERENCES hairycut_app.establishments(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Autre',
  description TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL,
  stylist_id TEXT,
  stylist_name TEXT NOT NULL DEFAULT '',
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by_user_id TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_hc_gallery_est_active
  ON hairycut_app.gallery_items(establishment_id, active, featured, sort_order);
CREATE INDEX IF NOT EXISTS idx_hc_gallery_org
  ON hairycut_app.gallery_items(organization_id);

ALTER TABLE hairycut_app.gallery_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE hairycut_app.gallery_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS hairycut_gallery_items_isolation ON hairycut_app.gallery_items;
CREATE POLICY hairycut_gallery_items_isolation ON hairycut_app.gallery_items
  USING (hairycut_app.rls_bypass() OR establishment_id = ANY(hairycut_app.current_tenant_ids()))
  WITH CHECK (hairycut_app.rls_bypass() OR establishment_id = ANY(hairycut_app.current_tenant_ids()));
