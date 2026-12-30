-- 010_saas_entitlements.sql
-- Phase 2 SaaS : catalogue de plans étendu (quotas gérants, fonctionnalités,
-- versioning) + downgrade programmé (plan en attente sur l'organisation).
-- Additif et idempotent ; gardé par to_regclass car les tables legacy
-- (subscription_plans, organizations) peuvent être créées après les
-- migrations numérotées sur une base neuve (ensureNeonSchema les crée
-- alors directement avec ces colonnes).

DO $$
BEGIN
  IF to_regclass('hairycut_app.subscription_plans') IS NOT NULL THEN
    ALTER TABLE hairycut_app.subscription_plans
      ADD COLUMN IF NOT EXISTS max_manager_accounts INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS features TEXT[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS recommended BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  END IF;

  IF to_regclass('hairycut_app.organizations') IS NOT NULL THEN
    ALTER TABLE hairycut_app.organizations
      ADD COLUMN IF NOT EXISTS subscription_pending_plan_id TEXT,
      ADD COLUMN IF NOT EXISTS subscription_pending_effective_at TIMESTAMPTZ;
  END IF;
END $$;
