# HAIRYCUT — Guide de Déploiement Vercel & Neon (Projet Unique)

## Architecture cible
Un seul projet Vercel hébergeant :
- Le site public & la marketplace (`/`, `/salons`, `/boutique`)
- L'espace client (`/compte`)
- Le dashboard salon (`/dashboard`)
- L'espace Superadmin (`/superadmin`)
- Les API REST (`/api/v1/*`) et Better Auth (`/api/auth/*`)

**Aucun serveur Express indépendant (`app.listen()`).**

## Checklist de déploiement production
1. Provisionner deux branches Neon distinctes : `preview` et `production`.
2. Renseigner les variables listées dans `.env.example` dans Vercel (sans préfixer les secrets par `NEXT_PUBLIC_`).
3. Exécuter les migrations Drizzle contrôlées avant promotion production (jamais en auto-run destructif sur Preview).
4. Configurer `SUPER_ADMIN_EMAILS` pour le bootstrap administrateur contrôlé.
5. Activer les webhooks vérifiés (signature HMAC) pour Wave / Orange Money / MTN MoMo.
6. Configurer Vercel Cron avec `CRON_SECRET` pour le suivi d'expiration des abonnements et rappels RDV.
7. Tester l'isolation multi-tenant avec deux organisations distinctes avant ouverture commerciale.
