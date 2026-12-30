# HairyCut — Suivi d'exécution RoaDV2

Date de suivi : 2026-12-29 · Branche : `arena/cb3f1527-newhairycuts` · Base : `b58b893`

## Tranches réellement terminées et vérifiées

### Phase 1 — Audit (terminée avant tout correctif)
- Inventaire complet : voir `docs/audit/AUDIT_ROADV2.md` (défauts SEC-01…05, SAL, BOOK, SUB, MKT, FIN, ADM, CMS, BLOG, NTF).
- Stratégie verrouillée : amélioration progressive, migrations additives, aucune suppression de données ni de fonctionnalité fiable.

### Fondations correctives
- Build de production réparé : dépendance explicite `react-is`, `__dirname` → `import.meta.dirname` dans `vite.config.ts`.
- Règles métier centralisées et pures dans `src/domain/` :
  - `pricing.ts` : majoration marketplace versionnée +40 % par défaut, ventilation commande/règlement, montants entiers XOF.
  - `permissions.ts` : RBAC établissement + 9 rôles admin limités, memberships tenant, moindre privilège.
  - `availability.ts` : horaires, plannings, absences, postes de travail, préparation/nettoyage, politique de réservation.
  - `workflows.ts` : machines à états candidatures salons, modération produits, commandes, abonnements, CMS.
- Compatibilité conservée : `src/config/permissions.ts` dérive désormais de `src/domain/permissions.ts`.

### Base de données — migrations versionnées + RLS
- Migrations additives `docs/deployment/migrations/001…003` : identité/memberships/candidatures/onboarding/règles de prix, opérations/marketplace/livraisons/paiements/règlements/ledger/abonnements, CMS/blog/notifications/avis + RLS.
- Exécuteur transactionnel et idempotent `server/migrations.ts` (checksum anti-modification, bootstrap historique des tables miroirs).
- Couche DB unifiée `server/db.ts` : PostgreSQL externe via `pg` ou PGlite local ; contexte tenant transactionnel (`set_config` local).
- RLS testée sur vrai moteur PostgreSQL embarqué avec rôle applicatif non-superuser : lecture/écriture isolées par tenant, `WITH CHECK`, politique dédiée pour les commandes multi-vendeurs via sous-commandes.
- Runtime serveur `server/runtime.ts` : PostgreSQL externe si `NEON_DATABASE_URL`/`DATABASE_URL` est défini, sinon PGlite persistant dans `.local/hairycut-db` (développement uniquement). Migrations appliquées au démarrage.

### Authentification et autorité serveur
- Primitives partagées `server/passwords.ts` (scrypt, jetons opaques hachés SHA-256, comparaisons constantes).
- Auth Superadmin existante refactorée sur le runtime DB (tables `admin_credentials`/`auth_sessions`), comportement inchangé côté interface.
- Nouveau `server/userAuth.ts` :
  - inscription client, connexion, vérification de session, révocation, memberships multi-établissements ;
  - inscription propriétaire salon → compte créé + dossier `PENDING_REVIEW`, **aucun** établissement/membership avant validation Webmaster ;
  - mots de passe et jetons jamais stockés en clair (vérifié par test).
- Endpoints : `POST /api/v1/auth/register`, `POST /api/v1/auth/register-salon-owner`, `POST /api/v1/auth/login`, `GET /api/v1/auth/me`, `POST /api/v1/auth/logout` (schémas Zod, rate-limit existant, mêmes origines).
- Client : `src/services/userAuthClient.ts` (stockage session du jeton), jeton transmis par `neonSync` pour les lectures/écritures d'état.

### Validation Webmaster des demandes salon (RoaDV2 §5.2, §5.3)
- Service serveur `server/salonApplications.ts` : liste détaillée + compteurs par statut, recherche, détail, historique d'événements, transitions `start-review`, `request-information`, `approve`, `reject`, `suspend`, `resubmit`.
- Endpoints admin (Superadmin Bearer requis, rate-limit/même origine sur mutations) : `GET /api/v1/admin/salon-applications`, `GET /api/v1/admin/salon-applications/:id`, `POST .../start-review|request-information|approve|reject|suspend`; endpoints propriétaire : `GET /api/v1/salon-applications/me`, `POST /api/v1/salon-applications/:id/resubmit`.
- Approbation **atomique et idempotente** : organisation en essai 14 jours, établissement non publié approuvé en onboarding étape 1, membership `owner`, progression onboarding, événement d'abonnement, journal d'audit + notification propriétaire, puis miroir dans le snapshot hérité `app_state` pour compatibilité UI pendant la migration progressive. Réapprobation = aucun doublon. Réactivation après suspension = réutilisation de l'établissement existant.
- Rejet et demande d'informations exigent un motif ≥ 3 caractères ; transitions invalides refusées (409) ; resoumission réservée au propriétaire et aux dossiers rejetés/infos demandées.
- Écran Superadmin « Demandes salon » (`SalonApplicationsPanel.tsx`) : filtres par statut avec compteurs, recherche, file de validation, dossier complet, actions selon la machine à états, confirmation explicite pour rejet/suspension, historique. Badge de compteur « en attente » dans la navigation Webmaster. Après approbation/suspension, rechargement du snapshot serveur dans le portail.

### Connexion salon/client dans l'UI (RoaDV2 §4, §5.3)
- Nouvel écran compte (`UserAccountModal.tsx`) : connexion par email + mot de passe (propriétaires et clients), création de compte client, accès depuis « Mon compte » du site public et de l'espace client (libellé = prénom une fois connecté).
- Le jeton de session est conservé à chaque authentification réussie (`userAuthClient`) ; la session est **restaurée au rechargement** (`GET /api/v1/auth/me`), puis l'état scopé du compte est chargé (`GET /api/state` avec le jeton) — sans écraser la démo locale pré-connexion, restaurée à la déconnexion.
- **Garde d'accès salon** : un compte connecté sans membership active ne peut plus entrer dans le tableau de bord (écran « en attente de validation ») ; un propriétaire approuvé y entre directement, atterrit sur l'établissement de sa membership, opère comme staff `owner` lié à son compte (`StaffMember.userId` ajouté au domaine et au seed d'approbation) et sur la section onboarding si la configuration est incomplète.
- Le sélecteur d'établissement du dashboard est limité aux établissements des memberships en session connectée ; déconnexion du compte ajoutée dans la barre latérale Pro.
- **Suivi de demande côté propriétaire** : statut, motif du Webmaster, formulaire de correction + resoumission (dossiers rejetés / informations demandées) via `GET /api/v1/salon-applications/me` et `POST .../resubmit` ; bouton « Actualiser le statut » qui détecte l'approbation et ouvre l'espace Pro. L'inscription salon connecte le compte et ouvre ce suivi.
- Correctif de fusion scopée : les hash PIN masqués en lecture (`pinHash=''`) n'écrasent plus les hash serveur lors d'une sauvegarde salon, et les PIN des membres créés localement sont conservés (test ajouté).
- Mode démo local/transitional inchangé tant qu'aucune session utilisateur n'est active (accès PIN historique) ; les jetons utilisateur priment sur l'absence de jeton admin pour la synchronisation du snapshot (admin reste prioritaire).

### API relationnelles tenant `/api/v1/*`, PIN serveur, onboarding persistant (RoaDV2 §4.1, §6, §7.3, §8, §11.3, §22, §25)
- Nouveau service `server/tenantResources.ts` + routes dans `server.ts` : `GET /api/v1/public/establishments` (+ `/:id`, `/:id/services`, `/:id/products` avec prix public calculé **serveur** +40 %), `GET /api/v1/my/establishments`, `GET /api/v1/establishments/:id` et `/:id/services` (public publié ou membre), `GET /api/v1/establishments/:id/staff` (membres uniquement, **aucun hash PIN renvoyé**), `GET /api/v1/establishments/:id/availability` (créneaux calculés serveur via `src/domain/availability.ts` : horaires, durée de prestation, réservations existantes par opérateur).
- Modèle d'accès : session résolue côté serveur → membership vérifiée dans `user_tenant_memberships` → lectures/écritures exécutées dans `withTenantContext([establishmentId])` (RLS PostgreSQL `hairycut_app.tenant_ids` en production avec rôle non-superuser ; filtreurs explicites en défense en profondeur). Écrits relationnels (onboarding, services/produits d'onboarding, audits) **et** miroir snapshot dans la même transaction pendant la migration progressive.
- **Vérification PIN équipe côté serveur** : `POST /api/v1/establishments/:id/staff/verify-pin` (membre actif du tenant requis ; comparaison constante de l'empreinte historique `pin_v1_…` ; compteurs d'échecs persistés, **verrouillage après 3 échecs**, cas « pas de PIN » pour le propriétaire seedé à l'approbation ; audit relationnel + snapshot). L'écran salon connecté l'utilise désormais pour changer d'opérateur (le mode démo local conserve l'ancien chemin).
- **Onboarding 3 étapes persistant** : `GET/PATCH /api/v1/establishments/:id/onboarding` sur la table `onboarding_progress` (étape courante, données par étape, statut, `completed_at`), réservé aux rôles avec `establishment.update` (owner/manager) ; l'étape 3 validée publie le salon. Le wizard connecté persiste chaque étape via l'API, **reprend à l'étape serveur** au rechargement, puis resynchronise l'état scopé de l'UI. Les produits soumis restent `pending` (modération Webmaster inchangée).

### Réservations, commandes, livraisons, encaissements et règlements via `/api/v1/*` (RoaDV2 §8, §11, §13.4–13.6)
- Nouvelles routes (Zod, origine contrôlée sur les mutations, session résolue serveur) : `POST /api/v1/establishments/:id/bookings` (public anonyme sur salon publié, client connecté ou membre — **disponibilité et conflits revérifiés côté serveur**, statut initial `pending` pour le public / `confirmed` pour un membre), `GET /api/v1/establishments/:id/bookings?date=` (membres `bookings.view`), `PATCH /api/v1/bookings/:bookingId/status` (transitions validées par `canTransitionBooking` ; annulation ouverte au client propriétaire de la réservation, autres statuts réservés aux membres `bookings.update`), `GET /api/v1/my/bookings`.
- Commandes marketplace : `POST /api/v1/marketplace/orders` — **prix +40 % calculés serveur à la création** (`computeMarketplacePrice`), répartition par vendeur, décrément stock + mouvements d'inventaire, **idempotence** par clé (rejeu sans double décrément), refus des produits non approuvés/non publiés (409 `PRODUCT_UNAVAILABLE`) et des stocks insuffisants (409 `INSUFFICIENT_STOCK`) ; `GET /api/v1/marketplace/orders/:orderId` (client propriétaire ou salon vendeur — réponse filtrée à la seule sous-commande du vendeur, tiers → 404), `GET /api/v1/my/orders`, `GET /api/v1/establishments/:id/orders`.
- Avancement vendeur : `PATCH /api/v1/marketplace/orders/:orderId/sub-orders/:subOrderId/status` (membres du salon vendeur uniquement, machine à états `SUBORDER_TRANSITIONS`), création/mise à jour de la **livraison** relationnelle (`deliveries`/`delivery_events`) à l'expédition/livraison en mode `seller_delivery`.
- Encaissements : `POST .../sub-orders/:subOrderId/payment` (montant ≥ total public de la sous-commande exigé côté serveur, double encaissement refusé, ligne `payments` + marqueur d'audit `PAYMENT_RECORDED`).
- Règlements : `POST /api/v1/establishments/:id/settlements` (owner/manager uniquement) génère un règlement `READY_FOR_SETTLEMENT` depuis les sous-commandes **livrées + encaissées** non encore réglées (totaux vendeur/commission/net + `settlement_items`) ; `GET .../settlements` ; `GET /api/v1/establishments/:id/deliveries`.
- Chaque écriture persiste les tables relationnelles **et** le miroir snapshot hérité dans la même transaction (`withTenantContext`), pour garder les écrans existants cohérents pendant la migration.
- **Migration corrective 004** (`004_marketplace_order_insert_policy.sql`, additive) : sous un rôle applicatif non-bypass, la politique 003 exigeait une sous-commande existante dès l'insertion de la commande — impossible dans la transaction de création (FK immédiate). La lecture reste filtrée par sous-commande ; l'écriture accepte une commande neuve sans sous-commande dans une transaction à contexte tenant explicite. Couvert par un test RLS sous rôle `hairycut_tester`.
- Écrans migrés (API quand une session utilisateur est présente, **repli local démo inchangé sinon**) : agenda salon (`SalonCalendarView` : création + transitions), boutique salon (avancement sous-commandes, boutons « Encaisser espèces/Wave », bloc « Règlements vendeur » avec génération), portail public (confirmation de réservation + commande avec prix serveur affichés), espace client (annulation de réservation). Le périmètre scopé de `GET /api/state` expose désormais aussi les réservations du client connecté (`customerId`).

### PIN scrypt, déblocage propriétaire et création d'opérateurs serveur (RoaDV2 §7, §13.2)
- Nouveau format d'empreinte PIN **`pin_v2_…` (scrypt + sel aléatoire)** dans `server/passwords.ts` (`hashPin`, `verifyPinHash` à dispatch v1/v2). Tous les PIN définis côté serveur utilisent scrypt ; les empreintes historiques `pin_v1_…` restent vérifiables.
- **Migration transparente** : la première vérification réussie d'un PIN `pin_v1_…` réécrit l'empreinte en scrypt (snapshot + table `staff` relationnelle) et journalise `PIN_UPGRADED`. Le verrouillage après 3 échecs reste inchangé (un PIN bloqué ne peut pas être « réparé » par une vérification).
- Nouvelles routes (membres du tenant, permissions `staff.create`/`staff.update` = owner/manager) : `POST /api/v1/establishments/:id/staff` (création opérateur avec PIN scrypt optionnel, taux de commission validés, insertion relationnelle `staff` + miroir snapshot, aucun hash renvoyé), `POST .../staff/:staffId/set-pin` (réinitialisation scrypt + déblocage), `POST .../staff/:staffId/unlock-pin` (**déblocage propriétaire journalisé** `PIN_UNLOCKED` ; la caissière reçoit 403). L'onglet Équipe connecté utilise désormais ces endpoints (création + bouton « Déverrouiller PIN ») ; le mode démo local conserve l'ancien chemin.

### Caisse POS, remboursements, sessions et finances via `/api/v1/*` (RoaDV2 §10, §13)
- `POST /api/v1/establishments/:id/tickets` (`sales.create`) : **prix relus depuis le catalogue serveur** (prestations/produits de l'établissement, promo incluse), remise plafonnée et réservée au rôle `sales.discount`, sous-paiement refusé avec reste dû explicite, **idempotence** par clé. Miroir de la sémantique POS locale : décrément stock + mouvements d'inventaire, **commissions figées** au taux opérateur du moment (base services après remise), fidélité client, siège passé en nettoyage, alertes stock faible ; écritures relationnelles `tickets` + `commission_transactions` dans la même transaction.
- `POST .../tickets/:ticketId/refund` (`sales.refund`) : ticket `paid` uniquement (409 sinon), restock + mouvements `return`, motif conservé.
- `POST .../cash-session/open` (`cash.open`) et `.../close` (`cash.close`) : solde théorique **calculé serveur** (fonds d'ouverture + encaissements espèces du jour − dépenses espèces − remboursements espèces), écart réel/théorique journalisé, clôture relationnelle `cash_closings` + snapshot.
- `POST/GET .../expenses` (`finance.expenses.manage` en création, `finance.view` en lecture), `GET .../commissions` (lignes + **totaux par opérateur** calculés serveur), `GET .../cash-closings`, `GET .../tickets?date=` (`sales.view`).
- Écrans migrés en mode connecté (repli local inchangé sinon) : POS (`SalonPosView` : validation de vente + reçu serveur), Finances (`SalonFinanceView` : ouverture/clôture de caisse, dépenses), remboursement de ticket depuis le tableau de bord salon.

### Sécurisation de `/api/state` (snapshot hérité, en attendant les API relationnelles)
- `GET`/`PUT` exigent une session Superadmin **ou** utilisateur valide (401 sinon, vérifié en réel).
- Superadmin : snapshot complet (comportement historique préservé).
- Utilisateur salon : lecture filtrée à son périmètre (établissements de ses memberships + organisations possédées), hash PIN personnel toujours masqués, commandes filtrées par sous-commande vendeur, clés d'idempotence non exposées.
- Utilisateur client sans membership : uniquement catalogue public publié (établissements publiés, produits approuvés/publiés) et ses propres commandes.
- Écriture salon : fusion scopée dans le snapshot serveur (`server/stateScope.ts`) — les autres tenants, les plans, le CMS et les paramètres plateforme ne peuvent pas être écrasés depuis un compte salon.
- Inscription salon dans l'UI : mot de passe de compte (remplace le PIN par défaut `1234`), confirmation, consentements ; succès = demande envoyée en attente de validation, sans entrée dans le tableau de bord.

## Vérifications effectuées
- `npm run typecheck` : OK.
- `npm test` : **89/89** — `hairycut.business` 17, `domain.rules` 13, `migrations.rls` 4, `userAuth` 2, `stateScope` 4, `salonApplications` 5, `tenantResources` 7, `tenantOperations` 7 (réservations/conflits/transitions, prix serveur + stock + idempotence, avancement vendeur + livraison, encaissement exact/double refus, règlement livré+payé sans doublon, insertion commande sous RLS), `tenantStaffPin` 5 (création opérateur scrypt snapshot+relationnel, refus par rôle/tenant, sans-PIN, verrouillage→déblocage propriétaire, migration v1→v2, reset PIN), `tenantFinance` 4 (vente prix catalogue + commissions figées + fidélité/siège + rejeu idempotent, sous-paiement/remise/stock, remboursement restock, session de caisse écart calculé serveur, dépenses par rôle, totaux commissions), `tenantSubscriptions` 5 (statut effectif essai/grâce/expiré/suspension, lecture membre vs outsider, demande de paiement + anti-doublon, approbation +30 j + événement, suspendre/réactiver), `tenantSettlementsPay` 2 (versement partiel puis solde, sur-paiement refusé, double règlement refusé, écritures ledger, règlement inconnu), `tenantCmsBlog` 3 (publication CMS + révision + relecture publique, cycle de vie article brouillon/publié/supprimé, notification + journal + marquage lu), `tenantInvoicesDunning` 4 (suspension automatique + facture OVERDUE, relances J0/J−3 anti-doublon, cycle PENDING→PAID demande/validation, refus non-membre), `tenantSms` 7 (normalisation numéros CI, envoi console simulé, journal SENT + référence prestataire, résolution téléphone par compte, message client + SMS Webmaster, SMS entrant rattaché au compte, accusé de livraison + retry à vide).
- `npm run build` : OK (avertissement chunk > 500 kB préexistant, optimisation ultérieure).
- Smoke test HTTP réel sur le serveur local (PGlite) :
  - `GET /api/health` → runtime connecté (66 tables) ;
  - `GET /api/state` anonyme → 401 ;
  - inscription salon → 201 `PENDING_REVIEW`, session valide, 0 membership ;
  - mauvais mot de passe → 401, bon mot de passe → 200 ;
  - `PUT /api/state` utilisateur sans baseline → 409 ; après baseline Superadmin → 200 fusion scopée.
- Smoke test HTTP réel Webmaster (PGlite local, passcode d'urgence éphémère) : liste non authentifiée → 401 ; inscription salon → 201 `PENDING_REVIEW` ; rejet sans motif → 400 ; demande d'informations → `INFORMATION_REQUESTED` ; examen → `UNDER_REVIEW` ; approbation → `APPROVED` + établissement créé ; réapprobation idempotente (même établissement) ; historique `PENDING_REVIEW → INFORMATION_REQUESTED → UNDER_REVIEW → APPROVED` ; connexion propriétaire après approbation → membership `owner` active.
- Smoke test HTTP réel parcours compte UI : inscription salon → suivi `PENDING_REVIEW` avec 0 membership ; approbation → login propriétaire avec membership `owner` ; `GET /api/state` scopé = uniquement son établissement, staff owner lié (`userId`, PIN masqué) ; `PUT /api/state` du client connecté accepté et sans effet sur les autres tenants ; rejet motivé puis **resoumission par le propriétaire** → `PENDING_REVIEW` ; inscription + état public d'un compte client.
- Smoke test HTTP réel API tenant : onboarding complet via `PATCH` (étape 1 → ajout prestation → étapes 2/3 → salon publié visible en public, produit en modération invisible du catalogue) ; disponibilités serveur répondues ; staff sans hash PIN ; PIN : refus cross-tenant (403), `PIN_NOT_SET` du propriétaire seedé, échec compté (401), succès (reset), verrouillage après 3 échecs (403, même le bon PIN refusé ensuite).
- Smoke test HTTP réel opérations (instance éphémère seedée depuis `createSeedDatabase`) : inscription salon → approbation → onboarding API → publication ; produit approuvé par le Webmaster ; réservation client 201 `pending` sur créneau serveur, rejeu du même créneau → 409 `SLOT_UNAVAILABLE` ; commande 2×1 000 FCFA → sous-total public 2 800, commission 800, net vendeur 2 000 (prix serveur), rejeu idempotent sans double décrément ; avancement vendeur complet + livraison `OUT_FOR_DELIVERY` créée, transition invalide → 409 ; encaissement Wave 2 800 confirmé, double encaissement → 409 ; règlement avant livraison → 409, après livraison → 201 `READY_FOR_SETTLEMENT` net 2 000 ; annulation client de sa réservation → 200 ; tiers sur la commande → 404.
- Smoke test HTTP réel PIN + finances (instance éphémère) : création opérateur via API (201, aucun hash exposé) ; vérification PIN, 3 échecs → `PIN_LOCKED` (le bon PIN refusé ensuite), déblocage propriétaire → vérification OK ; `set-pin` (ancien PIN rejeté, nouveau accepté) ; injection d'une empreinte `pin_v1_…` puis vérification → empreinte migrée `pin_v2_…` observée dans l'état complet ; ouverture de caisse 20 000 ; vente POS 5 000 + 2×1 000 − 500 remise = 6 500 encaissés espèces (rejeu idempotent), sous-paiement → 400 avec reste dû ; commissions serveur 550 (450 + 100) ; dépense espèces 300 ; remboursement → ticket `refunded` (stock restauré), double remboursement → 409 ; clôture : théorique 13 200 calculé serveur, réel 13 300, écart +100 ; vente cross-tenant → 404.

## Tranche abonnements + CMS/blog + rapprochement règlements (terminée, vérifiée)
- **Abonnements SaaS** (`server/tenantResources.ts`) : `computeEffectiveSubscription` (essai 14 j → `past_due` pendant la grâce 5 j → `expired` bloqué ; suspension Webmaster immédiate), lecture membre (`subscriptions.view`), demande de paiement manuelle (`subscriptions.manage`, anti-doublon pending, défaut = prix du plan), revue Superadmin (motif de rejet ≥ 3 car., approbation → plan + `active` + échéance +30 j, dé-suspension si suspendue, événement `subscription_events`, audits), suspension/réactivation organisation (motif requis). Routes : `GET /api/v1/organizations/:id/subscription`, `POST …/subscription/payment-requests`, `GET /api/admin/subscription-payment-requests`, `POST …/:id/review`, `POST /api/admin/organizations/:id/suspend|reactivate`. Client : le Dashboard salon affiche le statut **effectif** (bandeau essai/grâce/expiré/suspension), soumet la demande via API quand un token est présent, et **bloque l’accès salon** (écran dédié) quand l’abonnement serveur est expiré/suspendu/résilié ; la revue Webmaster (`SuperadminPortal`, section Paiements) passe par l’API avec repli local.
- **CMS/blog/notifications** (`server/cmsBlog.ts`, schéma migration 003) : contenu complet publié dans `cms_sections` (`site_content`, JSONB) + révisions `cms_revisions`, miré dans `db.cms` du snapshot ; lecture publique relationnelle avec repli sur le snapshot seed. Articles dans `blog_posts` (slug unique, statuts éditoriaux, tags via `blog_tags`/`blog_post_tags`), mirés dans `cms.articles`. Notifications : snapshot (écran salon) + journal réel `notification_logs` (statut SENT en in_app, QUEUED sinon), marquage lu par notification ou en masse. Routes : `GET /api/v1/public/cms`, `GET /api/v1/public/blog`, `GET/PUT /api/admin/cms`, `GET/POST /api/admin/blog-posts`, `PATCH/DELETE /api/admin/blog-posts/:id`, `POST /api/admin/notifications`, `GET /api/v1/establishments/:id/notifications`, `POST …/notifications/mark-all-read|…/:notifId/read`. Client : `SuperadminCmsPanel` publie/réinitialise via API (bascule publié/brouillon et suppression d’article persistées), Dashboard lit et marque les notifications via API quand un token est présent.
- **Rapprochement des règlements vendeur** (§13.4) : `paySettlementOnServer` constate un versement (méthode + référence + montant partiel ≤ solde), journalise chaque versement dans `financial_ledger_entries` (`SETTLEMENT_PAYOUT`), fait progresser `READY → PARTIALLY_SETTLED → SETTLED`, notifie le salon et audite ; migration **005** additive (`settlements.paid_method`). Routes admin : `GET /api/admin/settlements`, `POST /api/admin/settlements/:id/pay`. Client : section Paiements du Webmaster — totaux par sous-commande (commandes/commissions), formulaire de versement par règlement en attente (méthode, référence, montant partiel optionnel), soldes recalculés après rechargement serveur.
- Tests : **78/78** (`tests/tenantSubscriptions` 5, `tests/tenantSettlementsPay` 2, `tests/tenantCmsBlog` 3 ; migrations `[1,2,3,4,5]`), build OK. Smoke HTTP éphémère 3100 `/tmp/smoke_subs_cms.py` → **38/38 PASS** (seed admin → register/approve/login → statut trial → demande de paiement + doublon 409 → revue sans motif 400 → approbation pro/active → double revue 409 → suspend/reactivate → CMS PUT/public → blog create/publish/unpublish/delete → notification create/list/read → settlements admin + 401 sans token).

## Tranche factures d’abonnement + relances + SMS/messagerie (terminée, vérifiée)
- **Factures** (`server/subscriptionInvoices.ts`, helpers dans `tenantResources.ts`) : une facture `PENDING` est ouverte dès la demande de paiement manuelle du salon (prix du plan, période 30 j, échéance immédiate), soldée `PAID` (méthode + référence + `paid_at`) à la validation Webmaster, réutilisée si une relance en a déjà ouvert une. Réactivation d’organisation → les factures `OVERDUE` repassent `PENDING`. Migration **006** additive (`due_at`, `paid_at`, `reminders_sent`, `last_reminder_at` + index). Routes : `GET /api/v1/organizations/:id/subscription/invoices` (salon, `subscriptions.view`), `GET /api/admin/subscription-invoices`. Client : factures récentes dans la carte abonnement du Dashboard (repli local sur les paiements approuvés), tableau des factures dans la section Paiements du Webmaster.
- **Relances d’impayés** : `POST /api/admin/subscriptions/dunning/run` balaie chaque organisation et applique l’étape la plus sévère due — J-3 (échéance imminente), J+0 (grâce, `past_due`), grâce−2 j (dernière relance), fin de grâce → **suspension automatique** (statut + motif, facture de la période créée au besoin puis `OVERDUE`, événement `SUSPENSION_AUTO`). Anti-doublon par échéance via `subscription_events` (`RELANCE:<étape>:<échéance>`), compteur `reminders_sent` sur la facture. Chaque relance est notifiée in-app + par SMS au propriétaire (téléphone résolu depuis `users`). Bouton « Lancer le balayage des relances » dans le portail Webmaster avec résumé (vérifiées / relances / suspensions / factures créées).
- **SMS réel** (`server/sms.ts`) : prestataires `console` (défaut dev, simulé + journalisé), `africastalking`, `twilio`, `generic` (passerelle HTTP JSON), sélection par `SMS_PROVIDER` (+ clés dans `.env.example`), normalisation des numéros ivoiriens, timeouts, jamais d’exception (échec retourné et journalisé). `createNotificationOnServer` tente l’envoi après commit et met à jour `notification_logs` (`SENT/FAILED/SKIPPED_NO_PROVIDER`, tentatives, `provider_response`), recipient = téléphone résolu (explicite > compte > propriétaire de l’établissement). Relance des échecs : `POST /api/admin/notifications/retry-failed` (max 5 tentatives/ligne) ; journal : `GET /api/admin/notifications/log`.
- **Messagerie interne client ↔ Webmaster** : tout utilisateur connecté peut écrire au Webmaster (`POST /api/v1/my/messages`, compositeur « Écrire au Webmaster » dans la cloche du Dashboard salon) → notification `superadmin` (expéditeur tracé) + **SMS d’alerte** au `WEBMASTER_SMS_PHONE` (ou `supportPhone`). Le Webmaster répond depuis la section Support (in-app salon/client + SMS au numéro du compte) ; envoi SMS rapide (numéro libre) et journal SMS récent y sont affichés. Webhooks prestataires : `POST /api/v1/sms/inbound` (formulaire Twilio/AT ou JSON ; rattachement du numéro à un compte, dépôt en boîte Webmaster, table `sms_inbound_messages` migration 006) et `POST /api/v1/sms/delivery` (accusés → statut du journal), protégés par `SMS_WEBHOOK_SECRET` optionnel. Boîte personnelle : `GET /api/v1/my/notifications` + marquage lu unitaire.
- Tests : **89/89** (`tests/tenantInvoicesDunning` 4 : suspension auto + facture OVERDUE, relances J0/J−3 anti-doublon, cycle PENDING→PAID via demande/validation, refus non-membre ; `tests/tenantSms` 7 : normalisation, envoi console, journal SENT, résolution du téléphone, message client + SMS Webmaster, SMS entrant rattaché, accusé de livraison + retry ; migrations `[1,2,3,4,5,6]`), build OK. Smoke HTTP éphémère 3100 `/tmp/smoke_invoices_sms.py` → **25/25 PASS** (seed → register/approve/login → demande de paiement → facture PENDING → approbation → PAID → listes salon/admin + 401 → balayage relances → SMS admin journalisé SENT → retry → message client visible Webmaster → webhook entrant rattaché → alerte SMS Webmaster journalisée).

## Tranche chat interne (terminée, vérifiée)
- **Modèle** (`server/chat.ts`, migration **007** additive) : tables `chat_conversations` (kind `support|direct`, sujet, établissement/organisation optionnels, statut `OPEN|CLOSED`), `chat_participants` (rôle + curseur `last_read_at`), `chat_messages`. Le Webmaster est le participant sentinelle `webmaster` (pas de ligne `users`), implicitement autorisé partout ; les autres utilisateurs doivent être participants du fil (tiers → 404). RLS tenant sur les trois tables (bypass Webmaster ou contexte établissement ; fils sans établissement lisibles en bypass, participation vérifiée au service).
- **Création** : support client→Webmaster (sans établissement), support salon→Webmaster (établissement verrouillé), directs salon↔client et Webmaster↔salon ; le propriétaire du salon est ajouté automatiquement quand un client ou le Webmaster ouvre le fil ; message initial optionnel ; participants validés (existence en base).
- **Temps réel** : long-polling — `GET …/conversations/:id?afterTs&afterId&wait=15` bloque jusqu'à 25 s côté service et répond dès l'arrivée d'un message ; l'UI réarme immédiatement. Lecture du fil = accusé de lecture (curseur avancé), compteurs de non-lus par fil et total (`GET /api/v1/chat/unread-count`, badge « Messagerie » du Dashboard salon rafraîchi toutes les 25 s).
- **Notifications** : chaque message notifie les autres participants en in-app (cible salon/client/superadmin selon le rôle, expéditeur tracé) ; les messages adressés au Webmaster déclenchent en plus un **SMS d'alerte** (`WEBMASTER_SMS_PHONE` ou `supportPhone` des réglages), via le même journal que la tranche SMS.
- **Routes** : `POST/GET /api/v1/chat/conversations` (le Webmaster voit la file complète, filtrable par établissement/statut), `GET /api/v1/chat/conversations/:id` (long-polling), `POST …/:id/messages`, `POST …/:id/read`, `PATCH …/:id/status` (fermer/rouvrir ; message sur fil fermé → 409 `INVALID_TRANSITION`), `GET /api/v1/chat/unread-count`. Acteur résolu par token utilisateur ou Superadmin.
- **UI** : composant partagé `src/components/shared/InternalChat.tsx` branché dans les trois espaces — Dashboard salon (nouvelle section « Messagerie », création support ou vers un membre d'équipe lié, badge non-lus), portail Webmaster (section « Chat interne » : supervision de tous les fils + ouverture directe vers un salon), espace client (onglet « Messages » : support ou salon partenaire publié). La messagerie notification-based de la tranche précédente reste en repli (SMS entrants, alertes).
- Tests : **94/94** (`tests/tenantChat` 5 : fil support client→Webmaster + notification Superadmin + non-lus soldés, isolation des tiers 404, direct client↔salon avec propriétaire auto-ajouté, fermeture/réouverture, long-polling qui répond à l'arrivée ; migrations `[1,2,3,4,5,6,7]`), build OK. Smoke HTTP éphémère 3100 `/tmp/smoke_chat.py` → **34/34 PASS** (seed → register/approve/logins → fil support cliente→Webmaster → réponse admin → non-lus → tiers 404 → fil direct salon↔cliente → fermeture 409 → réouverture → long-polling temps réel < 1 s).

## Tranche file d’attente numérotée (terminée, vérifiée)
- **Numérotation** (`server/queue.ts`, migration **008** additive) : chaque client en attente reçoit un numéro journalier par établissement et par préfixe de canal — `A` accueil sur place, `B` en ligne (portail public), `R` rendez-vous présenté — portée par `queue_counters` (repart à A001 chaque jour, jour Abidjan) ; étiquette « A042 ». Tables `queue_tickets` + `queue_counters` en RLS tenant.
- **Cycle de vie** : `WAITING → CALLED → IN_SERVICE → DONE`, avec `NO_SHOW` (absent) et `CANCELLED` ; machine stricte (409 `INVALID_TRANSITION`), compteur d’appels, horodatages création/appel/début/fin, audits relationnels. Ordre d’appel : prioritaires (VIP) d’abord, puis les plus anciens ; appel attribué à un coiffeur au choix (filtre sur ses demandes ou les sans-préférence).
- **Suivi professionnel** : rang en file recalculé en continu, temps d’attente vécu et estimé (position × durée moyenne de prise en charge du jour, repli durées de prestations), statistiques du jour (en attente/appelés/en service/servis/absents/annulés, attente et service moyens). Accès personnel : `bookings.view` (lecture) / `bookings.create` (actions).
- **Côté client** : tableau public sans données personnelles (numéros appelés + coiffeur, compteur d’attente, délai estimé pour un nouveau ticket) ; prise de numéro en ligne (nom + téléphone + prestation/coiffeur souhaités, reliée au compte si connecté) ; suivi de son rang en direct depuis la page du salon (`localStorage`) ; annulation sécurisée par le numéro de téléphone du ticket.
- **Interfaces** : Dashboard salon — nouvelle section « File d’attente » (`SalonQueueView`) : cartes du jour, bouton « Appeler le prochain », création de ticket à l’accueil (prestation, coiffeur souhaité, priorité VIP, canal, note), cartes « En cours » (commencer/terminer/rappeler/absent), liste d’attente avec attente en direct, historique du jour, et **mode écran d’affichage** plein écran pour la TV d’accueil (gros numéros appelés). Portail public — widget `QueueWidget` sur la page de chaque salon. La file est purement serveur (mode démo local : écran d’accueil invitant à se connecter).
- Tests : **99/99** (`tests/tenantQueue` 5 : numérotation A/B/R + positions, priorité VIP + cycle complet + transitions invalides, absent + statistiques + file épuisée, tableau public sans PII + suivi/annulation par téléphone, salon non publié refusé + tiers 404 ; migrations `[1,2,3,4,5,6,7,8]`), build OK. Smoke HTTP éphémère 3100 `/tmp/smoke_queue.py` → **32/32 PASS** (seed → salon approuvé + onboarding publié → A001/A002/B001 → suivi rang 3 → VIP appelé en premier → tableau public → service terminé → absent → annulation en ligne → statistiques → tiers 404).

## Refonte file d’attente fusionnée présents + rendez-vous (terminée, vérifiée)
- **Modèle corrigé** (retour utilisateur) : la file concerne les clients **présents** qui attendent un siège/coiffeur libre. Les réservations en ligne (date + heure) sont fusionnées à la même file — modèle « agence » type Orange/MTN où les guichets appellent les numéros dans l’ordre.
- **Temps effectif** : chaque présent est classé par une heure de référence — arrivée réelle pour un client sur place (A) ou en ligne (B), heure réservée pour un client de rendez-vous présenté dans les délais. Départage : VIP, puis ancienneté. La règle « VIP d’abord » de la tranche précédente devient un simple départage.
- **Rendez-vous du jour** (`server/queue.ts`, migration **009** additive) : les réservations `confirmed` du jour sont matérialisées en tickets **R** `EXPECTED` (heure réservée, coiffeur réservé) dès la première lecture de la file ; colonnes `kind`, `booking_start_at`, `checked_in_at`, `effective_at`, `reserved_stylist_id`, `seat_label` + index unique par réservation. Réglages par salon : `queue_grace_minutes` (défaut 15) et `queue_early_window_minutes` (défaut 20), modifiables par le propriétaire/manager (`establishment.update`).
- **Présentation (check-in)** : le personnel marque le client de RDV « Présent » → il entre dans la file des présents avec son heure réservée comme temps effectif (devant les arrivées postérieures à son créneau, derrière les antérieures). Seul son coiffeur réservé peut l’appeler.
- **Libération des absents** : passé l’heure réservée + grâce sans présentation, le ticket devient `EXPIRED` (évaluation paresseuse à chaque lecture/appel, auditée) et la place revient au présent en tête. Libération manuelle possible (« Libérer la place »). Retour tardif après libération : réintégration en fin de file à l’heure d’arrivée réelle (même numéro R).
- **Sièges (guichets)** : l’appel attribue un siège + un coiffeur ; les sièges occupés (appelés/en service) sont écartés des choix ; tableau public et écran d’affichage montrent « numéro · siège · coiffeur ».
- **UI** (`SalonQueueView` refondue) : trois voies — « En cours » (siège + coiffeur), « Présents en attente » (badge RDV + heure, référence affichée), « RDV du jour en attente d’arrivée » (compte à rebours/retard, boutons « Présent — mettre en file » et « Libérer ») ; carte réglages (grâce/anticipation) ; statistiques enrichies (RDV attendus, libérés). Routes ajoutées : `POST …/queue-tickets/:ticketId/check-in`, `GET|PATCH /api/v1/establishments/:id/queue-settings`, action `release`, `seatLabel` sur les appels.
- Tests : **101/101** (`tests/tenantQueue` réécrit, 7 tests : matérialisation + expiration après grâce, ordre par temps effectif, coiffeur réservé exclusif, retour tardif réintégré, siège au tableau public, réglages de grâce appliqués, flux B conservé, isolation ; migrations `[1..9]`), build OK. Smoke HTTP éphémère 3100 `/tmp/smoke_queue2.py` → **34/34 PASS** (salon publié → booking du jour matérialisé EXPECTED → passante A001 → check-in RDV en avance classé derrière → appels ordonnés → RDV appelé par son coiffeur au Siège 1 → libération + retour tardif → réglages → B en ligne → tiers 404).
- Limite assumée : seuls les bookings `confirmed` sont matérialisés (les `pending` en ligne non confirmés n’apparaissent pas dans la voie RDV) ; les RDV réservés chez un coiffeur absent du salon ce jour-là restent attendus jusqu’à libération.

## Refonte thème noir/blanc pur + hero « rayonner depuis la Côte d’Ivoire » (terminée, vérifiée)
- **Thème** : refonte complète en noir et blanc pur — fond **blanc pur** (`#ffffff`) et police **noire pure** (`#000000`) en mode clair, fond noir pur et texte blanc pur en mode sombre. Plus aucun gris dans le thème : variables CSS (`src/index.css` : `--hc-canvas/-surface/-subtle` blancs, `--hc-ink/-muted` noirs, bordures noires ; inversés en `.dark`), accents de marque (bleu `#0070F3`, rose `#E11D48`, verts/ambre fonctionnels) convertis en noir/blanc — les états restent lisibles par libellé/icône/poids. Conversion systématique des classes Tailwind dans `src/` (1 235 classes hexadécimales + 59 classes teintées), boutons des primitives (primaire/accent/danger désormais noirs, contour noir/blanc), graphique Recharts (traits noir/blanc), `index.html` (fond blanc, sélection noire). Les 12 sites « bouton inversé » (`dark:bg-white` + texte) ont été corrigés en `dark:text-black` pour garder un contraste parfait en mode sombre.
- **Hero (page d’accueil publique)** : la copie d’ambition est intégrée aux **valeurs CMS par défaut** (`src/data/seedData.ts`, modifiable ensuite par le Webmaster) — sur-titre « Côte d’Ivoire · Afrique francophone », titre « Notre ambition : rayonner depuis la Côte d’Ivoire vers l’Afrique francophone », paragraphe de référence régionale, slogan en gras sous le sous-titre (« Une plateforme. Des professionnels. Un univers capillaire connecté. »), et les deux appels à l’action recâblés : **« Inscrire mon salon »** (primaire, ouvre l’inscription salon) et **« Lire Conseil & Actu »** (secondaire, onglet éditorial), plus « Découvrir les salons » en lien discret. Note : les bases déjà semées conservent leur ancien hero jusqu’à modification via le panneau CMS Webmaster.
- Vérification : typecheck propre, build OK, **101/101 tests** (aucune assertion ne dépend des classes CSS), audit automatique des paires texte/fond (aucun blanc-sur-blanc ni noir-sur-noir résiduel en clair comme en sombre).

## Système de boutons clair/sombre (terminée, vérifiée)
- **Hiérarchie reconstruite** (`MotionButton`, thème noir/blanc pur) : `primary` plein (noir en clair, blanc en sombre, survol en opacité 85 %), `accent` plein avec léger espacement de lettres (actions de marque), `secondary` contour fin 1,5 px avec survol teinté (noir 5 % / blanc 10 %), `danger` contour épais 2 px qui **s’inverse au survol** (plein au survol) pour signaler la destruction, `ghost` transparent avec survol teinté. Chaque variante est définie dans les **deux modes** — correction du défaut hérité de la conversion N&B où `accent`/`danger` (noirs sur fond noir en sombre) et les survols à couleur identique au repos étaient inopérants.
- **Accessibilité** : anneau de focus visible (`ring-2` noir/blanc selon le mode, décalage adapté au fond), cibles tactiles relevées (sm 36 px, md 44 px, lg 50 px), retour visuel au survol/pression (opacité + échelle Framer), états désactivés inchangés.
- **Reliquats corrigés** : badges de compteurs ronds (pendant sombre blanc), survols fantômes des boutons icônes et listes (teintes d’opacité au lieu de blanc-sobre-blanc), barre de progression et pastille de timeline (pendant sombre), chips du Dashboard (pendant sombre). Champs de saisie : placeholder en noir/blanc à 40 % d’opacité (seule exception — texte d’aide) et anneau de focus léger.
- Vérification : typecheck propre, build OK, audit des paires clair/sombre sans inverse illisible résiduelle.

## Limites connues / prochaines tranches (dans l'ordre RoaDV2)
1. **Envois email/WhatsApp** : toujours `QUEUED` au journal (canaux sans prestataire) ; préférences client (`user_notification_preferences`) non câblées. Le SMS réel exige de définir `SMS_PROVIDER` + les clés du prestataire choisi.
2. **Balayage planifié** : les relances se lancent manuellement (`POST /api/admin/subscriptions/dunning/run`) ; aucun cron/worker ne l’exécute automatiquement (à brancher sur l’infra de production).
3. **Boîte de notifications client unifiée** : l’API `/api/v1/my/notifications` existe et le chat interne est intégré à l’espace client (onglet « Messages »), mais la boîte de réception des notifications (non-chat) n’y est pas encore affichée.
4. **CMS structuré avancé** : catégories/tags de blog existent en schéma mais l’UI d’administration reste le panneau snapshot enrichi (sections libres) ; commentaires blog modérés non exposés.
5. **Rapprochement étendu** : les versements de règlements sont journalisés au ledger plateforme, mais la liaison aux écritures de caisse du salon (clôtures) et aux échéances reste à approfondir.
6. Production : définir `NEON_DATABASE_URL` (ou `DATABASE_URL`) avec un rôle **non-superuser sans BYPASSRLS** pour que RLS s'applique ; PGlite local est réservé au développement.
7. Reste transitoire assumé : le mode démo local (sans session) conserve les anciens chemins ; les empreintes `pin_v1_…` des opérateurs jamais connectés en mode serveur seront migrées à leur première vérification API.

## Variables d'environnement requises
Voir `.env.example` : `NEON_DATABASE_URL` ou `DATABASE_URL`, `SUPER_ADMIN_PATH`, `SUPER_ADMIN_PASSCODE` (optionnel), `PORT`, `NODE_ENV`.

---

## Design System "Premium Beauty Tech" — refonte globale (MASTER PROMPT)

Nouvelle mission : refonte complète de l'identité visuelle en SaaS Beauty Tech
premium, **sans toucher aux règles métier**. Palette de marque :
Aubergine `#5B2A55` · Mauve poudré `#D9A6CF` · Champagne doré `#D6A85F` ·
Vert sauge profond `#3E7C78`. Le noir/blanc pur précédemment mergé est remplacé
par une consommation de **tokens sémantiques** ; le thème sombre est conçu
indépendamment (fonds aubergine très foncés, jamais de noir pur généralisé) ;
recommandation du prompt : procéder progressivement (P0 → composants → écrans),
pas de changement massif aveugle.

### P0 — Tokens CSS & thèmes (fondations homogènes) ✅

- **`src/index.css` reconstruit autour de tokens sémantiques `--hc-*`** pour
  `:root` (clair) et `.dark` (sombre) : canvas / surface / surface-2 /
  surface-3 (élevée), ink / muted / faint, border / border-strong,
  primary (+hover/active) / on-primary, secondary, accent, mauve, gold, sage,
  success/danger/warning/info (+ fonds teintés), focus, night, ombres teintées
  prune (card / card-hover / btn / modal), palette graphiques
  (`--hc-chart-*` : revenus aubergine, réservations mauve, ventes champagne,
  clients sage, annulations rouge).
  - Clair : fonds chauds légèrement mauves (`#fbf5f8` canvas, `#fff` surface,
    `#f6ecf2` surface-2), texte prune profond (`#2e1830`), primaire aubergine
    `#5b2a55` (blanc dessus ≈ 10,4:1).
  - Sombre : fonds aubergine très foncés (`#190b18` canvas, `#251424` surface),
    texte clair chaud (`#f7edf4`), primaire éclairci `#8a4b84` pour rester
    aubergine sur fond sombre (blanc dessus ✓ AA), accent mauve poudré.
  - États sémantiques vérifiés AA dans les deux thèmes (texte ≥ 4,5:1 sur les
    fonds associés ; sauge assombri en clair `#2f6b66`, éclairci en sombre
    `#7fc4bc`).
  - Mapping Tailwind v4 `@theme inline` : utilitaires sémantiques
    (`bg-canvas`, `bg-surface`, `text-ink`, `text-muted`, `border-line`,
    `bg-primary`, `text-on-primary`, `bg-success-bg`, `ring-focus`, …) basculant
    automatiquement via `.dark`. Alias historiques `vercel-*` repointés sur la
    marque (aucun composant ne consommait les `--hc-*` en dur : vérifié).
  - Accessibilité : `:focus-visible` global (anneau 2px token focus),
    `prefers-reduced-motion` (animations/transitions neutralisées, défilement
    auto), sélection sur token primaire, `color-scheme` par thème.
- **Anti-flash thème (`index.html`)** : script inline avant premier rendu qui
  ajoute `.dark` si `localStorage.hairycut_theme === 'dark'` (même clé que
  `App.tsx`) et ajuste `theme-color` (`#fbf5f8` clair / `#190b18` sombre).
  `App.tsx` resynchronise `theme-color` à chaque bascule. Classes body
  tokenisées (`bg-canvas text-ink selection:bg-primary …`).
- **`MotionPrimitives`** : `INPUT_CLASS` / `LABEL_CLASS` repointés sur les
  tokens (`bg-surface`, `text-ink`, `border-line`, `placeholder:text-faint`,
  `ring-focus/25`) — les boutons restent inchangés jusqu'à la phase composants
  (P1), où ils seront reconstruits sur les mêmes tokens.

**Cartographie des restes à migrer (P1+) :** les composants métier consomment
encore majoritairement des classes noir/blanc codées en dur
(`bg-black`, `text-zinc-*` converties, etc.) qui restent lisibles dans les deux
thèmes mais ne portent pas encore la marque. Migration progressive par zone :
boutons & champs partagés (P1), composants partagés (cartes, modales, drawer,
toasts, segmented), puis portails (public, salon, superadmin), puis graphiques
Recharts sur tokens `--hc-chart-*` adaptés au thème. Règle : ne plus introduire
de noir/blanc codé en dur dans les composants métier.

**Vérifications P0 :** `npm run typecheck` ✅ · `npm run build` ✅ (variables
confirmées dans le CSS généré, clair+sombre) · `npm test` **101/101** ✅ ·
serveur dev port 3000 : health `tableCount:72`, racine 200, script anti-flash
et tokens `--hc-primary` clair/sombre servis ✅.

### P0 (suite) — MotionPrimitives : boutons, cartes, modales ✅

`src/components/ui/MotionPrimitives.tsx` ne contient plus **aucune** couleur
codée en dur (vérifié par grep) — toutes les primitives consomment les tokens P0 :

- **`MotionButton`** reconstruit sur tokens, API inchangée (aucun call-site touché),
  union étendue avec 3 variantes additives (`outline`, `success`, `warning`) :
  - `primary` : aubergine plein `bg-primary/text-on-primary`, hover/active tokenisés ;
  - `accent` : CTA emphase aubergine (tracking large). **Arbitrage** : `accent` est
    utilisé 58× dans tous les portails comme action principale — le passer en
    champagne doré casserait la hiérarchie (et le texte blanc dessus serait illisible).
    Le champagne restera réservé aux accents éditoriaux (hero, badges premium) ;
  - `secondary` : `bg-surface-2` + `border-line`, survol `surface-3`/`border-strong` ;
  - `outline` (nouveau) : transparent, bordure forte ;
  - `danger`/`success`/`warning` : contour sémantique + fond teinté assorti au survol
    (`danger-bg`/`success-bg`/`warning-bg`) — AA dans les deux thèmes ;
  - `ghost` : texte `muted` → `ink` au survol, fond `surface-2` ;
  - focus : anneau `ring-focus` + décalage `ring-offset-canvas` (token) ;
    désactivé : opacité 50 %, ombre retirée, curseur not-allowed. Motion Framer
    inchangé (hover/tap discrets, rien si désactivé).
- **`ElevatedCard`** : déjà tokenisée via `.hc-elevated` (P0) ; rayon harmonisé
  `rounded-xl` → `rounded-2xl` (cohérent avec les modales).
- **`ModalDialog`** : voile `bg-night/60` (prune nuit, plus de noir pur) ;
  en-tête `bg-surface-3/95` + `border-line` ; titre `ink`, sous-titre `muted` ;
  bouton fermer tokenisé avec anneau focus. Le panneau consommait déjà
  `.hc-modal-shadow` (tokens P0).
- **`DrawerSheet`** (famille modales) : voile `bg-night/55`, panneau
  `bg-surface` + `border-line` + ombre prune, en-tête/titres/fermeture tokenisés.
- **Cohérence même fichier** : `SegmentedControl` (pastille active `bg-primary`,
  conteneur `surface-2`/`border-line`), `ToastHost` (icônes `success`/`danger`/`info`
  tokenisées par nature, texte `ink`), `SafeImage` (repli `bg-surface-2`/`text-faint`
  au lieu du dégradé noir/blanc).

**Vérifications :** grep résidus noir/blanc dans le fichier = 0 ·
`npm run typecheck` ✅ · `npm run build` ✅ (utilitaires tokens confirmés dans le
CSS : `bg-primary`, `border-danger`, `bg-night/60`, `ring-offset-canvas:focus-visible`)
· `npm test` **101/101** ✅ · aperçu dev port 3000 toujours actif (health OK).

**Restes (phases suivantes, inchangés) :** migration des classes codées en dur des
composants métier vers les tokens, portail par portail ; graphiques Recharts sur
`--hc-chart-*` adaptés au thème ; accents champagne éditoriaux (hero/badges).

### P1 — Dashboard salon (`SalonDashboard.tsx`) : tokens + cohérence opérationnelle ✅

Conversion complète du conteneur dashboard (2 594 lignes) vers les tokens P0,
**à logique métier inchangée** (~200 classes converties, paires d'abord) :

- **Surfaces/texte/bordures** : `bg-white dark:bg-black` → `bg-surface`,
  `text-black dark:text-white` → `text-ink`, `border-black dark:border-white` →
  `border-line`, `divide-black dark:divide-white` → `divide-line`, survols de
  lignes `hover:bg-white/60 dark:hover:bg-black/60` → `hover:bg-surface-2`,
  en-tête fixe `bg-surface/95`. Les paires inversées (`bg-black text-white
  dark:bg-white dark:text-black` : navigation active, badge compteur, bascule
  édition) deviennent `bg-primary text-on-primary` — aubergine dans les deux
  thèmes, plus d'inversion mécanique. Ombres `rgba(0,0,0,…)` → teinte prune
  `rgba(46,24,48,…)`. **Résidus vérifiés : 0** (noir/blanc, hex, `dark:` orphelins).
- **Graphique Recharts** (Performance encaissements) : les 7 expressions
  `darkMode ? '#000000' : '#FFFFFF'` deviennent des lectures de tokens via un
  helper `themeVar('--hc-*')` — grille `--hc-border`, axes `--hc-border-strong`
  + ticks `--hc-muted`, tooltip `--hc-surface`/`--hc-ink`/`--hc-border-strong`,
  barres `--hc-chart-revenue` (aubergine). Un `MutationObserver` sur la classe
  `dark` de `<html>` force le re-render au changement de thème pour que le SVG
  (qui ne résout pas `var()` en attribut) suive le thème actif.
- **Cohérence boutique (correctif opérationnel)** : le bouton « Livrée » de
  l'état `ready` sautait l'étape d'expédition pourtant prévue par la machine
  serveur (`ready → shipped → delivered`, livraison créée OUT_FOR_DELIVERY à
  l'expédition). Ajout du bouton **« Expédier »** (ready → shipped) avant
  « Livrée » (shipped → delivered) — gap précédemment consigné, désormais clos.
  Le chip de statut affiche maintenant des libellés FR (« En attente »,
  « Confirmée », « En préparation », « Prête », « Expédiée », « Livrée »,
  « Annulée », « Remboursée ») avec couleur sémantique par état
  (warning/info/success/accent/danger) — texte toujours présent, jamais
  couleur seule. Chip « Encaissé » en `text-success`.

**Vérifications :** grep résidus = 0 · `npm run typecheck` ✅ · `npm run build` ✅
(utilitaires tokens confirmés dans le CSS) · `npm test` **101/101** ✅ ·
aperçu dev port 3000 actif (health OK).

**Sous-vues salon restantes (même script éprouvé, à appliquer ensuite) :**
`SalonPosView` (~84 classes), `SalonOnboardingWizard` (~92), `SalonQueueView`
(~58), `SalonFinanceView` (~46), `SalonCalendarView` (~15) — census des tokens
noir/blanc. Puis portails public/client/superadmin et graphiques additionnels.

### P1 — SuperAdmin : tokens + cohérence administrative ✅

Même méthode éprouvée (paires d'abord, logique inchangée) sur les 4 surfaces
d'administration — `SuperadminPortal` (1 452 l.), `SuperadminCmsPanel` (943 l.),
`SalonApplicationsPanel` (620 l.), `SuperadminAuthGate` (180 l.) :

- **Conversion tokens complète** (~250 classes) : surfaces/texte/bordures/divide
  sur `surface`/`ink`/`line`/`divide-line`, en-tête fixe `bg-surface/95`,
  tuiles d'icônes statistiques `bg-black/10` → `bg-surface-2`, sélections et
  panneaux `dark:bg-black/40` → `bg-surface`, survols `surface-2`/`linestrong`.
  Navigation active (sidebar + onglets mobiles) en `bg-primary text-on-primary`.
  **Résidus vérifiés : 0** (noir/blanc, hex, `dark:` orphelins) sur les 4 fichiers.
- **Badges de statut des candidatures salon** (`STATUS_BADGE_CLASSES`) : les 7
  statuts partageaient la même classe noir/blanc — désormais sémantiques par
  état, fond teinté + texte assorti (paires AA des tokens P0) : DRAFT neutre
  (`surface-2`/`muted`), PENDING_REVIEW + INFORMATION_REQUESTED warning,
  UNDER_REVIEW info, APPROVED success, REJECTED danger, SUSPENDED danger sur
  fond neutre. Le libellé texte reste présent (jamais couleur seule).
- **Badges compteurs champagne** : les pastilles de comptage (candidatures en
  attente) deviennent `bg-gold text-night` dans le SuperAdmin — et, par
  cohérence, dans le dashboard salon (même motif). Lisibles sur l'onglet actif
  aubergine comme au repos, dans les deux thèmes : c'est l'accent éditorial
  champagne, utilisé à sa juste dose.
- **Timeline des candidatures** : le point et le trait vertical (issus d'une
  paire héritée) repointés sur `bg-primary` / `bg-line` — visibles dans les
  deux thèmes (l'ancien `bg-surface` résiduel était invisible en clair).

**Vérifications :** grep résidus = 0 sur les 4 fichiers · `npm run typecheck` ✅ ·
`npm run build` ✅ (`bg-warning-bg` etc. confirmés dans le CSS) · `npm test`
**101/101** ✅ · aperçu dev port 3000 actif (health OK).

**Restes P1 :** sous-vues salon (Pos, Wizard, Queue, Finance, Calendar —
census déjà fait), puis portails public/client et modales d'authentification.

### P1 — Sous-vues salon (Pos, Wizard, File d'attente, Finance, Calendrier) ✅

Les 5 sous-vues du dashboard salon converties aux tokens (même méthode +
filet regex `dark:` précocce absorbant les variantes alpha) — **résidus : 0**
sur les 5 fichiers, logique inchangée :

- **`SalonPosView`** : `SEAT_STATUS_META` — les 5 états de siège partageaient
  la même classe noir/blanc ; désormais sémantiques (Libre=`success`,
  Occupé=`ink`, En attente=`warning`, En cours=`info`, Nettoyage=`muted`,
  libellé toujours présent). Anneau de sélection `ring-black` → `ring-focus`.
- **`SalonOnboardingWizard`** : barre de progression en `bg-primary`, étape
  active du stepper en aubergine plein (`border-primary bg-primary
  text-on-primary`), option d'audience sélectionnée bordée `primary` sur
  `surface-2`.
- **`SalonQueueView`** : l'écran TV plein écran (mode affichage file) —
  toujours sombre par conception — passe du noir pur au **prune nuit**
  (`bg-night` + `text-on-primary` et déclinaisons /60 /70) : lisible sur TV
  quel que soit le thème du dashboard, sans casser le contraste. Badge de
  la voie active en `primary`. Cartes d'appel sur l'écran TV en `surface`.
- **`SalonFinanceView`** : thésaurus `surface`/`ink`/`line`/`divide-line`,
  survols de lignes `surface-2` (aucune couleur de statut codée : les états
  passent par les données/libellés).
- **`SalonCalendarView`** : conversion texte/bordures (aucun fond codé :
  les blocs RDV héritent des cartes tokenisées).

**Vérifications :** grep résidus = 0 (5 fichiers) · `npm run typecheck` ✅ ·
`npm run build` ✅ (`.bg-night`, `text-on-primary/70`, `bg-gold` confirmés
dans le CSS généré) · `npm test` **101/101** ✅ · aperçu dev port 3000 actif.

**Portails restants (census fait, script prêt) :** `PublicPortal`
(1 937 l., ~355 tokens), `CustomerPortal` (450 l., ~55), `QueueWidget`
(359 l., ~20) — conversion token + accents éditoriaux champagne sur le hero.

### P1 — Portail public (`PublicPortal`) : identité commerciale ✅

Conversion tokens complète (1 937 l., ~355 classes) + accents éditoriaux
champagne mesurés — **résidus : 0**, logique inchangée :

- **Socle** : en-tête fixe `bg-surface/95` + `border-line` (ombre sombre
  `dark:shadow` retirée : la bordure suffit dans les deux thèmes), barre
  d'annonce et onglets actifs en aubergine `primary`, bascules d'aperçu
  bordées `primary`, sections/cartes/pied de page en `surface`/`ink`/`line`.
- **Hero** : l'eyebrow CMS devient une **pastille champagne**
  (`bg-gold/15`, bordure `gold/40`, texte `ink`) — l'accent doré en touche
  éditoriale, AA dans les deux thèmes. Overlay photo en dégradé **prune nuit**
  (`from-night/80 via-night/25`), captions en `on-primary/80`.
- **Panneau « ambition Côte d'Ivoire »** : le script avait produit un hybride
  incohérent (`bg-black dark:bg-primary` + enfants `text-ink`, de plus écrasé
  par `.hc-elevated` non-layered). Refonte propre : nouvelle classe
  **`.hc-night-panel`** (index.css, déclarée après `.hc-elevated` pour
  l'emporter à spécificité égale) — panneau prune nuit toujours sombre,
  eyebrow **or**, corps en `on-primary/80`, bouton accent aubergine visible
  sur le fond nuit, bouton secondaire translucide `on-primary` conservé.
  Leçon consignée : les utilitaires layered ne battent jamais `.hc-elevated`.

### P2 — Client, onboarding et formulaires : expérience uniforme ✅

- **`CustomerPortal`** converti aux tokens (en-tête, cartes, listes de
  réservations/commandes) — résidus 0.
- **`QueueWidget`** (tableau public de la file) converti ; la pastille du
  numéro du client en `primary`.
- **Modales d'identité** (`SalonSignupModal`, `UserAccountModal`) converties
  aux tokens (panneaux `dark:bg-black/40` → `surface`, sélections `surface-2`).
- **Formulaires** : audit d'uniformité — tous les champs texte des parcours
  (wizard d'onboarding, inscription salon, compte client, portail client,
  recherche publique) consomment déjà `INPUT_CLASS`/`LABEL_CLASS` partagés
  (tokenisés en P0 : fond surface, anneau focus, placeholder faint) ; les
  <input> hors classe partagée sont les natifs file/checkbox, inchangés à
  dessein. L'expérience de saisie est donc homogène sur toute l'app.

**Vérifications (P1 public + P2) :** grep résidus = 0 (5 fichiers) ·
`npm run typecheck` ✅ · `npm run build` ✅ (`.hc-night-panel`, `bg-gold/15`,
`from-night/80` confirmés dans le CSS) · `npm test` **101/101** ✅ ·
aperçu dev port 3000 actif (health OK).

**Reste du design system :** graphiques additionnels éventuels (SuperAdmin
n'a pas de Recharts — vérifié), accents éditoriaux champagne par zone
(à doser au cas par cas), micro-interactions/états boutons déjà couverts par
MotionPrimitives. Le socle tokens est consommé par **tous les portails**
(public, client, salon complet, superadmin, auth).

### P2 — Graphiques et tableaux : lisibilité des données ✅

Census : un seul graphique Recharts dans toute l'app (dashboard salon,
déjà tokenisé en P1) et 6 tableaux `<thead>` au total (Dashboard ×3,
Finance ×2, SuperAdmin ×1) — aucun SVG fait main.

- **Graphique « Performance encaissements »** : curseur de survol teinté
  `surface-2` sous le tooltip ; axe Y en **format compact XOF**
  (1,5M / 45k) pour éviter les libellés longs en millions de FCFA, largeur
  d'axe réservée. Barres `--hc-chart-revenue`, grille/axes/tooltip déjà sur
  tokens (P1) — la palette `--hc-chart-*` reste prête pour de futures séries.
- **En-têtes de tableaux (×6, motif identique)** : bande teintée
  `bg-surface-2` (distinction corps/en-tête restaurée), libellés
  `text-muted` en capitales `uppercase tracking-wide` semibold — hiérarchie
  immédiatement lisible, contrastes AA vérifiés sur les fonds tokenisés.
  Séparateurs `divide-line` et survols de lignes `surface-2` inchangés (P1).
- **Montants** : `tabular-nums` explicite sur les prix des cartes produits et
  de la modale produit (dashboard) ; les cellules déjà en `font-mono
  tabular-nums text-right` et les KPI SuperAdmin étaient déjà conformes.
- **Écarts de clôture (Finance)** : le ternaire dégénéré (`text-ink` des deux
  côtés, héritage noir/blanc) devient sémantique — écart nul en `text-success`,
  écart non nul en `text-danger` + `tabular-nums` (le libellé « Écart » reste
  présent : jamais la couleur seule).

**Vérifications :** 6/6 theads au nouveau motif · aucun résidu noir/blanc ·
`npm run typecheck` ✅ · `npm run build` ✅ · `npm test` **101/101** ✅ ·
aperçu dev port 3000 actif (health OK).

**État du design system :** P0 tokens/thèmes → primitives → salon complet →
SuperAdmin → public/client → données. Couverture complète de l'app ;
restent optionnels : séries de graphiques additionnelles (tokens prêts),
affinages éditoriaux au cas par cas, et la proposition en PR de la branche.

### P3 — Mobile, accessibilité et finitions : qualité de production ✅

Audit puis correctifs ciblés (aucun changement visuel hors cibles tactiles) :

- **Dialogues clavier/lecteur d'écran** (`MotionPrimitives`) : nouveau hook
  `useDialogA11y` partagé par `ModalDialog` et `DrawerSheet` — **Échap pour
  fermer**, focus initial déplacé dans le panneau à l'ouverture
  (`tabIndex={-1}`, anneau supprimé au focus programmatique), **restauration
  du focus** sur l'élément précédent à la fermeture. S'applique à toutes les
  modales de l'app d'un coup (primitive partagée).
- **Cibles tactiles** : boutons fermer des dialogues portés à 36 px minimum
  (`p-2.5 min-h-9 min-w-9`), fermeture des toasts dotée d'une zone de touche
  (`p-2`). Les `MotionButton` sm/md/lg (36/44/50 px) et les bascules icônes
  étaient déjà conformes.
- **Tableaux mobile** : les 6 tableaux avaient déjà leur wrapper
  `overflow-x-auto` ; ajout de `min-w-[640px]` pour un défilement horizontal
  propre sur petit écran plutôt que des colonnes écrasées (les montants ne
  se coupent plus en deux).
- **Labels ARIA** : audit automatisé des boutons icône-seule sur 12 fichiers
  (faux positifs écartés : textes en expressions). Ajouts : cloche de
  notifications du dashboard, bascules de thème SuperAdmin et portail client
  — libellé uniformisé « Changer de thème » partout. Les autres boutons
  icônes portaient déjà leur `aria-label` (menu, suppression, fermetures…).

**Déjà en place (vérifié, rien à changer)** : `lang="fr"`, viewport, meta
description/OG, icônes PWA, `theme-color` dynamique ; focus visible global
depuis P0 (anneau token) ; `prefers-reduced-motion` neutralisant animations
et transitions ; états jamais par couleur seule (libellés présents sur
statuts boutique, sièges, candidatures, écarts) ; paires de contraste des
tokens vérifiées AA en P0, y compris les nouveaux usages (or sur nuit,
pastille champagne du hero, en-têtes de tableaux).

**Vérifications :** `npm run typecheck` ✅ · `npm run build` ✅ ·
`npm test` **101/101** ✅ · aperçu dev port 3000 actif (health OK) ·
aucun résidu noir/blanc sur les fichiers touchés.

---

## Design System « Premium Beauty Tech » — bilan

P0 tokens/thèmes → primitives (boutons, cartes, modales) → dashboard salon
(+ correctif flux boutique « Expédier ») → sous-vues salon → SuperAdmin
(badges de candidatures sémantiques, compteurs champagne) → portail public
(identité éditoriale champagne, panneau nuit) → client & formulaires →
graphiques/tableaux → mobile/accessibilité. **Toute l'application consomme
les tokens sémantiques `--hc-*`** ; plus aucune couleur codée en dur dans les
composants (grep résidus = 0 sur tout `src/components`). La branche est
prête pour une PR de relecture vers `main`.

### File d'attente — cliente de passage anonyme (numéro seul) ✅

Ajustement métier demandé : une cliente de passage au salon est enregistrée
**sans nom ni téléphone** — seul le numéro de ticket (voie A) lui est
attribué. Nom, téléphone et informations complètes restent réservés aux
clientes ayant réservé en ligne (voie B annoncée en ligne, voie R rendez-vous).

- **Serveur** (`server/queue.ts`, `server.ts`) : `validateCreateInput` prend
  désormais un paramètre `requireName` — la source est déterminée avant
  validation dans `createQueueTicket` : `walkin` → identité optionnelle
  (numéro seul), `online`/`booking` → nom requis comme avant. Le schéma Zod
  salon rend `customerName` optionnel ; le schéma public (prise de numéro en
  ligne : nom + téléphone pour le suivi et l'annulation par téléphone) est
  inchangé. Aucune migration : les colonnes acceptent déjà la chaîne vide
  par défaut — les tickets de passage sont stockés avec nom/téléphone vides.
- **Salon — file d'attente** (`SalonQueueView`) : le formulaire « Nouveau
  client sur place » ne demande plus ni nom ni téléphone (prestation,
  coiffeur souhaité, VIP et note conservés) ; une aide contextuelle explique
  la règle. Les listes et messages d'appel affichent « Client de passage »
  quand aucun nom n'est enregistré (helper `ticketName`), le numéro restant
  l'identifiant principal.
- **Vérifications** : nouveau test d'intégration « ticket créé sans nom ni
  téléphone » dans `tests/tenantQueue.test.ts` (8/8) · suite complète
  **102/102** ✅ · `npm run typecheck` ✅ · `npm run build` ✅ · aperçu dev
  port 3000 actif (health OK).

### Connexion Neon — préparation production ✅

Le chemin Neon était déjà complet dans le code (`NEON_DATABASE_URL`/`DATABASE_URL`
→ pool `pg` SSL, migrations 001-009 automatiques et idempotentes au démarrage,
RLS forcée + contexte tenant par `set_config` transactionnel, aucun rôle
applicatif requis). Durcissement au démarrage : si une base externe est
**configurée mais injoignable**, le serveur s'arrête immédiatement (code 1)
avec un message de diagnostic explicite, au lieu de démarrer en mode dégradé
silencieux qui masquerait une erreur de configuration. Le mode local PGlite
(sans variable) est inchangé. Guide opérateur complet :
`docs/deployment/NEON.md` (endpoint poolé vs direct, rôle `neondb_owner` sans
BYPASSRLS, définition de la variable en Vercel ou `.env` local, vérification
via `/api/health` → `neonConfigured:true`). `.env` est déjà ignoré par Git.

Vérifications : boot avec URL invalide → arrêt immédiat code 1 + message clair
(testé) ; boot local sans variable → health `tableCount:72` ;
`npm run typecheck` ✅ · `npm run build` ✅ · `npm test` **102/102** ✅.
La variable elle-même se définit côté hébergeur (Vercel) ou en `.env` local —
aucun secret ne transite par le dépôt ni par le chat.

## Rotation automatique du chemin privé Webmaster (implémentée)

- Premier démarrage sans `SUPER_ADMIN_PATH` : un chemin aléatoire `/wm-…`
  (32 octets CSPRNG) est généré, son **hash SHA-256** est stocké en base
  (`private_admin_route`), et le clair est affiché **une seule fois** dans
  les logs serveur.
- **Chaque connexion Webmaster réussie régénère automatiquement** le
  chemin : l'ancien cesse de fonctionner immédiatement, le nouveau est
  renvoyé dans la réponse de connexion et affiché une seule fois dans le
  portail (bouton « J'ai noté ce chemin »). Aucune action manuelle.
- `POST /api/auth/verify-route` compare le hash stocké (temps constant) ;
  si `SUPER_ADMIN_PATH` est défini, il prime et la rotation est désactivée.
- Audit : `ADMIN_ROUTE_ROTATED` journalisé sans jamais écrire le chemin.
- Vérifié : typecheck, tests 106/106 (dont 2 nouveaux sur la génération,
  la rotation et la priorité env), build, smoke bout-en-bout 7/7.

## Phase 2 roadmap — exécution production (2026-12-30)

- Serveur compilé en JS : `build:server` (esbuild, bundle ESM unique,
  externes `pg`/`vite`/`@electric-sql/pglite`, banner `createRequire`)
  → `dist-server/server.js` ; `npm start` = `node dist-server/server.js`.
- Refactor `server.ts` : `createApp()` exporté (throw sur base externe
  injoignable → exit 1 en long-running, 500 propre en serverless) ;
  écoute HTTP seulement en exécution directe ; Vite chargé paresseusement ;
  PGlite en import dynamique (jamais requis en production).
- Production : sert `dist/` (layouts source et bundle), fallback SPA hors
  `/api/*`, 404 JSON sur `/api/*` inconnu, en-têtes de sécurité Express
  (`nosniff`, `DENY`, `Referrer-Policy`, sans `x-powered-by`).
- `esbuild` en dépendances (`^0.28`, peerOptional de vite 8) : `npm ci`
  strict fonctionne ; `package-lock.json` désormais suivi ; `engines`
  Node 22.x + `.nvmrc`.
- Voie Vercel serverless : `api/index.ts` + rewrite `/api/*` +
  `includeFiles` migrations dans `vercel.json` (variables dans le
  dashboard Vercel, scope Production).
- Vérifié : typecheck, tests 106/106, build complet, smokes bundle
  compilé / dev tsx+Vite / handler serverless / boot après
  `npm ci --omit=dev` — tous verts. Reste Phase 2 côté hébergeur :
  domaine + HTTPS.

## Déploiement Vercel initial (2026-12-30)

- Projet Vercel `newhairycuts` créé et déployé en production depuis la
  branche de travail (commit `37bb433`) : **https://newhairycuts.vercel.app**
  — frontend servi, fonction `/api/*` répondante (`/api/health` 200,
  mode dégradé `connected:false` tant que `NEON_DATABASE_URL` n'est pas
  renseignée).
- Cause racine d'un premier échec `/api/*` : le builder Vercel transpile
  les sources fichier par fichier, et le loader ESM refuse les imports
  relatifs sans extension présents dans le graphe serveur (ex.
  `seedData` → `utils/format`), invisibles sous tsx/esbuild. Correctif :
  `api/index.ts` charge le **bundle compilé** `dist-server/server.js`.
- Correctif associé : `createPgliteDatabase` valide le répertoire de
  données (mkdir) **avant** de charger le WASM PGlite (échec immédiat sur
  FS lecture-seule serverless → dégradé rapide).
- Migrations SQL : résolution multi-candidats du répertoire.
- Reste (Phase 3, côté utilisateur) : créer la base Neon, coller
  `NEON_DATABASE_URL` (Production) dans Vercel, redéployer, vérifier
  `neonConfigured:true` ; puis Phase 4 (secrets Webmaster). Fusion de la
  branche dans `main` recommandée avant nouveaux pushes (branche de
  production Vercel = `main`).

## Piège NODE_ENV=production au build Vercel (2026-12-30)

- Un redéploiement Vercel a échoué : `npm ci` n'a installé que 207 paquets
  (production seule) au lieu de 546 → `vite-plugin-pwa` introuvable → build
  KO. Cause : `NODE_ENV=production` présent dans les variables du projet →
  npm omet les devDependencies. La production en ligne n'a jamais été
  affectée (l'alias reste sur le dernier déploiement réussi).
- Correctif pérenne : `.npmrc` avec `include=dev` (les devDependencies sont
  nécessaires au build, partout). Vérifié : `NODE_ENV=production npm ci`
  installe à nouveau les 546 paquets.
- Recommandation : ne pas définir `NODE_ENV` sur Vercel (géré par la
  plateforme) ; c'est sans risque désormais grâce au `.npmrc`.

## Vérification déploiement Vercel (2026-12-30)

- Production `https://newhairycuts.vercel.app` sur le commit `872bd7f`
  (déploiement `dpl_FnRnj...`, alias production réassigné).
- `/api/health` → `{"ok":true,"neonConfigured":true,"connected":true,
  "schema":"hairycut_app","tableCount":75,"hasState":true}` : la base Neon
  est branchée, les migrations 001–009 + tables d'auth appliquées.
- `/api/auth/status` → `{"neonAvailable":true,"configured":true,
  "envOverride":false,"authenticated":false}` : compte Webmaster
  provisionné, mode rotation automatique actif (`SUPER_ADMIN_PATH` non
  défini). Reste côté utilisateur : première connexion au chemin généré
  (logs de la fonction), changement du mot de passe, retrait de
  `SUPER_ADMIN_INITIAL_PASSWORD`, et retrait optionnel de `NODE_ENV`.

## Tâches récurrentes & PowerUps (2026-12-30)

- Nouvelle section salon « Tâches & PowerUps » : routines prédéfinies activables
  (ouverture, nettoyage, inventaire, point caisse…) + tâches personnalisées
  (fréquence quotidienne/hebdomadaire/mensuelle, assignation, récompense ⚡).
- Validation d'occurrence par l'opérateur actif : récompense pleine à temps,
  moitié (arrondi supérieur) en retard ; fenêtre quotidienne = hier +
  aujourd'hui, hebdo/mensuel = dernière échéance. Solde individuel journalisé
  (`powerUpLedger`), niveaux (Apprenti → Légende HairyCut), séries de jours,
  classement d'équipe.
- Dépense : boost de visibilité 30 ⚡ / 24 h (empilable) — le salon passe en tête
  de la recherche publique avec le badge « Salon boosté » (portail public).
- Persistance : collections optionnelles de l'état (`recurringTasks`,
  `taskCompletions`, `powerUpLedger`, `establishmentBoosts`), backfill à la
  lecture, schéma d'état serveur étendu, fusion scopée multi-tenant gardée
  (un ancien client sans ces collections ne les efface pas).
- Vérifié : typecheck, 121/121 tests (dont `recurringTasks` 14), build, smoke
  du bundle production (health, statique, 404 JSON).

## Gérant à accès personnalisés + widget PowerUp sticky (2026-12-30)

- Rôle Gérant (`manager`) : le Propriétaire définit ses fonctionnalités depuis
  l'écran Équipe → « Accès du gérant » (modale groupée par domaine). Les accès
  sont stockés sur le membre (`customPermissions`, restrictif : jamais au-delà
  de la matrice du rôle, comme les adhésions serveur). Tableau vide = aucun accès.
- Effets : navigation du dashboard filtrée pour le gérant selon les sections
  accordées (retour automatique aux Tâches si la section courante est retirée),
  POS tenant compte des accès (remises/validation), messagerie et tâches/power-ups
  toujours ouverts à toute l'équipe. Seul l'owner peut modifier ces accès (audit).
- La gérante de démo (Cocody, PIN 7777) démarre sans Finances/Équipe/Paramètres.
- Widget PowerUp sticky collé au bord droit du dashboard salon : solde ⚡,
  niveau et état du boost. Après l'exécution d'une tâche ou l'achat d'un boost,
  il jaillit avec le montant (+X / −30 ⚡) puis se replie et se masque sur le
  côté droit, ne laissant que l'onglet cliquable.
- Vérifié : typecheck, 133/133 tests (dont `managerPermissions` 12), build,
  smoke bundle production.

---

## Refonte SaaS — abonnements, entitlements, comptes Gérants (Phases 1–5, branche `arena/63a43989-newhairycuts`)

Contexte : transformation des plans en offre SaaS professionnelle pilotée
depuis le SuperAdmin (audit §2 → moteur d'entitlements → invitations
Gérants → UI gatée → catalogue SuperAdmin). Commits : `326d264` (P1),
`edf5959` (P2), `0b928f2` (P3), `f993424` (P4), `acc46b1` (P5), sur la
base des commits PowerUps `6420a0d` et Gérant `bc173a8`.

### Phase 1 — Catalogue central (`src/domain/featureCatalog.ts`, `src/domain/entitlements.ts`)
- 27 `FeatureKey`, plans initiaux : Essai 0 FCFA/14 j (1 salon, 3 staff,
  1 gérant), Essentiel 9 900 (1 salon, 6 staff, 1 gérant), Pro 29 900
  recommandé (3 salons, 20 staff, 3 gérants), Réseau 69 900 (15/100/15).
- `resolvePlanFeatures` : `features` persistées prioritaires, anciens
  drapeaux `marketplaceEnabled`/`advancedReportsEnabled` en union (compat).
- Comptage organisation global : propriétaire exclu de `maxStaff`,
  gérants inclus, suspendus exclus du compteur (jamais supprimés).

### Phase 2 — Moteur serveur (`server/entitlements.ts`)
- `computeEffectiveSubscription` déplacé sans changement de comportement
  (ré-exporté depuis `tenantResources.ts`).
- Quota staff serveur à la création d'opérateur (`QUOTA_EXCEEDED` 403) ;
  `customPermissions` des memberships appliqués serveur (intersection,
  tableau vide = rôle complet, Owner jamais restreint).
- Publication marketplace conditionnée au plan (onboarding + clamp à la
  fusion `PUT /api/state`) ; croissance au-delà des quotas rejetée à la
  synchronisation d'état (données existantes jamais rejetées).
- Paiement : prix déterminé serveur + instantané plan (version/nom) sur la
  demande ; montant client ignoré. Downgrade **programmé** à la fin de la
  période payée (application paresseuse : lectures + dunning), upgrade
  immédiat. Migration 010 additive (colonnes plans/organisations).
- `GET /api/v1/organizations/:id/entitlements` ; DTO abonnement enrichi.

### Phase 3 — Invitations Gérants (`server/managerInvitations.ts`, migration 011)
- Jeton CSPRNG, SHA-256 stocké, usage unique, 48 h ; l'invitation pending
  réserve une place de `maxManagerAccounts` (actifs + pending < limite).
- Propriétaire uniquement ; `manager.accounts` requis ; acceptation
  transactionnelle (création de compte ou rattachement authentifié vérifié
  par e-mail). **Aucun e-mail simulé** : sans prestataire, le lien n'est
  retourné qu'une fois au propriétaire, qui le transmet.
- Gestion Owner : suspension/réactivation (sessions révoquées), accès
  personnalisés restrictifs validés serveur, révocation de sessions — tout
  journalisé. `countManagerAccountsOnServer` sous bypass RLS explicite.

### Phase 4 — UI gatée
- `FeatureGate` / `PermissionGate` / `PlanQuotaGate` (verrouillé-owner avec
  plan requis nommé, masqué-gérant, quota plein motivé).
- Navigation dynamique (plan × permissions × abonnement), cadenas Owner,
  redirection protégée, bannière abonnement bloqué avec accès Paramètres
  conservé pour renouveler.
- Équipe : panneau « Comptes utilisateurs — Gérants » (invitation, lien
  copiable, révocation, suspension, accès, sessions) séparé des opérateurs
  PIN ; jauges de quotas et fonctionnalités dans Paramètres ; rapports
  avancés gatés Pro+ ; page publique `#/manager-invitation?t=…`.

### Phase 5 — SuperAdmin
- Éditeur de catalogue complet (prix, quotas dont Gérants, essai, matrice
  27 fonctionnalités, visible/recommandé/archivé, version + horodatage).
- Archivage interdit si des organisations utilisent le plan ; chaque
  modification versionnée et auditée (`PLAN_UPDATED`).
- In laps de temps : factures figées (plan/montant/période), demandes avec
  `planVersion`/`planName`, chip « Downgrade programmé » côté Salons.

### Compatibilité production
- L'état persisté n'est jamais réécrit par le seed : anciens plans lus via
  les replis (drapeaux legacy + catalogue), `maxManagerAccounts` absent →
  défaut catalogue. Migrations 010/011 additives et gardées.

### Vérifications
- 165 tests verts (22 fichiers), typecheck OK, build OK, smoke prod local
  OK (santé, 401/400 sur les nouvelles routes, accueil 200).
