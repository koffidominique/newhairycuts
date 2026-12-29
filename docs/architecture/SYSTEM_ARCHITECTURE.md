# HAIRYCUT — Architecture Système & Adaptation Technique

## 1. Vue d'ensemble des 3 univers
- **Espace public & Marketplace** : Découverte des salons (Abidjan / Côte d'Ivoire), fiches établissements, catalogue prestations, réservation temps réel anti-conflits, boutique multi-vendeurs, panier et commandes fractionnées (commande parent + sous-commandes vendeurs).
- **Espace professionnel (Dashboard Salon)** : Centre de contrôle opérationnel multi-établissements — tableau de bord analytique, sièges & caisse POS tactile, tickets avec reçus imprimables, calendrier réservations, prestations, clients & fidélité, équipe & commissions, stocks & journal de mouvements, dépenses & clôture de caisse, boutique vendeur, rapports CSV, onboarding guidé, abonnement et PIN opérateur.
- **Espace Superadmin / Webmaster** : Gouvernance globale — métriques plateforme, utilisateurs, organisations & salons (suspension journalisée), plans SaaS dynamiques (`trial`, `essentiel`, `pro`, `reseau`), validation des paiements manuels, modération marketplace, commissions plateforme, tickets support et journaux d'audit.

## 2. Règles métier critiques implémentées
- **Montants entiers XOF** : Aucun calcul monétaire en virgule flottante ; toutes les additions, remises, commissions et clôtures utilisent des entiers (`Math.round` à la frontière).
- **Isolation multi-tenant stricte** : Toutes les lectures/écritures de données privées vérifient l'appartenance à l'établissement autorisé via `assertEstablishmentAccess()`.
- **Transactions atomiques & Idempotence** : Chaque validation de vente, paiement, remboursement et commande marketplace vérifie une clé d'idempotence (`idempotencyKeys`) avant d'exécuter en séquence atomique le calcul serveur, la déduction de stock, la création du mouvement de stock, le snapshot de commission, la mise à jour du ticket/siège et le journal d'audit.
- **Immutabilité financière** : Un ticket payé n'est pas supprimé ni modifié librement ; toute correction passe par un remboursement ou une annulation tracée.
- **RBAC granulaire** : Distinction claire entre rôles globaux (`super_admin`, `platform_support`, `customer`) et rôles établissement (`owner`, `manager`, `supervisor`, `cashier`, `stylist`, `inventory_manager`).

## 3. Adaptation environnementale (Preview AI Studio vs Cible Vercel/Next.js)
Le `Roadmap.md` définit l'architecture cible de production **Next.js App Router + Neon PostgreSQL + Drizzle ORM + Better Auth + Vercel**.
Dans cet environnement interactif **Vite + React 19 + TypeScript + Tailwind v4**, l'architecture modulaire par domaines est reproduite intégralement côté client (`src/services/hairycutStore.ts`, `src/config/permissions.ts`, `src/types/domain.ts`) avec persistance `localStorage` afin d'offrir une application complète, rapide et immédiatement exploitable de bout en bout.

Pour le passage en production Vercel/Neon :
1. Brancher les méthodes de `src/services/hairycutStore.ts` sur les Route Handlers `/api/v1/*` Next.js.
2. Remplacer la couche de persistance par Drizzle ORM + Neon PostgreSQL (schémas miroirs de `src/types/domain.ts`).
3. Activer Better Auth côté serveur + webhooks vérifiés pour les paiements Mobile Money (Wave, Orange Money, MTN MoMo).
