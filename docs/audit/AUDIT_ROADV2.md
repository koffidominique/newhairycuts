# HAIRYCUT — Audit technique et fonctionnel (RoaDV2.md)

**Date :** 2026-12-29
**Branche :** `arena/cb3f1527-newhairycuts`
**Base :** commit `b58b893` (`Create RoaDV2.md`)
**Référentiel :** `RoaDV2.md` (35 sections, 8 phases)

---

## 1. Périmètre examiné

- Structure complète du dépôt (61 fichiers hors `node_modules`/`.git`).
- Stack : Vite 8 + React 19 + TypeScript 7 + Tailwind CSS v4 + Framer Motion + Recharts + `vite-plugin-pwa` ; serveur Express 4 + `pg` + Zod 4 + `tsx` ; tests Vitest 5.
- Fichiers serveur : `server.ts`, `server/auth.ts`, `server/neonDb.ts`.
- Couche métier : `src/services/hairycutStore.ts` (1 952 lignes), `src/config/permissions.ts`, `src/data/seedData.ts` (1 439 lignes), `src/types/domain.ts` (601 lignes).
- Interfaces : 16 composants (~8 900 lignes) répartis en `public`, `customer`, `salon`, `superadmin`, `auth`, `shared`, `ui`.
- Documentation, `.env.example`, `vercel.json`, `.github/workflows/ci.yml`, `tests/hairycut.business.test.ts`.
- Exécution des contrôles : `npm test` (17/17 réussis), `npm run typecheck` (OK), `npm run build` (**échec** sous npm : `react-is` non résolu, dépendance peer de `recharts` présente dans `bun.lock` mais absente de `package.json`).

---

## 2. Ce qui est opérationnel (à préserver)

| Domaine | État | Détail |
|---|---|---|
| Socle UI | ✅ Opérationnel | Design system Tailwind v4 bi-thème, animations `MotionConfig reducedMotion="user"`, PWA (manifest, icônes, installation, bannière hors ligne), layout responsive. |
| Store métier client | ✅ Opérationnel et testé | Vente atomique (idempotence, prix calculé serveur-side-fictif, stock, mouvement, commission figée, fidélité, siège, audit), remboursement, réservation anti-conflit, commande marketplace fractionnée, mouvements de stock, clôture de caisse, PIN verrouillable. |
| Majoration 40 % | ⚠️ Calculée mais côté client | `computeMarketplacePrice()` dans `hairycutStore.ts` applique `base × 1,40` en entiers XOF ; non vérifiée par le serveur, non versionnée, non figée par commande. |
| RBAC établissement | ⚠️ Matrice côté client | `ROLE_PERMISSION_MATRIX` (owner, manager, supervisor, cashier, stylist, inventory_manager) mais aucune application côté serveur. |
| Multi-tenant | ⚠️ Isolation côté client | `assertEstablishmentAccess()` vérifie `organizationId` mais uniquement dans le navigateur. |
| SuperAdmin | ✅/⚠️ Partiel | Initialisation sécurisée du 1er compte (`scrypt`), sessions Bearer hachées, limitation des tentatives, route privée `SUPER_ADMIN_PATH`, journal d'audit. Un seul compte global, pas de rôles administratifs limités. |
| Persistance Neon | ⚠️ Snapshot JSONB + tables miroirs | `hairycut_app.app_state` (JSONB) + 20 tables miroirs synchronisées, health/summary. Aucune RLS, aucune contrainte FK entre tables miroirs. |
| Marketplace & CMS | ✅/⚠️ UX existante | Annuaire, fiches, panier, split vendeurs, modération produits, éditeur CMS de contenu global, 3 articles « Conseil & Actu » intégrés au blob CMS. |
| Tests | ✅ 17 tests | `tests/hairycut.business.test.ts` : calculs XOF, stock, idempotence, conflits, audit, favories, CMS. |

---

## 3. Défauts bloquants et écarts à RoaDV2

### 3.1 Sécurité et isolation (PRIORITÉ 1 — Phase 1)

| ID | Gravité | Constat | Exigence RoaDV2 |
|---|---|---|---|
| **SEC-01** | **Critique** | `GET /api/state` et `PUT /api/state` sont accessibles sans authentification : seul l'en-tête `X-Requested-With: hairycut-app` est contrôlé (falsifiable). N'importe qui peut lire ou écraser toute la base (clients, salons, montants). | §4.1, §23 : vérifications serveur, autorisation, journalisation. |
| **SEC-02** | **Critique** | Aucune authentification pour propriétaires, employés et clients ; seul un PIN 4–6 chiffres haché localement (`hashPinLocal`, SHA-256 non salé) dans le navigateur. | §23 : mots de passe hachés (scrypt/argon2), sessions sécurisées. |
| **SEC-03** | **Critique** | Toutes les règles métier (prix, majoration, disponibilités, stock, permissions, tenant) s'exécutent dans `src/services/hairycutStore.ts` côté navigateur ; le serveur se contente d'enregistrer le JSON transmis. | §4.1, §23, §32 : « Toute règle critique doit être appliquée dans la couche serveur ». |
| **SEC-04** | **Élevée** | Aucune Row Level Security PostgreSQL, pas de `user_tenant_memberships` ni de contraintes FK d'isolation dans les tables miroirs. | §4.1, §22. |
| **SEC-05** | **Élevée** | `npm run build` échoue (peer `react-is` manquant) ; avertissement `__dirname` dans `vite.config.ts`. | §28 : build de production vérifié. |

### 3.2 Inscription, validation et onboarding (Phase 2)

| ID | Constat | Exigence |
|---|---|---|
| **SAL-01** | `registerNewSalonOwner()` crée directement un salon `active` + abonnement `trial`, sans dossier `PENDING_REVIEW`, sans décision Webmaster, sans historique des validations. | §5.1, §5.2, §5.3 |
| **SAL-02** | L'inscription ne demande ni mot de passe, ni spécialité, ni description, ni acceptation séparée CGU/confidentialité, ni vérification e-mail/téléphone. | §5.1 |
| **SAL-03** | `SalonOnboardingWizard` présente 5–6 étapes (`info`, `services`, `team`, `hours`, `cash`, `published`) ; la progression n'est pas persistée en base et ne correspond pas au format 3 étapes obligatoire. | §6 |
| **SAL-04** | Absence de `workstations`, `employee_schedules`, `employee_absences`, `service_options`, `allowed_stylist_ids`, temps de préparation/nettoyage, politique de réservation (délai min/max, annulation, invités, confirmation manuelle). | §6 étape 3, §7.3, §7.4, §8.2 |
| **SAL-05** | Rôles `'OWNER' | 'MANAGER' | 'RECEPTIONIST' | 'HAIRDRESSER' | 'CASHIER'` de RoaDV2 non alignés avec `EstablishmentRole` actuel (à mapper sans casser l'existant). | §7.3 |

### 3.3 Réservations et clients (Phase 3)

| ID | Constat | Exigence |
|---|---|---|
| **BOOK-01** | `createBookingWithConflictCheck` ne vérifie que le chevauchement horaire et le coiffeur ; ignores horaires d'ouverture, Planning employé, absences, postes, temps de préparation/nettoyage, délai min/max, fuseau horaire. | §8.2 |
| **BOOK-02** | Pas d'historique des transitions de statut (`booking_events`), pas de `pending → confirmed` explicite, pas de snapshot explicite prix/durée au moment de la confirmation. | §7.2, §8.3 |
| **BOOK-03** | `CustomerRecord` est un fichier client privé par salon sans correspondance avec un compte `UserAccount` authentifié ; pas d'historique de réservations/commandes côté client connecté, ni d'avis vérifiés. | §9, §18 |

### 3.4 Abonnements, marketplace et finances (Phases 4–6)

| ID | Constat | Exigence |
|---|---|---|
| **SUB-01** | Statuts `trial | active | past_due | suspended | expired | cancelled` présents mais aucun moteur de cycle de vie (renouvellement, période de grâce, expiration, changement de plan, factures, historique). | §14 |
| **MKT-01** | Majoration 40 % calculée dans le frontend, `marketplaceCommissionRate` modifiable sans version ni snapshot ; `vendorUnitPriceXof` optionnel dans les items de commande. | §11 |
| **MKT-02** | Modération produit binaire (`approved | pending | rejected | suspended`), pas de `PENDING_REVIEW → UNDER_REVIEW → CHANGES_REQUESTED → PUBLISHED`, pas d'historique de modération. | §10 |
| **FIN-01** | Pas de `deliveries`, `delivery_zones`, `payments` vérifiés côté serveur, `settlements`/`settlement_items`, `financial_ledger_entries`, `refunds` marketplace : la commande s'arrête à `webmasterUpdateOrderStatus`. | §13 |
| **FIN-02** | Aucune séparation comptable explicite « prix de référence dû au salon / majoration HairyCut / frais de livraison / frais de paiement / remise / remboursement / net à reverser » ni de justificatif de reversement. | §11.4, §13.6 |

### 3.5 SuperAdmin, CMS, Blog, Notifications (Phases 4, 7, 8)

| ID | Constat | Exigence |
|---|---|---|
| **ADM-01** | Compte SuperAdmin unique ; pas de rôles limités (Responsable salons, abonnements, commandes, logistique, finances, modérateur produits, éditeur CMS, support). | §15.5 |
| **CMS-01** | CMS = un objet `SiteCmsContent` unique, pas de sections ordonnables/activables, pas de versions/révisions, ni workflow éditorial (brouillon/en attente/publié/planifié/archivé), ni SEO/redirections. | §16 |
| **BLOG-01** | 3 articles statiques dans le CMS, sans catégories/tags/auteur/planification/pagination/articles similaires/modération de commentaires. | §17 |
| **NTF-01** | `AppNotification` = tableau en mémoire locale ; aucun modèle, statut d'envoi réel, tentative, erreur, préférence utilisateur, idempotence. | §19 |

---

## 4. Stratégie de correction et d'évolution (préservation obligatoire)

1. **Conserver** Vite/React/TypeScript/Tailwind/Express/Neon, le store métier existant et tous les composants UI fiables. Aucune réécriture intégrale, aucune suppression de fonctionnalité ni de donnée.
2. **Migration additive** : créer les tables manquantes dans le schéma `hairycut_app` (avec `CREATE TABLE IF NOT EXISTS`, contraintes, index, RLS) et ajouter des colonnes par `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` ; `app_state` et les tables miroirs restent intacts pour ne perdre aucune donnée existante.
3. **Déplacer les règles critiques côté serveur** par modules métier purs (`src/domain/*` partagés entre serveur et client pour éviter toute duplication) exposés via `/api/v1/*` avec authentification, RBAC, filtre tenant systématique et journalisation.
4. **Migrations versionnées** exécutées par `server/migrations.ts` (table `hairycut_app.schema_migrations`), testées sur un vrai moteur PostgreSQL embarqué (`@electric-sql/pglite` en dev/test ; Neon/Supabase en production).
5. **Compatibilité progressive** : l'UI existante continue de fonctionner ; chaque module migré bascule vers les endpoints `/api/v1/*` sans casser les parcours déjà opérationnels.

---

## 5. Feuille de route de mise en œuvre (liée aux phases RoaDV2)

| Phase | Actions prioritaires | Critère de validation |
|---|---|---|
| **P1 — Fondations** | Audit (ce document), correction build, migrations versionnées + RLS, moteur d authenticated users/membreships/permissions, sécurisation `/api/state`, règles métier partagées, tests multi-tenant. | `npm test`, `typecheck`, `build` verts ; tests prouvant qu'un salon ou un admin limité ne peut pas lire/modifier les données d'un autre tenant. |
| **P2 — Salons** | Dossier `salon_applications` + workflow Webmaster (approuver/rejeter/complément/suspendre + historique + notification), onboarding 3 étapes reprenable en base, postes/planning/politique de réservation. | Inscription → validation → onboarding → autonomie complète du propriétaire sans nouvelle validation administrative. |
| **P3 — Réservations** | Moteur de disponibilités serveur (horaires, planning, absences, postes, préparation/nettoyage, délais), snapshot prix/durée, historique des statuts. | Aucun créneau indisponible confirmé ; double réservation impossible. |
| **P4 — Abonnements & Admin** | Moteur de cycle de vie (renouvellement, grâce, expiration non destructrice, historique), rôles administratifs limités, dashboard KPI réels. | Droits appliqués automatiquement ; actions sensibles auditées. |
| **P5 — Boutique** | Majoration 40 % versionnée côté serveur, modération complète avec historique, catalogue public filtré. | Produit approuvé publié au prix public calculé côté serveur ; aucun produit non approuvé visible. |
| **P6 — Commandes & Finances** | Réservation de stock transactionnelle, workflow livraison, encaissement vérifié, reversements justifiés et grand livre, retours/remboursements. | Snapshot financier complet et vérifiable de la commande jusqu'au reversement. |
| **P7 — CMS & Blog** | Sections structurées, révisions, workflow éditorial, SEO, blog Conseil & Actu. | Publication sans toucher au code, avec historique et versions. |
| **P8 — Production** | Tests E2E des 12 scénarios, audit sécurité, perf/accessibilité, documentation et déploiement. | 12 scénarios d'acceptation validés. |

---

## 6. Risques identifiés

- **R1 (données)** : le snapshot `app_state` reste la source de vérité de l'ancienne UI ; une double écriture non coordonnée entre `/api/state` et les nouvelles tables pourrait créer des divergences. → Sécuriser `/api/state` et faire des nouvelles tables la source de vérité pour les parcours migrés ; ne jamais supprimer `app_state`.
- **R2 (déploiement)** : aucune base configurée dans l'environnement de travail (`DATABASE_URL` absent). →fournir un moteur PostgreSQL local embarqué pour dev/test, et documenter la configuration Neon/Supabase pour la production ; ne jamais inventer de clés API.
- **R3 (périmètre)** : RoaDV2 couvre ~25 modules ; une implémentation « big bang » augmenterait le risque de régression. → avancer phase par phase avec tests à chaque étape, en signalant explicitement ce qui est terminé et ce qui reste.
- **R4 (conformité paiements/notifications)** : aucun fournisseur Wave/Orange Money/MTN MoMo ou SMS/email configuré. → enregistrer uniquement des encaissements vérifiés par un opérateur autorisé et journaliser l'état réel des canaux ; aucune simulation d'envoi.

---

## 7. Hypothèses administrables retenues (§35)

- Majoration marketplace par défaut : **40 % du prix de référence salon** (`Prix public = Prix référence × (100 + majoration) / 100`, arrondi à l'entier XOF le plus proche), modifiable uniquement par SuperAdmin avec version et snapshot par commande.
- Devise : **XOF** entier ; fuseau : **Africa/Abidjan** ; pays : **Côte d'Ivoire**.
- Délai de grâce abonnement par défaut : **5 jours** ; essai : **14 jours** (valeurs déjà présentes dans le dépôt, désormais configurables).
- Route SuperAdmin privée : `/webmaster-hc225` (configurable via `SUPER_ADMIN_PATH`).
