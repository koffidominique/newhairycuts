# HAIRYCUT — Référence API REST v1 (`/api/v1/*`)

Toutes les routes suivent le contrat standardisé du `Roadmap.md` (Partie 17).

## Enveloppes de réponse

Succès :
```json
{
  "data": {},
  "meta": {
    "requestId": "uuid"
  }
}
```

Erreur :
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Les données sont invalides.",
    "details": [],
    "requestId": "uuid"
  }
}
```

## Endpoints cibles (Next.js App Router Route Handlers)

| Domaine | Méthode & Route | Description | Auth / Permission |
|---|---|---|---|
| Auth | `ALL /api/auth/[...all]` | Better Auth (sessions, connexion, inscription) | Public |
| Organisations | `GET / POST /api/v1/organizations` | Lister / créer organisation propriétaire | Session |
| Établissements | `GET / POST /api/v1/establishments` | Lister / créer salon (limite plan vérifiée) | `establishment.update` |
| Prestations | `GET / POST / PATCH /api/v1/services` | Catalogue services & tarifs serveur XOF | `services.*` |
| Réservations | `GET / POST / PATCH /api/v1/bookings` | Agenda anti-conflit (vérifié côté serveur) | `bookings.*` |
| Caisse / Tickets | `POST /api/v1/sales` | Transaction atomique + `Idempotency-Key` | `sales.validate` |
| Remboursements | `POST /api/v1/refunds` | Remboursement tracé + retour stock | `sales.refund` |
| Clôture caisse | `POST /api/v1/cash/close` | Rapprochement théorique / réel / écart | `cash.close` |
| Stocks | `GET / POST /api/v1/inventory/movements` | Journal immuable & ajustements | `inventory.update` |
| Finances | `GET / POST /api/v1/expenses` | Dépenses & catégories | `finance.expenses.manage` |
| Commissions | `GET /api/v1/finance/commissions` | Historique figé par transaction | `finance.view` |
| Marketplace | `GET /api/v1/marketplace/products` | Catalogue public approuvé | Public |
| Commandes | `POST /api/v1/orders` | Split commande parent + sous-commandes vendeurs | Client / `Idempotency-Key` |
| Sous-commandes | `PATCH /api/v1/orders/:id/suborders/:subId` | Transition vendeur isolée | Vendeur propriétaire |
| Abonnements | `POST /api/v1/subscriptions/requests` | Demande manuelle (Wave / OM / MTN) | `subscriptions.manage` |
| Superadmin | `GET / PATCH /api/v1/admin/*` | Plans, validation paiements, modération, audit | `super_admin` uniquement |
| Cron | `POST /api/v1/jobs/subscriptions-expire` | Expiration / période de grâce | `CRON_SECRET` Bearer |
