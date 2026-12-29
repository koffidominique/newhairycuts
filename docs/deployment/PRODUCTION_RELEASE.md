# HAIRYCUT — Runbook de Mise en Production (Phase 12)

Ce document décrit la procédure complète de mise en production, de sauvegarde, de restauration et de vérification post-déploiement pour **HairyCut**.

---

## 1. État réel de préparation

| Élément | Statut | Détail |
|---|---|---|
| Application client, 4 portails, design Vercel Light/Dark | Vérifié | Aperçu interactif complet (données persistées localement dans le navigateur via `localStorage`) |
| PWA (manifeste, icônes, service worker, mode hors ligne) | Vérifié | Configuré via `vite-plugin-pwa` et `vercel.json` |
| Suite QA métier & sécurité | Vérifié | `npm run test` — 12/12 tests Vitest réussis |
| Typecheck & build de production | Vérifié | `npm run typecheck` et `npm run build` |
| Configuration Vercel (headers sécurité, cache, rewrites) | Prête | `vercel.json` à la racine |
| Variables d’environnement production | À renseigner | Voir `docs/deployment/ENV_TEMPLATE.md` (`/.env.example` reste minimal pour l’aperçu) |
| Base Neon PostgreSQL, Drizzle, Better Auth & webhooks Wave/MoMo | À connecter | Nécessite les clés externes et le projet cible Next.js App Router / Vercel |

---

## 2. Procédure de déploiement sur un seul projet Vercel

1. **Pousser le dépôt sur GitHub** (branche principale `main` protégée par PR + checks CI).
2. **Importer le dépôt dans un seul projet Vercel** (aucun projet API séparé).
3. **Configurer les variables d’environnement** dans Vercel (`Preview` et `Production`) à partir de `docs/deployment/ENV_TEMPLATE.md` :
   - Ne jamais préfixer les secrets (`DATABASE_URL`, `BETTER_AUTH_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `CRON_SECRET`) par `NEXT_PUBLIC_` ou `VITE_`.
   - Définir `SUPER_ADMIN_EMAILS` uniquement pour le compte administrateur de bootstrap.
4. **Exécuter le pipeline de validation avant promotion** :
   ```bash
   npm ci
   npm run typecheck
   npm run test
   npm run build
   ```
5. **Associer le domaine principal** dans Vercel → *Domains*, puis vérifier le certificat TLS automatique et la redirection `www` → domaine canonique.

---

## 3. Migrations Neon PostgreSQL (cible production)

1. Créer deux branches Neon distinctes : `preview` et `production`.
2. Utiliser l’URL **poolée** pour `DATABASE_URL` (trafic applicatif serverless) et l’URL **directe** pour `DATABASE_URL_DIRECT` (migrations).
3. Générer et vérifier chaque migration avant exécution :
   ```bash
   npx drizzle-kit generate
   npx drizzle-kit migrate
   ```
4. Tester systématiquement la migration sur la branche `preview` avant promotion vers `production`.
5. Ne jamais exécuter de migration destructive automatique au démarrage des builds Preview.

---

## 4. Procédure de sauvegarde et de restauration

### Sauvegarde
- Activer le **Point-in-Time Restore (PITR)** sur la branche `production` Neon (fenêtre de rétention adaptée au plan commercial).
- Avant chaque migration majeure ou mise à jour tarifaire/commission :
  1. Créer un snapshot/branche de sauvegarde nommé `backup-YYYYMMDD-HHmm`.
  2. Exporter une archive logique chiffrée hors ligne si nécessaire :
     ```bash
     pg_dump "$DATABASE_URL_DIRECT" --format=custom --file="hairycut_backup_$(date +%Y%m%d_%H%M).dump"
     ```
- Ne jamais stocker d’archives `.dump` dans le dépôt Git ni sur le disque local de Vercel.

### Restauration
1. En cas d’incident critique, créer une nouvelle branche Neon à partir du timestamp sain (PITR) ou restaurer l’archive dans une branche dédiée :
   ```bash
   pg_restore --clean --if-exists --no-owner --dbname="$RESTORE_DATABASE_URL" hairycut_backup_YYYYMMDD_HHmm.dump
   ```
2. Vérifier l’intégrité comptable (tickets payés, remboursements, mouvements de stock, commissions figées, clôtures de caisse).
3. Basculer la connexion `DATABASE_URL` uniquement après validation complète, puis tracer l’incident dans les journaux d’audit.

---

## 5. Vérifications post-déploiement (Smoke Test)

- [ ] Page d’accueil, annuaire salons et boutique accessibles en HTTPS sans erreur console.
- [ ] Headers de sécurité présents (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Strict-Transport-Security`).
- [ ] `manifest.webmanifest` et `sw.js` servis avec `Cache-Control: max-age=0, must-revalidate`.
- [ ] Création de réservation avec détection de conflit d’horaire fonctionnelle.
- [ ] Vente caisse atomique (déduction stock, commission figée, reçu imprimable).
- [ ] Commande marketplace multi-vendeurs scindée en sous-commandes distinctes.
- [ ] Isolation multi-tenant vérifiée entre deux organisations distinctes.
- [ ] Validation manuelle d’abonnement testée (aucune activation sans approbation Superadmin).
- [ ] Journalisation d’audit active pour les opérations sensibles.
- [ ] Webhooks de paiement (Wave / Orange Money / MTN MoMo) vérifiés par signature HMAC et idempotents.
- [ ] Tâches planifiées (`CRON_SECRET`) surveillées pour les rappels et échéances d’abonnement.

---

## 6. Critères de retour arrière (Rollback)

- **Erreur applicative / régression UI** : ré-promouvoir instantanément le déploiement Vercel précédent (*Instant Rollback*).
- **Erreur de schéma base de données** : privilégier une migration corrective ascendante (*forward-fix*) plutôt qu’un `DROP`, ou restaurer la branche de sauvegarde `backup-*` créée avant la mise en ligne.
