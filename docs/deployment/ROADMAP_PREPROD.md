# Roadmap pré-déploiement — HairyCut en production

_Checklist complète, dans l'ordre d'exécution. État au 30/12/2026 :
`main` contient PR #1 (RoaDV2), PR #2 (Design System) et **PR #3 déjà fusionnée**
(sécurité Webmaster, fail-closed). La branche Neon (durcissement boot + guide)
reste à synchroniser et merger._

## 🔴 Actions immédiates (avant tout nouveau déploiement)

- [ ] **Geler/désactiver l'auto-déploiement depuis `main`** tant que les secrets
      ne sont pas posés : le code fusionné (PR #3) a déjà fermé l'ancien accès
      Webmaster — un redéploiement sans configuration = Webmaster verrouillé.
- [ ] **Régénérer un NOUVEAU chemin Webmaster aléatoire** (40+ caractères) :
      celui qui a circulé dans un chat est compromis. Le stocker uniquement
      dans le gestionnaire de mots de passe (jamais Git, jamais chat).
- [ ] **Choisir l'hébergeur du serveur Node/Express** (~30 min de décision) :
  `server.ts` est un serveur long-running ; `vercel.json` actuel ne fait que
  du Vite statique (les `/api/*` ne sont pas routés vers Express).
  Options : (a) conteneur/VPS Node 22 (Railway, Render, Fly, Dokku) —
  recommandé, le plus simple ; (b) Vercel Functions enveloppant `server.ts`
  (refonte hébergement) ; (c) reverse-proxy (Caddy/Nginx) devant le conteneur.

## Phase 1 — Code : branche Neon (~30–45 min)

- [ ] Resynchroniser `arena/923bb01e-newhairycuts` avec `main` (contient PR #3) :
      `git merge origin/main`, résoudre les éventuels conflits `server.ts`
      (la branche touche l'import runtime + le boot ; PR #3 les routes auth).
- [ ] Re-vérifier : `npm run typecheck`, `npm test` (102 tests + suite PR #3),
      `npm run build`.
- [ ] PR de la branche Neon (fail-fast boot, `.env.example`, guide `NEON.md`)
      → relecture → merge.
- [ ] Épingler **Node 22** (`.nvmrc` + champ `engines`) pour un hébergeur
      déterministe (le local est en v22).
- [ ] (Optionnel, mineur) retirer l'e-mail SuperAdmin prérempli en dur dans
      `SuperadminAuthGate.tsx` (18x… préremplissage client ; le chemin reste
      la vraie barrière).

## Phase 2 — Exécution production du serveur ✅ (faite le 2026-12-30)

- [x] Mode de démarrage tranché : **compilation du serveur en JS**.
      `npm run build` = `vite build` + bundle esbuild (`dist-server/server.js` ;
      externes `pg`, `vite`, `@electric-sql/pglite` ; banner `createRequire`) ;
      `npm start` = `node dist-server/server.js`. `tsx` reste confiné au dev.
      Testé tel quel, y compris après `npm ci --omit=dev` (aucun outil dev
      requis au runtime ; sans base externe, le mode dégradé PGlite démarre
      proprement — en production, `NEON_DATABASE_URL` prend le relais).
- [x] Le serveur sert `dist/` sans Vite en production : statique + fallback
      SPA hors `/api/*` (les `/api/*` inconnus répondent 404 JSON). Les deux
      dispositions de fichiers (source `tsx` et bundle `dist-server/`) sont
      résolues, de même que le répertoire des migrations SQL.
- [x] `PORT` fourni par l'hébergeur (déjà géré, bind `0.0.0.0` ✓),
      `NODE_ENV=production`. Bonus voie Vercel : fonction serverless
      `api/index.ts` (initialisation paresseuse mémoïsée) + rewrite `/api/*`
      et `includeFiles` (migrations) dans `vercel.json` — les variables vont
      alors dans le dashboard Vercel. `createApp()` est exporté et le serveur
      ne démarre un port que lancé directement ; le fail-fast « base externe
      injoignable » reste actif en mode long-running.
- [ ] Domaine + HTTPS : certificat de l'hébergeur ou du reverse-proxy —
      reste à faire au moment du choix final de l'hébergement.
      En-têtes de sécurité servis par Express : faits (`nosniff`, `DENY`,
      `Referrer-Policy`, `x-powered-by` retiré), alignés sur `vercel.json` ✓.

## Phase 3 — Base Neon (~30 min) — en cours : projet Vercel `newhairycuts` créé et déployé (fonction `/api/*` répondante) ; reste la chaîne Neon à créer puis `NEON_DATABASE_URL` à coller dans Vercel (scope Production), puis redéploiement + vérification `/api/health` (`neonConfigured:true`)

- [ ] Projet Neon (région proche des utilisateurs, ex. EU) ; noter la
      **chaîne de connexion poolée** (serverless) ou directe (serveur
      long-running), `sslmode=require` inclus.
- [ ] Poser `NEON_DATABASE_URL` dans les **secrets de l'hébergeur**
      (Production) — jamais en Git ni dans un chat. `.env` local ignoré par Git.
- [ ] Premier démarrage : migrations 001→009 automatiques (log attendu
      `[db] runtime prêt (postgres, externe)` — échec de connexion = arrêt
      immédiat du serveur avec message explicite, comportement voulu).
- [ ] Vérifier `GET /api/health` → `neonConfigured:true, connected:true,
      tableCount:72`.
- [ ] Activer/vérifier le PITR (sauvegardes Neon) et noter la procédure de
      restauration.

## Phase 4 — Accès Webmaster : secrets & première connexion (~30 min)

- [ ] Variables serveur (secrets de l'hébergeur uniquement) :
  `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_INITIAL_PASSWORD` (provisoire, fort).
  Aucun défaut codé. `SUPER_ADMIN_PATH` est **optionnel** : sans lui, un
  chemin privé aléatoire est généré automatiquement au premier démarrage
  (visible une seule fois dans les logs serveur) puis **régénéré à chaque
  connexion Webmaster** — l'ancien chemin cesse de fonctionner aussitôt et
  le nouveau est affiché une fois dans l'espace connecté. Le définir fige
  un chemin fixe et désactive la rotation.
- [ ] Retirer `SUPER_ADMIN_PASSCODE` si l'ancienne variable traîne encore
      (le code l'accepte en repli legacy).
- [ ] Première connexion au chemin privé → **changer immédiatement le mot de
      passe** via SuperAdmin → Paramètres globaux → Sécurité du compte
      (12+ caractères, unique ; les autres sessions sont révoquées).
- [ ] **Retirer `SUPER_ADMIN_INITIAL_PASSWORD`** des variables, redémarrer.
- [ ] Contrôles : ancien chemin `/webmaster-hc225` inopérant ; accès sans le
      chemin refusé ; aucun lien Webmaster dans les menus publics/salons.

## Phase 5 — Plateforme neuve : données initiales (~1 h)

- [ ] Plans d'abonnement présents après le premier boot (seed `neonDb`) —
      sinon les créer via le SuperAdmin (tarifs XOF, essais, limites).
- [ ] Parcours public sur base vide : hero/CMS par défaut affichés, **aucun
      salon de démonstration parasite** dans la liste publique.
- [ ] Salon test complet de bout en bout : inscription → validation Webmaster
      → onboarding 3 étapes → publication → visible côté public.
- [ ] Retirer tout compte/donnée de test créé pendant la recette
      (ou les conserver sciemment dans un environnement séparé).

## Phase 6 — Recette bout en bout (~2–3 h)

- [ ] Auth : connexion salon e-mail/mot de passe ; PIN équipe et rôles
      (CAISSIER sans accès finances, etc.) ; session SuperAdmin + rotation
      de mot de passe déjà faite (Phase 4).
- [ ] Rendez-vous + file d'attente : RDV en ligne honoré à son heure,
      **cliente de passage anonyme** (numéro seul, voie A), annonce en ligne
      (voie B), check-in, appel par siège/coiffeur réservé, écran TV, absence
      et perte de place après grâce.
- [ ] Boutique : commande → confirmer → préparer → prête → **expédier →
      livrée** ; reversement plateforme 40 % vérifié sur les montants.
- [ ] Caisse (POS) : vente atelier, clôture de caisse (écart = 0 vert /
      ≠ 0 rouge), dépenses, commissions du personnel.
- [ ] Abonnements : essai 14 jours, facture, échéances ; vérifier le
      déclenchement des relances (manuel via SuperAdmin vs planificateur —
      si manuel, prévoir un ping cron quotidien ou une action Webmaster).
- [ ] Messagerie : salon ↔ Webmaster, chat interne équipe.
- [ ] Interface : thèmes clair **et** sombre sur chaque portail, écrans
      mobiles (tableaux à défilement horizontal), navigation clavier
      (Échap sur les modales), console navigateur sans erreur.
- [ ] Observabilité : `/api/health` vert, logs de démarrage lus,
      surveillance 10–15 min après bascule.

## Phase 7 — SMS : décision v1 (~30 min, ou plus tard)

- [ ] Choisir : rester en mode `console` (relances simulées, **aucun envoi
      réel**) pour la v1, ou configurer un fournisseur
      (`SMS_PROVIDER=africastalking|twilio|generic` + clés + `SMS_SENDER_ID`)
      avec un test d'envoi réel. Impact direct : relances d'impayés et
      notifications clientes.
- [ ] `WEBMASTER_SMS_PHONE` pour les alertes « message client » (optionnel).

## Phase 8 — Bascule, rollback, post-lancement (~1 h + surveillance)

- [ ] Ordre de bascule : secrets en place → déploiement serveur → healthcheck
      vert → tests fumée rapides (login, création de numéro de file) → annonce.
- [ ] Rollback prêt : commit précédent redéployable + snapshot Neon
      pré-bascule. Attention : revenir avant PR #3 rouvre l'ancien accès
      Webmaster — décision à prendre en connaissance de cause, pas en urgence.
- [ ] Monitoring minimal : healthcheck de l'hébergeur sur `/api/health`,
      alertes sur erreurs 5xx / rate-limit auth, connexions Neon (pool ≤ 8).
- [ ] J+1 : revue des logs (auth, DB, file d'attente), suppression des
      secrets temporaires restants, archivage des captures de recette.

## Références dans le dépôt

- `docs/deployment/NEON.md` — connexion Neon pas à pas + dépannage
- `docs/deployment/ENV_TEMPLATE.md`, `VERCEL_NEON_GUIDE.md`,
  `PRODUCTION_RELEASE.md` — guides existants (à relire avec cette roadmap)
- `docs/audit/PROGRESS_ROADV2.md` — historique complet des tranches livrées
- `.env.example` — liste commentée des variables (serveur uniquement)
