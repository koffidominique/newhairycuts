-- Correctif additif (RoaDV2 §13.4) : rapprochement des règlements vendeur.
--
-- La table `settlements` (migration 002) porte déjà le cycle de vie
-- (READY_FOR_SETTLEMENT → PARTIALLY_SETTLED → SETTLED), les montants
-- cumulés (`already_settled_xof`), la référence de preuve
-- (`proof_reference`) et la date (`settled_at`). Il manque uniquement la
-- méthode du paiement constaté par le Webmaster, ajoutée ici de façon
-- additive. Les paiements partiels successifs sont journalisés dans
-- `financial_ledger_entries` (entry_kind = 'SETTLEMENT_PAYOUT').

DO $$
BEGIN
  IF to_regclass('hairycut_app.settlements') IS NOT NULL THEN
    ALTER TABLE hairycut_app.settlements
      ADD COLUMN IF NOT EXISTS paid_method TEXT;
  END IF;
END $$;
