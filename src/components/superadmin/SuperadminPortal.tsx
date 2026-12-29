import React, { useState } from 'react';
import {
  LayoutDashboard,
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

const ADMIN_NAV: { id: AdminNavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Vue globale', icon: LayoutDashboard },
  { id: 'salons', label: 'Salons & Orgs', icon: Building2 },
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
}) {
  const [section, setSection] = useState<AdminNavSection>('overview');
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
      const ok = await pushNeonState(db);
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
    <div className="min-h-screen flex bg-[#FAFAFA] dark:bg-black text-[#0A0A0A] dark:text-white">
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 sticky top-0 h-screen bg-white dark:bg-[#0A0A0A] border-r-[1.5px] border-[#E4E4E7] dark:border-[#27272A]">
        <div className="h-16 px-4 flex items-center justify-between gap-2 border-b border-[#E4E4E7] dark:border-[#27272A]">
          <BrandLogo size="sm" />
          <span className="text-[10px] font-mono font-semibold text-[#0070F3]">ADMIN</span>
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
                    ? 'bg-[#0A0A0A] text-white dark:bg-white dark:text-[#0A0A0A]'
                    : 'text-[#52525B] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="p-3 border-t border-[#E4E4E7] dark:border-[#27272A] flex gap-2">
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
        <header className="sticky top-0 z-30 h-16 px-6 bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur border-b-[1.5px] border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] text-[#71717A]">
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
        <div className="lg:hidden flex items-center gap-2 overflow-x-auto px-4 py-2 bg-white dark:bg-[#0A0A0A] border-b border-[#E4E4E7] dark:border-[#27272A]">
          {ADMIN_NAV.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                section === item.id
                  ? 'bg-[#0A0A0A] text-white dark:bg-white dark:text-[#0A0A0A]'
                  : 'text-[#52525B] dark:text-[#A1A1AA]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto">
          <PageTransition pageKey={section}>
            {section === 'overview' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Organisations actives</p>
                    <p className="mt-2 text-3xl font-extrabold font-mono tabular-nums">{activeOrgs}</p>
                    <p className="mt-1 text-xs text-[#71717A]">{db.establishments.length} établissements</p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Revenus mensuels abonnements</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">{formatXof(subscriptionMrr)}</p>
                    <p className="mt-1 text-xs text-[#71717A]">{pendingPayments} paiement(s) à valider</p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Commissions marketplace</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">{formatXof(platformCommissions)}</p>
                    <p className="mt-1 text-xs text-[#71717A]">Taux global : {db.platformSettings.marketplaceCommissionRate}%</p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5" onClick={() => setSection('marketplace')}>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Produits en modération</p>
                    <p className="mt-2 text-3xl font-extrabold font-mono tabular-nums">{pendingProducts}</p>
                    <p className="mt-1 text-xs text-[#0070F3]">Examiner →</p>
                  </ElevatedCard>
                </div>

                <ElevatedCard interactive={false} className="p-6">
                  <h2 className="text-base font-bold mb-4">Activité globale récente (Audit)</h2>
                  <div className="space-y-2.5">
                    {db.auditLogs.slice(0, 6).map((a) => (
                      <div key={a.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-2.5 border-b border-[#E4E4E7] dark:border-[#27272A] last:border-0 text-sm">
                        <div>
                          <span className="font-mono text-xs font-semibold text-[#0070F3] mr-2">{a.action}</span>
                          <span>{a.details}</span>
                        </div>
                        <span className="text-xs text-[#71717A] whitespace-nowrap">
                          {a.actorName} · {formatDateTimeFr(a.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </ElevatedCard>
              </div>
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
                          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                            Plan : <strong>{org.subscriptionPlanId}</strong> · Abonnement : {org.subscriptionStatus}
                            {daysLeft !== null && (
                              <span className={daysLeft <= 7 ? ' text-[#D97706] font-semibold' : ''}>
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

                      <div className="space-y-2 pt-3 border-t border-[#E4E4E7] dark:border-[#27272A]">
                        {orgEsts.map((est) => (
                          <div
                            key={est.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-[#F4F4F5] dark:bg-[#141414] text-xs"
                          >
                            <div>
                              <span className="font-semibold text-sm text-[#0A0A0A] dark:text-white">{est.name}</span>
                              <span className="ml-2 text-[#71717A]">
                                {est.commune} · {est.seatCount} chaises ·{' '}
                                <strong className={est.isPublished ? 'text-[#16A34A]' : 'text-[#D97706]'}>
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
                    <thead className="bg-[#F4F4F5] dark:bg-[#141414] text-left text-xs text-[#52525B] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A]">
                      <tr>
                        <th className="px-5 py-3 font-semibold">Utilisateur</th>
                        <th className="px-5 py-3 font-semibold">Email</th>
                        <th className="px-5 py-3 font-semibold">Rôle global</th>
                        <th className="px-5 py-3 font-semibold">Statut</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                      {db.users.map((u) => (
                        <tr key={u.id}>
                          <td className="px-5 py-3 font-semibold">{u.fullName}</td>
                          <td className="px-5 py-3 text-xs font-mono">{u.email}</td>
                          <td className="px-5 py-3 text-xs">{u.globalRole}</td>
                          <td className="px-5 py-3 text-xs font-semibold text-[#16A34A]">{u.status}</td>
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
                      <span className="font-mono text-xs text-[#71717A]">{p.id}</span>
                    </div>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">{p.description}</p>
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
              <div className="space-y-4">
                {db.paymentRequests.map((req) => (
                  <ElevatedCard key={req.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
                          onClick={() => {
                            onUpdateDb(reviewSubscriptionPayment(db, req.id, 'approved'));
                            onNotify(`Abonnement activé pour ${req.organizationName}`, 'success');
                          }}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Valider
                        </MotionButton>
                        <MotionButton
                          variant="danger"
                          size="sm"
                          onClick={() => {
                            onUpdateDb(reviewSubscriptionPayment(db, req.id, 'rejected', 'Référence non vérifiée'));
                            onNotify('Paiement refusé.', 'info');
                          }}
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Refuser
                        </MotionButton>
                      </div>
                    )}
                  </ElevatedCard>
                ))}
              </div>
            )}

            {section === 'marketplace' && (
              <div className="space-y-8">
                {/* 1. Product validation queue & catalog */}
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-bold">Validation des produits soumis ({pendingProducts} en attente)</h2>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
                            ? 'text-[#D97706]'
                            : prod.moderationStatus === 'approved'
                            ? 'text-[#16A34A]'
                            : 'text-[#E11D48]';
                        return (
                          <ElevatedCard key={prod.id} className="p-5 flex flex-col lg:flex-row gap-5">
                            <div className="w-full lg:w-36 h-32 rounded-xl overflow-hidden bg-[#F4F4F5] dark:bg-[#141414] shrink-0 border border-[#E4E4E7] dark:border-[#27272A]">
                              <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                            </div>
                            <div className="flex-1 min-w-0 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="text-[#52525B] dark:text-[#A1A1AA]">
                                  <strong>{vendor?.name ?? 'Salon'}</strong> · {vendor?.commune ?? 'Abidjan'} · {prod.category} · Stock {prod.stockQty}
                                </span>
                                <span className={`font-semibold ${statusColor}`}>{statusText}</span>
                              </div>
                              <h3 className="text-base font-bold">{prod.name}</h3>
                              <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                                {prod.description}
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 text-xs font-mono tabular-nums">
                                <div className="p-2.5 rounded-lg bg-[#F4F4F5] dark:bg-[#141414]">
                                  <span className="block text-[10px] font-sans text-[#71717A]">Prix salon (à reverser)</span>
                                  <strong>{formatXof(pricing.vendorPriceXof)}</strong>
                                </div>
                                <div className="p-2.5 rounded-lg bg-[#0070F3]/10">
                                  <span className="block text-[10px] font-sans text-[#0070F3]">Marge webmaster (+{pricing.markupPercent}%)</span>
                                  <strong className="text-[#0070F3]">{formatXof(pricing.markupXof)}</strong>
                                </div>
                                <div className="p-2.5 rounded-lg bg-[#16A34A]/10">
                                  <span className="block text-[10px] font-sans text-[#16A34A]">Prix public boutique</span>
                                  <strong className="text-[#16A34A]">{formatXof(pricing.publicPriceXof)}</strong>
                                </div>
                              </div>
                              {prod.rejectionReason && (
                                <p className="text-xs text-[#E11D48]">Motif précédent : {prod.rejectionReason}</p>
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
                <div className="space-y-4 pt-6 border-t border-[#E4E4E7] dark:border-[#27272A]">
                  <div>
                    <h2 className="text-lg font-bold">Commandes Marketplace — Coordination Webmaster ({db.orders.length})</h2>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                      Suivez la livraison et l’encaissement en espèces auprès des clients, puis reversez la part salon.
                    </p>
                  </div>

                  {db.orders.length === 0 ? (
                    <ElevatedCard interactive={false} className="p-6 text-sm text-[#71717A]">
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
                                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                                  <span className="font-mono font-bold text-[#0A0A0A] dark:text-white">{order.reference}</span>
                                  {' · '}
                                  {order.customerName} ({order.customerPhone})
                                  {' · '}
                                  {order.paymentMethod === 'cash' ? 'Espèces à la livraison' : order.paymentMethod}
                                </p>
                                <p className="text-xs text-[#71717A] mt-0.5">
                                  Adresse : {order.deliveryAddress} · {formatDateTimeFr(order.createdAt)}
                                </p>
                              </div>
                              <span className="text-xs font-mono font-semibold text-[#0070F3]">
                                Statut : {currentStatus} · Paiement : {order.paymentStatus === 'confirmed' ? 'Encaissé' : 'À encaisser'}
                              </span>
                            </div>

                            <div className="text-xs text-[#52525B] dark:text-[#A1A1AA] space-y-1">
                              {order.subOrders.map((so) => (
                                <p key={so.id}>
                                  <strong>{so.establishmentName}</strong> :{' '}
                                  {so.items.map((i) => `${i.qty}× ${i.productName}`).join(', ')}
                                </p>
                              ))}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                              <div className="p-2.5 rounded-lg bg-[#F4F4F5] dark:bg-[#141414]">
                                <span className="block text-[10px] font-sans text-[#71717A]">Total à encaisser client</span>
                                <strong>{formatXof(order.totalXof)}</strong>
                              </div>
                              <div className="p-2.5 rounded-lg bg-[#F4F4F5] dark:bg-[#141414]">
                                <span className="block text-[10px] font-sans text-[#71717A]">Net à reverser aux salons</span>
                                <strong>{formatXof(vendorNetTotal)}</strong>
                              </div>
                              <div className="p-2.5 rounded-lg bg-[#0070F3]/10">
                                <span className="block text-[10px] font-sans text-[#0070F3]">Marge webmaster (+{db.platformSettings.marketplaceCommissionRate}%)</span>
                                <strong className="text-[#0070F3]">{formatXof(order.platformCommissionXof)}</strong>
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

            {section === 'cms' && (
              <SuperadminCmsPanel
                db={db}
                adminName={adminEmail || 'Webmaster'}
                onUpdateDb={onUpdateDb}
                onNotify={onNotify}
              />
            )}

            {section === 'support' && (
              <div className="space-y-4">
                {db.supportTickets.map((t) => (
                  <ElevatedCard key={t.id} className="p-5">
                    <div className="flex items-center justify-between text-xs text-[#52525B] dark:text-[#A1A1AA]">
                      <span>{t.reference} · {t.organizationName} · Priorité {t.priority}</span>
                      <span className="font-semibold text-[#0070F3]">{t.status}</span>
                    </div>
                    <h3 className="mt-1 font-bold">{t.subject}</h3>
                    <p className="mt-2 text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
                  <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                    {filteredAudit.map((a) => (
                      <div key={a.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                        <div>
                          <span className="font-mono text-xs font-bold text-[#0070F3] mr-2">{a.action}</span>
                          <span>{a.details}</span>
                        </div>
                        <span className="text-xs text-[#71717A] whitespace-nowrap">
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
                  <p className="text-xs text-[#71717A]">
                    Devise principale : {db.platformSettings.defaultCurrency} · Fuseau : {db.platformSettings.timezone}
                  </p>
                </ElevatedCard>

                <ElevatedCard interactive={false} className="p-6 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Database className="w-5 h-5 text-[#0070F3]" />
                      <div>
                        <h2 className="text-lg font-bold">Base Neon PostgreSQL</h2>
                        <p className="text-xs text-[#71717A]">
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
                          className="px-3 py-2 rounded-lg bg-[#F4F4F5] dark:bg-[#141414] border border-[#E4E4E7] dark:border-[#27272A]"
                        >
                          <p className="text-[11px] text-[#71717A] truncate">{label}</p>
                          <p className="text-sm font-mono font-bold tabular-nums">
                            {neonSummary.counts[key] ?? 0}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {neonSummary?.updatedAt && (
                    <p className="text-xs text-[#71717A]">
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
