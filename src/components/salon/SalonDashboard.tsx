import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  CreditCard,
  Receipt,
  Calendar,
  Scissors,
  Users,
  UserCheck,
  ListOrdered,
  ListChecks,
  ShieldCheck,
  Package,
  Wallet,
  Store,
  CheckSquare,
  Settings,
  ArrowLeft,
  Menu,
  X,
  Sun,
  Moon,
  Bell,
  MessageCircle,
  Lock,
  Plus,
  RotateCcw,
  Download,
  Upload,
  Trash2,
  CheckCircle2,
  Pencil,
  Images,
  AlertTriangle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import type {
  AppUniverse,
  EstablishmentRole,
  HairyCutDatabase,
  OrderStatus,
  SalonAudience,
  SalonNavSection,
  Permission,
  SubscriptionPlanId,
} from '../../types/domain';
import {
  ESTABLISHMENT_ROLE_LABELS,
  PERMISSION_CATALOG,
  ROLE_PERMISSION_MATRIX,
  canAccessSalonSection,
  getEffectivePermissions,
  hasPermission,
} from '../../config/permissions';
import { exportRowsToCsv, formatDateTimeFr, formatXof, todayIsoDate } from '../../utils/format';
import {
  DrawerSheet,
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  ModalDialog,
  MotionButton,
  PageTransition,
  SafeImage,
  SegmentedControl,
} from '../ui/MotionPrimitives';
import {
  adjustInventory,
  computeMarketplacePrice,
  createAdditionalEstablishment,
  createCustomerRecord,
  createProductItem,
  createServiceItem,
  createStaffMember,
  deleteProductItem,
  refundTicket,
  sanitizeProductImageUrl,
  submitManualSubscriptionRequest,
  toggleServiceActive,
  updateEstablishmentProfile,
  updateProductItem,
  collectPendingSettlementLocal,
  createLocalSettlement,
  isSubOrderPaid,
  listLocalSettlements,
  recordSubOrderPaymentLocal,
  createMarketplaceCoupon,
  decideSubOrderReturn,
  deleteMarketplaceCoupon,
  setMarketplaceCouponActive,
  updateVendorSubOrderStatus,
  verifyOperatorPin,
  countPendingTaskOccurrences,
  updateStaffPermissionGrants,
} from '../../services/hairycutStore';
import {
  createSettlementViaApi,
  createStaffViaApi,
  createSubscriptionPaymentRequestViaApi,
  fetchEstablishmentNotifications,
  fetchChatUnreadCount,
  fetchOrganizationInvoices,
  fetchOrganizationSubscription,
  sendMessageToWebmaster,
  type SubscriptionInvoiceDto,
  fetchSettlements,
  markAllNotificationsReadViaApi,
  recordSubOrderPaymentViaApi,
  refundTicketViaApi,
  unlockStaffPinViaApi,
  updateSubOrderStatusViaApi,
  verifyStaffPin as verifyStaffPinOnServer,
  type OrganizationSubscriptionDto,
  type SettlementDto,
} from '../../services/tenantApiClient';
import { SalonPosView } from './SalonPosView';
import { InternalChat } from '../shared/InternalChat';
import { SalonQueueView } from './SalonQueueView';
import { SalonTasksView } from './SalonTasksView';
import { PowerUpStickyWidget } from './PowerUpStickyWidget';
import { FeatureGate, PlanQuotaGate } from '../entitlements/Gates';
import { ManagerAccountsPanel } from './ManagerAccountsPanel';
import {
  getOrganizationEntitlements,
  isFeatureEnabled,
  type OrganizationEntitlements,
} from '../../domain/entitlements';
import { FEATURE_LABELS, lowestPlanWithFeature } from '../../domain/featureCatalog';
import { buildNetworkReportRows, computeNetworkStats, computeOperatorPerformance } from '../../domain/networkStats';
import { buildDailyRevenueSeries, computeForecast } from '../../domain/forecast';
import { canTransitionSubOrder, isSubOrderAvailabilityVerified } from '../../domain/marketplaceOrders';
import { listEstablishmentReturns } from '../../domain/marketplaceReturns';
import {
  buildMarketplaceStatsReportRows,
  computeEstablishmentMarketplaceStats,
  MARKETPLACE_STATS_PERIOD_LABELS_FR,
  type MarketplaceStatsPeriod,
} from '../../domain/marketplaceStats';
import { describeCoupon, listEstablishmentCoupons } from '../../domain/marketplacePromotions';
import { listLowStockProducts, stockAlertLevel } from '../../domain/inventoryAlerts';
import type { FeatureKey } from '../../types/domain';
import { SalonCalendarView } from './SalonCalendarView';
import { SalonFinanceView } from './SalonFinanceView';
import { SalonGalleryPanel } from './SalonGalleryPanel';
import { SalonOnboardingWizard } from './SalonOnboardingWizard';
import { BrandLogo } from '../shared/BrandLogo';

interface SalonDashboardProps {
  db: HairyCutDatabase;
  initialEstId?: string;
  initialOperatorId?: string;
  initialSection?: SalonNavSection;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNavigateUniverse: (universe: AppUniverse) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  /** Etablissements accessibles a la session connectee (vide/non fourni = mode local libre). */
  allowedEstablishmentIds?: string[];
  /** Email du compte connecte par mot de passe (session serveur), si applicable. */
  connectedAccountLabel?: string;
  onLogoutAccount?: () => void;
  /** Jeton de session utilisateur : si present, PIN et onboarding passent par les API serveur. */
  userToken?: string | null;
  onRefreshServerState?: () => void | Promise<void>;
}

const NAV_ITEMS: { id: SalonNavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Tableau de bord', icon: LayoutDashboard },
  { id: 'pos', label: 'Sièges & Caisse', icon: CreditCard },
  { id: 'tickets', label: 'Tickets', icon: Receipt },
  { id: 'calendar', label: 'Booking & RDV', icon: Calendar },
  { id: 'queue', label: "File d'attente", icon: ListOrdered },
  { id: 'tasks', label: 'Tâches & PowerUps', icon: ListChecks },
  { id: 'services', label: 'Prestations', icon: Scissors },
  { id: 'gallery', label: 'Galerie vitrine', icon: Images },
  { id: 'customers', label: 'Clients', icon: Users },
  { id: 'team', label: 'Équipe', icon: UserCheck },
  { id: 'inventory', label: 'Stocks', icon: Package },
  { id: 'finance', label: 'Finances & Clôture', icon: Wallet },
  { id: 'boutique', label: 'Boutique & Ventes', icon: Store },
  { id: 'chat', label: 'Messagerie', icon: MessageCircle },
  { id: 'onboarding', label: 'Configuration (3 étapes)', icon: CheckSquare },
  { id: 'settings', label: 'Paramètres & Plan', icon: Settings },
];

/**
 * Fonctionnalité de plan requise par section (Phase 4) : la navigation est
 * filtrée par plan + permissions + état d'abonnement. Pour le Owner, une
 * section verrouillée reste visible avec un cadenas (mise à niveau) ;
 * pour le Gérant, elle est masquée.
 */
const SALON_SECTION_FEATURES: Partial<Record<SalonNavSection, FeatureKey>> = {
  overview: 'dashboard.basic',
  pos: 'pos',
  tickets: 'tickets',
  calendar: 'booking',
  queue: 'queue',
  services: 'services.management',
  gallery: 'showcase.gallery',
  customers: 'customers.management',
  team: 'team.basic',
  inventory: 'inventory.basic',
  finance: 'finance.basic',
  boutique: 'marketplace',
};

/** Résout un token CSS de thème (--hc-*) en valeur concrète pour Recharts (SVG). */
function themeVar(name: string): string {
  if (typeof window === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Libellés + couleurs sémantiques des statuts de sous-commandes boutique. */
const SUBORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pending: 'En attente',
  confirmed: 'Confirmée',
  preparing: 'En préparation',
  ready: 'Prête',
  shipped: 'Expédiée',
  delivered: 'Livrée',
  return_requested: 'Retour demandé',
  cancelled: 'Annulée',
  refunded: 'Remboursée',
};

const SUBORDER_STATUS_TEXT: Record<OrderStatus, string> = {
  pending: 'text-warning',
  confirmed: 'text-info',
  preparing: 'text-info',
  ready: 'text-success',
  shipped: 'text-accent',
  delivered: 'text-success',
  return_requested: 'text-warning',
  cancelled: 'text-danger',
  refunded: 'text-muted',
};

export function SalonDashboard({
  db,
  initialEstId,
  initialOperatorId,
  initialSection,
  onUpdateDb,
  onNavigateUniverse,
  onNotify,
  darkMode,
  onToggleTheme,
  allowedEstablishmentIds,
  connectedAccountLabel,
  onLogoutAccount,
  userToken,
  onRefreshServerState,
}: SalonDashboardProps) {
  const [section, setSection] = useState<SalonNavSection>(initialSection ?? 'overview');
  const [period, setPeriod] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeEstId, setActiveEstId] = useState<string>(
    initialEstId ?? db.establishments[0]?.id ?? 'est_cocody'
  );
  const [activeOperatorId, setActiveOperatorId] = useState<string>(initialOperatorId ?? 'stf_1');
  const [orderBusy, setOrderBusy] = useState(false);
  const [cancelSubTargetId, setCancelSubTargetId] = useState<string | null>(null);
  const [returnRestockById, setReturnRestockById] = useState<Record<string, boolean>>({});
  const [vendorStatsPeriod, setVendorStatsPeriod] = useState<MarketplaceStatsPeriod>('30d');
  const [couponForm, setCouponForm] = useState({
    code: '',
    kind: 'percent' as 'percent' | 'fixed',
    value: '20',
    minSubtotalXof: '',
    maxDiscountXof: '',
    expiresDate: '',
    usageLimit: '',
    description: '',
  });
  // Re-render quand la classe .dark bascule sur <html> : les couleurs Recharts
  // lues via themeVar() suivent alors le thème actif (tokens --hc-chart-*).
  const [, setThemeTick] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeTick((t) => t + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);
  const [serverSettlements, setServerSettlements] = useState<SettlementDto[]>([]);
  const [serverSubscription, setServerSubscription] = useState<OrganizationSubscriptionDto | null>(null);
  const [subRequestBusy, setSubRequestBusy] = useState(false);
  const [serverNotifications, setServerNotifications] = useState<import('../../types/domain').AppNotification[]>([]);
  const [notifBusy, setNotifBusy] = useState(false);
  const [serverInvoices, setServerInvoices] = useState<SubscriptionInvoiceDto[]>([]);
  const [webMsgSubject, setWebMsgSubject] = useState('');
  const [webMsgBody, setWebMsgBody] = useState('');
  const [webMsgBusy, setWebMsgBusy] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);

  useEffect(() => {
    if (!userToken) return;
    let cancelled = false;
    const refresh = () => {
      fetchChatUnreadCount(userToken)
        .then((res) => {
          if (!cancelled) setChatUnread(res.total);
        })
        .catch(() => undefined);
    };
    refresh();
    const timer = setInterval(refresh, 25000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [userToken, section]);

  useEffect(() => {
    if (!userToken) return;
    const activeEst = db.establishments.find((e) => e.id === activeEstId) ?? db.establishments[0];
    const organizationId = activeEst?.organizationId;
    if (!organizationId) return;
    let cancelled = false;
    fetchOrganizationSubscription(userToken, organizationId)
      .then((res) => {
        if (!cancelled) setServerSubscription(res.subscription);
      })
      .catch(() => {
        if (!cancelled) setServerSubscription(null);
      });
    return () => {
      cancelled = true;
    };
  }, [userToken, activeEstId, db.organizations]);

  useEffect(() => {
    if (!userToken) return;
    const activeEst = db.establishments.find((e) => e.id === activeEstId) ?? db.establishments[0];
    const organizationId = activeEst?.organizationId;
    if (!organizationId) return;
    let cancelled = false;
    fetchOrganizationInvoices(userToken, organizationId)
      .then((res) => {
        if (!cancelled) setServerInvoices(res.invoices);
      })
      .catch(() => {
        if (!cancelled) setServerInvoices([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userToken, activeEstId, db.organizations, db.paymentRequests.length]);

  useEffect(() => {
    if (!userToken) return;
    let cancelled = false;
    fetchEstablishmentNotifications(userToken, activeEstId)
      .then((res) => {
        if (!cancelled) setServerNotifications(res.notifications);
      })
      .catch(() => {
        if (!cancelled) setServerNotifications([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userToken, activeEstId, db.notifications.length]);

  useEffect(() => {
    if (!userToken || section !== 'boutique') return;
    let cancelled = false;
    fetchSettlements(userToken, activeEstId)
      .then((res) => {
        if (!cancelled) setServerSettlements(res.settlements);
      })
      .catch(() => {
        if (!cancelled) setServerSettlements([]);
      });
    return () => {
      cancelled = true;
    };
  }, [userToken, section, activeEstId]);

  useEffect(() => {
    if (initialSection) {
      setSection(initialSection);
    }
  }, [initialSection]);

  useEffect(() => {
    if (initialEstId) {
      setActiveEstId(initialEstId);
    }
  }, [initialEstId]);

  useEffect(() => {
    if (initialOperatorId) {
      setActiveOperatorId(initialOperatorId);
    }
  }, [initialOperatorId]);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinTargetStaffId, setPinTargetStaffId] = useState<string>('stf_1');
  const [pinInput, setPinInput] = useState('');
  const [managerPermStaffId, setManagerPermStaffId] = useState<string | null>(null);
  const [managerPermSelection, setManagerPermSelection] = useState<Permission[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);

  // Forms / modals state
  const [refundTargetId, setRefundTargetId] = useState<string | null>(null);
  const [refundReason, setRefundReason] = useState('');

  const [newServiceOpen, setNewServiceOpen] = useState(false);
  const [srvName, setSrvName] = useState('');
  const [srvCategory, setSrvCategory] = useState('Coupes Homme');
  const [srvPrice, setSrvPrice] = useState(5000);
  const [srvDuration, setSrvDuration] = useState(30);

  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [cusName, setCusName] = useState('');
  const [cusPhone, setCusPhone] = useState('+225 07 ');
  const [cusEmail, setCusEmail] = useState('');
  const [cusNotes, setCusNotes] = useState('');

  const [newStaffOpen, setNewStaffOpen] = useState(false);
  const [stfName, setStfName] = useState('');
  const [stfRole, setStfRole] = useState<EstablishmentRole>('stylist');
  const [stfSpec, setStfSpec] = useState('');
  const [stfPhone, setStfPhone] = useState('+225 07 ');
  const [stfPin, setStfPin] = useState('7777');
  const [stfComm, setStfComm] = useState(30);

  const [stockModalProductId, setStockModalProductId] = useState<string | null>(null);
  const [stockType, setStockType] = useState<'in' | 'out' | 'loss'>('in');
  const [stockQty, setStockQty] = useState(5);
  const [stockReason, setStockReason] = useState('Réassort fournisseur');

  const [newProductOpen, setNewProductOpen] = useState(false);
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [prdName, setPrdName] = useState('');
  const [prdCategory, setPrdCategory] = useState('Soins Cheveux');
  const [prdDesc, setPrdDesc] = useState('');
  const [prdPrice, setPrdPrice] = useState(8500);
  const [prdStock, setPrdStock] = useState(10);
  const [prdImageUrl, setPrdImageUrl] = useState('');
  const [prdImageError, setPrdImageError] = useState<string | null>(null);
  const [prdPublish, setPrdPublish] = useState(true);

  const [subPlanId, setSubPlanId] = useState<SubscriptionPlanId>('pro');
  const [subProvider, setSubProvider] = useState<'wave' | 'orange_money' | 'mtn_momo'>('wave');
  const [subRef, setSubRef] = useState('');

  const [newEstOpen, setNewEstOpen] = useState(false);
  const [estName, setEstName] = useState('');
  const [estCommune, setEstCommune] = useState('Cocody');
  const [estAddress, setEstAddress] = useState('');
  const [estPhone, setEstPhone] = useState('+225 07 ');
  const [estSeats, setEstSeats] = useState(4);

  const allowedEstablishments =
    allowedEstablishmentIds && allowedEstablishmentIds.length > 0
      ? db.establishments.filter((e) => allowedEstablishmentIds.includes(e.id))
      : db.establishments;
  const establishment =
    allowedEstablishments.find((e) => e.id === activeEstId) ??
    allowedEstablishments[0] ??
    db.establishments[0];
  const organization = db.organizations.find((o) => o.id === establishment.organizationId);
  const currentPlan = db.plans.find((p) => p.id === organization?.subscriptionPlanId);
  const effectiveSubscription = useMemo(() => {
    if (serverSubscription) {
      return {
        status: serverSubscription.effectiveStatus,
        renewsAt: serverSubscription.renewsAt,
        graceEndsAt: serverSubscription.graceEndsAt,
        daysRemaining: serverSubscription.daysRemaining,
        isBlocked: serverSubscription.isBlocked,
      };
    }
    if (!organization) return null;
    const renewsAt = new Date(organization.subscriptionRenewsAt);
    const graceEndsAt = new Date(renewsAt.getTime() + (organization.gracePeriodDays || 0) * 86400_000);
    const daysRemaining = Math.ceil((renewsAt.getTime() - Date.now()) / 86400_000);
    let status = organization.subscriptionStatus;
    if (organization.status === 'suspended' || status === 'suspended') status = 'suspended';
    else if (Date.now() > graceEndsAt.getTime()) status = 'expired';
    else if (Date.now() > renewsAt.getTime()) status = 'past_due';
    return {
      status,
      renewsAt: organization.subscriptionRenewsAt,
      graceEndsAt: graceEndsAt.toISOString(),
      daysRemaining,
      isBlocked: status === 'expired' || status === 'suspended' || status === 'cancelled',
    };
  }, [organization, serverSubscription]);
  const subscriptionBlocked = Boolean(effectiveSubscription?.isBlocked);
  const subscriptionGateBlocked = Boolean(userToken) && subscriptionBlocked && Boolean(serverSubscription);

  // Droits effectifs de l'organisation (plan + quotas + état) — le compteur
  // des comptes Gérants utilisateurs vient du serveur quand il est connu.
  const entitlements: OrganizationEntitlements = useMemo(() => {
    const base = getOrganizationEntitlements(db, organization?.id, {
      effectiveStatus: serverSubscription?.effectiveStatus,
    });
    const serverManagers = serverSubscription?.entitlements?.quotas?.managers;
    if (serverManagers && base.quotas) {
      return {
        ...base,
        quotas: {
          ...base.quotas,
          usedManagers: serverManagers.used,
          maxManagerAccounts: serverManagers.limit ?? base.quotas.maxManagerAccounts,
        },
      };
    }
    return base;
  }, [db, organization?.id, serverSubscription]);

  // Pilotage réseau consolidé (plan Réseau) — calculé seulement si la
  // fonctionnalité est incluse et que l'organisation a plusieurs salons.
  const networkStats = useMemo(() => {
    if (!organization?.id) return null;
    if (!entitlements.features.includes('network.analytics')) return null;
    const stats = computeNetworkStats(db, organization.id);
    return stats.rows.length > 1 ? stats : null;
  }, [db, organization?.id, entitlements.features]);

  // Performances d'équipe de l'établissement courant (panneau team.advanced).
  const teamPerformance = useMemo(
    () => computeOperatorPerformance(db, establishment.id),
    [db, establishment.id]
  );

  // Prévision d'activité de l'établissement (rapports avancés) : projection
  // des encaissements 7/30 jours selon la saisonnalité observée.
  const forecast = useMemo(() => computeForecast(db, establishment.id), [db, establishment.id]);
  const dailyRevenueSeries = useMemo(
    () => buildDailyRevenueSeries(db, establishment.id),
    [db, establishment.id]
  );
  const dailyRevenueMaxXof = Math.max(1, ...dailyRevenueSeries.map((point) => point.amountXof));

  // Settings personalization form synced with active establishment
  const [setName, setSetName] = useState(establishment.name);
  const [setDesc, setSetDesc] = useState(establishment.description);
  const [setPhone, setSetPhone] = useState(establishment.phone);
  const [setEmail, setSetEmail] = useState(establishment.email);
  const [setCommune, setSetCommune] = useState(establishment.commune);
  const [setAddress, setSetAddress] = useState(establishment.address);
  const [setSeatCount, setSetSeatCount] = useState(establishment.seatCount);
  const [setAudiences, setSetAudiences] = useState<SalonAudience[]>(
    establishment.audiences?.length ? establishment.audiences : ['homme', 'dame']
  );
  const [setPublished, setSetPublished] = useState(establishment.isPublished);
  const [setCategories, setSetCategories] = useState<string[]>(() => {
    if (establishment.serviceCategories?.length) return establishment.serviceCategories;
    const fromServices = Array.from(
      new Set(db.services.filter((s) => s.establishmentId === establishment.id).map((s) => s.category))
    );
    return fromServices.length > 0 ? fromServices : ['Coupes Homme', 'Barbe & Soins', 'Coiffure Dame'];
  });
  const [newSetCategory, setNewSetCategory] = useState('');

  useEffect(() => {
    setSetName(establishment.name);
    setSetDesc(establishment.description);
    setSetPhone(establishment.phone);
    setSetEmail(establishment.email);
    setSetCommune(establishment.commune);
    setSetAddress(establishment.address);
    setSetSeatCount(establishment.seatCount);
    setSetAudiences(establishment.audiences?.length ? establishment.audiences : ['homme', 'dame']);
    setSetPublished(establishment.isPublished);
    const fromServices = Array.from(
      new Set(db.services.filter((s) => s.establishmentId === establishment.id).map((s) => s.category))
    );
    setSetCategories(
      establishment.serviceCategories?.length
        ? establishment.serviceCategories
        : fromServices.length > 0
        ? fromServices
        : ['Coupes Homme', 'Barbe & Soins', 'Coiffure Dame']
    );
  }, [establishment.id, establishment.name, establishment.description, establishment.phone, establishment.email, establishment.commune, establishment.address, establishment.seatCount, establishment.isPublished, establishment.audiences, establishment.serviceCategories, db.services]);

  const estStaff = useMemo(
    () => db.staff.filter((s) => s.establishmentId === establishment.id),
    [db.staff, establishment.id]
  );

  const activeOperator =
    estStaff.find((s) => s.id === activeOperatorId) ??
    estStaff[0] ?? {
      id: 'fallback',
      fullName: 'Propriétaire',
      role: 'owner' as EstablishmentRole,
    };
  const activeStaffMember = db.staff.find((s) => s.id === activeOperator.id);
  const isOwnerOperator = activeOperator.role === 'owner';
  const sectionHasPlanAccess = (id: SalonNavSection): boolean => {
    const feature = SALON_SECTION_FEATURES[id];
    return !feature || isFeatureEnabled(entitlements, feature);
  };
  // Navigation dynamique : permissions effectives × fonctionnalités du plan
  // × état d'abonnement. Abonnement bloqué (serveur) : seul Paramètres
  // (renouvellement) et la messagerie restent accessibles.
  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (!canAccessSalonSection(activeOperator.role, item.id, activeStaffMember)) return false;
    if (subscriptionGateBlocked && item.id !== 'settings' && item.id !== 'chat') return false;
    return sectionHasPlanAccess(item.id);
  });
  // Sections verrouillées par le plan : visibles avec cadenas pour le Owner.
  const lockedNavItems = NAV_ITEMS.filter(
    (item) =>
      item.id !== 'settings' &&
      canAccessSalonSection(activeOperator.role, item.id, activeStaffMember) &&
      !sectionHasPlanAccess(item.id)
  );
  useEffect(() => {
    if (visibleNavItems.some((item) => item.id === section)) return;
    if (subscriptionGateBlocked || !visibleNavItems.some((item) => item.id === 'overview')) {
      if (visibleNavItems.some((item) => item.id === 'settings')) {
        setSection('settings');
        return;
      }
    }
    if (visibleNavItems.some((item) => item.id === 'overview')) {
      setSection('overview');
    } else if (visibleNavItems.some((item) => item.id === 'tasks')) {
      setSection('tasks');
    }
  }, [section, visibleNavItems, subscriptionGateBlocked]);

  const estTickets = db.tickets.filter((t) => t.establishmentId === establishment.id);
  const estBookings = db.bookings.filter((b) => b.establishmentId === establishment.id);
  const estServices = db.services.filter((s) => s.establishmentId === establishment.id);
  const estCustomers = db.customers.filter((c) => c.establishmentId === establishment.id);
  const estProducts = db.products.filter((p) => p.establishmentId === establishment.id);
  const lowStockProducts = listLowStockProducts(db.products, establishment.id);
  const estMovements = db.inventoryMovements.filter((m) => m.establishmentId === establishment.id);
  const estExpenses = db.expenses.filter((e) => e.establishmentId === establishment.id);
  const localNotifs = db.notifications.filter(
    (n) => n.target === 'salon' && (!n.establishmentId || n.establishmentId === establishment.id)
  );
  const estNotifs = serverNotifications.length > 0 ? serverNotifications : localNotifs;
  const unreadNotifs = estNotifs.filter((n) => n.status === 'unread').length;

  const vendorSubOrders = useMemo(() => {
    return db.orders.flatMap((o) =>
      o.subOrders
        .filter((s) => s.establishmentId === establishment.id)
        .map((sub) => ({ order: o, sub }))
    );
  }, [db.orders, establishment.id]);

  const pendingReturns = useMemo(
    () => listEstablishmentReturns(db, establishment.id, 'pending'),
    [db, establishment.id]
  );

  const vendorStats = useMemo(
    () => computeEstablishmentMarketplaceStats(db, establishment.id, vendorStatsPeriod),
    [db, establishment.id, vendorStatsPeriod]
  );
  const vendorStatsDailyMax = Math.max(1, ...vendorStats.daily.map((d) => d.netSalesXof));
  const establishmentCoupons = useMemo(
    () => listEstablishmentCoupons(db, establishment.id),
    [db, establishment.id]
  );

  const pendingSettlement = useMemo(
    () => collectPendingSettlementLocal(db, establishment.id),
    [db, establishment.id]
  );
  const localSettlements = useMemo(
    () => listLocalSettlements(db, establishment.id),
    [db, establishment.id]
  );

  // Real KPIs filtered by period (billed vs collected strictly separated)
  const filteredTickets = useMemo(() => {
    if (period === 'all') return estTickets;
    const now = Date.now();
    const today = todayIsoDate();
    return estTickets.filter((t) => {
      const refIso = t.paidAt ?? t.createdAt;
      if (period === 'today') return refIso.slice(0, 10) === today;
      const diffDays = (now - new Date(refIso).getTime()) / 86400_000;
      if (period === '7d') return diffDays <= 7;
      return diffDays <= 30;
    });
  }, [estTickets, period]);

  const paidTickets = filteredTickets.filter((t) => t.status === 'paid');
  const billedRevenue = filteredTickets
    .filter((t) => t.status !== 'cancelled' && t.status !== 'refunded')
    .reduce((s, t) => s + t.totalXof, 0);
  const collectedCash = paidTickets.reduce((s, t) => s + t.paidXof, 0);
  const totalExpenses = estExpenses.reduce((s, e) => s + e.amountXof, 0);
  const lowStockCount = estProducts.filter((p) => p.stockQty <= p.lowStockThreshold).length;
  const todayBookingsCount = estBookings.filter(
    (b) => b.date === todayIsoDate() && b.status !== 'cancelled'
  ).length;

  const chartData = useMemo(() => {
    const byStylist = new Map<string, number>();
    for (const t of paidTickets) {
      const name = t.stylistName ?? 'Comptoir';
      byStylist.set(name, (byStylist.get(name) ?? 0) + t.totalXof);
    }
    if (byStylist.size === 0) {
      return [{ name: 'Aucune vente', total: 0 }];
    }
    return Array.from(byStylist.entries()).map(([name, total]) => ({
      name: name.split(' ')[0],
      total,
    }));
  }, [paidTickets]);

  const markupPercent = db.platformSettings.marketplaceCommissionRate;
  const prdLivePricing = computeMarketplacePrice(prdPrice, markupPercent);
  const prdPreviewSrc = sanitizeProductImageUrl(prdImageUrl);

  function handleBoutiqueImageFile(e: React.ChangeEvent<HTMLInputElement>) {
    setPrdImageError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(file.type)) {
      setPrdImageError('Format accepté : PNG, JPG ou WEBP uniquement.');
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      setPrdImageError('Image trop volumineuse (max 1,5 Mo).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const sanitized = sanitizeProductImageUrl(reader.result);
        if (!sanitized) {
          setPrdImageError('Image invalide ou trop lourde après encodage.');
          return;
        }
        setPrdImageUrl(sanitized);
      }
    };
    reader.readAsDataURL(file);
  }

  function handleSwitchEst(id: string) {
    setActiveEstId(id);
    const firstOp = db.staff.find((s) => s.establishmentId === id);
    if (firstOp) setActiveOperatorId(firstOp.id);
    onNotify('Contexte établissement basculé (isolation multi-tenant active).', 'info');
  }

  async function handleVerifyPin(e: React.FormEvent) {
    e.preventDefault();
    const pin = pinInput;
    setPinInput('');
    if (userToken) {
      try {
        const res = await verifyStaffPinOnServer(userToken, establishment.id, pinTargetStaffId, pin);
        setActiveOperatorId(res.staff.id);
        setPinModalOpen(false);
        onNotify(`Session ouverte : ${res.staff.fullName} (PIN vérifié côté serveur)`, 'success');
        await onRefreshServerState?.();
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'PIN incorrect.', 'error');
        await onRefreshServerState?.();
      }
      return;
    }
    const res = verifyOperatorPin(db, pinTargetStaffId, pin);
    onUpdateDb(res.db);
    if (res.ok && res.staff) {
      setActiveOperatorId(res.staff.id);
      setPinModalOpen(false);
      onNotify(res.message, 'success');
    } else {
      onNotify(res.message, 'error');
    }
  }

  async function handleRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTargetId) return;
    if (!hasPermission(activeOperator.role, 'sales.refund')) {
      onNotify('Permission refusée : ce rôle ne peut pas rembourser un ticket.', 'error');
      return;
    }
    try {
      if (userToken) {
        await refundTicketViaApi(userToken, establishment.id, refundTargetId, refundReason);
        setRefundTargetId(null);
        setRefundReason('');
        onNotify('Ticket remboursé et stocks restaurés avec mouvement.', 'success');
        await onRefreshServerState?.();
        return;
      }
      onUpdateDb(refundTicket(db, refundTargetId, refundReason, activeOperator.fullName, activeOperator.role));
      setRefundTargetId(null);
      setRefundReason('');
      onNotify('Ticket remboursé et stocks restaurés avec mouvement.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    }
  }

  async function handleUnlockTeamPin(memberId: string, memberName: string) {
    try {
      if (userToken) {
        await unlockStaffPinViaApi(userToken, establishment.id, memberId);
        onNotify(`PIN déverrouillé pour ${memberName}`, 'success');
        await onRefreshServerState?.();
        return;
      }
      onUpdateDb({
        ...db,
        staff: db.staff.map((s) =>
          s.id === memberId ? { ...s, pinLocked: false, failedPinAttempts: 0 } : s
        ),
      });
      onNotify(`PIN déverrouillé pour ${memberName}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur déblocage PIN.', 'error');
    }
  }

  function handleToggleSetAudience(aud: SalonAudience) {
    setSetAudiences((prev) => {
      if (prev.includes(aud)) {
        return prev.length === 1 ? prev : prev.filter((item) => item !== aud);
      }
      return [...prev, aud];
    });
  }

  async function handleAdvanceOrder(orderId: string, subId: string, status: OrderStatus) {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      if (userToken) {
        await updateSubOrderStatusViaApi(userToken, orderId, subId, status);
        onNotify(`Sous-commande passée à : ${status}`, 'success');
        await onRefreshServerState?.();
        return;
      }
      onUpdateDb(updateVendorSubOrderStatus(db, orderId, subId, establishment.id, status, activeOperator.fullName));
      onNotify(`Sous-commande passée à : ${status}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    } finally {
      setOrderBusy(false);
    }
  }

  // Décision de retour : mutation locale synchronisée via l'état (comme
  // l'annulation client et les avis), le client est notifié par le store.
  function handleDecideReturn(returnId: string, decision: 'approved' | 'rejected') {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      const result = decideSubOrderReturn(db, {
        returnId,
        establishmentId: establishment.id,
        actorName: activeOperator.fullName,
        decision,
        restock: decision === 'approved' ? returnRestockById[returnId] ?? true : false,
      });
      onUpdateDb(result.db);
      onNotify(
        decision === 'approved'
          ? 'Retour accepté — client notifié, sous-commande remboursée.'
          : 'Retour refusé — client notifié.',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    } finally {
      setOrderBusy(false);
    }
  }

  function handleCreateCoupon(e: React.FormEvent) {
    e.preventDefault();
    try {
      const result = createMarketplaceCoupon(db, {
        code: couponForm.code || undefined,
        description: couponForm.description,
        establishmentId: establishment.id,
        kind: couponForm.kind,
        value: Number(couponForm.value),
        minSubtotalXof: couponForm.minSubtotalXof === '' ? 0 : Number(couponForm.minSubtotalXof),
        maxDiscountXof: couponForm.maxDiscountXof === '' ? undefined : Number(couponForm.maxDiscountXof),
        expiresAt: couponForm.expiresDate ? `${couponForm.expiresDate}T23:59:59.000Z` : undefined,
        usageLimit: couponForm.usageLimit === '' ? undefined : Number(couponForm.usageLimit),
        createdByName: activeOperator.fullName,
      });
      onUpdateDb(result.db);
      setCouponForm({
        code: '',
        kind: 'percent',
        value: '20',
        minSubtotalXof: '',
        maxDiscountXof: '',
        expiresDate: '',
        usageLimit: '',
        description: '',
      });
      onNotify(`Code promo ${result.coupon.code} créé.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    }
  }

  function handleToggleCoupon(couponId: string, active: boolean) {
    try {
      const result = setMarketplaceCouponActive(db, {
        couponId,
        establishmentId: establishment.id,
        active,
        actorName: activeOperator.fullName,
      });
      onUpdateDb(result.db);
      onNotify(`Code ${result.coupon.code} ${active ? 'activé' : 'désactivé'}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    }
  }

  function handleDeleteCoupon(couponId: string) {
    try {
      const result = deleteMarketplaceCoupon(db, {
        couponId,
        establishmentId: establishment.id,
        actorName: activeOperator.fullName,
      });
      onUpdateDb(result.db);
      onNotify('Code promo supprimé.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    }
  }

  async function handleRecordSubPayment(
    orderId: string,
    subId: string,
    subReference: string,
    method: 'cash' | 'wave'
  ) {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      if (userToken) {
        await recordSubOrderPaymentViaApi(userToken, orderId, subId, { method });
        onNotify(`Encaissement ${subReference} enregistré (${method === 'cash' ? 'Espèces' : 'Wave'}).`, 'success');
        await onRefreshServerState?.();
        return;
      }
      onUpdateDb(
        recordSubOrderPaymentLocal(db, orderId, subId, establishment.id, activeOperator.fullName, method)
      );
      onNotify(`Encaissement ${subReference} enregistré (${method === 'cash' ? 'Espèces' : 'Wave'}).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    } finally {
      setOrderBusy(false);
    }
  }

  async function handleGenerateSettlement() {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      if (userToken) {
        const { settlement } = await createSettlementViaApi(userToken, establishment.id);
        onNotify(
          `Règlement ${settlement.reference} généré : net vendeur ${formatXof(settlement.netPayableXof)}.`,
          'success'
        );
        await onRefreshServerState?.();
        return;
      }
      const created = createLocalSettlement(db, establishment.id, activeOperator.fullName);
      onUpdateDb(created.db);
      onNotify(`Règlement ${created.reference} généré : net vendeur ${formatXof(created.netPayableXof)}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    } finally {
      setOrderBusy(false);
    }
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-line">
        <button
          type="button"
          onClick={() => onNavigateUniverse('public')}
          className="cursor-pointer transition-transform duration-150 hover:scale-[1.03]"
        >
          <BrandLogo size="sm" />
        </button>
        <span className="text-[10px] font-mono text-ink">PRO</span>
      </div>

      {/* Establishment Switcher */}
      <div className="p-4 border-b border-line">
        <label className="text-[11px] font-medium text-ink block mb-1.5">
          Établissement actif
        </label>
        <select
          value={establishment.id}
          onChange={(e) => handleSwitchEst(e.target.value)}
          className={`${INPUT_CLASS} py-2 text-xs font-semibold`}
        >
          {allowedEstablishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        <p className="mt-1.5 text-[11px] text-ink truncate">
          Plan : {currentPlan?.name ?? 'Essentiel'} · {organization?.subscriptionStatus}
        </p>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          const tasksPending =
            item.id === 'tasks' ? countPendingTaskOccurrences(db, establishment.id, todayIsoDate()) : 0;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-150 cursor-pointer ${
                active
                  ? 'bg-primary text-on-primary shadow-[0_4px_12px_rgba(46,24,48,0.18)]'
                  : 'text-ink hover:bg-surface-2 hover:text-ink'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {item.id === 'chat' && chatUnread > 0 && (
                <span className="ml-auto shrink-0 min-w-5 h-5 px-1 rounded-full bg-gold text-night text-[11px] font-bold flex items-center justify-center">
                  {chatUnread}
                </span>
              )}
              {item.id === 'tasks' && tasksPending > 0 && (
                <span
                  className="ml-auto shrink-0 min-w-5 h-5 px-1 rounded-full bg-gold text-night text-[11px] font-bold flex items-center justify-center"
                  title={`${tasksPending} tâche(s) en retard ou à accomplir`}
                >
                  {tasksPending}
                </span>
              )}
            </button>
          );
        })}
        {isOwnerOperator &&
          lockedNavItems.map((item) => {
            const Icon = item.icon;
            const feature = SALON_SECTION_FEATURES[item.id];
            const requiredPlan = feature ? lowestPlanWithFeature(feature, db.plans) : null;
            return (
              <button
                key={item.id}
                type="button"
                title={
                  feature
                    ? `${FEATURE_LABELS[feature]} — inclus dans le plan ${requiredPlan?.name ?? 'supérieur'}`
                    : undefined
                }
                onClick={() => {
                  setSection('settings');
                  setMobileMenuOpen(false);
                  onNotify(
                    feature
                      ? `${FEATURE_LABELS[feature]} est inclus dans le plan ${requiredPlan?.name ?? 'supérieur'}.`
                      : 'Fonctionnalité verrouillée par le plan.',
                    'info'
                  );
                }}
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-ink hover:bg-surface-2 cursor-pointer"
              >
                <Icon className="w-4 h-4 shrink-0 opacity-60" />
                <span className="truncate opacity-70">{item.label}</span>
                <Lock className="w-3.5 h-3.5 ml-auto shrink-0 text-ink" aria-label="Verrouillé par le plan" />
              </button>
            );
          })}
      </nav>

      {/* Bottom operator & navigation switch */}
      <div className="p-3 border-t border-line space-y-2">
        <button
          type="button"
          onClick={() => {
            setPinTargetStaffId(activeOperator.id);
            setPinModalOpen(true);
          }}
          className="w-full p-2.5 rounded-lg bg-surface border border-line text-left cursor-pointer hover:border-linestrong transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] text-ink">
            <span>{ESTABLISHMENT_ROLE_LABELS[activeOperator.role]}</span>
            <Lock className="w-3 h-3" />
          </div>
          <p className="text-xs font-semibold text-ink truncate mt-0.5">
            {activeOperator.fullName}
          </p>
        </button>
        {onLogoutAccount && (
          <MotionButton
            variant="ghost"
            size="sm"
            className="w-full text-xs"
            title={connectedAccountLabel}
            onClick={onLogoutAccount}
          >
            Déconnexion{connectedAccountLabel ? ` · ${connectedAccountLabel}` : ''}
          </MotionButton>
        )}
        <MotionButton
          variant="secondary"
          size="sm"
          className="w-full"
          onClick={() => onNavigateUniverse('public')}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Site public
        </MotionButton>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-surface text-ink">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 sticky top-0 h-screen bg-surface border-r-[1.5px] border-line shadow-[4px_0_18px_rgba(46,24,48,0.04)]">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar */}
      <DrawerSheet
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        title="Navigation Salon"
      >
        <div className="-m-6 h-[calc(100vh-5rem)]">{sidebarContent}</div>
      </DrawerSheet>

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 bg-surface/95 backdrop-blur border-b-[1.5px] border-line flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-line cursor-pointer"
              aria-label="Ouvrir le menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] text-ink truncate">
                {establishment.name} / {NAV_ITEMS.find((i) => i.id === section)?.label}
              </p>
              <h1 className="text-base sm:text-lg font-bold truncate">
                {NAV_ITEMS.find((i) => i.id === section)?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <MotionButton variant="secondary" size="sm" onClick={onToggleTheme} aria-label="Changer de thème">
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </MotionButton>
            <MotionButton variant="secondary" size="sm" aria-label="Notifications" onClick={() => setNotifOpen(true)}>
              <Bell className="w-3.5 h-3.5" />
              {unreadNotifs > 0 && <span className="font-mono">{unreadNotifs}</span>}
            </MotionButton>
            <MotionButton variant="accent" size="sm" onClick={() => setSection('pos')}>
              Caisse POS
            </MotionButton>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto">
          {db.platformSettings.announcement?.active && (
            <div
              className={`mb-5 rounded-xl border-[1.5px] px-4 py-3.5 ${
                db.platformSettings.announcement.level === 'warning'
                  ? 'border-warning bg-surface text-ink'
                  : 'border-primary bg-surface text-ink'
              }`}
            >
              <p className="text-sm">
                <strong>
                  {db.platformSettings.announcement.level === 'warning' ? '⚠️ ' : '📢 '}
                  {db.platformSettings.announcement.title}
                </strong>{' '}
                <span className="text-ink">{db.platformSettings.announcement.message}</span>
              </p>
              <p className="text-[11px] text-muted mt-1">
                Annonce de la plateforme HairyCut · mise à jour le{' '}
                {formatDateTimeFr(db.platformSettings.announcement.updatedAt)}
              </p>
            </div>
          )}
          {subscriptionGateBlocked && effectiveSubscription && (
            <div className="mb-5 rounded-xl border-[1.5px] border-danger bg-surface px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm">
                <strong>
                  {effectiveSubscription.status === 'expired'
                    ? 'Abonnement expiré'
                    : effectiveSubscription.status === 'suspended'
                      ? 'Organisation suspendue'
                      : 'Accès salon bloqué'}
                </strong>{' '}
                <span className="text-ink">
                  {effectiveSubscription.status === 'expired' &&
                    `— période de grâce terminée le ${formatDateTimeFr(effectiveSubscription.graceEndsAt)}. Régularisez votre abonnement pour rouvrir l’accès complet.`}
                  {effectiveSubscription.status === 'suspended' &&
                    `— ${organization?.suspensionReason ? `motif : ${organization.suspensionReason}. ` : ''}Contactez le support pour régulariser.`}
                  {effectiveSubscription.status === 'cancelled' && '— abonnement résilié. Contactez le support.'}
                </span>
              </p>
              <MotionButton variant="accent" size="sm" onClick={() => setSection('settings')}>
                Régulariser dans Paramètres
              </MotionButton>
            </div>
          )}
          <PageTransition pageKey={`${establishment.id}_${section}`}>
            {section === 'overview' && (
              <div className="space-y-6">
                {/* Vue adaptée au rôle : pilotage Owner vs espace Gérant */}
                <ElevatedCard interactive={false} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold">
                      {isOwnerOperator
                        ? `Vue Propriétaire — ${organization?.name ?? 'Organisation'}`
                        : `Espace Gérant — ${establishment.name}`}
                    </p>
                    <p className="text-xs text-ink mt-0.5">
                      {isOwnerOperator
                        ? `Plan ${currentPlan?.name ?? '—'} · ${entitlements.quotas ? `${entitlements.quotas.usedEstablishments}/${entitlements.quotas.maxEstablishments} établissement(s) · ${entitlements.quotas.usedStaff}/${entitlements.quotas.maxStaff} collaborateurs` : ''}`
                        : `Vos accès sont définis par le propriétaire (${visibleNavItems.length} section(s) visible(s)).`}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <MotionButton variant="secondary" size="sm" onClick={() => setSection('team')}>
                      Équipe
                    </MotionButton>
                    <MotionButton variant="secondary" size="sm" onClick={() => setSection('settings')}>
                      Paramètres & Plan
                    </MotionButton>
                  </div>
                </ElevatedCard>
                {/* Pilotage réseau consolidé (plan Réseau, multi-établissements) */}
                {networkStats && (
                  <ElevatedCard interactive={false} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold">Pilotage réseau — {organization?.name}</h3>
                      <div className="flex flex-wrap items-center gap-3">
                        <p className="text-xs font-mono tabular-nums text-ink">
                          Total encaissé {formatXof(networkStats.totals.collectedXof)} · {networkStats.totals.paidTickets} ticket(s) soldé(s) · {networkStats.totals.activeStaff} collaborateur(s)
                        </p>
                        <MotionButton
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            const report = buildNetworkReportRows(networkStats);
                            exportRowsToCsv(
                              `hairycut-rapport-reseau-${todayIsoDate()}.csv`,
                              report.headers,
                              report.rows
                            );
                            onNotify('Rapport réseau consolidé exporté en CSV.', 'success');
                          }}
                        >
                          <Download className="w-3.5 h-3.5" />
                          Rapport réseau CSV
                        </MotionButton>
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-sm">
                        <thead className="bg-surface-2 text-left text-xs font-semibold uppercase tracking-wide text-muted border-b border-line">
                          <tr>
                            <th className="px-4 py-2.5">Établissement</th>
                            <th className="px-4 py-2.5 text-right">Tickets soldés</th>
                            <th className="px-4 py-2.5 text-right">Encaissé</th>
                            <th className="px-4 py-2.5 text-right">RDV</th>
                            <th className="px-4 py-2.5 text-right">Équipe active</th>
                            <th className="px-4 py-2.5 text-right">Produits</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {networkStats.rows.map((row) => (
                            <tr key={row.establishmentId}>
                              <td className="px-4 py-2.5">
                                <span className="font-semibold">{row.name}</span>
                                <span className="text-xs text-ink ml-2">{row.commune}{row.published ? ' · Publié' : ' · Brouillon'}</span>
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.paidTickets}</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatXof(row.collectedXof)}</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.bookings}</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.activeStaff}</td>
                              <td className="px-4 py-2.5 text-right font-mono tabular-nums">{row.products}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </ElevatedCard>
                )}

                {/* Prévision d'activité (rapports avancés) — masquée hors plan, comme le pilotage réseau */}
                {entitlements.features.includes('reports.advanced') && (
                  <ElevatedCard interactive={false} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold">Prévision d'activité — {establishment.name}</h3>
                      <p className="text-xs font-mono tabular-nums text-ink">
                        Tendance 28 j{' '}
                        {forecast.trendPercent === null
                          ? '—'
                          : `${forecast.trendPercent > 0 ? '+' : ''}${forecast.trendPercent} %`}
                      </p>
                    </div>
                    {forecast.last28DaysCollectedXof > 0 ? (
                      <>
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                          <div className="rounded-xl bg-surface px-4 py-3">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Encaissé · 28 j</p>
                            <p className="mt-1 font-mono font-bold tabular-nums">{formatXof(forecast.last28DaysCollectedXof)}</p>
                          </div>
                          <div className="rounded-xl bg-surface px-4 py-3">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Prévision · 7 j</p>
                            <p className="mt-1 font-mono font-bold tabular-nums">{formatXof(forecast.next7DaysForecastXof)}</p>
                          </div>
                          <div className="rounded-xl bg-surface px-4 py-3">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Prévision · 30 j</p>
                            <p className="mt-1 font-mono font-bold tabular-nums">{formatXof(forecast.next30DaysForecastXof)}</p>
                          </div>
                          <div className="rounded-xl bg-surface px-4 py-3">
                            <p className="text-[11px] font-bold uppercase tracking-wide text-muted">RDV à venir · 14 j</p>
                            <p className="mt-1 font-mono font-bold tabular-nums">
                              {forecast.upcomingBookingsCount} · {formatXof(forecast.upcomingBookingsValueXof)}
                            </p>
                          </div>
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                            <p className="text-xs font-bold uppercase tracking-wide text-muted">
                              Encaissements quotidiens — 14 j réels puis 7 j de prévision
                            </p>
                            <p className="text-[11px] text-muted flex items-center gap-3">
                              <span className="inline-flex items-center gap-1">
                                <span className="w-2.5 h-2.5 rounded-sm bg-primary inline-block" /> Réel
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <span className="w-2.5 h-2.5 rounded-sm bg-warning inline-block" /> Prévision
                              </span>
                            </p>
                          </div>
                          <div
                            className="flex items-stretch gap-1 h-40 rounded-xl bg-surface px-3 pt-3 pb-2"
                            role="img"
                            aria-label={`Graphique des encaissements quotidiens : ${dailyRevenueSeries.filter((pt) => pt.kind === 'actual').reduce((sum, pt) => sum + pt.amountXof, 0)} XOF encaissés sur 14 jours, ${dailyRevenueSeries.filter((pt) => pt.kind === 'forecast').reduce((sum, pt) => sum + pt.amountXof, 0)} XOF prévus sur 7 jours`}
                          >
                            {dailyRevenueSeries.map((point) => (
                              <div
                                key={point.date}
                                className="flex-1 min-w-0 flex flex-col items-center justify-end gap-1"
                                title={`${point.label} · ${point.kind === 'actual' ? 'Encaissé' : 'Prévision'} : ${formatXof(point.amountXof)}`}
                              >
                                <div className="flex-1 w-full flex items-end">
                                  <div
                                    className={`w-full rounded-t-md ${
                                      point.kind === 'actual' ? 'bg-primary' : 'bg-warning'
                                    }`}
                                    style={{
                                      height: `${Math.max(2, Math.round((point.amountXof / dailyRevenueMaxXof) * 100))}%`,
                                    }}
                                  />
                                </div>
                                <span className="text-[9px] leading-none text-muted truncate w-full text-center">
                                  {point.label}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                        {forecast.quietWeekdays.length > 0 && (
                          <p className="text-xs text-ink">
                            Jours creux détectés : <strong>{forecast.quietWeekdays.join(', ')}</strong> — une
                            promotion ciblée sur ces journées peut lisser l'activité et remplir les fauteuils.
                          </p>
                        )}
                        <p className="text-[11px] text-muted">
                          Estimation basée sur les encaissements des 56 derniers jours (saisonnalité par jour de
                          semaine) : indicative, elle ne garantit pas les résultats futurs.
                        </p>
                      </>
                    ) : (
                      <p className="text-xs text-ink">
                        Pas encore assez d'historique de ventes pour établir une prévision fiable — elle
                        apparaîtra après quelques jours d'activité.
                      </p>
                    )}
                  </ElevatedCard>
                )}

                {/* Period filter & CSV report export */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <SegmentedControl
                    layoutId="dashboard-period-filter"
                    value={period}
                    onChange={setPeriod}
                    options={[
                      { value: 'all', label: 'Tout' },
                      { value: 'today', label: "Aujourd'hui" },
                      { value: '7d', label: '7 jours' },
                      { value: '30d', label: '30 jours' },
                    ]}
                  />
                  {isFeatureEnabled(entitlements, 'exports') ? (
                    <MotionButton
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        exportRowsToCsv(
                          `hairycut-ventes-${establishment.slug}.csv`,
                          ['Référence', 'Client', 'Coiffeur', 'Statut', 'Total XOF', 'Encaissé XOF', 'Date'],
                          filteredTickets.map((t) => [
                            t.reference,
                            t.customerName,
                            t.stylistName ?? 'Comptoir',
                            t.status,
                            t.totalXof,
                            t.paidXof,
                            t.paidAt ?? t.createdAt,
                          ])
                        );
                        onNotify('Rapport des ventes exporté en CSV.', 'success');
                      }}
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export ventes CSV
                    </MotionButton>
                  ) : isOwnerOperator ? (
                    <MotionButton
                      variant="secondary"
                      size="sm"
                      title="Exports CSV — inclus dans le plan Pro"
                      onClick={() => {
                        setSection('settings');
                        onNotify('Les exports CSV sont inclus dans le plan Pro.', 'info');
                      }}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      Export ventes CSV
                    </MotionButton>
                  ) : null}
                </div>

                {/* KPI Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-ink">Encaissements réels</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums text-ink">
                      {formatXof(collectedCash)}
                    </p>
                    <p className="mt-1 text-xs text-ink">
                      {paidTickets.length} tickets soldés · distinct du facturé
                    </p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-ink">CA facturé</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">
                      {formatXof(billedRevenue)}
                    </p>
                    <p className="mt-1 text-xs text-ink">
                      Dépenses : {formatXof(totalExpenses)}
                    </p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5" onClick={() => setSection('calendar')}>
                    <p className="text-xs text-ink">Rendez-vous du jour</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">
                      {todayBookingsCount}
                    </p>
                    <p className="mt-1 text-xs text-ink">Voir le calendrier →</p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5" onClick={() => setSection('inventory')}>
                    <p className="text-xs text-ink">Alertes stock faible</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">
                      {lowStockCount}
                    </p>
                    <p className="mt-1 text-xs text-ink">
                      {lowStockCount > 0 ? 'Réapprovisionnement conseillé' : 'Niveaux optimaux'}
                    </p>
                  </ElevatedCard>
                </div>

                {/* Chart + Recent Activity */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <ElevatedCard interactive={false} className="lg:col-span-7 p-6">
                    <h2 className="text-base font-bold mb-1">Performance encaissements par coiffeur</h2>
                    <p className="text-xs text-ink mb-5">
                      Montants encaissés en FCFA sur les tickets payés
                    </p>
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chartData}>
                          <CartesianGrid strokeDasharray="3 3" stroke={themeVar('--hc-border')} />
                          <XAxis dataKey="name" stroke={themeVar('--hc-border-strong')} fontSize={12} tick={{ fill: themeVar('--hc-muted') }} />
                          <YAxis stroke={themeVar('--hc-border-strong')} fontSize={12} tick={{ fill: themeVar('--hc-muted') }} width={44} tickFormatter={(v) => { const n = Number(v); return n >= 1000000 ? `${(n / 1000000).toFixed(1).replace(/\.0$/, '')}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`; }} />
                          <Tooltip
                            cursor={{ fill: themeVar('--hc-surface-2'), fillOpacity: 0.55 }}
                            formatter={(val) => formatXof(Number(val))}
                            contentStyle={{
                              backgroundColor: themeVar('--hc-surface'),
                              color: themeVar('--hc-ink'),
                              border: `1.5px solid ${themeVar('--hc-border-strong')}`,
                              borderRadius: '10px',
                              fontSize: '12px',
                            }}
                          />
                          <Bar dataKey="total" fill={themeVar('--hc-chart-revenue')} radius={[6, 6, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </ElevatedCard>

                  <ElevatedCard interactive={false} className="lg:col-span-5 p-6">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="text-base font-bold">Derniers tickets</h2>
                      <MotionButton variant="ghost" size="sm" onClick={() => setSection('tickets')}>
                        Tout voir
                      </MotionButton>
                    </div>
                    <div className="space-y-3">
                      {estTickets.slice(0, 5).map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center justify-between gap-3 py-2.5 border-b border-line last:border-0 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold truncate">
                              {t.reference} · {t.customerName}
                            </p>
                            <p className="text-xs text-ink">
                              {t.stylistName ?? 'Comptoir'} · {t.status}
                            </p>
                          </div>
                          <span className="font-mono font-bold tabular-nums shrink-0">
                            {formatXof(t.totalXof)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </ElevatedCard>
                </div>
              </div>
            )}

            {section === 'pos' && (
              <SalonPosView
                db={db}
                establishment={establishment}
                operatorName={activeOperator.fullName}
                operatorRole={activeOperator.role}
                operatorStaff={activeStaffMember}
                onUpdateDb={onUpdateDb}
                onNotify={onNotify}
                authToken={userToken ?? null}
                onServerSynced={onRefreshServerState}
              />
            )}

            {section === 'tickets' && (
              <ElevatedCard interactive={false} className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm">
                    <thead className="bg-surface-2 text-left text-xs font-semibold uppercase tracking-wide text-muted border-b border-line">
                      <tr>
                        <th className="px-5 py-3 font-semibold">Référence</th>
                        <th className="px-5 py-3 font-semibold">Client</th>
                        <th className="px-5 py-3 font-semibold">Coiffeur</th>
                        <th className="px-5 py-3 font-semibold">Statut</th>
                        <th className="px-5 py-3 font-semibold text-right">Total</th>
                        <th className="px-5 py-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {estTickets.map((t) => (
                        <tr key={t.id} className="hover:bg-surface-2">
                          <td className="px-5 py-3 font-mono font-semibold">{t.reference}</td>
                          <td className="px-5 py-3">{t.customerName}</td>
                          <td className="px-5 py-3 text-xs text-ink">
                            {t.stylistName ?? 'Comptoir'}
                          </td>
                          <td className="px-5 py-3 text-xs font-semibold">
                            {t.status === 'paid'
                              ? 'Payé'
                              : t.status === 'refunded'
                              ? 'Remboursé'
                              : t.status}
                          </td>
                          <td className="px-5 py-3 font-mono font-bold tabular-nums text-right">
                            {formatXof(t.totalXof)}
                          </td>
                          <td className="px-5 py-3 text-right">
                            {t.status === 'paid' && (
                              <MotionButton
                                variant="secondary"
                                size="sm"
                                onClick={() => setRefundTargetId(t.id)}
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Rembourser
                              </MotionButton>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </ElevatedCard>
            )}

            {section === 'calendar' && (
              <SalonCalendarView
                db={db}
                establishment={establishment}
                operatorName={activeOperator.fullName}
                onUpdateDb={onUpdateDb}
                onNotify={onNotify}
                authToken={userToken ?? null}
                onServerSynced={onRefreshServerState}
              />
            )}

            {section === 'services' && (
              <div className="space-y-5">
                <div className="flex justify-end">
                  <MotionButton variant="accent" onClick={() => setNewServiceOpen(true)}>
                    <Plus className="w-4 h-4" />
                    Nouvelle prestation
                  </MotionButton>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {estServices.map((s) => (
                    <ElevatedCard key={s.id} className="p-5 flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-center justify-between text-xs text-ink">
                          <span>{s.category} · {s.durationMin} min</span>
                          <span className={s.active ? 'text-ink font-semibold' : 'text-ink'}>
                            {s.active ? 'Actif' : 'Inactif'}
                          </span>
                        </div>
                        <h3 className="mt-1 font-bold text-base">{s.name}</h3>
                        <p className="mt-1 text-xs text-ink">{s.description}</p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-line">
                        <p className="font-mono font-extrabold tabular-nums text-lg">
                          {formatXof(s.priceXof)}
                        </p>
                        <MotionButton
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            onUpdateDb(toggleServiceActive(db, s.id));
                            onNotify(`${s.name} ${s.active ? 'désactivée' : 'activée'}.`, 'info');
                          }}
                        >
                          {s.active ? 'Désactiver' : 'Activer'}
                        </MotionButton>
                      </div>
                    </ElevatedCard>
                  ))}
                </div>
              </div>
            )}

            {section === 'customers' && (
              <div className="space-y-5">
                <div className="flex justify-end">
                  <MotionButton variant="accent" onClick={() => setNewCustomerOpen(true)}>
                    <Plus className="w-4 h-4" />
                    Nouveau client
                  </MotionButton>
                </div>
                <ElevatedCard interactive={false} className="overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-sm">
                      <thead className="bg-surface-2 text-left text-xs font-semibold uppercase tracking-wide text-muted border-b border-line">
                        <tr>
                          <th className="px-5 py-3 font-semibold">Client</th>
                          <th className="px-5 py-3 font-semibold">Téléphone</th>
                          <th className="px-5 py-3 font-semibold text-right">Visites</th>
                          <th className="px-5 py-3 font-semibold text-right">Fidélité</th>
                          <th className="px-5 py-3 font-semibold text-right">Total dépensé</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {estCustomers.map((c) => (
                          <tr key={c.id} className="hover:bg-surface-2">
                            <td className="px-5 py-3">
                              <p className="font-semibold">{c.fullName}</p>
                              <p className="text-xs text-ink">{c.notes}</p>
                            </td>
                            <td className="px-5 py-3 font-mono text-xs">{c.phone}</td>
                            <td className="px-5 py-3 font-mono tabular-nums text-right">{c.totalVisits}</td>
                            <td className="px-5 py-3 font-mono tabular-nums text-right text-ink">
                              {c.loyaltyPoints} pts
                            </td>
                            <td className="px-5 py-3 font-mono font-bold tabular-nums text-right">
                              {formatXof(c.totalSpentXof)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </ElevatedCard>
              </div>
            )}

            {section === 'team' && (
              <div className="space-y-5">
                {/* Comptes utilisateurs Gérants (invitations) — distincts des opérateurs PIN */}
                <ManagerAccountsPanel
                  organizationId={organization?.id ?? establishment.organizationId}
                  establishment={establishment}
                  userToken={userToken ?? null}
                  isOwner={isOwnerOperator}
                  entitlements={entitlements}
                  onNotify={onNotify}
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold">Opérateurs locaux (connexion PIN)</h3>
                    <p className="text-xs text-ink mt-0.5">
                      Profils de caisse propres à cet établissement — quota du plan {currentPlan?.name} (organisation) :{' '}
                      {entitlements.quotas ? `${entitlements.quotas.usedStaff} / ${entitlements.quotas.maxStaff}` : `${estStaff.length} / ${currentPlan?.maxStaff ?? 6}`} collaborateurs actifs
                    </p>
                  </div>
                  <PlanQuotaGate entitlements={entitlements} quota="maxStaff">
                    {({ available, reason }) => (
                      <div className="text-right">
                        <MotionButton variant="accent" disabled={!available} onClick={() => setNewStaffOpen(true)}>
                          <Plus className="w-4 h-4" />
                          Ajouter un opérateur PIN
                        </MotionButton>
                        {!available && reason && <p className="text-[11px] text-danger mt-1">{reason}</p>}
                      </div>
                    )}
                  </PlanQuotaGate>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {estStaff.map((m) => (
                    <ElevatedCard key={m.id} className="p-5 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-ink">
                          {ESTABLISHMENT_ROLE_LABELS[m.role]}
                        </span>
                        <span className={m.pinLocked ? 'text-ink font-semibold' : 'text-ink'}>
                          {m.pinLocked ? 'PIN bloqué' : 'Actif'}
                        </span>
                      </div>
                      <h3 className="text-base font-bold">{m.fullName}</h3>
                      <p className="text-xs text-ink">{m.specialty}</p>
                      <p className="text-xs font-mono text-ink">
                        Comm. prestations : {m.serviceCommissionRate}% · produits : {m.productCommissionRate}%
                      </p>
                      {m.pinLocked && (
                        <MotionButton
                          variant="secondary"
                          size="sm"
                          onClick={() => handleUnlockTeamPin(m.id, m.fullName)}
                        >
                          Déverrouiller PIN
                        </MotionButton>
                      )}
                      {m.role === 'manager' && activeOperator.role === 'owner' && (
                        <MotionButton
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setManagerPermStaffId(m.id);
                            setManagerPermSelection(getEffectivePermissions(m.role, m));
                          }}
                        >
                          <ShieldCheck className="w-4 h-4" /> Accès du gérant
                        </MotionButton>
                      )}
                      {m.role === 'manager' && Array.isArray(m.customPermissions) && (
                        <p className="text-[11px] text-ink">
                          Accès définis par le propriétaire : {m.customPermissions.length} fonctionnalité
                          {m.customPermissions.length > 1 ? 's' : ''}
                        </p>
                      )}
                    </ElevatedCard>
                  ))}
                </div>

                {/* Performances d'équipe avancées (plan Pro+) */}
                <FeatureGate
                  feature="team.advanced"
                  entitlements={entitlements}
                  role={activeOperator.role}
                  plans={db.plans}
                  onUpgrade={() => setSection('settings')}
                >
                  <ElevatedCard interactive={false} className="p-5 space-y-3">
                    <h3 className="text-sm font-bold">Performances des opérateurs — {establishment.name}</h3>
                    {teamPerformance.length === 0 ? (
                      <p className="text-xs text-ink">Aucun ticket soldé pour le moment.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {teamPerformance.slice(0, 8).map((row) => (
                          <div key={row.staffId || row.fullName} className="flex flex-wrap items-center justify-between gap-2 text-sm py-1.5 border-b border-line last:border-0">
                            <span>
                              <span className="font-semibold">{row.fullName}</span>
                              <span className="text-xs text-ink ml-2">{ESTABLISHMENT_ROLE_LABELS[row.role as EstablishmentRole] ?? row.role}</span>
                            </span>
                            <span className="font-mono tabular-nums text-xs text-ink">
                              {row.paidTickets} ticket(s) · {formatXof(row.collectedXof)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </ElevatedCard>
                </FeatureGate>
              </div>
            )}

            {section === 'gallery' && (
              <SalonGalleryPanel
                organizationId={organization?.id ?? establishment.organizationId}
                establishment={establishment}
                userToken={userToken ?? null}
                entitlements={entitlements}
                operatorRole={activeOperator.role}
                plans={db.plans}
                staff={db.staff}
                onUpgrade={() => setSection('settings')}
                onNotify={onNotify}
              />
            )}

            {section === 'inventory' && (
              <div className="space-y-6">
                {lowStockProducts.length > 0 && (
                  <ElevatedCard interactive={false} className="p-5 border-[1.5px] border-danger">
                    <h3 className="font-bold flex items-center gap-2">
                      <AlertTriangle className="w-5 h-5 text-danger shrink-0" />
                      Alertes stock ({lowStockProducts.length})
                    </h3>
                    <p className="text-xs text-muted mt-1">
                      Produits en rupture ou sous leur seuil : réapprovisionnez avant de perdre des ventes.
                    </p>
                    <ul className="divide-y divide-line mt-3">
                      {lowStockProducts.map(({ product, level }) => (
                        <li key={product.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-semibold text-sm truncate flex items-center gap-2">
                              {product.name}
                              {level === 'out' ? (
                                <span className="shrink-0 rounded-full border border-danger px-2 py-0.5 text-[10px] font-bold text-danger">
                                  Rupture
                                </span>
                              ) : (
                                <span className="shrink-0 rounded-full border border-warning px-2 py-0.5 text-[10px] font-bold text-warning">
                                  Stock bas
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-muted font-mono tabular-nums">
                              {product.stockQty} restant(s) · seuil {product.lowStockThreshold}
                            </p>
                          </div>
                          <MotionButton
                            variant="secondary"
                            size="sm"
                            onClick={() => setStockModalProductId(product.id)}
                          >
                            Réapprovisionner
                          </MotionButton>
                        </li>
                      ))}
                    </ul>
                  </ElevatedCard>
                )}
                <ElevatedCard interactive={false} className="overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-sm">
                      <thead className="bg-surface-2 text-left text-xs font-semibold uppercase tracking-wide text-muted border-b border-line">
                        <tr>
                          <th className="px-5 py-3 font-semibold">Produit</th>
                          <th className="px-5 py-3 font-semibold">Catégorie</th>
                          <th className="px-5 py-3 font-semibold text-right">Stock</th>
                          <th className="px-5 py-3 font-semibold text-right">Seuil</th>
                          <th className="px-5 py-3 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {estProducts.map((p) => {
                          const level = stockAlertLevel(p.stockQty, p.lowStockThreshold);
                          return (
                            <tr key={p.id}>
                              <td className="px-5 py-3 font-semibold">
                                <span className="flex items-center gap-2">
                                  {p.name}
                                  {level === 'out' && (
                                    <span className="shrink-0 rounded-full border border-danger px-2 py-0.5 text-[10px] font-bold text-danger">
                                      Rupture
                                    </span>
                                  )}
                                  {level === 'low' && (
                                    <span className="shrink-0 rounded-full border border-warning px-2 py-0.5 text-[10px] font-bold text-warning">
                                      Stock bas
                                    </span>
                                  )}
                                </span>
                              </td>
                              <td className="px-5 py-3 text-xs text-ink">{p.category}</td>
                              <td
                                className={`px-5 py-3 font-mono font-bold tabular-nums text-right ${
                                  level === 'out'
                                    ? 'text-danger'
                                    : level === 'low'
                                      ? 'text-warning'
                                      : 'text-ink'
                                }`}
                              >
                                {p.stockQty}
                              </td>
                              <td className="px-5 py-3 font-mono tabular-nums text-right text-ink">
                                {p.lowStockThreshold}
                              </td>
                              <td className="px-5 py-3 text-right">
                                <MotionButton variant="secondary" size="sm" onClick={() => setStockModalProductId(p.id)}>
                                  Mouvement
                                </MotionButton>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </ElevatedCard>

                <FeatureGate
                  feature="inventory.advanced"
                  entitlements={entitlements}
                  role={activeOperator.role}
                  plans={db.plans}
                  onUpgrade={() => setSection('settings')}
                >
                <ElevatedCard interactive={false} className="p-5">
                  <h3 className="text-sm font-bold mb-3">Journal des mouvements de stock</h3>
                  <div className="space-y-2">
                    {estMovements.slice(0, 8).map((m) => (
                      <div key={m.id} className="flex items-center justify-between text-xs py-2 border-b border-line last:border-0">
                        <div>
                          <span className="font-semibold">{m.productName}</span>
                          <span className="mx-2 text-ink">·</span>
                          <span className="text-ink">{m.reason}</span>
                        </div>
                        <span className={`font-mono font-bold tabular-nums ${m.deltaQty > 0 ? 'text-ink' : 'text-ink'}`}>
                          {m.deltaQty > 0 ? `+${m.deltaQty}` : m.deltaQty} → {m.resultingQty}
                        </span>
                      </div>
                    ))}
                  </div>
                </ElevatedCard>
                </FeatureGate>
              </div>
            )}

            {section === 'finance' && (
              <SalonFinanceView
                db={db}
                establishment={establishment}
                operatorName={activeOperator.fullName}
                operatorRole={activeOperator.role}
                onUpdateDb={onUpdateDb}
                onNotify={onNotify}
                authToken={userToken ?? null}
                onServerSynced={onRefreshServerState}
              />
            )}

            {section === 'boutique' && (
              <FeatureGate
                feature="marketplace"
                entitlements={entitlements}
                role={activeOperator.role}
                plans={db.plans}
                onUpgrade={() => setSection('settings')}
              >
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold">Mes produits &amp; commandes boutique</h2>
                    <p className="text-xs text-ink mt-0.5">
                      Chaque produit soumis est vérifié par le webmaster. Majoration publique : +{markupPercent}% (livraison &amp; encaissement espèces coordonnés par la plateforme).
                    </p>
                  </div>
                  <MotionButton variant="accent" onClick={() => setNewProductOpen(true)}>
                    <Plus className="w-4 h-4" />
                    Soumettre un produit
                  </MotionButton>
                </div>

                <ElevatedCard className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold">Statistiques de ma boutique</h3>
                      <p className="text-xs text-ink mt-0.5">
                        Ventes nettes hors annulations et remboursements, retours et avis — période :{' '}
                        {MARKETPLACE_STATS_PERIOD_LABELS_FR[vendorStats.period].toLowerCase()}.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {(Object.keys(MARKETPLACE_STATS_PERIOD_LABELS_FR) as MarketplaceStatsPeriod[]).map(
                        (periodKey) => (
                          <MotionButton
                            key={periodKey}
                            size="sm"
                            variant={vendorStatsPeriod === periodKey ? 'accent' : 'secondary'}
                            onClick={() => setVendorStatsPeriod(periodKey)}
                          >
                            {MARKETPLACE_STATS_PERIOD_LABELS_FR[periodKey]}
                          </MotionButton>
                        )
                      )}
                      <MotionButton
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const report = buildMarketplaceStatsReportRows(vendorStats);
                          exportRowsToCsv(
                            `hairycut-statistiques-boutique-${vendorStatsPeriod}-${todayIsoDate()}.csv`,
                            report.headers,
                            report.rows
                          );
                          onNotify('Statistiques boutique exportées en CSV.', 'success');
                        }}
                      >
                        <Download className="w-3.5 h-3.5" /> Export CSV
                      </MotionButton>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
                    {[
                      { label: 'Ventes nettes', value: formatXof(vendorStats.netSalesXof) },
                      { label: 'Net vendeur', value: formatXof(vendorStats.vendorNetXof) },
                      { label: 'Commission plateforme', value: formatXof(vendorStats.commissionXof) },
                      { label: 'Panier moyen', value: formatXof(vendorStats.averageBasketXof) },
                      { label: 'Articles vendus', value: String(vendorStats.itemsSold) },
                      { label: 'Sous-commandes vendues', value: String(vendorStats.soldSubOrders) },
                    ].map((tile) => (
                      <div key={tile.label} className="rounded-xl bg-surface px-4 py-3">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-muted">{tile.label}</p>
                        <p className="mt-1 font-mono font-bold tabular-nums">{tile.value}</p>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
                    <span>
                      Annulations : <strong>{vendorStats.cancelledCount}</strong> ({vendorStats.cancellationRatePercent} %)
                    </span>
                    <span>
                      Retours acceptés : <strong>{vendorStats.returns.approved}</strong> — taux de retour{' '}
                      <strong>{vendorStats.returnRatePercent} %</strong> ({vendorStats.deliveredEverCount} livrées)
                    </span>
                    <span>
                      Remboursé : <strong>{formatXof(vendorStats.refundedXof)}</strong>
                    </span>
                    <span className={vendorStats.returns.pending > 0 ? 'text-warning font-semibold' : undefined}>
                      En attente de décision : <strong>{vendorStats.returns.pending}</strong>
                    </span>
                    <span>
                      Avis clients :{' '}
                      <strong>
                        {vendorStats.reviewCount > 0
                          ? `${vendorStats.ratingAverage.toFixed(1).replace('.', ',')}/5`
                          : '—'}
                      </strong>{' '}
                      ({vendorStats.reviewCount} avis)
                    </span>
                  </div>

                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-muted mb-2">
                      Ventes nettes quotidiennes — {vendorStats.daily[0]?.label ?? ''} →{' '}
                      {vendorStats.daily[vendorStats.daily.length - 1]?.label ?? ''}
                    </p>
                    <div
                      className="flex items-stretch gap-1 h-36 rounded-xl bg-surface px-3 pt-3 pb-2"
                      role="img"
                      aria-label={`Graphique des ventes nettes quotidiennes : ${formatXof(vendorStats.daily.reduce((sum, d) => sum + d.netSalesXof, 0))} sur la période affichée`}
                    >
                      {vendorStats.daily.map((day) => (
                        <div
                          key={day.date}
                          className="flex-1 min-w-0 flex flex-col items-center justify-end"
                          title={`${day.label} · Ventes nettes : ${formatXof(day.netSalesXof)} · ${day.subOrders} sous-commande(s)`}
                        >
                          <div className="flex-1 w-full flex items-end">
                            <div
                              className="w-full rounded-t-md bg-primary"
                              style={{
                                height: `${Math.max(2, Math.round((day.netSalesXof / vendorStatsDailyMax) * 100))}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-xl bg-surface p-4">
                      <p className="text-xs font-bold uppercase tracking-wide text-muted mb-2">Meilleures ventes</p>
                      {vendorStats.topProducts.length === 0 ? (
                        <p className="text-xs text-ink">Aucune vente nette sur la période.</p>
                      ) : (
                        <ul className="space-y-1.5 text-sm">
                          {vendorStats.topProducts.slice(0, 5).map((product) => (
                            <li key={product.productId} className="flex items-center justify-between gap-2">
                              <span className="truncate">
                                {product.productName}
                                <span className="text-muted"> · {product.qtySold} vendu(s)</span>
                                {product.returnedQty > 0 && (
                                  <span className="text-warning"> · {product.returnedQty} retourné(s)</span>
                                )}
                              </span>
                              <span className="font-mono font-semibold tabular-nums shrink-0">
                                {formatXof(product.revenueXof)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="rounded-xl bg-surface p-4">
                      <p className="text-xs font-bold uppercase tracking-wide text-muted mb-2">Motifs de retour fréquents</p>
                      {vendorStats.topReturnReasons.length === 0 ? (
                        <p className="text-xs text-ink">Aucun retour sur la période.</p>
                      ) : (
                        <ul className="space-y-1.5 text-sm">
                          {vendorStats.topReturnReasons.slice(0, 5).map((entry) => (
                            <li key={entry.reason} className="flex items-center justify-between gap-2">
                              <span className="truncate">{entry.reason}</span>
                              <span className="font-mono font-semibold tabular-nums shrink-0">× {entry.count}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </ElevatedCard>

                <ElevatedCard className="p-5 space-y-4">
                  <div>
                    <h3 className="text-base font-bold">Mes codes promo</h3>
                    <p className="text-xs text-ink mt-0.5">
                      Ces codes ne s’appliquent qu’à vos articles. La remise est partagée au prorata entre
                      commission plateforme et votre net vendeur.
                    </p>
                  </div>

                  <form onSubmit={handleCreateCoupon} className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div>
                      <label className={LABEL_CLASS}>Code (vide = généré)</label>
                      <input
                        className={INPUT_CLASS}
                        value={couponForm.code}
                        maxLength={24}
                        onChange={(e) => setCouponForm((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))}
                        placeholder="Ex. COCO20"
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Type</label>
                      <select
                        className={INPUT_CLASS}
                        value={couponForm.kind}
                        onChange={(e) => setCouponForm((prev) => ({ ...prev, kind: e.target.value as 'percent' | 'fixed' }))}
                      >
                        <option value="percent">Pourcentage (%)</option>
                        <option value="fixed">Montant fixe (XOF)</option>
                      </select>
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>{couponForm.kind === 'percent' ? 'Pourcentage' : 'Montant (XOF)'}</label>
                      <input
                        className={INPUT_CLASS}
                        type="number"
                        min={couponForm.kind === 'percent' ? 1 : 1}
                        max={couponForm.kind === 'percent' ? 90 : undefined}
                        required
                        value={couponForm.value}
                        onChange={(e) => setCouponForm((prev) => ({ ...prev, value: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Plafond remise (XOF, optionnel)</label>
                      <input
                        className={INPUT_CLASS}
                        type="number"
                        min={0}
                        value={couponForm.maxDiscountXof}
                        onChange={(e) => setCouponForm((prev) => ({ ...prev, maxDiscountXof: e.target.value }))}
                        placeholder="Aucun"
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Sous-total min (XOF)</label>
                      <input
                        className={INPUT_CLASS}
                        type="number"
                        min={0}
                        value={couponForm.minSubtotalXof}
                        onChange={(e) => setCouponForm((prev) => ({ ...prev, minSubtotalXof: e.target.value }))}
                        placeholder="0"
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Expire le (optionnel)</label>
                      <input
                        className={INPUT_CLASS}
                        type="date"
                        value={couponForm.expiresDate}
                        onChange={(e) => setCouponForm((prev) => ({ ...prev, expiresDate: e.target.value }))}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Limite d’utilisations</label>
                      <input
                        className={INPUT_CLASS}
                        type="number"
                        min={1}
                        value={couponForm.usageLimit}
                        onChange={(e) => setCouponForm((prev) => ({ ...prev, usageLimit: e.target.value }))}
                        placeholder="Illimité"
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Note interne</label>
                      <input
                        className={INPUT_CLASS}
                        value={couponForm.description}
                        maxLength={120}
                        onChange={(e) => setCouponForm((prev) => ({ ...prev, description: e.target.value }))}
                        placeholder="Ex. Soldes d’hiver"
                      />
                    </div>
                    <div className="col-span-2 md:col-span-4">
                      <MotionButton type="submit" variant="accent" size="sm">
                        Créer le code promo
                      </MotionButton>
                    </div>
                  </form>

                  {establishmentCoupons.length === 0 ? (
                    <p className="text-xs text-ink">Aucun code promo pour le moment.</p>
                  ) : (
                    <ul className="space-y-2">
                      {establishmentCoupons.map((coupon) => (
                        <li
                          key={coupon.id}
                          className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-surface border border-line"
                        >
                          <div>
                            <p className="text-sm">
                              <span className="font-mono font-bold">{coupon.code}</span> · {describeCoupon(coupon)}
                            </p>
                            <p className="text-xs text-muted mt-0.5">
                              Utilisé {coupon.usedCount}
                              {coupon.usageLimit ? ` / ${coupon.usageLimit}` : ''} fois
                              {coupon.expiresAt ? ` · expire le ${coupon.expiresAt.slice(0, 10)}` : ''}
                              {coupon.description ? ` · ${coupon.description}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className={`text-xs font-semibold ${coupon.active ? 'text-success' : 'text-danger'}`}>
                              {coupon.active ? 'Actif' : 'Désactivé'}
                            </span>
                            <MotionButton size="sm" variant="secondary" onClick={() => handleToggleCoupon(coupon.id, !coupon.active)}>
                              {coupon.active ? 'Désactiver' : 'Activer'}
                            </MotionButton>
                            <MotionButton size="sm" variant="danger" onClick={() => handleDeleteCoupon(coupon.id)}>
                              Supprimer
                            </MotionButton>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </ElevatedCard>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {estProducts.map((p) => {
                    const pricing = computeMarketplacePrice(p.promoPriceXof ?? p.priceXof, markupPercent);
                    const statusLabel =
                      p.moderationStatus === 'approved'
                        ? 'En ligne'
                        : p.moderationStatus === 'pending'
                        ? 'En attente webmaster'
                        : p.moderationStatus === 'rejected'
                        ? 'Refusé'
                        : 'Suspendu';
                    const statusClass =
                      p.moderationStatus === 'approved'
                        ? 'text-ink'
                        : p.moderationStatus === 'pending'
                        ? 'text-ink'
                        : 'text-ink';
                    return (
                      <ElevatedCard key={p.id} className="overflow-hidden flex flex-col">
                        <div className="aspect-[16/10] w-full bg-surface overflow-hidden">
                          <SafeImage src={p.imageUrl} alt={p.name} className="w-full h-full" />
                        </div>
                        <div className="p-4 flex-1 flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-ink truncate">{p.category}</span>
                            <span className={`font-semibold shrink-0 ${statusClass}`}>{statusLabel}</span>
                          </div>
                          <h3 className="font-bold text-sm">{p.name}</h3>
                          <p className="text-xs text-ink line-clamp-2 flex-1">
                            {p.description}
                          </p>
                          {p.rejectionReason && (
                            <p className="text-[11px] text-ink">Motif : {p.rejectionReason}</p>
                          )}
                          <div className="pt-2 border-t border-line space-y-1 text-xs font-mono tabular-nums">
                            <div className="flex justify-between">
                              <span className="text-ink">Prix salon</span>
                              <span className="font-semibold tabular-nums">{formatXof(pricing.vendorPriceXof)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-ink">Prix public (+{pricing.markupPercent}%)</span>
                              <span className="font-bold text-ink tabular-nums">{formatXof(pricing.publicPriceXof)}</span>
                            </div>
                            <p className="text-[11px] font-sans text-ink pt-0.5">
                              Stock : {p.stockQty} · {p.publishedToMarketplace ? 'Boutique en ligne' : 'Vente comptoir'}
                            </p>
                            <div className="flex gap-2 pt-2 font-sans">
                              <MotionButton
                                variant="secondary"
                                size="sm"
                                className="flex-1"
                                onClick={() => {
                                  setEditingProductId(p.id);
                                  setPrdName(p.name);
                                  setPrdCategory(p.category);
                                  setPrdDesc(p.description);
                                  setPrdPrice(p.priceXof);
                                  setPrdStock(p.stockQty);
                                  setPrdImageUrl(p.imageUrl ?? '');
                                  setPrdPublish(p.publishedToMarketplace);
                                  setPrdImageError(null);
                                  setNewProductOpen(true);
                                }}
                              >
                                <Pencil className="w-3 h-3" />
                                Modifier
                              </MotionButton>
                              <MotionButton
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                  onUpdateDb(deleteProductItem(db, p.id, establishment.id, activeOperator.fullName));
                                  onNotify(`Produit « ${p.name} » supprimé.`, 'info');
                                }}
                                aria-label={`Supprimer ${p.name}`}
                              >
                                <Trash2 className="w-3 h-3" />
                              </MotionButton>
                            </div>
                          </div>
                        </div>
                      </ElevatedCard>
                    );
                  })}
                </div>

                <ElevatedCard className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-bold">Règlements vendeur</h3>
                      <p className="text-xs text-ink mt-1">
                        Net en attente (sous-commandes livrées et encaissées) :{' '}
                        <strong>{formatXof(pendingSettlement.netPayableXof)}</strong> sur{' '}
                        {pendingSettlement.items.length} sous-commande(s)
                        {userToken ? ' — génération côté serveur.' : ' — mode démo local.'}
                      </p>
                    </div>
                    <MotionButton
                      size="sm"
                      variant="accent"
                      disabled={orderBusy || pendingSettlement.items.length === 0}
                      onClick={handleGenerateSettlement}
                    >
                      Générer le règlement
                    </MotionButton>
                  </div>
                  {userToken ? (
                    serverSettlements.length > 0 ? (
                      <ul className="text-sm space-y-1">
                        {serverSettlements.map((s) => (
                          <li key={s.id}>
                            <span className="font-mono font-semibold">{s.reference}</span> · {s.status} · net{' '}
                            {formatXof(s.netPayableXof)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-ink">Aucun règlement généré pour le moment.</p>
                    )
                  ) : localSettlements.length > 0 ? (
                    <ul className="text-sm space-y-1">
                      {localSettlements.map((s, idx) => (
                        <li key={`${s.reference}-${idx}`}>
                          <span className="font-mono font-semibold">{s.reference}</span> · net {formatXof(s.netPayableXof)} ·{' '}
                          {s.createdAt.slice(0, 10)}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-ink">Aucun règlement généré pour le moment.</p>
                  )}
                </ElevatedCard>

                {pendingReturns.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="text-base font-bold">Retours clients à traiter ({pendingReturns.length})</h3>
                    {pendingReturns.map((ret) => {
                      const retOrder = db.orders.find((o) => o.id === ret.orderId);
                      const retSub = retOrder?.subOrders.find((candidate) => candidate.id === ret.subOrderId);
                      return (
                        <ElevatedCard key={ret.id} interactive={false} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                          <div>
                            <p className="text-xs text-ink">
                              {ret.reference} · {ret.subOrderReference} · Client : {ret.customerName}
                            </p>
                            <p className="mt-1 text-sm font-semibold">
                              {retSub ? retSub.items.map((i) => `${i.qty}× ${i.productName}`).join(', ') : ''}
                            </p>
                            <p className="mt-1 text-xs text-muted">
                              Motif : {ret.reason} · demandée le {formatDateTimeFr(ret.createdAt)}
                            </p>
                            <label className="mt-2 flex items-center gap-2 text-xs">
                              <input
                                type="checkbox"
                                checked={returnRestockById[ret.id] ?? true}
                                onChange={(e) =>
                                  setReturnRestockById((prev) => ({ ...prev, [ret.id]: e.target.checked }))
                                }
                                className="w-4 h-4 accent-current"
                              />
                              Restituer le stock après retour
                            </label>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <MotionButton size="sm" variant="accent" disabled={orderBusy} onClick={() => handleDecideReturn(ret.id, 'approved')}>
                              Accepter le retour
                            </MotionButton>
                            <MotionButton size="sm" variant="danger" disabled={orderBusy} onClick={() => handleDecideReturn(ret.id, 'rejected')}>
                              Refuser
                            </MotionButton>
                          </div>
                        </ElevatedCard>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-3">
                  <h3 className="text-base font-bold">Commandes marketplace à préparer ({vendorSubOrders.length})</h3>
                  {vendorSubOrders.map(({ order, sub }) => {
                    const paid = isSubOrderPaid(db, sub.id);
                    return (
                    <ElevatedCard key={sub.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-ink">
                          {sub.reference} · Client : {order.customerName} · Net salon : {formatXof(sub.vendorNetXof)}
                          {' · '}Total public : {formatXof(sub.subtotalXof)}
                        </p>
                        <p className="mt-1 text-sm font-semibold">
                          {sub.items.map((i) => `${i.qty}× ${i.productName}`).join(', ')}
                        </p>
                        {isSubOrderAvailabilityVerified(sub) ? (
                          <p className="mt-1 text-xs font-medium text-success">
                            Disponibilité vérifiée
                            {sub.availabilityCheckedAt ? ` le ${formatDateTimeFr(sub.availabilityCheckedAt)}` : ''}
                          </p>
                        ) : sub.status === 'pending' ? (
                          <p className="mt-1 text-xs font-medium text-warning">
                            Disponibilité non vérifiée — confirmer la commande validera le stock.
                          </p>
                        ) : sub.status === 'confirmed' ? (
                          <p className="mt-1 text-xs font-medium text-warning">
                            Disponibilité non vérifiée — préparation en attente de la vérification webmaster.
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span
                          className={`text-xs font-semibold mr-2 ${
                            SUBORDER_STATUS_TEXT[sub.status] ?? 'text-muted'
                          }`}
                        >
                          {SUBORDER_STATUS_LABEL[sub.status] ?? sub.status}
                        </span>
                        {paid ? (
                          <span className="text-xs font-semibold text-success mr-2">Encaissé</span>
                        ) : (
                          <>
                            <MotionButton
                              size="sm"
                              variant="secondary"
                              disabled={orderBusy}
                              onClick={() => handleRecordSubPayment(order.id, sub.id, sub.reference, 'cash')}
                            >
                              Encaisser espèces
                            </MotionButton>
                            <MotionButton
                              size="sm"
                              variant="secondary"
                              disabled={orderBusy}
                              onClick={() => handleRecordSubPayment(order.id, sub.id, sub.reference, 'wave')}
                            >
                              Encaisser Wave
                            </MotionButton>
                          </>
                        )}
                        {sub.status === 'pending' && (
                          <MotionButton size="sm" disabled={orderBusy} onClick={() => handleAdvanceOrder(order.id, sub.id, 'confirmed')}>
                            Confirmer
                          </MotionButton>
                        )}
                        {sub.status === 'confirmed' && (
                          <MotionButton
                            size="sm"
                            disabled={orderBusy || !isSubOrderAvailabilityVerified(sub)}
                            onClick={() => handleAdvanceOrder(order.id, sub.id, 'preparing')}
                          >
                            Préparer
                          </MotionButton>
                        )}
                        {sub.status === 'preparing' && (
                          <MotionButton size="sm" variant="accent" disabled={orderBusy} onClick={() => handleAdvanceOrder(order.id, sub.id, 'ready')}>
                            Prête
                          </MotionButton>
                        )}
                        {sub.status === 'ready' && sub.fulfillmentMode === 'pickup' && (
                          <MotionButton size="sm" variant="accent" disabled={orderBusy} onClick={() => handleAdvanceOrder(order.id, sub.id, 'delivered')}>
                            Remise au client
                          </MotionButton>
                        )}
                        {sub.status === 'ready' && sub.fulfillmentMode !== 'pickup' && (
                          <MotionButton size="sm" variant="accent" disabled={orderBusy} onClick={() => handleAdvanceOrder(order.id, sub.id, 'shipped')}>
                            Expédier
                          </MotionButton>
                        )}
                        {sub.status === 'shipped' && (
                          <MotionButton size="sm" variant="primary" disabled={orderBusy} onClick={() => handleAdvanceOrder(order.id, sub.id, 'delivered')}>
                            Livrée
                          </MotionButton>
                        )}
                        {canTransitionSubOrder(sub.status, 'cancelled') &&
                          (cancelSubTargetId === sub.id ? (
                            <>
                              <span className="text-xs font-medium mr-2">Confirmer l’annulation ? Le stock sera restitué.</span>
                              <MotionButton
                                size="sm"
                                variant="danger"
                                disabled={orderBusy}
                                onClick={() => {
                                  setCancelSubTargetId(null);
                                  handleAdvanceOrder(order.id, sub.id, 'cancelled');
                                }}
                              >
                                Oui, annuler
                              </MotionButton>
                              <MotionButton size="sm" variant="secondary" disabled={orderBusy} onClick={() => setCancelSubTargetId(null)}>
                                Non
                              </MotionButton>
                            </>
                          ) : (
                            <MotionButton size="sm" variant="danger" disabled={orderBusy} onClick={() => setCancelSubTargetId(sub.id)}>
                              Annuler
                            </MotionButton>
                          ))}
                      </div>
                    </ElevatedCard>
                    );
                  })}
                </div>
              </div>
              </FeatureGate>
            )}

            {section === 'onboarding' && (
              <SalonOnboardingWizard
                db={db}
                establishment={establishment}
                operatorName={activeOperator.fullName}
                onUpdateDb={onUpdateDb}
                onNotify={onNotify}
                onComplete={() => setSection('overview')}
                authToken={userToken ?? null}
                onServerSynced={onRefreshServerState}
              />
            )}

            {section === 'queue' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-lg font-bold">File d’attente</h2>
                  <p className="text-xs text-ink mt-0.5">
                    Numérotez vos clients, appelez-les dans l’ordre et suivez les temps d’attente en temps réel.
                  </p>
                </div>
                <SalonQueueView
                  db={db}
                  establishment={establishment}
                  authToken={userToken ?? null}
                  onNotify={onNotify}
                />
              </div>
            )}

            {section === 'tasks' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-lg font-bold">Tâches récurrentes & PowerUps</h2>
                  <p className="text-xs text-ink mt-0.5">
                    Validez les routines du salon, gagnez des PowerUps ⚡ et dépensez-les pour mettre votre salon en tête
                    de la recherche publique.
                  </p>
                </div>
                <SalonTasksView
                  db={db}
                  establishment={establishment}
                  operatorId={activeOperator.id}
                  onUpdateDb={onUpdateDb}
                  onNotify={onNotify}
                />
              </div>
            )}

            {section === 'chat' && (
              <div className="space-y-6">
                <div>
                  <h2 className="text-lg font-bold">Messagerie interne</h2>
                  <p className="text-xs text-ink mt-0.5">
                    Discutez en temps réel avec le Webmaster HairyCut, votre équipe et vos clients.
                  </p>
                </div>
                <InternalChat
                  variant="salon"
                  authToken={userToken ?? null}
                  currentEstablishmentId={establishment.id}
                  staffOptions={db.staff
                    .filter((s) => s.establishmentId === establishment.id && s.userId)
                    .map((s) => ({ userId: s.userId as string, name: s.fullName }))}
                  onNotify={onNotify}
                  onUnreadChange={setChatUnread}
                />
              </div>
            )}

            {section === 'settings' && (
              <div className="space-y-6">
                {/* Personalization Forms */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <ElevatedCard interactive={false} className="lg:col-span-7 p-6 space-y-4">
                    <div>
                      <h2 className="text-lg font-bold">Personnaliser mon salon</h2>
                      <p className="text-xs text-ink">
                        Modifiez l’identité, le nombre de chaises et les publics accueillis par votre établissement.
                      </p>
                    </div>
                    <form
                      className="space-y-4"
                      onSubmit={(e) => {
                        e.preventDefault();
                        onUpdateDb(
                          updateEstablishmentProfile(
                            db,
                            establishment.id,
                            {
                              name: setName,
                              description: setDesc,
                              phone: setPhone,
                              email: setEmail,
                              commune: setCommune,
                              address: setAddress,
                              seatCount: setSeatCount,
                              audiences: setAudiences,
                              serviceCategories: setCategories,
                              isPublished: setPublished,
                            },
                            activeOperator.fullName
                          )
                        );
                        onNotify('Paramètres du salon mis à jour.', 'success');
                      }}
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className={LABEL_CLASS}>Nom du salon</label>
                          <input value={setName} onChange={(e) => setSetName(e.target.value)} required className={INPUT_CLASS} />
                        </div>
                        <div>
                          <label className={LABEL_CLASS}>Commune</label>
                          <select value={setCommune} onChange={(e) => setSetCommune(e.target.value)} className={INPUT_CLASS}>
                            <option value="Cocody">Cocody</option>
                            <option value="Le Plateau">Le Plateau</option>
                            <option value="Marcory">Marcory</option>
                            <option value="Yopougon">Yopougon</option>
                            <option value="Treichville">Treichville</option>
                            <option value="Koumassi">Koumassi</option>
                            <option value="Abobo">Abobo</option>
                            <option value="Port-Bouët">Port-Bouët</option>
                          </select>
                        </div>
                        <div>
                          <label className={LABEL_CLASS}>Téléphone</label>
                          <input value={setPhone} onChange={(e) => setSetPhone(e.target.value)} required className={INPUT_CLASS} />
                        </div>
                        <div>
                          <label className={LABEL_CLASS}>E-mail</label>
                          <input type="email" value={setEmail} onChange={(e) => setSetEmail(e.target.value)} className={INPUT_CLASS} />
                        </div>
                        <div className="sm:col-span-2">
                          <label className={LABEL_CLASS}>Adresse complète</label>
                          <input value={setAddress} onChange={(e) => setSetAddress(e.target.value)} required className={INPUT_CLASS} />
                        </div>
                        <div className="sm:col-span-2">
                          <label className={LABEL_CLASS}>Description affichée aux clients</label>
                          <textarea rows={2} value={setDesc} onChange={(e) => setSetDesc(e.target.value)} className={INPUT_CLASS} />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                        <div>
                          <label className={LABEL_CLASS}>Nombre de chaises</label>
                          <input
                            type="number"
                            min={1}
                            max={30}
                            value={setSeatCount}
                            onChange={(e) => setSetSeatCount(Number(e.target.value) || 1)}
                            className={`${INPUT_CLASS} font-mono`}
                          />
                        </div>
                        <div>
                          <label className={LABEL_CLASS}>Clientèle accueillie</label>
                          <div className="flex flex-wrap gap-2 mt-1">
                            {(
                              [
                                ['homme', 'Homme'],
                                ['dame', 'Dame'],
                                ['enfant', 'Enfant'],
                              ] as [SalonAudience, string][]
                            ).map(([id, label]) => {
                              const active = setAudiences.includes(id);
                              return (
                                <button
                                  key={id}
                                  type="button"
                                  onClick={() => handleToggleSetAudience(id)}
                                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                                    active
                                      ? 'bg-primary text-on-primary border-primary'
                                      : 'border-line text-ink'
                                  }`}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <label className="flex items-center gap-2 text-sm cursor-pointer">
                        <input
                          type="checkbox"
                          checked={setPublished}
                          onChange={(e) => setSetPublished(e.target.checked)}
                        />
                        Publier mon salon sur l’annuaire client
                      </label>

                      <div className="flex flex-wrap justify-between gap-2 pt-2">
                        <MotionButton type="button" variant="secondary" size="sm" onClick={() => setSection('onboarding')}>
                          Relancer l’assistant 3 étapes
                        </MotionButton>
                        <MotionButton type="submit" variant="accent">
                          <CheckCircle2 className="w-4 h-4" />
                          Enregistrer les modifications
                        </MotionButton>
                      </div>
                    </form>
                  </ElevatedCard>

                  <ElevatedCard interactive={false} className="lg:col-span-5 p-6 space-y-4">
                    <div>
                      <h2 className="text-lg font-bold">Catégories de prestations</h2>
                      <p className="text-xs text-ink">
                        Ajustez les catégories utilisées dans vos prestations et réservations.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {setCategories.map((cat) => (
                        <span
                          key={cat}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface border border-line text-xs font-medium"
                        >
                          {cat}
                          <button
                            type="button"
                            onClick={() => {
                              const next = setCategories.filter((c) => c !== cat);
                              setSetCategories(next);
                              onUpdateDb(
                                updateEstablishmentProfile(
                                  db,
                                  establishment.id,
                                  { serviceCategories: next },
                                  activeOperator.fullName
                                )
                              );
                            }}
                            className="text-ink hover:text-ink cursor-pointer"
                            aria-label={`Supprimer ${cat}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        value={newSetCategory}
                        onChange={(e) => setNewSetCategory(e.target.value)}
                        placeholder="Nouvelle catégorie..."
                        className={`${INPUT_CLASS} py-2 text-xs`}
                      />
                      <MotionButton
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          const clean = newSetCategory.trim();
                          if (!clean) return;
                          if (setCategories.some((c) => c.toLowerCase() === clean.toLowerCase())) {
                            onNotify('Cette catégorie existe déjà.', 'info');
                            return;
                          }
                          const next = [...setCategories, clean];
                          setSetCategories(next);
                          setNewSetCategory('');
                          onUpdateDb(
                            updateEstablishmentProfile(
                              db,
                              establishment.id,
                              { serviceCategories: next },
                              activeOperator.fullName
                            )
                          );
                          onNotify('Catégorie ajoutée.', 'success');
                        }}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Ajouter
                      </MotionButton>
                    </div>
                    <div className="pt-3 border-t border-line flex items-center justify-between text-xs">
                      <span className="text-ink">{estServices.length} prestation(s) active(s)</span>
                      <MotionButton variant="ghost" size="sm" onClick={() => setSection('services')}>
                        Gérer les prestations →
                      </MotionButton>
                    </div>
                  </ElevatedCard>
                </div>

                {/* Existing SaaS subscription & establishments cards */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <ElevatedCard interactive={false} className="p-6 space-y-5">
                  <div className="space-y-2">
                    <h2 className="text-lg font-bold">Abonnement SaaS actuel</h2>
                    <p className="text-sm text-ink">
                      Organisation : <strong>{organization?.name}</strong>
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-surface space-y-1 text-sm">
                    <p className="font-bold text-base">{currentPlan?.name}</p>
                    <p className="font-mono tabular-nums">{formatXof(currentPlan?.monthlyPriceXof ?? 0)} / mois</p>
                    <p className="text-xs text-ink">
                      Max {currentPlan?.maxEstablishments} établissement(s) · {currentPlan?.maxStaff} membres · Statut : {effectiveSubscription?.status ?? organization?.subscriptionStatus}
                    </p>
                    {effectiveSubscription && (
                      <p className="text-xs">
                        {effectiveSubscription.status === 'trial' &&
                          `Essai jusqu’au ${formatDateTimeFr(effectiveSubscription.renewsAt)} (${effectiveSubscription.daysRemaining} j restant(s)).`}
                        {effectiveSubscription.status === 'active' &&
                          `Abonnement actif jusqu’au ${formatDateTimeFr(effectiveSubscription.renewsAt)}.`}
                        {effectiveSubscription.status === 'past_due' &&
                          `Renouvellement en retard : période de grâce jusqu’au ${formatDateTimeFr(effectiveSubscription.graceEndsAt)} — régularisez rapidement.`}
                        {effectiveSubscription.status === 'expired' &&
                          `Abonnement expiré le ${formatDateTimeFr(effectiveSubscription.graceEndsAt)} : accès salon suspendu tant que le paiement n’est pas validé.`}
                        {effectiveSubscription.status === 'suspended' &&
                          `Organisation suspendue par le Webmaster${organization?.suspensionReason ? ` (${organization.suspensionReason})` : ''} : accès salon bloqué.`}
                        {effectiveSubscription.status === 'cancelled' && 'Abonnement résilié : accès salon bloqué.'}
                      </p>
                    )}
                    {organization?.subscriptionPendingPlanId && (
                      <p className="text-xs rounded-lg bg-surface-2 px-3 py-2">
                        Changement de plan programmé :{' '}
                        <strong>{db.plans.find((p) => p.id === organization.subscriptionPendingPlanId)?.name ?? organization.subscriptionPendingPlanId}</strong>{' '}
                        à partir du {organization.subscriptionPendingEffectiveAt ? formatDateTimeFr(organization.subscriptionPendingEffectiveAt) : '—'}.
                        Vos données restent intactes ; seuls les quotas et fonctionnalités du nouveau plan s’appliqueront.
                      </p>
                    )}
                    {entitlements.quotas && (
                      <div className="pt-2 space-y-2">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-ink">Consommation des quotas (organisation)</p>
                        {([
                          ['Établissements', entitlements.quotas.usedEstablishments, entitlements.quotas.maxEstablishments],
                          ['Équipe (hors propriétaire)', entitlements.quotas.usedStaff, entitlements.quotas.maxStaff],
                          ['Comptes Gérants', entitlements.quotas.usedManagers, entitlements.quotas.maxManagerAccounts],
                        ] as [string, number, number][]).map(([label, used, limit]) => (
                          <div key={label}>
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-ink">{label}</span>
                              <span className="font-mono tabular-nums">{used} / {limit}</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-surface-2 mt-1 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-primary"
                                style={{ width: `${Math.min(100, limit > 0 ? Math.round((used / limit) * 100) : 0)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                        {entitlements.features.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {entitlements.features.slice(0, 10).map((feature) => (
                              <span key={feature} className="text-[11px] px-2 py-1 rounded-full bg-surface-2">
                                {FEATURE_LABELS[feature]}
                              </span>
                            ))}
                            {entitlements.features.length > 10 && (
                              <span className="text-[11px] px-2 py-1 rounded-full bg-surface-2">
                                +{entitlements.features.length - 10} autres
                              </span>
                            )}
                          </div>
                        )}
                        {entitlements.isBlocked && (
                          <p className="text-[11px] text-danger">
                            Abonnement bloqué : les fonctionnalités sont suspendues jusqu’à régularisation.
                          </p>
                        )}
                      </div>
                    )}
                    {(serverInvoices.length > 0 || db.paymentRequests.some((r) => r.organizationId === organization?.id && r.status === 'approved')) && (
                      <div className="pt-2 space-y-1.5">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-ink">Factures récentes</p>
                        {serverInvoices.length > 0
                          ? serverInvoices.slice(0, 5).map((inv) => (
                              <div key={inv.id} className="flex items-center justify-between gap-2 text-xs">
                                <span>
                                  {inv.planId} · {formatXof(inv.amountXof)} · {inv.status}
                                  {inv.paymentReference ? ` · réf. ${inv.paymentReference}` : ''}
                                </span>
                                <span className="text-ink">
                                  {inv.paidAt
                                    ? `Payée le ${formatDateTimeFr(inv.paidAt)}`
                                    : inv.dueAt
                                      ? `Échéance ${formatDateTimeFr(inv.dueAt)}`
                                      : formatDateTimeFr(inv.periodEnd)}
                                  {inv.remindersSent > 0 ? ` · ${inv.remindersSent} relance(s)` : ''}
                                </span>
                              </div>
                            ))
                          : db.paymentRequests
                              .filter((r) => r.organizationId === organization?.id && r.status === 'approved')
                              .slice(0, 5)
                              .map((r) => (
                                <div key={r.id} className="flex items-center justify-between gap-2 text-xs">
                                  <span>
                                    {r.requestedPlanId} · {formatXof(r.amountXof)} · payée
                                  </span>
                                  <span className="text-ink">réf. {r.paymentReference}</span>
                                </div>
                              ))}
                      </div>
                    )}
                  </div>

                  {organization && (
                    <div className="pt-2 border-t border-line space-y-3">
                      {(() => {
                        const orgEsts = db.establishments.filter((e) => e.organizationId === organization.id);
                        const maxEsts = currentPlan?.maxEstablishments ?? 1;
                        return (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <h3 className="text-sm font-semibold">Établissements rattachés</h3>
                                <p className="text-xs font-mono tabular-nums text-ink">
                                  Quota utilisé : {orgEsts.length} / {maxEsts}
                                </p>
                              </div>
                              <PlanQuotaGate entitlements={entitlements} quota="maxEstablishments">
                                {({ available, reason }) => (
                                  <div className="text-right">
                                    <MotionButton
                                      type="button"
                                      variant="secondary"
                                      disabled={!available}
                                      onClick={() => setNewEstOpen(true)}
                                      className="text-xs px-3 py-2"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                      Ajouter un établissement
                                    </MotionButton>
                                    {!available && reason && <p className="text-[11px] text-danger mt-1">{reason}</p>}
                                  </div>
                                )}
                              </PlanQuotaGate>
                            </div>
                            <div className="space-y-2">
                              {orgEsts.map((e) => (
                                <div
                                  key={e.id}
                                  className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-surface text-sm"
                                >
                                  <div>
                                    <p className="font-medium">{e.name}</p>
                                    <p className="text-xs text-ink">
                                      {e.commune} · {e.seatCount} sièges · {e.isPublished ? 'Publié' : 'Brouillon'}
                                    </p>
                                  </div>
                                  {e.id !== establishment.id ? (
                                    <button
                                      type="button"
                                      onClick={() => setActiveEstId(e.id)}
                                      className="text-xs font-medium text-ink hover:underline cursor-pointer"
                                    >
                                      Ouvrir
                                    </button>
                                  ) : (
                                    <span className="text-xs text-ink font-medium">Actif</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  )}
                </ElevatedCard>

                <ElevatedCard interactive={false} className="p-6 space-y-4">
                  <h2 className="text-lg font-bold">Demander une mise à niveau</h2>
                  <p className="text-xs text-ink">
                    Aucun abonnement n’est activé sans validation manuelle de la référence par le Superadmin.
                  </p>
                  <form
                    className="space-y-3"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (!organization) return;
                      if (userToken) {
                        setSubRequestBusy(true);
                        try {
                          await createSubscriptionPaymentRequestViaApi(userToken, organization.id, {
                            requestedPlanId: subPlanId,
                            provider: subProvider,
                            paymentReference: subRef,
                          });
                          setSubRef('');
                          await onRefreshServerState?.();
                          onNotify('Demande transmise au Superadmin pour vérification (API serveur).', 'success');
                        } catch (err) {
                          onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
                        } finally {
                          setSubRequestBusy(false);
                        }
                        return;
                      }
                      try {
                        onUpdateDb(
                          submitManualSubscriptionRequest(db, {
                            organizationId: organization.id,
                            requestedPlanId: subPlanId,
                            provider: subProvider,
                            paymentReference: subRef,
                          })
                        );
                        setSubRef('');
                        onNotify('Demande transmise au Superadmin pour vérification.', 'success');
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
                      }
                    }}
                  >
                    <div>
                      <label className={LABEL_CLASS}>Plan souhaité</label>
                      <select
                        value={subPlanId}
                        onChange={(e) => setSubPlanId(e.target.value as SubscriptionPlanId)}
                        className={INPUT_CLASS}
                      >
                        {db.plans.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} — {formatXof(p.monthlyPriceXof)}/mois
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Opérateur paiement</label>
                      <select
                        value={subProvider}
                        onChange={(e) => setSubProvider(e.target.value as typeof subProvider)}
                        className={INPUT_CLASS}
                      >
                        <option value="wave">Wave Côte d’Ivoire</option>
                        <option value="orange_money">Orange Money</option>
                        <option value="mtn_momo">MTN MoMo</option>
                      </select>
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Référence de transaction</label>
                      <input
                        value={subRef}
                        onChange={(e) => setSubRef(e.target.value)}
                        placeholder="Ex. WAVE-CI-884120"
                        required
                        className={INPUT_CLASS}
                      />
                    </div>
                    <MotionButton type="submit" variant="accent" className="w-full" disabled={subRequestBusy}>
                      {subRequestBusy ? 'Envoi…' : 'Soumettre pour validation'}
                    </MotionButton>
                  </form>
                </ElevatedCard>
                </div>
              </div>
            )}
          </PageTransition>
        </main>
      </div>

      {/* Operator PIN Modal */}
      <ModalDialog
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        title="Changer d’opérateur (PIN)"
        subtitle={
          connectedAccountLabel
            ? `Session par mot de passe active (${connectedAccountLabel}) : le PIN est vérifié côté serveur (verrouillage après 3 échecs).`
            : 'PIN démo : Propriétaire 1234 · Ibrahim 2222 · Mariam 3333 · Nadia (Gérante) 7777 (verrouillage après 3 échecs)'
        }
        maxWidth="max-w-sm"
      >
        <form onSubmit={handleVerifyPin} className="space-y-4">
          <div>
            <label className={LABEL_CLASS}>Opérateur</label>
            <select
              value={pinTargetStaffId}
              onChange={(e) => setPinTargetStaffId(e.target.value)}
              className={INPUT_CLASS}
            >
              {estStaff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName} ({ESTABLISHMENT_ROLE_LABELS[s.role]})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_CLASS}>Code PIN</label>
            <input
              type="password"
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="••••"
              required
              className={`${INPUT_CLASS} font-mono tracking-widest text-center text-lg`}
            />
          </div>
          <MotionButton type="submit" variant="accent" className="w-full">
            Vérifier le PIN
          </MotionButton>
        </form>
      </ModalDialog>

      {/* Manager Access Modal : l'owner choisit les fonctionnalités du gérant */}
      <ModalDialog
        open={Boolean(managerPermStaffId)}
        onClose={() => setManagerPermStaffId(null)}
        title="Accès du Gérant"
        subtitle="Cochez les fonctionnalités ouvertes au gérant. Un accès ne peut jamais dépasser la matrice du rôle Gérant (l'abonnement reste réservé au propriétaire)."
        maxWidth="max-w-lg"
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!managerPermStaffId) return;
            try {
              onUpdateDb(
                updateStaffPermissionGrants(
                  db,
                  managerPermStaffId,
                  managerPermSelection,
                  activeOperator.fullName,
                  activeOperator.role
                )
              );
              setManagerPermStaffId(null);
              onNotify('Accès du gérant mis à jour.', 'success');
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
            }
          }}
        >
          <div className="max-h-[50vh] space-y-4 overflow-y-auto pr-1">
            {[...new Set(PERMISSION_CATALOG.map((entry) => entry.group))].map((group) => (
              <div key={group}>
                <p className="text-xs font-bold uppercase tracking-wide text-ink/60">{group}</p>
                <div className="mt-1.5 space-y-1.5">
                  {PERMISSION_CATALOG.filter((entry) => entry.group === group).map((entry) => {
                    const withinRole = ROLE_PERMISSION_MATRIX.manager.includes(entry.permission);
                    const checked = managerPermSelection.includes(entry.permission);
                    return (
                      <label
                        key={entry.permission}
                        className={`flex items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink ${
                          withinRole ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-primary"
                          checked={checked}
                          disabled={!withinRole}
                          onChange={(e) =>
                            setManagerPermSelection((prev) =>
                              e.target.checked
                                ? [...prev, entry.permission]
                                : prev.filter((p) => p !== entry.permission)
                            )
                          }
                        />
                        <span className="flex-1">{entry.label}</span>
                        {!withinRole && (
                          <span className="text-[10px] font-medium text-ink/60">Hors rôle Gérant</span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setManagerPermStaffId(null)}>
              Annuler
            </MotionButton>
            <MotionButton type="submit" variant="accent">
              Enregistrer les accès
            </MotionButton>
          </div>
        </form>
      </ModalDialog>

      {/* Refund Modal */}
      <ModalDialog open={Boolean(refundTargetId)} onClose={() => setRefundTargetId(null)} title="Rembourser le ticket" maxWidth="max-w-md">
        <form onSubmit={handleRefund} className="space-y-4">
          <p className="text-xs text-ink">
            Un ticket payé n’est jamais supprimé. Le remboursement génère une écriture tracée et réintègre les produits en stock.
          </p>
          <div>
            <label className={LABEL_CLASS}>Motif obligatoire</label>
            <input value={refundReason} onChange={(e) => setRefundReason(e.target.value)} required className={INPUT_CLASS} />
          </div>
          <div className="flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setRefundTargetId(null)}>Annuler</MotionButton>
            <MotionButton type="submit" variant="danger">Confirmer le remboursement</MotionButton>
          </div>
        </form>
      </ModalDialog>

      {/* New Service Modal */}
      <ModalDialog open={newServiceOpen} onClose={() => setNewServiceOpen(false)} title="Nouvelle prestation">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onUpdateDb(
              createServiceItem(db, {
                establishmentId: establishment.id,
                category: srvCategory,
                name: srvName,
                description: `${srvCategory} · ${srvDuration} minutes`,
                priceXof: srvPrice,
                durationMin: srvDuration,
                active: true,
              })
            );
            setNewServiceOpen(false);
            setSrvName('');
            onNotify('Prestation ajoutée au catalogue.', 'success');
          }}
        >
          <div><label className={LABEL_CLASS}>Nom</label><input value={srvName} onChange={(e) => setSrvName(e.target.value)} required className={INPUT_CLASS} /></div>
          <div>
            <label className={LABEL_CLASS}>Catégorie</label>
            <input
              list="salon-service-categories"
              value={srvCategory}
              onChange={(e) => setSrvCategory(e.target.value)}
              required
              className={INPUT_CLASS}
            />
            <datalist id="salon-service-categories">
              {setCategories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div><label className={LABEL_CLASS}>Tarif (FCFA)</label><input type="number" min={500} step={500} value={srvPrice} onChange={(e) => setSrvPrice(Number(e.target.value) || 0)} className={INPUT_CLASS} /></div>
            <div><label className={LABEL_CLASS}>Durée (min)</label><input type="number" min={10} step={5} value={srvDuration} onChange={(e) => setSrvDuration(Number(e.target.value) || 30)} className={INPUT_CLASS} /></div>
          </div>
          <div className="flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setNewServiceOpen(false)}>Annuler</MotionButton>
            <MotionButton type="submit" variant="accent">Créer</MotionButton>
          </div>
        </form>
      </ModalDialog>

      {/* New Customer Modal */}
      <ModalDialog open={newCustomerOpen} onClose={() => setNewCustomerOpen(false)} title="Nouveau client">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onUpdateDb(
              createCustomerRecord(db, {
                establishmentId: establishment.id,
                fullName: cusName,
                phone: cusPhone,
                email: cusEmail,
                notes: cusNotes,
              })
            );
            setNewCustomerOpen(false);
            setCusName('');
            setCusEmail('');
            setCusNotes('');
            onNotify('Fiche client créée.', 'success');
          }}
        >
          <div><label className={LABEL_CLASS}>Nom complet</label><input value={cusName} onChange={(e) => setCusName(e.target.value)} required className={INPUT_CLASS} /></div>
          <div><label className={LABEL_CLASS}>Téléphone</label><input value={cusPhone} onChange={(e) => setCusPhone(e.target.value)} required className={INPUT_CLASS} /></div>
          <div><label className={LABEL_CLASS}>Email</label><input type="email" value={cusEmail} onChange={(e) => setCusEmail(e.target.value)} className={INPUT_CLASS} /></div>
          <div><label className={LABEL_CLASS}>Préférences / Notes</label><input value={cusNotes} onChange={(e) => setCusNotes(e.target.value)} className={INPUT_CLASS} /></div>
          <div className="flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setNewCustomerOpen(false)}>Annuler</MotionButton>
            <MotionButton type="submit" variant="accent">Enregistrer</MotionButton>
          </div>
        </form>
      </ModalDialog>

      {/* New Staff Modal */}
      <ModalDialog open={newStaffOpen} onClose={() => setNewStaffOpen(false)} title="Ajouter un membre d'équipe">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              if (userToken) {
                await createStaffViaApi(userToken, establishment.id, {
                  fullName: stfName,
                  role: stfRole,
                  specialty: stfSpec,
                  phone: stfPhone,
                  pin: stfPin,
                  serviceCommissionRate: stfComm,
                  productCommissionRate: 10,
                });
                setNewStaffOpen(false);
                setStfName('');
                onNotify('Membre ajouté à l’équipe (PIN chiffré côté serveur).', 'success');
                await onRefreshServerState?.();
                return;
              }
              onUpdateDb(
                createStaffMember(db, {
                  establishmentId: establishment.id,
                  fullName: stfName,
                  role: stfRole,
                  specialty: stfSpec,
                  phone: stfPhone,
                  pin: stfPin,
                  serviceCommissionRate: stfComm,
                  productCommissionRate: 10,
                })
              );
              setNewStaffOpen(false);
              setStfName('');
              onNotify('Membre ajouté à l’équipe.', 'success');
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
            }
          }}
        >
          <div><label className={LABEL_CLASS}>Nom complet</label><input value={stfName} onChange={(e) => setStfName(e.target.value)} required className={INPUT_CLASS} /></div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Rôle</label>
              <select value={stfRole} onChange={(e) => setStfRole(e.target.value as EstablishmentRole)} className={INPUT_CLASS}>
                {Object.entries(ESTABLISHMENT_ROLE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
            <div><label className={LABEL_CLASS}>PIN initial</label><input value={stfPin} onChange={(e) => setStfPin(e.target.value)} required className={`${INPUT_CLASS} font-mono`} /></div>
          </div>
          <div><label className={LABEL_CLASS}>Spécialité</label><input value={stfSpec} onChange={(e) => setStfSpec(e.target.value)} className={INPUT_CLASS} /></div>
          <div className="grid grid-cols-2 gap-4">
            <div><label className={LABEL_CLASS}>Téléphone</label><input value={stfPhone} onChange={(e) => setStfPhone(e.target.value)} className={INPUT_CLASS} /></div>
            <div><label className={LABEL_CLASS}>Commission (%)</label><input type="number" min={0} max={80} value={stfComm} onChange={(e) => setStfComm(Number(e.target.value) || 0)} className={INPUT_CLASS} /></div>
          </div>
          <div className="flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setNewStaffOpen(false)}>Annuler</MotionButton>
            <MotionButton type="submit" variant="accent">Ajouter</MotionButton>
          </div>
        </form>
      </ModalDialog>

      {/* Stock Movement Modal */}
      <ModalDialog open={Boolean(stockModalProductId)} onClose={() => setStockModalProductId(null)} title="Mouvement de stock" maxWidth="max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!stockModalProductId) return;
            try {
              onUpdateDb(
                adjustInventory(db, {
                  establishmentId: establishment.id,
                  productId: stockModalProductId,
                  type: stockType,
                  qty: stockQty,
                  reason: stockReason,
                  operatorName: activeOperator.fullName,
                })
              );
              setStockModalProductId(null);
              onNotify('Mouvement de stock enregistré.', 'success');
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
            }
          }}
        >
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Type</label>
              <select value={stockType} onChange={(e) => setStockType(e.target.value as typeof stockType)} className={INPUT_CLASS}>
                <option value="in">Entrée stock (+)</option>
                <option value="out">Sortie interne (-)</option>
                <option value="loss">Perte / casse (-)</option>
              </select>
            </div>
            <div><label className={LABEL_CLASS}>Quantité</label><input type="number" min={1} value={stockQty} onChange={(e) => setStockQty(Number(e.target.value) || 1)} className={INPUT_CLASS} /></div>
          </div>
          <div><label className={LABEL_CLASS}>Motif</label><input value={stockReason} onChange={(e) => setStockReason(e.target.value)} required className={INPUT_CLASS} /></div>
          <div className="flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setStockModalProductId(null)}>Annuler</MotionButton>
            <MotionButton type="submit" variant="accent">Appliquer</MotionButton>
          </div>
        </form>
      </ModalDialog>

      {/* New / Edit Boutique Product Modal */}
      <ModalDialog
        open={newProductOpen}
        onClose={() => {
          setNewProductOpen(false);
          setEditingProductId(null);
        }}
        title={editingProductId ? 'Modifier le produit boutique' : 'Soumettre un produit boutique'}
        subtitle={`Majoration automatique de +${markupPercent}% à la publication. Livraison & encaissement espèces gérés par le webmaster.`}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (prdImageUrl.trim() && !sanitizeProductImageUrl(prdImageUrl)) {
              onNotify('URL ou format d’image invalide (PNG/JPG/WEBP ou https://).', 'error');
              return;
            }
            if (editingProductId) {
              onUpdateDb(
                updateProductItem(
                  db,
                  editingProductId,
                  establishment.id,
                  {
                    name: prdName,
                    description: prdDesc,
                    category: prdCategory,
                    priceXof: prdPrice,
                    stockQty: prdStock,
                    imageUrl: prdImageUrl,
                    publishedToMarketplace: prdPublish,
                  },
                  activeOperator.fullName
                )
              );
              onNotify('Produit mis à jour.', 'success');
            } else {
              onUpdateDb(
                createProductItem(db, {
                  establishmentId: establishment.id,
                  name: prdName,
                  description: prdDesc,
                  category: prdCategory,
                  priceXof: prdPrice,
                  stockQty: prdStock,
                  lowStockThreshold: 4,
                  imageUrl: prdImageUrl,
                  publishedToMarketplace: prdPublish,
                })
              );
              onNotify(
                prdPublish
                  ? 'Produit soumis à la validation du webmaster.'
                  : 'Produit interne enregistré.',
                'success'
              );
            }
            setNewProductOpen(false);
            setEditingProductId(null);
            setPrdName('');
            setPrdDesc('');
            setPrdImageUrl('');
            setPrdImageError(null);
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div><label className={LABEL_CLASS}>Nom du produit</label><input value={prdName} onChange={(e) => setPrdName(e.target.value)} placeholder="Ex. Pommade brillante karité" required className={INPUT_CLASS} /></div>
            <div><label className={LABEL_CLASS}>Catégorie</label><input value={prdCategory} onChange={(e) => setPrdCategory(e.target.value)} required className={INPUT_CLASS} /></div>
          </div>
          <div><label className={LABEL_CLASS}>Description</label><textarea rows={2} value={prdDesc} onChange={(e) => setPrdDesc(e.target.value)} placeholder="Bienfaits, usage, contenance..." required className={INPUT_CLASS} /></div>

          {/* Image upload or URL with live preview */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
            <div className="sm:col-span-8 space-y-2">
              <label className={LABEL_CLASS}>Image (PNG/JPG/WEBP ≤ 1,5 Mo ou lien https://)</label>
              <div className="flex flex-wrap gap-2">
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border-[1.5px] border-line text-xs font-medium cursor-pointer hover:border-linestrong">
                  <Upload className="w-3.5 h-3.5" />
                  Importer
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleBoutiqueImageFile}
                    className="hidden"
                  />
                </label>
                <input
                  value={prdImageUrl.startsWith('data:') ? '' : prdImageUrl}
                  onChange={(e) => {
                    setPrdImageError(null);
                    setPrdImageUrl(e.target.value);
                  }}
                  placeholder="https://..."
                  className={`${INPUT_CLASS} flex-1 min-w-[160px] py-2 text-xs`}
                />
              </div>
              {prdImageError && <p className="text-xs text-ink">{prdImageError}</p>}
            </div>
            <div className="sm:col-span-4 flex justify-end">
              <div className="w-20 h-20 rounded-xl overflow-hidden border border-line bg-surface flex items-center justify-center">
                {prdPreviewSrc ? (
                  <SafeImage src={prdPreviewSrc} alt="Aperçu" className="w-full h-full" />
                ) : (
                  <span className="text-[10px] text-ink text-center px-1">Aperçu</span>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div><label className={LABEL_CLASS}>Votre prix salon (FCFA)</label><input type="number" min={500} step={500} value={prdPrice} onChange={(e) => setPrdPrice(Number(e.target.value) || 0)} className={`${INPUT_CLASS} font-mono`} /></div>
            <div><label className={LABEL_CLASS}>Stock initial</label><input type="number" min={0} value={prdStock} onChange={(e) => setPrdStock(Number(e.target.value) || 0)} className={`${INPUT_CLASS} font-mono`} /></div>
          </div>

          {prdPublish && (
            <div className="p-3 rounded-xl bg-surface-2 border border-line/30 text-xs font-mono tabular-nums space-y-0.5">
              <div className="flex justify-between">
                <span className="text-ink">Prix salon (vous)</span>
                <span className="tabular-nums">{formatXof(prdLivePricing.vendorPriceXof)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink">Majoration plateforme (+{prdLivePricing.markupPercent}%)</span>
                <span className="text-ink tabular-nums">+{formatXof(prdLivePricing.markupXof)}</span>
              </div>
              <div className="flex justify-between font-bold pt-1 border-t border-line/20">
                <span>Prix public affiché</span>
                <span className="text-ink tabular-nums">{formatXof(prdLivePricing.publicPriceXof)}</span>
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" checked={prdPublish} onChange={(e) => setPrdPublish(e.target.checked)} />
            Soumettre à la boutique en ligne (validation webmaster)
          </label>
          <div className="flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setNewProductOpen(false)}>Annuler</MotionButton>
            <MotionButton type="submit" variant="accent">{prdPublish ? 'Soumettre à validation' : 'Enregistrer'}</MotionButton>
          </div>
        </form>
      </ModalDialog>

      {/* New Establishment Modal */}
      <ModalDialog
        open={newEstOpen}
        onClose={() => setNewEstOpen(false)}
        title="Ajouter un établissement"
        subtitle={`Quota plan ${currentPlan?.name ?? ''} : ${db.establishments.filter((e) => e.organizationId === organization?.id).length} / ${currentPlan?.maxEstablishments ?? 1}`}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!organization) return;
            try {
              const result = createAdditionalEstablishment(db, {
                organizationId: organization.id,
                name: estName,
                commune: estCommune,
                address: estAddress,
                phone: estPhone,
                seatCount: estSeats,
                actorName: activeOperator.fullName,
                actorRole: activeOperator.role,
              });
              onUpdateDb(result.db);
              setActiveEstId(result.establishment.id);
              setNewEstOpen(false);
              setEstName('');
              setEstAddress('');
              setEstSeats(4);
              onNotify(`Établissement « ${result.establishment.name} » créé et ouvert.`, 'success');
            } catch (err) {
              onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
            }
          }}
        >
          <div>
            <label className={LABEL_CLASS}>Nom du salon</label>
            <input
              value={estName}
              onChange={(e) => setEstName(e.target.value)}
              placeholder="Ex. HairyCut Deux Plateaux"
              required
              className={INPUT_CLASS}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Commune</label>
              <select
                value={estCommune}
                onChange={(e) => setEstCommune(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="Cocody">Cocody</option>
                <option value="Le Plateau">Le Plateau</option>
                <option value="Marcory">Marcory</option>
                <option value="Yopougon">Yopougon</option>
                <option value="Treichville">Treichville</option>
                <option value="Koumassi">Koumassi</option>
                <option value="Abobo">Abobo</option>
                <option value="Port-Bouët">Port-Bouët</option>
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>Nombre de sièges</label>
              <input
                type="number"
                min={1}
                max={30}
                value={estSeats}
                onChange={(e) => setEstSeats(Number(e.target.value) || 4)}
                className={INPUT_CLASS}
              />
            </div>
          </div>
          <div>
            <label className={LABEL_CLASS}>Adresse complète</label>
            <input
              value={estAddress}
              onChange={(e) => setEstAddress(e.target.value)}
              placeholder="Rue, carrefour, repère..."
              required
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Téléphone</label>
            <input
              value={estPhone}
              onChange={(e) => setEstPhone(e.target.value)}
              required
              className={INPUT_CLASS}
            />
          </div>
          <div className="flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setNewEstOpen(false)}>Annuler</MotionButton>
            <MotionButton type="submit" variant="accent">Créer le salon</MotionButton>
          </div>
        </form>
      </ModalDialog>

      {/* Notifications Drawer */}
      <DrawerSheet open={notifOpen} onClose={() => setNotifOpen(false)} title="Notifications" subtitle={`${unreadNotifs} non lue(s)`}>
        <div className="space-y-3">
          {estNotifs.map((n) => (
            <div
              key={n.id}
              className="p-3.5 rounded-xl bg-surface border border-line"
            >
              <div className="flex items-center justify-between text-[11px] text-ink">
                <span>{n.channel.toUpperCase()}</span>
                <span>{formatDateTimeFr(n.createdAt)}</span>
              </div>
              <p className="mt-1 text-sm font-semibold">{n.title}</p>
              <p className="mt-0.5 text-xs text-ink">{n.message}</p>
            </div>
          ))}
          {estNotifs.length > 0 && (
            <MotionButton
              variant="secondary"
              size="sm"
              className="w-full"
              disabled={notifBusy}
              onClick={async () => {
                if (userToken) {
                  setNotifBusy(true);
                  try {
                    await markAllNotificationsReadViaApi(userToken, establishment.id);
                    setServerNotifications((prev) => prev.map((n) => ({ ...n, status: 'read' })));
                    await onRefreshServerState?.();
                    onNotify('Notifications marquées comme lues (API serveur).', 'success');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
                  } finally {
                    setNotifBusy(false);
                  }
                  return;
                }
                onUpdateDb({
                  ...db,
                  notifications: db.notifications.map((n) => ({ ...n, status: 'read' })),
                });
              }}
            >
              {notifBusy ? 'Traitement…' : 'Tout marquer comme lu'}
            </MotionButton>
          )}

          <form
            className="pt-3 border-t border-line space-y-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!userToken) {
                onNotify('Connectez-vous avec votre compte pour écrire au Webmaster.', 'error');
                return;
              }
              setWebMsgBusy(true);
              try {
                await sendMessageToWebmaster(userToken, {
                  subject: webMsgSubject.trim() || undefined,
                  message: webMsgBody.trim(),
                  establishmentId: establishment.id,
                });
                setWebMsgSubject('');
                setWebMsgBody('');
                onNotify('Message transmis au Webmaster — réponse par notification et SMS.', 'success');
              } catch (err) {
                onNotify(err instanceof Error ? err.message : 'Erreur d’envoi du message', 'error');
              } finally {
                setWebMsgBusy(false);
              }
            }}
          >
            <p className="text-xs font-bold">Écrire au Webmaster</p>
            <input
              value={webMsgSubject}
              onChange={(e) => setWebMsgSubject(e.target.value)}
              placeholder="Sujet (optionnel)"
              maxLength={200}
              className={INPUT_CLASS}
            />
            <textarea
              value={webMsgBody}
              onChange={(e) => setWebMsgBody(e.target.value)}
              placeholder="Votre message au support HairyCut…"
              rows={3}
              required
              className={INPUT_CLASS}
            />
            <MotionButton type="submit" variant="accent" size="sm" className="w-full" disabled={webMsgBusy}>
              {webMsgBusy ? 'Envoi…' : 'Envoyer au Webmaster'}
            </MotionButton>
          </form>
        </div>
      </DrawerSheet>

      {/* Widget PowerUp sticky : se masque sur le côté droit après chaque exécution */}
      <PowerUpStickyWidget
        db={db}
        establishmentId={establishment.id}
        operatorId={activeOperator.id}
        onOpenTasks={() => setSection('tasks')}
      />
    </div>
  );
}
