-- Correctif additif (RoaDV2 §11, §22) : création de commande marketplace
-- sous RLS stricte.
--
-- La politique de la migration 003 exige, pour INSERT comme pour SELECT,
-- l'existence d'une sous-commande vendeur rattachée à la commande
-- (EXISTS sur marketplace_vendor_sub_orders). Or la création légitime
-- insère d'abord la ligne marketplace_orders, puis ses sous-commandes
-- dans la même transaction (contrainte FK immédiate) : sous un rôle
-- applicatif non-bypass, le WITH CHECK échouait donc systématiquement.
--
-- Lecture (USING) inchangée : un salon ne voit une commande que via l'une
-- de ses sous-commandes. Écriture (WITH CHECK) : une commande nouvellement
-- créée sans sous-commande encore rattachée est acceptée dans une
-- transaction portant un contexte tenant explicite ; dès que des
-- sous-commandes existent, l'EXISTS redevient la règle.
-- Le contrôle métier (membership, vendeurs du panier) reste effectué par
-- le serveur avant toute écriture (défense en profondeur).

DO $$
BEGIN
  IF to_regclass('hairycut_app.marketplace_orders') IS NOT NULL
     AND to_regclass('hairycut_app.marketplace_vendor_sub_orders') IS NOT NULL THEN
    DROP POLICY IF EXISTS hairycut_marketplace_orders_isolation ON hairycut_app.marketplace_orders;
    CREATE POLICY hairycut_marketplace_orders_isolation ON hairycut_app.marketplace_orders
      USING (
        hairycut_app.rls_bypass()
        OR EXISTS (
          SELECT 1 FROM hairycut_app.marketplace_vendor_sub_orders AS sub
          WHERE sub.parent_order_id = marketplace_orders.id
            AND sub.establishment_id = ANY(hairycut_app.current_tenant_ids())
        )
      )
      WITH CHECK (
        hairycut_app.rls_bypass()
        OR EXISTS (
          SELECT 1 FROM hairycut_app.marketplace_vendor_sub_orders AS sub
          WHERE sub.parent_order_id = marketplace_orders.id
            AND sub.establishment_id = ANY(hairycut_app.current_tenant_ids())
        )
        OR (
          cardinality(hairycut_app.current_tenant_ids()) > 0
          AND NOT EXISTS (
            SELECT 1 FROM hairycut_app.marketplace_vendor_sub_orders AS sub
            WHERE sub.parent_order_id = marketplace_orders.id
          )
        )
      );
  END IF;
END $$;
