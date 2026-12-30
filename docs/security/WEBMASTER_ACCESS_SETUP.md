# Configuration de l’accès privé Webmaster

## Variables à configurer sur l’hébergement du serveur

Le backend de cette branche est un serveur **Express** démarré par `server.ts` (script `start`). Définissez ces variables dans l’environnement du processus Node qui exécute réellement ce serveur (service Node, VPS, conteneur ou plateforme compatible). Elles ne doivent jamais être exposées au navigateur ni préfixées par `VITE_`.

Si le site est publié comme simple site statique Vite, ces API Express ne sont pas automatiquement déployées par ce seul build. Il faut d’abord héberger/adapter le serveur Express et faire pointer les requêtes `/api/*` vers lui. Le `vercel.json` actuel configure le build Vite et les rewrites SPA ; il ne déclare pas à lui seul une fonction Express.

Sur une plateforme proposant un environnement de production, ajoutez les variables suivantes au **serveur de production** :

- `SUPER_ADMIN_PATH` : un chemin aléatoire long, personnel et non réutilisé ailleurs. Il doit commencer par `/`. Ne le publiez pas et ne l’ajoutez jamais au dépôt.
- `SUPER_ADMIN_EMAIL` : `admin@haircuts.com`.
- `SUPER_ADMIN_INITIAL_PASSWORD` : le mot de passe provisoire choisi par le propriétaire. Saisissez-le directement dans le champ secret de Vercel, jamais dans un fichier versionné.

La valeur `SUPER_ADMIN_INITIAL_PASSWORD` sert au provisionnement initial du compte. Lors du premier appel au statut d’authentification, le serveur crée le compte ou applique une seule fois ce mot de passe à un compte historique qui n’a pas encore le marqueur de provisionnement. Il enregistre uniquement un hash scrypt et écrit un marqueur persistant empêchant toute réinitialisation ultérieure au redémarrage. Après le premier déploiement réussi et la vérification du compte, retirez cette variable de Vercel.

Une ancienne variable `SUPER_ADMIN_PASSCODE` reste acceptée temporairement comme solution de compatibilité pour amorcer le hash, mais elle ne constitue plus un mode de connexion distinct.

## Sécurité appliquée

- Aucun chemin Webmaster par défaut : sans `SUPER_ADMIN_PATH`, le portail reste fermé.
- Aucun lien vers l’espace Webmaster dans les parcours publics ou salons.
- Le chemin privé ne remplace pas l’authentification : chaque connexion utilise le compte administrateur provisionné côté serveur.
- L’initialisation publique du compte est désactivée.
- Les mots de passe sont hachés avec scrypt côté serveur ; ils ne sont jamais stockés en clair.
- La connexion, la vérification du chemin et le changement de mot de passe sont limités en fréquence.
- Le changement du mot de passe exige le mot de passe actuel, un nouveau mot de passe d’au moins 12 caractères et révoque les autres sessions administrateur.
- Le chemin est marqué noindex côté application. Ne le partagez pas et évitez de l’enregistrer dans des documents publics.

## Après déploiement

1. Renseignez les variables dans l’environnement du serveur Express sans les committer.
2. Redémarrez/re-déployez le processus Node afin qu’il prenne en compte les nouvelles variables.
3. Vérifiez que le domaine public transmet bien les requêtes `/api/*` à Express.
4. Ouvrez uniquement votre chemin privé, connectez-vous avec le compte Webmaster.
4. Dans **Paramètres globaux → Sécurité du compte Webmaster**, remplacez le mot de passe provisoire.
5. Vérifiez que vous pouvez vous reconnecter avec le nouveau mot de passe, puis retirez `SUPER_ADMIN_INITIAL_PASSWORD` de Vercel et redéployez.
