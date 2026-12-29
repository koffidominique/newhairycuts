# HAIRYCUT — Checklist Sécurité & Isolation Multi-Tenant

| Contrôle | Statut | Vérification |
|---|---|---|
| Calculs monétaires entiers XOF | Vérifié | Aucun calcul flottant dans `hairycutStore.ts` (`Math.round`) |
| Idempotence ventes & commandes | Vérifié | Testé par `tests/hairycut.business.test.ts` |
| Isolation multi-tenant établissement | Vérifié | `assertEstablishmentAccess()` + test cross-org |
| Isolation sous-commandes vendeur | Vérifié | Un vendeur ne peut pas modifier une sous-commande tierce |
| Immutabilité tickets payés | Vérifié | Aucune suppression ; remboursement tracé + retour stock |
| Commissions historiques figées | Vérifié | Snapshot du taux à la validation de la vente |
| Verrouillage PIN opérateur | Vérifié | Blocage automatique après 3 tentatives échouées + audit |
| Validation manuelle abonnements | Vérifié | Aucune activation sans validation Superadmin |
| Limites plans appliquées métier | Vérifié | `maxStaff` & `maxEstablishments` contrôlés côté service |
| Secrets exposés | Vérifié | `.env.example` ne contient aucun secret ni variable `NEXT_PUBLIC_*` privée |
| Cache PWA sécurisé | Vérifié | `navigateFallbackDenylist: [/^\/api\//]` |
