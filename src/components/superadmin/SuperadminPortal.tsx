import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  MessageCircle,
  Building2,
  Users,
  Layers,
  CreditCard,
  ShoppingBag,
  LifeBuoy,
  ScrollText,
  Settings,
  ArrowLeft,
  Sun,
  Moon,
  CheckCircle2,
  XCircle,
  Database,
  RefreshCw,
  LogOut,
  FileText,
  Inbox,
} from 'lucide-react';
import type {
  AdminNavSection,
  AppUniverse,
  HairyCutDatabase,
  OrderStatus,
} from '../../types/domain';
import { formatDateTimeFr, formatXof } from '../../utils/format';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  MotionButton,
  PageTransition,
  SafeImage,
} from '../ui/MotionPrimitives';
import {
  approveSalonPublication,
  computeMarketplacePrice,
  moderateMarketplaceProduct,
  reviewSubscriptionPayment,
  toggleOrganizationSuspension,
  updateSubscriptionPlan,
  webmasterUpdateOrderStatus,
} from '../../services/hairycutStore';
import { fetchNeonSummary, pushNeonState, type NeonSummary } from '../../services/neonSync';
import { BrandLogo } from '../shared/BrandLogo';
import { SuperadminCmsPanel } from './SuperadminCmsPanel';
import { InternalChat } from '../shared/InternalChat';
import { SalonApplicationsPanel } from './SalonApplicationsPanel';
import { fetchAdminSalonApplications } from '../../services/salonApplicationsClient';

const ADMIN_NAV: { id: AdminNavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Vue globale', icon: LayoutDashboard },
  { id: 'chat', label: 'Chat interne', icon: MessageCircle },
  { id: 'salons', label: 'Salons & Orgs', icon: Building2 },
  { id: 'applications', label: 'Demandes salon', icon: Inbox },
  { id: 'users', label: 'Utilisateurs', icon: Users },
  { id: 'plans', label: 'Plans SaaS', icon: Layers },
  { id: 'payments', label: 'Paiements', icon: CreditCard },
  { id: 'marketplace', label: 'Modération Boutique', icon: ShoppingBag },
  { id: 'cms', label: 'CMS Site Public', icon: FileText },
  { id: 'support', label: 'Support', icon: LifeBuoy },
  { id: 'audit', label: 'Audit Logs', icon: ScrollText },
  { id: 'settings', label: 'Paramètres globaux', icon: Settings },
];

export function SuperadminPortal({
  db,
  onUpdateDb,
  onNavigateUniverse,
  onNotify,
  darkMode,
  onToggleTheme,
  authToken,
  adminEmail,
  onLogout,
  onRefreshDb,
}: {
  db: HairyCutDatabase;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNavigateUniverse: (universe: AppUniverse) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  authToken?: string | null;
  adminEmail?: string;
  onLogout?: () => void;
  onRefreshDb?: () => void | Promise<void>;
}) {
  const [section, setSection] = useState<AdminNavSection>('overview');
  const [pendingApplicationsCount, setPendingApplicationsCount] = useState(0);

  useEffect(() => {
    let active = true;
    if (!authToken) {
      setPendingApplicationsCount(0);
      return;
    }
    void fetchAdminSalonApplications(authToken, { limit: 1, offset: 0 })
      .then((res) => {
        if (active) setPendingApplicationsCount(res.counts.PENDING_REVIEW ?? 0);
      })
      .catch(() => {
        if (active) setPendingApplicationsCount(0);
      });
    return () => {
      active = false;
    };
  }, [authToken]);
  const [neonSummary, setNeonSummary] = useState<NeonSummary | null>(null);
  const [neonSyncing, setNeonSyncing] = useState(false);

  async function refreshNeonSummary() {
    setNeonSyncing(true);
    try {
      const s = await fetchNeonSummary(authToken);
      setNeonSummary(s);
      if (s) {
        onNotify(`Neon synchronisée (${s.tableCount} tables).`, 'success');
      } else {
        onNotify('Base Neon non accessible ou session expirée.', 'info');
      }
    } finally {
      setNeonSyncing(false);
    }
  }

  async function handleManualNeonSync() {
    setNeonSyncing(true);
    try {
      const ok = await pushNeonState(db, authToken);
      if (ok) {
        const s = await fetchNeonSummary(authToken);
        setNeonSummary(s);
        onNotify('Données synchronisées vers Neon PostgreSQL.', 'success');
      } else {
        onNotify('Impossible de synchroniser vers Neon.', 'error');
      }
    } finally {
      setNeonSyncing(false);
    }
  }
  const [auditQuery, setAuditQuery] = useState('');
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [reviewBusy, setReviewBusy] = useState<string | null>(null);
  const [payBusy, setPayBusy] = useState<string | null>(null);
  const [settleMethod, setSettleMethod] = useState<Record<string, string>>({});
  const [settleRef, setSettleRef] = useState<Record<string, string>>({});
  const [settleAmount, setSettleAmount] = useState<Record<string, string>>({});
  const [dunningBusy, setDunningBusy] = useState(false);
  const [adminInvoices, setAdminInvoices] = useState<
    import('../../services/tenantApiClient').SubscriptionInvoiceDto[]
  >([]);
  const [smsLogs, setSmsLogs] = useState<
    import('../../services/tenantApiClient').NotificationLogDto[]
  >([]);
  const [smsPhone, setSmsPhone] = useState('');
  const [smsMessage, setSmsMessage] = useState('');
  const [smsBusy, setSmsBusy] = useState(false);
  const [retryBusy, setRetryBusy] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyBusy, setReplyBusy] = useState<string | null>(null);

  async function handleReviewSubscriptionPayment(
    requestId: string,
    decision: 'approved' | 'rejected',
    organizationName: string
  ) {
    if (authToken) {
      setReviewBusy(requestId);
      try {
        const { reviewSubscriptionPaymentViaApi } = await import('../../services/tenantApiClient');
        await reviewSubscriptionPaymentViaApi(
          authToken,
          requestId,
          decision,
          decision === 'rejected' ? 'Référence non vérifiée' : undefined
        );
        await onRefreshDb?.();
        onNotify(
          decision === 'approved'
            ? `Abonnement activé pour ${organizationName} (API serveur).`
            : `Paiement refusé pour ${organizationName} (API serveur).`,
          decision === 'approved' ? 'success' : 'info'
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Erreur de revue du paiement', 'error');
      } finally {
        setReviewBusy(null);
      }
      return;
    }
    try {
      onUpdateDb(
        reviewSubscriptionPayment(
          db,
          requestId,
          decision,
          decision === 'rejected' ? 'Référence non vérifiée' : undefined
        )
      );
      onNotify(
        decision === 'approved' ? `Abonnement activé pour ${organizationName}` : 'Paiement refusé.',
        decision === 'approved' ? 'success' : 'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur de revue du paiement', 'error');
    }
  }

  async function handlePaySettlement(settlementId: string, reference: string) {
    if (!authToken) {
      onNotify('Paiement de règlement disponible après connexion Webmaster au serveur.', 'info');
      return;
    }
    const method = (settleMethod[settlementId] ?? 'wave') as 'cash' | 'wave' | 'orange_money' | 'mtn_momo' | 'card';
    const amountRaw = settleAmount[settlementId]?.trim();
    const amountXof = amountRaw ? Number(amountRaw) : undefined;
    setPayBusy(settlementId);
    try {
      const { paySettlementViaApi } = await import('../../services/tenantApiClient');
      await paySettlementViaApi(authToken, settlementId, {
        method,
        reference,
        ...(amountXof !== undefined && Number.isFinite(amountXof) ? { amountXof } : {}),
      });
      await onRefreshDb?.();
      onNotify(`Versement enregistré pour le règlement ${reference} (rapprochement ledger).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur d’enregistrement du versement', 'error');
    } finally {
      setPayBusy(null);
    }
  }

  async function handleRunDunning() {
    if (!authToken) {
      onNotify('Balayage des relances disponible après connexion Webmaster au serveur.', 'info');
      return;
    }
    setDunningBusy(true);
    try {
      const { runSubscriptionDunning, fetchAdminSubscriptionInvoices } = await import(
        '../../services/tenantApiClient'
      );
      const res = await runSubscriptionDunning(authToken);
      const s = res.summary;
      onNotify(
        `Relances : ${s.organizationsChecked} organisation(s) vérifiée(s), ${s.remindersSent} relance(s) envoyée(s), ${s.suspended} suspension(s), ${s.invoicesCreated} facture(s) créée(s).`,
        'success'
      );
      const invoices = await fetchAdminSubscriptionInvoices(authToken, { limit: 50 });
      setAdminInvoices(invoices.invoices);
      await onRefreshDb?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur lors du balayage des relances', 'error');
    } finally {
      setDunningBusy(false);
    }
  }

  async function handleReplyToUser(notification: {
    id: string;
    title: string;
    senderUserId?: string;
    senderName?: string;
    establishmentId?: string;
  }) {
    const reply = (replyDrafts[notification.id] ?? '').trim();
    if (reply.length < 3) {
      onNotify('Rédigez une réponse (min. 3 caractères).', 'error');
      return;
    }
    if (!authToken) {
      onNotify('Réponse disponible après connexion Webmaster au serveur.', 'info');
      return;
    }
    setReplyBusy(notification.id);
    try {
      const { createNotificationViaApi } = await import('../../services/tenantApiClient');
      await createNotificationViaApi(authToken, {
        title: `Réponse du Webmaster — ${notification.title}`,
        message: reply,
        channel: 'in_app',
        target: notification.establishmentId ? 'salon' : 'customer',
        establishmentId: notification.establishmentId,
        userId: notification.senderUserId,
      });
      if (notification.senderUserId) {
        await createNotificationViaApi(authToken, {
          title: 'Réponse du Webmaster',
          message: reply,
          channel: 'sms',
          target: notification.establishmentId ? 'salon' : 'customer',
          establishmentId: notification.establishmentId,
          userId: notification.senderUserId,
        }).catch(() => undefined);
      }
      setReplyDrafts((prev) => ({ ...prev, [notification.id]: '' }));
      await onRefreshDb?.();
      onNotify('Réponse envoyée au client (in-app + SMS).', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur d’envoi de la réponse', 'error');
    } finally {
      setReplyBusy(null);
    }
  }

  async function handleSendQuickSms() {
    if (!authToken) {
      onNotify('Envoi SMS disponible après connexion Webmaster au serveur.', 'info');
      return;
    }
    if (smsPhone.trim().length < 8 || smsMessage.trim().length < 3) {
      onNotify('Numéro et message requis pour l’envoi SMS.', 'error');
      return;
    }
    setSmsBusy(true);
    try {
      const { createNotificationViaApi, fetchNotificationLogs } = await import(
        '../../services/tenantApiClient'
      );
      await createNotificationViaApi(authToken, {
        title: 'Message du Webmaster',
        message: smsMessage.trim(),
        channel: 'sms',
        phone: smsPhone.trim(),
      });
      setSmsMessage('');
      const logs = await fetchNotificationLogs(authToken, { channel: 'sms', limit: 30 });
      setSmsLogs(logs.logs);
      onNotify('SMS transmis au prestataire.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur d’envoi du SMS', 'error');
    } finally {
      setSmsBusy(false);
    }
  }

  async function handleRetryFailedSms() {
    if (!authToken) return;
    setRetryBusy(true);
    try {
      const { retryFailedSmsViaApi, fetchNotificationLogs } = await import(
        '../../services/tenantApiClient'
      );
      const res = await retryFailedSmsViaApi(authToken, 20);
      const logs = await fetchNotificationLogs(authToken, { channel: 'sms', limit: 30 });
      setSmsLogs(logs.logs);
      onNotify(`Relance SMS : ${res.retried} tentative(s), ${res.sent} commande(s) envoyée(s), ${res.failed} échec(s).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur de relance SMS', 'error');
    } finally {
      setRetryBusy(false);
    }
  }

  const incomingMessages = db.notifications
    .filter((n) => n.target === 'superadmin')
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const [adminSettlements, setAdminSettlements] = useState<
    import('../../services/tenantApiClient').SettlementDto[]
  >([]);

  useEffect(() => {
    let active = true;
    if (!authToken || section !== 'payments') {
      if (!authToken) setAdminSettlements([]);
      return;
    }
    void import('../../services/tenantApiClient')
      .then(({ fetchAdminSettlements }) => fetchAdminSettlements(authToken))
      .then((res) => {
        if (active) setAdminSettlements(res.settlements);
      })
      .catch(() => {
        if (active) setAdminSettlements([]);
      });
    return () => {
      active = false;
    };
  }, [authToken, section, db.orders.length, db.paymentRequests.length]);

  useEffect(() => {
    let active = true;
    if (!authToken || section !== 'payments') return;
    void import('../../services/tenantApiClient')
      .then(({ fetchAdminSubscriptionInvoices }) => fetchAdminSubscriptionInvoices(authToken, { limit: 50 }))
      .then((res) => {
        if (active) setAdminInvoices(res.invoices);
      })
      .catch(() => {
        if (active) setAdminInvoices([]);
      });
    return () => {
      active = false;
    };
  }, [authToken, section, db.paymentRequests.length]);

  useEffect(() => {
    let active = true;
    if (!authToken || section !== 'support') return;
    void import('../../services/tenantApiClient')
      .then(({ fetchNotificationLogs }) => fetchNotificationLogs(authToken, { channel: 'sms', limit: 30 }))
      .then((res) => {
        if (active) setSmsLogs(res.logs);
      })
      .catch(() => {
        if (active) setSmsLogs([]);
      });
    return () => {
      active = false;
    };
  }, [authToken, section, db.notifications.length]);

  const reconciliationRows = (() => {
    const byEst = new Map<string, { estName: string; ordersXof: number; commissionsXof: number }>();
    for (const o of db.orders) {
      for (const sub of o.subOrders) {
        const entry =
          byEst.get(sub.establishmentId) ??
          { estName: sub.establishmentName, ordersXof: 0, commissionsXof: 0 };
        entry.ordersXof += sub.subtotalXof;
        entry.commissionsXof += sub.platformCommissionXof;
        byEst.set(sub.establishmentId, entry);
      }
    }
    return Array.from(byEst.entries())
      .map(([establishmentId, v]) => ({ establishmentId, ...v }))
      .sort((a, b) => b.commissionsXof - a.commissionsXof);
  })();

  const activeOrgs = db.organizations.filter((o) => o.status === 'active').length;
  const pendingPayments = db.paymentRequests.filter((r) => r.status === 'pending').length;
  const pendingProducts = db.products.filter((p) => p.moderationStatus === 'pending').length;
  const platformCommissions = db.orders.reduce((s, o) => s + o.platformCommissionXof, 0);
  const subscriptionMrr = db.organizations
    .filter((o) => o.subscriptionStatus === 'active')
    .reduce((s, o) => s + (db.plans.find((p) => p.id === o.subscriptionPlanId)?.monthlyPriceXof ?? 0), 0);

  const filteredAudit = db.auditLogs.filter(
    (a) =>
      !auditQuery.trim() ||
      a.action.toLowerCase().includes(auditQuery.toLowerCase()) ||
      a.details.toLowerCase().includes(auditQuery.toLowerCase()) ||
      a.actorName.toLowerCase().includes(auditQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen flex bg-white dark:bg-black text-black dark:text-white">
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 sticky top-0 h-screen bg-white dark:bg-black border-r-[1.5px] border-black dark:border-white">
        <div className="h-16 px-4 flex items-center justify-between gap-2 border-b border-black dark:border-white">
          <BrandLogo size="sm" />
          <span className="text-[10px] font-mono font-semibold text-black">ADMIN</span>
        </div>
        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {ADMIN_NAV.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer transition-colors ${
                  active
                    ? 'bg-black text-white dark:bg-white dark:text-black'
                    : 'text-black dark:text-white hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
                {item.id === 'applications' && pendingApplicationsCount > 0 && (
                  <span className="ml-auto min-w-5 px-1 py-0.5 rounded-full bg-black text-white dark:bg-white dark:text-black text-[10px] font-bold text-center tabular-nums">
                    {pendingApplicationsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="p-3 border-t border-black dark:border-white flex gap-2">
          <MotionButton variant="secondary" size="sm" className="flex-1" onClick={() => onNavigateUniverse('public')}>
            <ArrowLeft className="w-3.5 h-3.5" />
            Site
          </MotionButton>
          <MotionButton variant="secondary" size="sm" onClick={() => onNavigateUniverse('salon')}>
            Salon
          </MotionButton>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 px-6 bg-white/95 dark:bg-black/95 backdrop-blur border-b-[1.5px] border-black dark:border-white flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] text-black">
              Superadmin / Webmaster{adminEmail ? ` · ${adminEmail}` : ''}
            </p>
            <h1 className="text-lg font-bold truncate">
              {ADMIN_NAV.find((n) => n.id === section)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {onLogout && (
              <MotionButton variant="secondary" size="sm" onClick={onLogout}>
                <LogOut className="w-3.5 h-3.5" />
                Déconnexion
              </MotionButton>
            )}
            <MotionButton variant="secondary" size="sm" onClick={onToggleTheme}>
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </MotionButton>
            <MotionButton variant="secondary" size="sm" className="lg:hidden" onClick={() => onNavigateUniverse('public')}>
              Accueil
            </MotionButton>
          </div>
        </header>

        {/* Mobile Nav strip */}
        <div className="lg:hidden flex items-center gap-2 overflow-x-auto px-4 py-2 bg-white dark:bg-black border-b border-black dark:border-white">
          {ADMIN_NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                section === item.id
                  ? 'bg-black text-white dark:bg-white dark:text-black'
                  : 'text-black dark:text-white'
              }`}
            >
              {item.label}
              {item.id === 'applications' && pendingApplicationsCount > 0 && (
                <span className="min-w-4 px-1 py-px rounded-full bg-black text-white dark:bg-white dark:text-black text-[10px] font-bold text-center tabular-nums">
                  {pendingApplicationsCount}
                </span>
              )}
            </button>
          ))}
        </div>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto">
          <PageTransition pageKey={section}>
            {section === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-black dark:text-white">Organisations actives</p>
                    <p className="mt-2 text-3xl font-extrabold font-mono tabular-nums">{activeOrgs}</p>
                    <p className="mt-1 text-xs text-black">{db.establishments.length} établissements</p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-black dark:text-white">Revenus mensuels abonnements</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">{formatXof(subscriptionMrr)}</p>
                    <p className="mt-1 text-xs text-black">{pendingPayments} paiement(s) à valider</p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-black dark:text-white">Commissions marketplace</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">{formatXof(platformCommissions)}</p>
                    <p className="mt-1 text-xs text-black">Taux global : {db.platformSettings.marketplaceCommissionRate}%</p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5" onClick={() => setSection('marketplace')}>
                    <p className="text-xs text-black dark:text-white">Produits en modération</p>
                    <p className="mt-2 text-3xl font-extrabold font-mono tabular-nums">{pendingProducts}</p>
                    <p className="mt-1 text-xs text-black">Examiner →</p>
                  </ElevatedCard>
                </div>

                <ElevatedCard interactive={false} className="p-6">
                  <h2 className="text-base font-bold mb-4">Activité globale récente (Audit)</h2>
                  <div className="space-y-2.5">
                    {db.auditLogs.slice(0, 6).map((a) => (
                      <div key={a.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 border-b border-black dark:border-white last:border-0 text-sm">
                        <div>
                          <span className="font-mono text-xs font-semibold text-black mr-2">{a.action}</span>
                          <span>{a.details}</span>
                        </div>
                        <span className="text-xs text-black whitespace-nowrap">
                          {a.actorName} · {formatDateTimeFr(a.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </ElevatedCard>
              </div>
            )}

            {section === 'applications' && (
              <SalonApplicationsPanel
                authToken={authToken}
                onNotify={onNotify}
                onDbRefresh={onRefreshDb}
                onPendingCountChange={setPendingApplicationsCount}
              />
            )}

            {section === 'salons' && (
              <div className="space-y-4">
                {db.organizations.map((org) => {
                  const orgEsts = db.establishments.filter((e) => e.organizationId === org.id);
                  const renewDate = org.subscriptionRenewsAt ? org.subscriptionRenewsAt.slice(0, 10) : '—';
                  const daysLeft = org.subscriptionRenewsAt
                    ? Math.ceil((new Date(org.subscriptionRenewsAt).getTime() - Date.now()) / 86400_000)
                    : null;
                  return (
                    <ElevatedCard key={org.id} className="p-5 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                          <p className="text-xs text-black dark:text-white">
                            Plan : <strong>{org.subscriptionPlanId}</strong> · Abonnement : {org.subscriptionStatus}
                            {daysLeft !== null && (
                              <span className={daysLeft <= 7 ? ' text-black font-semibold' : ''}>
                                {' '}· Échéance {renewDate} ({daysLeft >= 0 ? `J-${daysLeft}` : 'Expiré'})
                              </span>
                            )}
                            {' · '}Statut : <strong>{org.status}</strong>
                          </p>
                          <h3 className="mt-1 text-base font-bold">{org.name}</h3>
                        </div>
                        <MotionButton
                          variant={org.status === 'active' ? 'danger' : 'accent'}
                          size="sm"
                          onClick={() => {
                            onUpdateDb(toggleOrganizationSuspension(db, org.id, 'Décision administrative'));
                            onNotify(`Statut de ${org.name} mis à jour.`, 'info');
                          }}
                        >
                          {org.status === 'active' ? 'Suspendre' : 'Réactiver'}
                        </MotionButton>
                      </div>

                      <div className="space-y-2 pt-3 border-t border-black dark:border-white">
                        {orgEsts.map((est) => (
                          <div
                            key={est.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-black text-xs"
                          >
                            <div>
                              <span className="font-semibold text-sm text-black dark:text-white">{est.name}</span>
                              <span className="ml-2 text-black">
                                {est.commune} · {est.seatCount} chaises ·{' '}
                                <strong className={est.isPublished ? 'text-black' : 'text-black'}>
                                  {est.isPublished ? 'Validé & publié' : 'En attente de validation'}
                                </strong>
                              </span>
                            </div>
                            <MotionButton
                              variant={est.isPublished ? 'secondary' : 'accent'}
                              size="sm"
                              onClick={() => {
                                onUpdateDb(
                                  approveSalonPublication(db, est.id, !est.isPublished, adminEmail || 'Webmaster')
                                );
                                onNotify(
                                  est.isPublished
                                    ? `${est.name} retiré du site public.`
                                    : `${est.name} validé et publié.`,
                                  'success'
                                );
                              }}
                            >
                              {est.isPublished ? 'Retirer du public' : 'Valider & publier'}
                            </MotionButton>
                          </div>
                        ))}
                      </div>
                    </ElevatedCard>
                  );
                })}
              </div>
            )}

            {section === 'users' && (
              <ElevatedCard interactive={false} className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-white dark:bg-black text-left text-xs text-black dark:text-white border-b border-black dark:border-white">
                      <tr>
                        <th className="px-5 py-3 font-semibold">Utilisateur</th>
                        <th className="px-5 py-3 font-semibold">Email</th>
                        <th className="px-5 py-3 font-semibold">Rôle global</th>
                        <th className="px-5 py-3 font-semibold">Statut</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black dark:divide-white">
                      {db.users.map((u) => (
                        <tr key={u.id}>
                          <td className="px-5 py-3 font-semibold">{u.fullName}</td>
                          <td className="px-5 py-3 text-xs font-mono">{u.email}</td>
                          <td className="px-5 py-3 text-xs">{u.globalRole}</td>
                          <td className="px-5 py-3 text-xs font-semibold text-black">{u.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </ElevatedCard>
            )}

            {section === 'plans' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {db.plans.map((p) => (
                  <ElevatedCard key={p.id} interactive={false} className="p-6 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-lg font-bold">{p.name}</h3>
                      <span className="font-mono text-xs text-black">{p.id}</span>
                    </div>
                    <p className="text-xs text-black dark:text-white">{p.description}</p>
                    <div className="grid grid-cols-3 gap-3 pt-2">
                      <div>
                        <label className={LABEL_CLASS}>Prix/mois</label>
                        <input
                          type="number"
                          value={p.monthlyPriceXof}
                          onChange={(e) =>
                            onUpdateDb(updateSubscriptionPlan(db, p.id, { monthlyPriceXof: Number(e.target.value) || 0 }))
                          }
                          className={`${INPUT_CLASS} font-mono text-xs`}
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Max Salons</label>
                        <input
                          type="number"
                          value={p.maxEstablishments}
                          onChange={(e) =>
                            onUpdateDb(updateSubscriptionPlan(db, p.id, { maxEstablishments: Number(e.target.value) || 1 }))
                          }
                          className={`${INPUT_CLASS} font-mono text-xs`}
                        />
                      </div>
                      <div>
                        <label className={LABEL_CLASS}>Max Staff</label>
                        <input
                          type="number"
                          value={p.maxStaff}
                          onChange={(e) =>
                            onUpdateDb(updateSubscriptionPlan(db, p.id, { maxStaff: Number(e.target.value) || 1 }))
                          }
                          className={`${INPUT_CLASS} font-mono text-xs`}
                        />
                      </div>
                    </div>
                  </ElevatedCard>
                ))}
              </div>
            )}

            {section === 'payments' && (
              <div className="space-y-6">
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold">Factures d’abonnement & relances d’impayés</h3>
                      <p className="text-xs text-black">
                        Le balayage contrôle chaque échéance (J-3, grâce, dernière relance, suspension automatique) et notifie les salons en in-app + SMS.
                      </p>
                    </div>
                    <MotionButton variant="accent" size="sm" disabled={dunningBusy} onClick={() => void handleRunDunning()}>
                      {dunningBusy ? 'Balayage…' : 'Lancer le balayage des relances'}
                    </MotionButton>
                  </div>
                  {adminInvoices.length === 0 ? (
                    <p className="text-xs text-black">Aucune facture pour le moment.</p>
                  ) : (
                    <div className="space-y-2">
                      {adminInvoices.slice(0, 15).map((inv) => (
                        <ElevatedCard key={inv.id} interactive={false} className="p-4 flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold">
                            {db.organizations.find((o) => o.id === inv.organizationId)?.name ?? inv.organizationId} · {inv.planId}
                          </p>
                          <p className="font-mono tabular-nums text-xs">
                            {formatXof(inv.amountXof)} · {inv.status}
                            {inv.paidAt ? ` · payée le ${formatDateTimeFr(inv.paidAt)} (${inv.paymentMethod} ${inv.paymentReference})` : ''}
                            {inv.dueAt && !inv.paidAt ? ` · échéance ${formatDateTimeFr(inv.dueAt)}` : ''}
                            {inv.remindersSent > 0 ? ` · ${inv.remindersSent} relance(s)` : ''}
                          </p>
                        </ElevatedCard>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-4">
                  <h3 className="text-sm font-bold">Demandes de paiement d’abonnement</h3>
                  {db.paymentRequests.length === 0 && (
                    <p className="text-xs text-black">Aucune demande de paiement pour le moment.</p>
                  )}
                  {db.paymentRequests.map((req) => (
                    <ElevatedCard key={req.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-black dark:text-white">
                          {req.provider} · Réf : <span className="font-mono font-semibold">{req.paymentReference}</span> · {req.status}
                        </p>
                        <h3 className="mt-1 font-bold">{req.organizationName} → Plan {req.requestedPlanId}</h3>
                        <p className="font-mono font-bold tabular-nums mt-0.5">{formatXof(req.amountXof)}</p>
                      </div>
                      {req.status === 'pending' && (
                        <div className="flex gap-2">
                          <MotionButton
                            variant="accent"
                            size="sm"
                            disabled={reviewBusy === req.id}
                            onClick={() => void handleReviewSubscriptionPayment(req.id, 'approved', req.organizationName)}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {reviewBusy === req.id ? '…' : 'Valider'}
                          </MotionButton>
                          <MotionButton
                            variant="danger"
                            size="sm"
                            disabled={reviewBusy === req.id}
                            onClick={() => void handleReviewSubscriptionPayment(req.id, 'rejected', req.organizationName)}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Refuser
                          </MotionButton>
                        </div>
                      )}
                    </ElevatedCard>
                  ))}
                </div>

                <div className="space-y-4">
                  <div>
                    <h3 className="text-sm font-bold">Rapprochement des règlements vendeur</h3>
                    <p className="text-xs text-black">
                      Constatez les versements du net vendeur : chaque versement est journalisé (ledger) et solde progressivement le règlement.
                    </p>
                  </div>
                  {reconciliationRows.map((row) => {
                    const estSettlements = adminSettlements.filter(
                      (s) => s.establishmentId === row.establishmentId
                    );
                    const pendingSettlements = estSettlements.filter(
                      (s) => s.status === 'READY_FOR_SETTLEMENT' || s.status === 'PARTIALLY_SETTLED'
                    );
                    return (
                      <ElevatedCard key={row.establishmentId} interactive={false} className="p-5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-bold text-sm">{row.estName}</p>
                          <p className="font-mono tabular-nums text-xs text-black dark:text-white">
                            Commandes {formatXof(row.ordersXof)} · Commissions plateforme {formatXof(row.commissionsXof)}
                          </p>
                        </div>
                        {pendingSettlements.length === 0 ? (
                          <p className="text-xs text-black">Aucun règlement en attente pour ce salon.</p>
                        ) : (
                          pendingSettlements.map((settlement) => {
                            const remaining = Math.max(0, settlement.netPayableXof - settlement.alreadySettledXof);
                            const refValue = settleRef[settlement.id] ?? '';
                            const amountValue = settleAmount[settlement.id] ?? '';
                            return (
                              <div key={settlement.id} className="p-4 rounded-xl bg-white dark:bg-black space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-sm font-semibold">
                                    {settlement.reference} · {settlement.status}
                                  </p>
                                  <p className="font-mono tabular-nums text-xs">
                                    Net {formatXof(settlement.netPayableXof)} · Versé {formatXof(settlement.alreadySettledXof)} · Reste {formatXof(remaining)}
                                  </p>
                                </div>
                                <div className="flex flex-wrap items-end gap-2">
                                  <div>
                                    <label className={LABEL_CLASS}>Méthode</label>
                                    <select
                                      value={settleMethod[settlement.id] ?? 'wave'}
                                      onChange={(e) => setSettleMethod((prev) => ({ ...prev, [settlement.id]: e.target.value }))}
                                      className={`${INPUT_CLASS} w-36`}
                                    >
                                      <option value="wave">Wave</option>
                                      <option value="orange_money">Orange Money</option>
                                      <option value="mtn_momo">MTN MoMo</option>
                                      <option value="cash">Espèces</option>
                                      <option value="card">Carte</option>
                                    </select>
                                  </div>
                                  <div>
                                    <label className={LABEL_CLASS}>Référence</label>
                                    <input
                                      value={refValue}
                                      onChange={(e) => setSettleRef((prev) => ({ ...prev, [settlement.id]: e.target.value }))}
                                      placeholder="Réf. du versement"
                                      className={`${INPUT_CLASS} w-44 font-mono text-xs`}
                                    />
                                  </div>
                                  <div>
                                    <label className={LABEL_CLASS}>Montant (FCFA)</label>
                                    <input
                                      type="number"
                                      min={0}
                                      max={remaining}
                                      value={amountValue}
                                      onChange={(e) => setSettleAmount((prev) => ({ ...prev, [settlement.id]: e.target.value }))}
                                      placeholder={`Solde ${remaining}`}
                                      className={`${INPUT_CLASS} w-32 font-mono tabular-nums text-xs`}
                                    />
                                  </div>
                                  <MotionButton
                                    variant="accent"
                                    size="sm"
                                    disabled={payBusy === settlement.id || refValue.trim().length < 3}
                                    onClick={() => void handlePaySettlement(settlement.id as string, settlement.reference)}
                                  >
                                    {payBusy === settlement.id ? 'Enregistrement…' : 'Constater le versement'}
                                  </MotionButton>
                                </div>
                              </div>
                            );
                          })
                        )}
                      </ElevatedCard>
                    );
                  })}
                </div>
              </div>
            )}

            {section === 'marketplace' && (
              <div className="space-y-8">
                {/* 1. Product validation queue & catalog */}
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold">Validation des produits soumis ({pendingProducts} en attente)</h2>
                      <p className="text-xs text-black dark:text-white">
                        Tout produit approuvé apparaît immédiatement dans la boutique publique avec une majoration de +{db.platformSettings.marketplaceCommissionRate}%.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4">
                    {[...db.products]
                      .sort((a, b) => (a.moderationStatus === 'pending' ? -1 : b.moderationStatus === 'pending' ? 1 : 0))
                      .map((prod) => {
                        const vendor = db.establishments.find((e) => e.id === prod.establishmentId);
                        const pricing = computeMarketplacePrice(
                          prod.promoPriceXof ?? prod.priceXof,
                          db.platformSettings.marketplaceCommissionRate
                        );
                        const statusText =
                          prod.moderationStatus === 'pending'
                            ? 'En attente de validation'
                            : prod.moderationStatus === 'approved'
                            ? 'Validé & en ligne'
                            : prod.moderationStatus === 'rejected'
                            ? 'Refusé'
                            : 'Suspendu';
                        const statusColor =
                          prod.moderationStatus === 'pending'
                            ? 'text-black'
                            : prod.moderationStatus === 'approved'
                            ? 'text-black'
                            : 'text-black';
                        return (
                          <ElevatedCard key={prod.id} className="p-5 flex flex-col lg:flex-row gap-5">
                            <div className="w-full lg:w-36 h-32 rounded-xl overflow-hidden bg-white dark:bg-black shrink-0 border border-black dark:border-white">
                              <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                            </div>
                            <div className="flex-1 min-w-0 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="text-black dark:text-white">
                                  <strong>{vendor?.name ?? 'Salon'}</strong> · {vendor?.commune ?? 'Abidjan'} · {prod.category} · Stock {prod.stockQty}
                                </span>
                                <span className={`font-semibold ${statusColor}`}>{statusText}</span>
                              </div>
                              <h3 className="text-base font-bold">{prod.name}</h3>
                              <p className="text-xs text-black dark:text-white leading-relaxed">
                                {prod.description}
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 text-xs font-mono tabular-nums">
                                <div className="p-2.5 rounded-lg bg-white dark:bg-black">
                                  <span className="block text-[10px] font-sans text-black">Prix salon (à reverser)</span>
                                  <strong>{formatXof(pricing.vendorPriceXof)}</strong>
                                </div>
                                <div className="p-2.5 rounded-lg bg-black/10">
                                  <span className="block text-[10px] font-sans text-black">Marge webmaster (+{pricing.markupPercent}%)</span>
                                  <strong className="text-black">{formatXof(pricing.markupXof)}</strong>
                                </div>
                                <div className="p-2.5 rounded-lg bg-black/10">
                                  <span className="block text-[10px] font-sans text-black">Prix public boutique</span>
                                  <strong className="text-black">{formatXof(pricing.publicPriceXof)}</strong>
                                </div>
                              </div>
                              {prod.rejectionReason && (
                                <p className="text-xs text-black">Motif précédent : {prod.rejectionReason}</p>
                              )}
                            </div>
                            <div className="flex flex-col justify-between gap-2 lg:w-56 shrink-0">
                              <input
                                value={rejectReasons[prod.id] ?? ''}
                                onChange={(e) =>
                                  setRejectReasons((prev) => ({ ...prev, [prod.id]: e.target.value }))
                                }
                                placeholder="Motif si refus / suspension..."
                                className={`${INPUT_CLASS} py-2 text-xs`}
                              />
                              <div className="flex flex-wrap gap-2">
                                <MotionButton
                                  variant="accent"
                                  size="sm"
                                  className="flex-1"
                                  onClick={() => {
                                    onUpdateDb(moderateMarketplaceProduct(db, prod.id, 'approved'));
                                    onNotify(`${prod.name} publié à ${formatXof(pricing.publicPriceXof)}.`, 'success');
                                  }}
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Valider
                                </MotionButton>
                                <MotionButton
                                  variant="danger"
                                  size="sm"
                                  className="flex-1"
                                  onClick={() => {
                                    const reason = rejectReasons[prod.id]?.trim() || 'Non conforme aux critères boutique';
                                    onUpdateDb(moderateMarketplaceProduct(db, prod.id, 'rejected', reason));
                                    onNotify(`${prod.name} refusé.`, 'info');
                                  }}
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  Refuser
                                </MotionButton>
                              </div>
                            </div>
                          </ElevatedCard>
                        );
                      })}
                  </div>
                </div>

                {/* 2. Webmaster Cash-on-Delivery Order Coordination */}
                <div className="space-y-4 pt-6 border-t border-black dark:border-white">
                  <div>
                    <h2 className="text-lg font-bold">Commandes Marketplace — Coordination Webmaster ({db.orders.length})</h2>
                    <p className="text-xs text-black dark:text-white">
                      Suivez la livraison et l’encaissement en espèces auprès des clients, puis reversez la part salon.
                    </p>
                  </div>

                  {db.orders.length === 0 ? (
                    <ElevatedCard interactive={false} className="p-6 text-sm text-black">
                      Aucune commande boutique pour le moment.
                    </ElevatedCard>
                  ) : (
                    <div className="space-y-3">
                      {db.orders.map((order) => {
                        const vendorNetTotal = order.subOrders.reduce((s, so) => s + so.vendorNetXof, 0);
                        const currentStatus: OrderStatus = order.subOrders[0]?.status ?? 'pending';
                        return (
                          <ElevatedCard key={order.id} className="p-5 space-y-3">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div>
                                <p className="text-xs text-black dark:text-white">
                                  <span className="font-mono font-bold text-black dark:text-white">{order.reference}</span>
                                  {' · '}
                                  {order.customerName} ({order.customerPhone})
                                  {' · '}
                                  {order.paymentMethod === 'cash' ? 'Espèces à la livraison' : order.paymentMethod}
                                </p>
                                <p className="text-xs text-black mt-0.5">
                                  Adresse : {order.deliveryAddress} · {formatDateTimeFr(order.createdAt)}
                                </p>
                              </div>
                              <span className="text-xs font-mono font-semibold text-black">
                                Statut : {currentStatus} · Paiement : {order.paymentStatus === 'confirmed' ? 'Encaissé' : 'À encaisser'}
                              </span>
                            </div>

                            <div className="text-xs text-black dark:text-white space-y-1">
                              {order.subOrders.map((so) => (
                                <p key={so.id}>
                                  <strong>{so.establishmentName}</strong> :{' '}
                                  {so.items.map((i) => `${i.qty}× ${i.productName}`).join(', ')}
                                </p>
                              ))}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                              <div className="p-2.5 rounded-lg bg-white dark:bg-black">
                                <span className="block text-[10px] font-sans text-black">Total à encaisser client</span>
                                <strong>{formatXof(order.totalXof)}</strong>
                              </div>
                              <div className="p-2.5 rounded-lg bg-white dark:bg-black">
                                <span className="block text-[10px] font-sans text-black">Net à reverser aux salons</span>
                                <strong>{formatXof(vendorNetTotal)}</strong>
                              </div>
                              <div className="p-2.5 rounded-lg bg-black/10">
                                <span className="block text-[10px] font-sans text-black">Marge webmaster (+{db.platformSettings.marketplaceCommissionRate}%)</span>
                                <strong className="text-black">{formatXof(order.platformCommissionXof)}</strong>
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-2 pt-1">
                              {(
                                [
                                  ['confirmed', 'Confirmer'],
                                  ['preparing', 'En préparation'],
                                  ['shipped', 'En livraison'],
                                  ['delivered', 'Livré & encaissé'],
                                ] as [OrderStatus, string][]
                              ).map(([st, label]) => (
                                <MotionButton
                                  key={st}
                                  size="sm"
                                  variant={currentStatus === st ? 'accent' : 'secondary'}
                                  onClick={() => {
                                    onUpdateDb(webmasterUpdateOrderStatus(db, order.id, st, adminEmail || 'Webmaster'));
                                    onNotify(`Commande ${order.reference} → ${label}.`, 'success');
                                  }}
                                >
                                  {label}
                                </MotionButton>
                              ))}
                            </div>
                          </ElevatedCard>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {section === 'chat' && (
              <div className="space-y-4">
                <div>
                  <h3 className="font-bold">Chat interne — Webmaster ↔ salons & clients</h3>
                  <p className="text-xs text-black">
                    Supervisez toutes les conversations, répondez aux fils de support et ouvrez un fil direct avec un salon.
                  </p>
                </div>
                <InternalChat
                  variant="webmaster"
                  authToken={authToken ?? null}
                  establishments={db.establishments.map((e) => ({ id: e.id, name: e.name }))}
                  onNotify={onNotify}
                />
              </div>
            )}

            {section === 'cms' && (
              <SuperadminCmsPanel
                db={db}
                adminName={adminEmail || 'Webmaster'}
                onUpdateDb={onUpdateDb}
                onNotify={onNotify}
                authToken={authToken ?? null}
                onServerSynced={onRefreshDb}
              />
            )}

            {section === 'support' && (
              <div className="space-y-4">
                <ElevatedCard interactive={false} className="p-5 space-y-4">
                  <div>
                    <h3 className="text-sm font-bold">Messagerie client ↔ Webmaster (SMS)</h3>
                    <p className="text-xs text-black">
                      Messages reçus des clients connectés : répondez en in-app et par SMS au numéro de leur compte.
                    </p>
                  </div>
                  {incomingMessages.length === 0 ? (
                    <p className="text-xs text-black">Aucun message entrant pour le moment.</p>
                  ) : (
                    incomingMessages.slice(0, 10).map((n) => (
                      <div key={n.id} className="p-4 rounded-xl bg-white dark:bg-black space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-sm font-semibold">
                            {n.senderName ?? 'Client'} — {n.title}
                          </p>
                          <p className="text-[11px] text-black">
                            {formatDateTimeFr(n.createdAt)} · {n.status}
                          </p>
                        </div>
                        <p className="text-xs text-black dark:text-white">{n.message}</p>
                        <div className="flex flex-wrap items-end gap-2">
                          <textarea
                            rows={2}
                            value={replyDrafts[n.id] ?? ''}
                            onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [n.id]: e.target.value }))}
                            placeholder="Votre réponse (in-app + SMS)…"
                            className={`${INPUT_CLASS} flex-1 min-w-52`}
                          />
                          <MotionButton
                            variant="accent"
                            size="sm"
                            disabled={replyBusy === n.id || (replyDrafts[n.id] ?? '').trim().length < 3}
                            onClick={() => void handleReplyToUser(n)}
                          >
                            {replyBusy === n.id ? 'Envoi…' : 'Répondre'}
                          </MotionButton>
                        </div>
                      </div>
                    ))
                  )}
                  <div className="flex flex-wrap items-end gap-2 pt-2 border-t border-black dark:border-white">
                    <div>
                      <label className={LABEL_CLASS}>SMS rapide — numéro</label>
                      <input
                        value={smsPhone}
                        onChange={(e) => setSmsPhone(e.target.value)}
                        placeholder="+225 07 08 09 10 11"
                        className={`${INPUT_CLASS} w-44 font-mono text-xs`}
                      />
                    </div>
                    <div className="flex-1 min-w-52">
                      <label className={LABEL_CLASS}>Message</label>
                      <input
                        value={smsMessage}
                        onChange={(e) => setSmsMessage(e.target.value)}
                        placeholder="Message du Webmaster…"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <MotionButton variant="secondary" size="sm" disabled={smsBusy} onClick={() => void handleSendQuickSms()}>
                      {smsBusy ? 'Envoi…' : 'Envoyer le SMS'}
                    </MotionButton>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-black">Journal SMS récent</p>
                      <MotionButton variant="ghost" size="sm" disabled={retryBusy} onClick={() => void handleRetryFailedSms()}>
                        {retryBusy ? 'Relance…' : 'Réessayer les échecs'}
                      </MotionButton>
                    </div>
                    {smsLogs.length === 0 ? (
                      <p className="text-xs text-black">Aucun envoi SMS journalisé.</p>
                    ) : (
                      smsLogs.slice(0, 12).map((log) => (
                        <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono">
                            {log.recipient || '—'} · {log.status} · {log.attempts} tentative(s)
                          </span>
                          <span className="text-black">
                            {log.subject} — {log.createdAt ? formatDateTimeFr(log.createdAt) : ''}
                            {log.providerResponse ? ` · ${log.providerResponse}` : ''}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </ElevatedCard>

                {db.supportTickets.map((t) => (
                  <ElevatedCard key={t.id} className="p-5">
                    <div className="flex items-center justify-between text-xs text-black dark:text-white">
                      <span>{t.reference} · {t.organizationName} · Priorité {t.priority}</span>
                      <span className="font-semibold text-black">{t.status}</span>
                    </div>
                    <h3 className="mt-1 font-bold">{t.subject}</h3>
                    <p className="mt-2 text-xs text-black dark:text-white">
                      {t.messages[0]?.body}
                    </p>
                    {t.status !== 'resolved' && (
                      <MotionButton
                        variant="secondary"
                        size="sm"
                        className="mt-3"
                        onClick={() => {
                          onUpdateDb({
                            ...db,
                            supportTickets: db.supportTickets.map((item) =>
                              item.id === t.id ? { ...item, status: 'resolved' } : item
                            ),
                          });
                          onNotify(`Ticket ${t.reference} résolu.`, 'success');
                        }}
                      >
                        Marquer résolu
                      </MotionButton>
                    )}
                  </ElevatedCard>
                ))}
              </div>
            )}

            {section === 'audit' && (
              <div className="space-y-4">
                <input
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value)}
                  placeholder="Filtrer les journaux d'audit (action, acteur, détail)..."
                  className={`${INPUT_CLASS} max-w-md`}
                />
                <ElevatedCard interactive={false} className="overflow-hidden">
                  <div className="divide-y divide-black dark:divide-white">
                    {filteredAudit.map((a) => (
                      <div key={a.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                        <div>
                          <span className="font-mono text-xs font-bold text-black mr-2">{a.action}</span>
                          <span>{a.details}</span>
                        </div>
                        <span className="text-xs text-black whitespace-nowrap">
                          {a.actorName} · {formatDateTimeFr(a.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </ElevatedCard>
              </div>
            )}

            {section === 'settings' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <ElevatedCard interactive={false} className="p-6 space-y-4">
                  <h2 className="text-lg font-bold">Paramètres globaux de la plateforme</h2>
                  <div>
                    <label className={LABEL_CLASS}>Nom de la plateforme</label>
                    <input
                      value={db.platformSettings.platformName}
                      onChange={(e) =>
                        onUpdateDb({
                          ...db,
                          platformSettings: { ...db.platformSettings, platformName: e.target.value },
                        })
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className={LABEL_CLASS}>Majoration / Marge webmaster boutique (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={db.platformSettings.marketplaceCommissionRate}
                        onChange={(e) =>
                          onUpdateDb({
                            ...db,
                            platformSettings: {
                              ...db.platformSettings,
                              marketplaceCommissionRate: Math.max(0, Number(e.target.value) || 0),
                            },
                          })
                        }
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Frais de livraison (FCFA)</label>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        value={db.platformSettings.deliveryFeeXof}
                        onChange={(e) =>
                          onUpdateDb({
                            ...db,
                            platformSettings: {
                              ...db.platformSettings,
                              deliveryFeeXof: Math.max(0, Number(e.target.value) || 0),
                            },
                          })
                        }
                        className={`${INPUT_CLASS} font-mono`}
                      />
                    </div>
                  </div>
                  <p className="text-xs text-black">
                    Devise principale : {db.platformSettings.defaultCurrency} · Fuseau : {db.platformSettings.timezone}
                  </p>
                </ElevatedCard>

                <ElevatedCard interactive={false} className="p-6 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Database className="w-5 h-5 text-black" />
                      <div>
                        <h2 className="text-lg font-bold">Base Neon PostgreSQL</h2>
                        <p className="text-xs text-black">
                          {neonSummary
                            ? `Schéma ${neonSummary.schema} · ${neonSummary.tableCount} tables actives`
                            : 'Vérifiez les lignes synchronisées dans vos tables relationnelles.'}
                        </p>
                      </div>
                    </div>
                    <MotionButton
                      type="button"
                      variant="secondary"
                      onClick={() => void refreshNeonSummary()}
                      disabled={neonSyncing}
                      className="text-xs px-3 py-2"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${neonSyncing ? 'animate-spin' : ''}`} />
                      Actualiser
                    </MotionButton>
                  </div>

                  {neonSummary && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {[
                        ['organizations', 'Organisations'],
                        ['establishments', 'Salons'],
                        ['staff', 'Équipe'],
                        ['services', 'Prestations'],
                        ['products', 'Produits'],
                        ['customers', 'Clients'],
                        ['bookings', 'Réservations'],
                        ['tickets', 'Tickets'],
                        ['expenses', 'Dépenses'],
                        ['commission_transactions', 'Commissions'],
                        ['cash_closings', 'Clôtures'],
                        ['inventory_movements', 'Mouv. stock'],
                        ['marketplace_orders', 'Commandes'],
                        ['marketplace_vendor_sub_orders', 'Sous-cmd'],
                        ['subscription_payment_requests', 'Paiements'],
                        ['support_tickets', 'Support'],
                        ['audit_logs', 'Audit logs'],
                      ].map(([key, label]) => (
                        <div
                          key={key}
                          className="px-3 py-2 rounded-lg bg-white dark:bg-black border border-black dark:border-white"
                        >
                          <p className="text-[11px] text-black truncate">{label}</p>
                          <p className="text-sm font-mono font-bold tabular-nums">
                            {neonSummary.counts[key] ?? 0}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {neonSummary?.updatedAt && (
                    <p className="text-xs text-black">
                      Dernière synchronisation : {formatDateTimeFr(neonSummary.updatedAt)}
                    </p>
                  )}

                  <MotionButton
                    type="button"
                    variant="accent"
                    onClick={() => void handleManualNeonSync()}
                    disabled={neonSyncing}
                    className="w-full"
                  >
                    Synchroniser maintenant vers Neon
                  </MotionButton>
                </ElevatedCard>
              </div>
            )}
          </PageTransition>
        </main>
      </div>
    </div>
  );
}
