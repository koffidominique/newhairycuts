# HAIRYCUT — Suivi de réalisation par phases

| Phase | Intitulé | Statut | Livrables principaux |
|---|---|---|---|
| Phase 0 | Audit & Spécifications | Complétée | `Roadmap.md`, `docs/architecture/SYSTEM_ARCHITECTURE.md` |
| Phase 1 | Fondations & Design System Vercel | Complétée | Tailwind v4, dual-theme Light/Dark, surélévation prononcée, Framer Motion |
| Phase 2 | Authentification, Inscription & PIN | Complétée | Modal inscription propriétaire/salon, RBAC granulaire, verrou PIN opérateur |
| Phase 3 | Multi-tenant & Isolation | Complétée | Isolation par établissement (`assertEstablishmentAccess`), sélecteur dynamique |
| Phase 4 | Onboarding progressif | Complétée | Assistant guidé 6 étapes avec progression réelle persistée |
| Phase 5 | Dashboard Salon, Sièges, Tickets & Calendrier | Complétée | Filtre période KPI, Recharts, sièges interactifs, POS atomique, reçu imprimable, agenda anti-conflit |
| Phase 6 | Gestion commerciale | Complétée | Stocks + mouvements, dépenses, commissions figées, clôture de caisse, exports CSV |
| Phase 7 | Boutique & Marketplace | Complétée | Catalogue multi-vendeurs, panier, split parent + sous-commandes vendeurs |
| Phase 8 | Superadmin / Webmaster | Complétée | Stats globales, plans dynamiques, validation paiements, modération, support, audit logs |
| Phase 9–10 | Notifications, PWA & UX | Complétée | Manifest PWA, icônes PNG 192/512/maskable/iOS, bouton d'installation in-app, bannière hors ligne |
| Phase 11 | QA, Tests automatisés & Sécurité | Complétée | 12/12 tests Vitest réussis (`tests/hairycut.business.test.ts`), quota multi-établissements (`createAdditionalEstablishment` + UI), `docs/security/SECURITY_CHECKLIST.md`, `tsc --noEmit` et `vite build` |
| Phase 12 | Production Vercel & Release | Préparée (prête au déploiement) | `vercel.json` (headers sécurité, cache PWA, rewrites SPA), scripts `npm run test` / `typecheck`, `docs/deployment/PRODUCTION_RELEASE.md` (sauvegarde/restauration, smoke test, rollback), `.github/workflows/ci.yml`, `docs/deployment/SQL_MIGRATION_DRAFT.sql` ; connexion externe requise pour `DATABASE_URL`, `BETTER_AUTH_SECRET` et webhooks Wave/MoMo |
