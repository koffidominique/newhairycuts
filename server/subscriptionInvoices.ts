/**
 * Factures d'abonnement et relances d'impayés (RoaDV2 §14).
 *
 * Les factures vivent dans `subscription_invoices` (migration 002 +
 * colonnes 006) : une facture PENDING est ouverte dès la demande de
 * paiement du salon (ou par le balayage pour la période à venir), puis
 * soldée (PAID) à la validation Webmaster, ou marquée OVERDUE lors de la
 * suspension automatique.
 *
 * Le balayage (`runSubscriptionDunningOnServer`) suit l'échéance de chaque
 * organisation (essai ou abonnement) :
 *   J-3        → rappel d'échéance imminente
 *   J+0        → entrée en période de grâce (past_due)
 *   grâce - 2j → dernière relance avant suspension
 *   fin grâce  → suspension automatique + facture OVERDUE
 * Chaque étape est journalisée une seule fois par échéance dans
 * `subscription_events` (note `RELANCE:<étape>:<échéance ISO>`), et notifiée
 * au salon en in-app + par SMS au propriétaire.
 */
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA } from './neonDb.ts';
import {
  appendLegacyAudit,
  computeEffectiveSubscription,
  ensurePendingSubscriptionInvoice,
  fail,
  insertRelationalAudit,
  legacyArray,
  loadPayload,
  loadPayloadForUpdate,
  markOpenInvoicesOverdue,
  membershipForOrganization,
  newId,
  recordInvoiceReminder,
  roleHasPermission,
  savePayload,
  SUBSCRIPTION_INVOICE_COLUMNS,
  subscriptionInvoiceRowToDto,
  type SubscriptionInvoiceDto,
  type SubscriptionInvoiceRow,
  type TenantActor,
  type TenantResourceResult,
} from './tenantResources.ts';
import { createNotificationOnServer } from './cmsBlog.ts';
import { applyDuePendingPlan } from './entitlements.ts';
import type { HairyCutDatabase, Organization } from '../src/types/domain.ts';

function withAdminTx<T>(db: Database, fn: (client: DbClient) => Promise<T>): Promise<T> {
  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    return fn(client);
  });
}

function formatDateFr(iso: string): string {
  return new Date(iso).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Africa/Abidjan',
  });
}

export async function listOrganizationInvoices(
  db: Database,
  organizationId: string,
  actor: TenantActor
): Promise<TenantResourceResult<{ organizationId: string; invoices: SubscriptionInvoiceDto[] }>> {
  const membership = await membershipForOrganization(db, actor.id, organizationId);
  if (!membership) return fail('NOT_FOUND', 'Organisation introuvable.');
  if (!roleHasPermission(membership.roleCode, 'subscriptions.view')) {
    return fail('FORBIDDEN', 'Accès refusé : ce rôle ne peut pas consulter les factures.');
  }
  const res = await db.query<SubscriptionInvoiceRow>(
    `SELECT ${SUBSCRIPTION_INVOICE_COLUMNS} FROM ${NEON_SCHEMA}.subscription_invoices
     WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [organizationId]
  );
  return { ok: true, organizationId, invoices: res.rows.map(subscriptionInvoiceRowToDto) };
}

export async function listSubscriptionInvoicesForAdmin(
  db: Database,
  filters: { organizationId?: string; status?: string; limit?: number } = {}
): Promise<TenantResourceResult<{ invoices: SubscriptionInvoiceDto[] }>> {
  const limit = Math.max(1, Math.min(200, Math.round(filters.limit ?? 50) || 50));
  return withAdminTx(db, async (client) => {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.organizationId) {
      params.push(filters.organizationId);
      conditions.push(`organization_id = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`status = $${params.length}`);
    }
    params.push(limit);
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await client.query<SubscriptionInvoiceRow>(
      `SELECT ${SUBSCRIPTION_INVOICE_COLUMNS} FROM ${NEON_SCHEMA}.subscription_invoices
       ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
      params
    );
    return { ok: true as const, invoices: res.rows.map(subscriptionInvoiceRowToDto) };
  });
}

type DunningStep = 'J3' | 'J0' | 'LAST_CALL';

interface DunningTexts {
  title: string;
  message: string;
}

function reminderTexts(step: DunningStep, org: Organization, graceEndsAtIso: string): DunningTexts {
  const renews = formatDateFr(org.subscriptionRenewsAt);
  const isTrial = org.subscriptionStatus === 'trial';
  switch (step) {
    case 'J3':
      return isTrial
        ? {
            title: 'Votre essai se termine bientôt',
            message: `L’essai de ${org.name} se termine le ${renews}. Choisissez un plan dès maintenant pour continuer sans interruption.`,
          }
        : {
            title: 'Votre abonnement se renouvelle dans 3 jours',
            message: `L’abonnement de ${org.name} arrive à échéance le ${renews}. Pensez à renouveler pour éviter toute interruption.`,
          };
    case 'J0':
      return {
        title: 'Paiement en retard — période de grâce',
        message: `Le renouvellement de ${org.name} (échéance du ${renews}) n’a pas été réglé. Vous disposez d’une période de grâce jusqu’au ${formatDateFr(graceEndsAtIso)} avant la suspension de l’accès.`,
      };
    case 'LAST_CALL':
      return {
        title: 'Dernière relance avant suspension',
        message: `La période de grâce de ${org.name} se termine le ${formatDateFr(graceEndsAtIso)}. Sans paiement validé d’ici là, l’accès sera automatiquement suspendu.`,
      };
  }
}

async function reminderAlreadySent(client: DbClient, organizationId: string, step: DunningStep, renewsAtIso: string): Promise<boolean> {
  const res = await client.query<{ id: string }>(
    `SELECT id FROM ${NEON_SCHEMA}.subscription_events
     WHERE organization_id = $1 AND note = $2 LIMIT 1`,
    [organizationId, `RELANCE:${step}:${renewsAtIso}`]
  );
  return res.rows.length > 0;
}

async function notifyOrganization(
  db: Database,
  actorName: string,
  org: Organization,
  texts: DunningTexts
): Promise<void> {
  // In-app (boîte salon + compte propriétaire) puis SMS au propriétaire.
  await createNotificationOnServer(db, actorName, {
    title: texts.title,
    message: texts.message,
    channel: 'in_app',
    target: 'salon',
    userId: org.ownerUserId,
  }).catch(() => undefined);
  await createNotificationOnServer(db, actorName, {
    title: texts.title,
    message: texts.message,
    channel: 'sms',
    target: 'salon',
    userId: org.ownerUserId,
  }).catch(() => undefined);
}

export interface DunningSummary {
  organizationsChecked: number;
  invoicesCreated: number;
  remindersSent: number;
  suspended: number;
}

export async function runSubscriptionDunningOnServer(
  db: Database,
  actorName: string
): Promise<TenantResourceResult<{ summary: DunningSummary }>> {
  const initialPayload = await loadPayload(db);
  if (!initialPayload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');

  const now = new Date();

  // Downgrades programmés échus : application avant le balayage (le plan
  // inférieur et sa nouvelle échéance sont évalués ci-dessous). Aucune
  // donnée n'est supprimée : seuls plan/échéance changent.
  for (const org of initialPayload.organizations) {
    if (!org.subscriptionPendingPlanId || !org.subscriptionPendingEffectiveAt) continue;
    if (new Date(org.subscriptionPendingEffectiveAt).getTime() > now.getTime()) continue;
    await withAdminTx(db, async (client) => {
      const fresh = await loadPayloadForUpdate(client);
      if (!fresh) return;
      const orgs = legacyArray<Organization>(fresh, 'organizations');
      const target = orgs.find((o) => o.id === org.id);
      if (!target) return;
      const applied = applyDuePendingPlan(target, now);
      if (!applied) return;
      fresh.organizations = orgs;
      await client.query(
        `UPDATE ${NEON_SCHEMA}.organizations
         SET subscription_plan_id = $2, subscription_status = 'active', subscription_renews_at = $3,
             status = 'active', subscription_pending_plan_id = NULL, subscription_pending_effective_at = NULL
         WHERE id = $1`,
        [target.id, target.subscriptionPlanId, target.subscriptionRenewsAt]
      );
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.subscription_events
           (id, organization_id, from_status, to_status, plan_id, actor_user_id, note, effective_at, created_at)
         VALUES ($1,$2,$3,'active',$4,NULL,$5,$6,NOW())
         ON CONFLICT (id) DO NOTHING`,
        [
          newId('subevt'),
          target.id,
          applied.fromPlanId,
          applied.toPlanId,
          `Downgrade appliqué : plan ${applied.fromPlanId} → ${applied.toPlanId} depuis le ${applied.effectiveAt} (balayage Webmaster).`,
          applied.effectiveAt,
        ]
      );
      await savePayload(client, fresh);
    });
  }

  const payload = await loadPayload(db);
  if (!payload) return fail('STATE_NOT_BASELINED', 'État du serveur non initialisé.');
  const summary: DunningSummary = { organizationsChecked: 0, invoicesCreated: 0, remindersSent: 0, suspended: 0 };

  for (const org of payload.organizations) {
    if (org.subscriptionStatus === 'cancelled') continue;
    summary.organizationsChecked += 1;

    const renewsAt = new Date(org.subscriptionRenewsAt);
    const graceEndsAt = new Date(renewsAt.getTime() + (org.gracePeriodDays || 0) * 86400_000);
    const graceEndsAtIso = graceEndsAt.toISOString();
    const plan = payload.plans.find((p) => p.id === org.subscriptionPlanId);
    const planPrice = plan?.monthlyPriceXof ?? 0;
    const isBillable = planPrice > 0 && org.subscriptionPlanId !== 'trial';

    // --- Suspension automatique en fin de grâce ---------------------------
    if (now.getTime() >= graceEndsAt.getTime() && org.status !== 'suspended') {
      const suspendedNow = await withAdminTx(db, async (client) => {
        const fresh = await loadPayloadForUpdate(client);
        if (!fresh) return false;
        const orgs = legacyArray<Organization>(fresh, 'organizations');
        const target = orgs.find((o) => o.id === org.id);
        if (!target || target.status === 'suspended') return false;
        const fromStatus = target.subscriptionStatus;
        target.status = 'suspended';
        target.subscriptionStatus = 'suspended';
        target.suspensionReason = 'Impaiyés — suspension automatique après relances';
        fresh.organizations = orgs;

        await client.query(
          `UPDATE ${NEON_SCHEMA}.organizations
           SET status = 'suspended', subscription_status = 'suspended', suspension_reason = $2 WHERE id = $1`,
          [org.id, target.suspensionReason]
        );
        if (isBillable) {
          // La facture de la période impayée existe avant d'être marquée OVERDUE.
          const open = await client.query<{ id: string }>(
            `SELECT id FROM ${NEON_SCHEMA}.subscription_invoices
             WHERE organization_id = $1 AND status IN ('PENDING','OVERDUE') ORDER BY created_at DESC LIMIT 1`,
            [org.id]
          );
          if (open.rows.length === 0) {
            await ensurePendingSubscriptionInvoice(client, org.id, {
              planId: org.subscriptionPlanId,
              amountXof: planPrice,
              periodStart: org.subscriptionRenewsAt,
              periodEnd: new Date(renewsAt.getTime() + 30 * 86400_000).toISOString(),
              dueAt: org.subscriptionRenewsAt,
            });
            summary.invoicesCreated += 1;
          }
        }
        await markOpenInvoicesOverdue(client, org.id);
        await client.query(
          `INSERT INTO ${NEON_SCHEMA}.subscription_events
             (id, organization_id, from_status, to_status, plan_id, actor_user_id, note, effective_at, created_at)
           VALUES ($1,$2,$3,'suspended',$4,NULL,$5,NOW(),NOW())
           ON CONFLICT (id) DO NOTHING`,
          [
            newId('subevt'),
            org.id,
            fromStatus,
            org.subscriptionPlanId,
            `SUSPENSION_AUTO:${org.subscriptionRenewsAt} — période de grâce terminée le ${graceEndsAtIso}, aucun paiement validé.`,
          ]
        );
        appendLegacyAudit(fresh, {
          id: newId('aud'),
          actorName,
          actorRole: 'super_admin',
          action: 'ORGANIZATION_SUSPENDED',
          entityType: 'organization',
          entityId: org.id,
          details: `Suspension automatique de ${org.name} : fin de la période de grâce le ${graceEndsAtIso} sans paiement validé.`,
          createdAt: now.toISOString(),
        });
        await savePayload(client, fresh);
        await insertRelationalAudit(client, {
          actorName,
          actorRole: 'super_admin',
          action: 'ORGANIZATION_SUSPENDED',
          entityType: 'organization',
          entityId: org.id,
          details: `Suspension automatique pour impayés (${org.name}).`,
          establishmentId: '',
        });
        return true;
      }).catch(() => false);

      if (suspendedNow) {
        summary.suspended += 1;
        await notifyOrganization(db, actorName, org, {
          title: 'Accès suspendu — paiement requis',
          message: `L’accès de ${org.name} a été suspendu au ${formatDateFr(graceEndsAtIso)} faute de paiement après relances. Un paiement validé par le Webmaster réactive immédiatement l’abonnement.`,
        });
      }
      continue;
    }

    if (org.status === 'suspended') continue;

    // --- Étape de relance la plus sévère applicable -----------------------
    const msUntilDue = renewsAt.getTime() - now.getTime();
    const msUntilGraceEnd = graceEndsAt.getTime() - now.getTime();
    let step: DunningStep | null = null;
    if (now.getTime() >= graceEndsAt.getTime() - 2 * 86400_000 && now.getTime() < graceEndsAt.getTime()) {
      step = 'LAST_CALL';
    } else if (now.getTime() >= renewsAt.getTime() && now.getTime() < graceEndsAt.getTime()) {
      step = 'J0';
    } else if (msUntilDue > 0 && msUntilDue <= 3 * 86400_000) {
      step = 'J3';
    }
    if (!step) continue;

    const alreadySent = await withAdminTx(db, (client) =>
      reminderAlreadySent(client, org.id, step, org.subscriptionRenewsAt)
    ).catch(() => true);
    if (alreadySent) continue;

    // Facture de la période à venir (plans payants uniquement).
    let invoice: SubscriptionInvoiceRow | null = null;
    if (isBillable) {
      invoice = await withAdminTx(db, async (client) => {
        const open = await client.query<SubscriptionInvoiceRow>(
          `SELECT ${SUBSCRIPTION_INVOICE_COLUMNS} FROM ${NEON_SCHEMA}.subscription_invoices
           WHERE organization_id = $1 AND status IN ('PENDING','OVERDUE') ORDER BY created_at DESC LIMIT 1`,
          [org.id]
        );
        const existed = open.rows.length > 0;
        const row = await ensurePendingSubscriptionInvoice(client, org.id, {
          planId: org.subscriptionPlanId,
          amountXof: planPrice,
          periodStart: org.subscriptionRenewsAt,
          periodEnd: new Date(renewsAt.getTime() + 30 * 86400_000).toISOString(),
          dueAt: org.subscriptionRenewsAt,
        });
        if (!existed) summary.invoicesCreated += 1;
        return row;
      }).catch(() => null);
    }

    const texts = reminderTexts(step, org, graceEndsAtIso);
    await notifyOrganization(db, actorName, org, texts);

    // Marquage de l'étape (anti-doublon) + compteur sur la facture.
    await withAdminTx(db, async (client) => {
      const effective = computeEffectiveSubscription(org, now).effectiveStatus;
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.subscription_events
           (id, organization_id, from_status, to_status, plan_id, actor_user_id, note, effective_at, created_at)
         VALUES ($1,$2,$3,$3,$4,NULL,$5,NOW(),NOW())
         ON CONFLICT (id) DO NOTHING`,
        [newId('subevt'), org.id, effective, org.subscriptionPlanId, `RELANCE:${step}:${org.subscriptionRenewsAt}`]
      );
      if (invoice) await recordInvoiceReminder(client, invoice.id);
    }).catch(() => undefined);
    summary.remindersSent += 1;
  }

  return { ok: true, summary };
}
