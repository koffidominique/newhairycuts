# Connexion de la base Neon

HairyCut tourne sur **PostgreSQL externe** (Neon en production) dès que
`NEON_DATABASE_URL` (ou `DATABASE_URL`) est défini. Sans variable, le serveur
utilise la base locale PGlite persistée dans `.local/hairycut-db`
(développement hors ligne uniquement — **jamais en production** : les données
disparaissent avec le conteneur).

## 1. Préparer la base Neon

1. Console Neon → créer (ou ouvrir) le projet HairyCut.
2. Copier la **chaîne de connexion** (`Connection string`) :
   - **Endpoint poolé** (PgBouncer) : recommandé en serverless (Vercel).
   - **Endpoint direct** : pour un serveur long-running (`npm start` = `node dist-server/server.js` après `npm run build`).
   Les deux conviennent au pool du serveur (max 8 connexions).
3. Rôle : utiliser le rôle propriétaire par défaut (`neondb_owner`).
   Il ne doit **pas** avoir l'attribut `BYPASSRLS` (Neon ne le donne pas par
   défaut) : les tables sont en `FORCE ROW LEVEL SECURITY` et le contexte
   tenant est appliqué par `set_config` transactionnel
   (`hairycut_app.tenant_ids`), aucun rôle applicatif n'est requis.

## 2. Définir la variable d'environnement

La chaîne contient un mot de passe : **ne jamais la committer ni la coller
dans un chat**. `.env` est déjà ignoré par Git (`.gitignore: .env*`).

- **Local** : créer `.env` à la racine (chargé automatiquement via `dotenv`) :

  ```
  NEON_DATABASE_URL=postgresql://user:password@host/dbname?sslmode=require
  ```

- **Vercel** : Project Settings → Environment Variables → ajouter
  `NEON_DATABASE_URL` (Production, et Preview si souhaité), puis redéployer.

## 3. Premier démarrage

Au premier boot, le serveur applique **automatiquement** les migrations
versionnées `001` → `013` (`docs/deployment/migrations/`, idempotentes et
journalisées avec checksum, schéma `hairycut_app`). Aucune commande manuelle.
Log attendu :

```
[db] runtime prêt (postgres, externe)
```

Si la variable est définie mais la connexion échoue (hôte, mot de passe,
`sslmode`, quotas), le serveur **s'arrête immédiatement** avec un message
explicite — pas de bascule silencieuse vers la base locale.

## 4. Vérifier

`GET /api/health` doit répondre :

```json
{"ok":true,"neonConfigured":true,"connected":true,"schema":"hairycut_app","tableCount":76}
```

`neonConfigured:false` = variable absente (mode PGlite local).

## 5. Dépannage

| Symptôme | Vérification |
|---|---|
| `neonConfigured:false` | Variable non définie ou mal nommée sur l'environnement qui exécute le serveur (Vercel ≠ local) |
| Arrêt immédiat au boot | Chaîne invalide : mot de passe régénéré côté Neon ? `sslmode=require` présent ? endpoint poolé/direct adapté à l'hébergement ? |
| Erreurs de connexion intermittentes en serverless | Passer à l'endpoint **poolé** et réduire la concurrence |
| `tableCount` faible | Migrations non terminées : relancer le serveur (reprise idempotente) |

## 5bis. Envoi des invitations Gérants par e-mail (optionnel)

Les invitations Gérant partent par **e-mail réel** quand un prestataire est
configuré sur le serveur (abstraction `server/email.ts`, aucun envoi simulé).
Sans prestataire, le comportement historique reste en place : le lien est
affiché une seule fois au Propriétaire, qui le transmet manuellement — et le
statut de l'invitation affiche « e-mail non configuré ».

Variables (Vercel : Project Settings → Environment Variables → Production,
puis redéployer) :

| Variable | Rôle |
|---|---|
| `EMAIL_PROVIDER` | `resend`, `brevo`, `generic` ou `none` (défaut : détection automatique depuis les clés) |
| `EMAIL_FROM` | Expéditeur, ex. `Hairycut <no-reply@votre-domaine.ci>` — **adresse vérifiée chez le prestataire** |
| `RESEND_API_KEY` | Clé API Resend (domaine expéditeur vérifié dans Resend) |
| `BREVO_API_KEY` | Clé API Brevo (expéditeur vérifié dans Brevo) |
| `EMAIL_WEBHOOK_URL` | URL d'une passerelle HTTP JSON maison ou d'un relais |
| `EMAIL_API_KEY` | Bearer optionnel pour la passerelle générique |
| `APP_PUBLIC_URL` | URL publique de l'application pour les liens d'invitation (sinon déduite des en-têtes de la requête) |

Comportement :

- à la création, l'e-mail est envoyé après l'enregistrement ; en cas d'échec
  du prestataire, l'invitation **reste valide** et le lien est toujours
  affiché au Propriétaire pour transmission manuelle ;
- chaque invitation journalise tentative, statut (`sent` / `failed` /
  `not_configured`), prestataire et identifiant du message (migration `012`) ;
- le bouton « Renvoyer » (écran Équipe) révoque l'ancien lien et émet un
  nouveau jeton — l'ancien lien ne fonctionne plus — puis relance l'envoi.

## 5ter. Galerie vitrine du salon (garde-fous par plan)

Les salons peuvent publier leurs réalisations (coupes, coiffures, modèles…)
dans une galerie affichée sur leur page publique HairyCut (« Réalisations
du salon »). La table `gallery_items` est créée par la migration `013`,
appliquée automatiquement au boot. Aucune variable d'environnement requise.

Garde-fous appliqués **côté serveur** selon le plan de l'organisation :

| Plan | Galerie (`showcase.gallery`) | Plafond de photos actives / salon | « À la une » (`showcase.featured`) |
|---|---|---|---|
| Essai gratuit | Non | 0 | Non |
| Essentiel | Non | 0 | Non |
| Pro | Oui | 24 | Non |
| Réseau | Oui | Illimité | Oui |
| Plan sur mesure (SuperAdmin) | Selon la case cochée | 24 si inclus | Selon la case cochée |

Activation sur une base existante : les plans déjà persistés conservent
leurs fonctionnalités enregistrées ; dans le SuperAdmin (éditeur de plan),
cochez « Galerie vitrine du salon » sur le plan Pro (et « Réalisations
à la une » sur Réseau) puis enregistrez — les salons concernés voient
l'onglet verrouillé se débloquer immédiatement.

Gestion : écran salon « Galerie vitrine », réservé au Propriétaire et aux
Gérants (compte utilisateur connecté requis ; un Gérant restreint sans
`services.update` est refusé). La lecture publique ne montre que les
réalisations actives d'un établissement publié.

## Notes

- Les tests locaux et CI restent sur PGlite (aucune variable requise).
- Changements de schéma futurs : migrations additives uniquement
  (`010_…`, `011_…`…), jamais d'édition d'une migration appliquée.
