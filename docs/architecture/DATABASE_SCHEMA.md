# HAIRYCUT — Schéma Drizzle ORM / Neon PostgreSQL (Cible Production)

Ce schéma est le miroir relationnel exact de `src/types/domain.ts`, prêt pour Drizzle Kit (`drizzle.config.ts`) sur Neon PostgreSQL.

## Principes non négociables
1. **Entiers XOF** : Toutes les colonnes monétaires utilisent `integer` (aucun `float` / `real`).
2. **Clés d'idempotence** : `idempotency_key text unique` sur `tickets`, `payments`, `refunds` et `marketplace_orders`.
3. **Isolation multi-tenant** : Toutes les tables métier privées portent `establishment_id` (indexé) ou `organization_id` (indexé).
4. **Immutabilité financière** : Aucune suppression directe sur `tickets` payés, `payments`, `inventory_movements`, `commission_transactions` ou `cash_closings`.

## Groupes de tables
- **Identité (Better Auth)** : `users`, `accounts`, `sessions`, `verifications`, `user_profiles`
- **Multi-tenant** : `organizations`, `organization_members`, `establishments`, `establishment_opening_hours`, `establishment_closures`
- **Personnel & RBAC** : `staff`, `operator_sessions`, `roles`, `permissions`, `role_permissions`
- **Catalogue** : `service_categories`, `services`, `product_categories`, `products`, `product_images`
- **Clients & Fidélité** : `customers`, `customer_loyalty_transactions`
- **Opérations** : `salon_seats`, `bookings`, `tickets`, `ticket_items`, `payments`, `refunds`
- **Stocks** : `inventory_movements`
- **Finances** : `expenses`, `commission_transactions`, `cash_closings`
- **Marketplace** : `marketplace_orders`, `marketplace_vendor_sub_orders`, `marketplace_order_items`, `marketplace_reviews`
- **SaaS & Admin** : `subscription_plans`, `subscriptions`, `subscription_payment_requests`, `support_tickets`, `audit_logs`, `notification_events`, `platform_settings`

## Index prioritaires
- `idx_bookings_est_stylist_date` sur `(establishment_id, stylist_id, date)`
- `idx_tickets_est_status_paid_at` sur `(establishment_id, status, paid_at)`
- `idx_products_marketplace` sur `(published_to_marketplace, moderation_status, category)`
- `idx_establishments_slug` unique sur `(slug)`
- `idx_audit_logs_created_at` sur `(created_at DESC)`
