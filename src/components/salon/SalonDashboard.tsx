import React, { useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  CreditCard,
  Receipt,
  Calendar,
  Scissors,
  Users,
  UserCheck,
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
  Lock,
  Plus,
  RotateCcw,
  Download,
  Upload,
  Trash2,
  CheckCircle2,
  Pencil,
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
  SubscriptionPlanId,
} from '../../types/domain';
import { ESTABLISHMENT_ROLE_LABELS, hasPermission } from '../../config/permissions';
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
  updateVendorSubOrderStatus,
  verifyOperatorPin,
} from '../../services/hairycutStore';
import { SalonPosView } from './SalonPosView';
import { SalonCalendarView } from './SalonCalendarView';
import { SalonFinanceView } from './SalonFinanceView';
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
}

const NAV_ITEMS: { id: SalonNavSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Tableau de bord', icon: LayoutDashboard },
  { id: 'pos', label: 'Sièges & Caisse', icon: CreditCard },
  { id: 'tickets', label: 'Tickets', icon: Receipt },
  { id: 'calendar', label: 'Booking & RDV', icon: Calendar },
  { id: 'services', label: 'Prestations', icon: Scissors },
  { id: 'customers', label: 'Clients', icon: Users },
  { id: 'team', label: 'Équipe', icon: UserCheck },
  { id: 'inventory', label: 'Stocks', icon: Package },
  { id: 'finance', label: 'Finances & Clôture', icon: Wallet },
  { id: 'boutique', label: 'Boutique & Ventes', icon: Store },
  { id: 'onboarding', label: 'Configuration (3 étapes)', icon: CheckSquare },
  { id: 'settings', label: 'Paramètres & Plan', icon: Settings },
];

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
}: SalonDashboardProps) {
  const [section, setSection] = useState<SalonNavSection>(initialSection ?? 'overview');
  const [period, setPeriod] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeEstId, setActiveEstId] = useState<string>(
    initialEstId ?? db.establishments[0]?.id ?? 'est_cocody'
  );
  const [activeOperatorId, setActiveOperatorId] = useState<string>(initialOperatorId ?? 'stf_1');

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

  const establishment =
    db.establishments.find((e) => e.id === activeEstId) ?? db.establishments[0];
  const organization = db.organizations.find((o) => o.id === establishment.organizationId);
  const currentPlan = db.plans.find((p) => p.id === organization?.subscriptionPlanId);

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

  const estTickets = db.tickets.filter((t) => t.establishmentId === establishment.id);
  const estBookings = db.bookings.filter((b) => b.establishmentId === establishment.id);
  const estServices = db.services.filter((s) => s.establishmentId === establishment.id);
  const estCustomers = db.customers.filter((c) => c.establishmentId === establishment.id);
  const estProducts = db.products.filter((p) => p.establishmentId === establishment.id);
  const estMovements = db.inventoryMovements.filter((m) => m.establishmentId === establishment.id);
  const estExpenses = db.expenses.filter((e) => e.establishmentId === establishment.id);
  const estNotifs = db.notifications.filter(
    (n) => n.target === 'salon' && (!n.establishmentId || n.establishmentId === establishment.id)
  );
  const unreadNotifs = estNotifs.filter((n) => n.status === 'unread').length;

  const vendorSubOrders = useMemo(() => {
    return db.orders.flatMap((o) =>
      o.subOrders
        .filter((s) => s.establishmentId === establishment.id)
        .map((sub) => ({ order: o, sub }))
    );
  }, [db.orders, establishment.id]);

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

  function handleVerifyPin(e: React.FormEvent) {
    e.preventDefault();
    const res = verifyOperatorPin(db, pinTargetStaffId, pinInput);
    onUpdateDb(res.db);
    setPinInput('');
    if (res.ok && res.staff) {
      setActiveOperatorId(res.staff.id);
      setPinModalOpen(false);
      onNotify(res.message, 'success');
    } else {
      onNotify(res.message, 'error');
    }
  }

  function handleRefund(e: React.FormEvent) {
    e.preventDefault();
    if (!refundTargetId) return;
    if (!hasPermission(activeOperator.role, 'sales.refund')) {
      onNotify('Permission refusée : ce rôle ne peut pas rembourser un ticket.', 'error');
      return;
    }
    try {
      onUpdateDb(refundTicket(db, refundTargetId, refundReason, activeOperator.fullName, activeOperator.role));
      setRefundTargetId(null);
      setRefundReason('');
      onNotify('Ticket remboursé et stocks restaurés avec mouvement.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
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

  function handleAdvanceOrder(orderId: string, subId: string, status: OrderStatus) {
    try {
      onUpdateDb(updateVendorSubOrderStatus(db, orderId, subId, establishment.id, status, activeOperator.fullName));
      onNotify(`Sous-commande passée à : ${status}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    }
  }

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#E4E4E7] dark:border-[#27272A]">
        <button
          type="button"
          onClick={() => onNavigateUniverse('public')}
          className="cursor-pointer transition-transform duration-150 hover:scale-[1.03]"
        >
          <BrandLogo size="sm" />
        </button>
        <span className="text-[10px] font-mono text-[#71717A]">PRO</span>
      </div>

      {/* Establishment Switcher */}
      <div className="p-4 border-b border-[#E4E4E7] dark:border-[#27272A]">
        <label className="text-[11px] font-medium text-[#71717A] block mb-1.5">
          Établissement actif
        </label>
        <select
          value={establishment.id}
          onChange={(e) => handleSwitchEst(e.target.value)}
          className={`${INPUT_CLASS} py-2 text-xs font-semibold`}
        >
          {db.establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        <p className="mt-1.5 text-[11px] text-[#71717A] truncate">
          Plan : {currentPlan?.name ?? 'Essentiel'} · {organization?.subscriptionStatus}
        </p>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto p-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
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
                  ? 'bg-[#0A0A0A] text-white dark:bg-white dark:text-[#0A0A0A] shadow-[0_4px_12px_rgba(0,0,0,0.18)]'
                  : 'text-[#52525B] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] hover:text-[#0A0A0A] dark:hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Bottom operator & navigation switch */}
      <div className="p-3 border-t border-[#E4E4E7] dark:border-[#27272A] space-y-2">
        <button
          type="button"
          onClick={() => {
            setPinTargetStaffId(activeOperator.id);
            setPinModalOpen(true);
          }}
          className="w-full p-2.5 rounded-lg bg-[#F4F4F5] dark:bg-[#141414] border border-[#E4E4E7] dark:border-[#27272A] text-left cursor-pointer hover:border-[#0A0A0A] dark:hover:border-white transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] text-[#71717A]">
            <span>{ESTABLISHMENT_ROLE_LABELS[activeOperator.role]}</span>
            <Lock className="w-3 h-3" />
          </div>
          <p className="text-xs font-semibold text-[#0A0A0A] dark:text-white truncate mt-0.5">
            {activeOperator.fullName}
          </p>
        </button>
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
    <div className="min-h-screen flex bg-[#FAFAFA] dark:bg-black text-[#0A0A0A] dark:text-white">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 sticky top-0 h-screen bg-white dark:bg-[#0A0A0A] border-r-[1.5px] border-[#E4E4E7] dark:border-[#27272A] shadow-[4px_0_18px_rgba(0,0,0,0.04)]">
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
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur border-b-[1.5px] border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[#D4D4D8] dark:border-[#3F3F46] cursor-pointer"
              aria-label="Ouvrir le menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] text-[#71717A] truncate">
                {establishment.name} / {NAV_ITEMS.find((i) => i.id === section)?.label}
              </p>
              <h1 className="text-base sm:text-lg font-bold truncate">
                {NAV_ITEMS.find((i) => i.id === section)?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <MotionButton variant="secondary" size="sm" onClick={onToggleTheme} aria-label="Changer thème">
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </MotionButton>
            <MotionButton variant="secondary" size="sm" onClick={() => setNotifOpen(true)}>
              <Bell className="w-3.5 h-3.5" />
              {unreadNotifs > 0 && <span className="font-mono">{unreadNotifs}</span>}
            </MotionButton>
            <MotionButton variant="accent" size="sm" onClick={() => setSection('pos')}>
              Caisse POS
            </MotionButton>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1400px] w-full mx-auto">
          <PageTransition pageKey={`${establishment.id}_${section}`}>
            {section === 'overview' && (
              <div className="space-y-6">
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
                </div>

                {/* KPI Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Encaissements réels</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums text-[#0A0A0A] dark:text-white">
                      {formatXof(collectedCash)}
                    </p>
                    <p className="mt-1 text-xs text-[#71717A]">
                      {paidTickets.length} tickets soldés · distinct du facturé
                    </p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5">
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">CA facturé</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">
                      {formatXof(billedRevenue)}
                    </p>
                    <p className="mt-1 text-xs text-[#71717A]">
                      Dépenses : {formatXof(totalExpenses)}
                    </p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5" onClick={() => setSection('calendar')}>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Rendez-vous du jour</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">
                      {todayBookingsCount}
                    </p>
                    <p className="mt-1 text-xs text-[#0070F3]">Voir le calendrier →</p>
                  </ElevatedCard>
                  <ElevatedCard className="p-5" onClick={() => setSection('inventory')}>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Alertes stock faible</p>
                    <p className="mt-2 text-2xl font-extrabold font-mono tabular-nums">
                      {lowStockCount}
                    </p>
                    <p className="mt-1 text-xs text-[#D97706]">
                      {lowStockCount > 0 ? 'Réapprovisionnement conseillé' : 'Niveaux optimaux'}
                    </p>
                  </ElevatedCard>
                </div>

                {/* Chart + Recent Activity */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <ElevatedCard interactive={false} className="lg:col-span-7 p-6">
                    <h2 className="text-base font-bold mb-1">Performance encaissements par coiffeur</h2>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mb-5">
                      Montants encaissés en FCFA sur les tickets payés
                    </p>
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={chartData}>
                          <CartesianGrid strokeDasharray="3 3" stroke={darkMode ? '#27272A' : '#E4E4E7'} />
                          <XAxis dataKey="name" stroke={darkMode ? '#A1A1AA' : '#52525B'} fontSize={12} />
                          <YAxis stroke={darkMode ? '#A1A1AA' : '#52525B'} fontSize={12} />
                          <Tooltip
                            formatter={(val) => formatXof(Number(val))}
                            contentStyle={{
                              backgroundColor: darkMode ? '#0A0A0A' : '#FFFFFF',
                              border: `1.5px solid ${darkMode ? '#3F3F46' : '#D4D4D8'}`,
                              borderRadius: '10px',
                              fontSize: '12px',
                            }}
                          />
                          <Bar dataKey="total" fill={darkMode ? '#3291FF' : '#0A0A0A'} radius={[6, 6, 0, 0]} />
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
                          className="flex items-center justify-between gap-3 py-2.5 border-b border-[#E4E4E7] dark:border-[#27272A] last:border-0 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold truncate">
                              {t.reference} · {t.customerName}
                            </p>
                            <p className="text-xs text-[#71717A]">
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
                onUpdateDb={onUpdateDb}
                onNotify={onNotify}
              />
            )}

            {section === 'tickets' && (
              <ElevatedCard interactive={false} className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-[#F4F4F5] dark:bg-[#141414] text-left text-xs text-[#52525B] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A]">
                      <tr>
                        <th className="px-5 py-3 font-semibold">Référence</th>
                        <th className="px-5 py-3 font-semibold">Client</th>
                        <th className="px-5 py-3 font-semibold">Coiffeur</th>
                        <th className="px-5 py-3 font-semibold">Statut</th>
                        <th className="px-5 py-3 font-semibold text-right">Total</th>
                        <th className="px-5 py-3 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                      {estTickets.map((t) => (
                        <tr key={t.id} className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#141414]/60">
                          <td className="px-5 py-3 font-mono font-semibold">{t.reference}</td>
                          <td className="px-5 py-3">{t.customerName}</td>
                          <td className="px-5 py-3 text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
                        <div className="flex items-center justify-between text-xs text-[#52525B] dark:text-[#A1A1AA]">
                          <span>{s.category} · {s.durationMin} min</span>
                          <span className={s.active ? 'text-[#16A34A] font-semibold' : 'text-[#71717A]'}>
                            {s.active ? 'Actif' : 'Inactif'}
                          </span>
                        </div>
                        <h3 className="mt-1 font-bold text-base">{s.name}</h3>
                        <p className="mt-1 text-xs text-[#52525B] dark:text-[#A1A1AA]">{s.description}</p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-[#E4E4E7] dark:border-[#27272A]">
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
                    <table className="w-full text-sm">
                      <thead className="bg-[#F4F4F5] dark:bg-[#141414] text-left text-xs text-[#52525B] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A]">
                        <tr>
                          <th className="px-5 py-3 font-semibold">Client</th>
                          <th className="px-5 py-3 font-semibold">Téléphone</th>
                          <th className="px-5 py-3 font-semibold text-right">Visites</th>
                          <th className="px-5 py-3 font-semibold text-right">Fidélité</th>
                          <th className="px-5 py-3 font-semibold text-right">Total dépensé</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                        {estCustomers.map((c) => (
                          <tr key={c.id} className="hover:bg-[#F4F4F5]/60 dark:hover:bg-[#141414]/60">
                            <td className="px-5 py-3">
                              <p className="font-semibold">{c.fullName}</p>
                              <p className="text-xs text-[#71717A]">{c.notes}</p>
                            </td>
                            <td className="px-5 py-3 font-mono text-xs">{c.phone}</td>
                            <td className="px-5 py-3 font-mono tabular-nums text-right">{c.totalVisits}</td>
                            <td className="px-5 py-3 font-mono tabular-nums text-right text-[#0070F3]">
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
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    Quota plan {currentPlan?.name} : {estStaff.length} / {currentPlan?.maxStaff ?? 6} membres
                  </p>
                  <MotionButton variant="accent" onClick={() => setNewStaffOpen(true)}>
                    <Plus className="w-4 h-4" />
                    Ajouter un membre
                  </MotionButton>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {estStaff.map((m) => (
                    <ElevatedCard key={m.id} className="p-5 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#0070F3]">
                          {ESTABLISHMENT_ROLE_LABELS[m.role]}
                        </span>
                        <span className={m.pinLocked ? 'text-[#E11D48] font-semibold' : 'text-[#71717A]'}>
                          {m.pinLocked ? 'PIN bloqué' : 'Actif'}
                        </span>
                      </div>
                      <h3 className="text-base font-bold">{m.fullName}</h3>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">{m.specialty}</p>
                      <p className="text-xs font-mono text-[#71717A]">
                        Comm. prestations : {m.serviceCommissionRate}% · produits : {m.productCommissionRate}%
                      </p>
                      {m.pinLocked && (
                        <MotionButton
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            onUpdateDb({
                              ...db,
                              staff: db.staff.map((s) =>
                                s.id === m.id ? { ...s, pinLocked: false, failedPinAttempts: 0 } : s
                              ),
                            });
                            onNotify(`PIN déverrouillé pour ${m.fullName}`, 'success');
                          }}
                        >
                          Déverrouiller PIN
                        </MotionButton>
                      )}
                    </ElevatedCard>
                  ))}
                </div>
              </div>
            )}

            {section === 'inventory' && (
              <div className="space-y-6">
                <ElevatedCard interactive={false} className="overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead className="bg-[#F4F4F5] dark:bg-[#141414] text-left text-xs text-[#52525B] dark:text-[#A1A1AA] border-b border-[#E4E4E7] dark:border-[#27272A]">
                        <tr>
                          <th className="px-5 py-3 font-semibold">Produit</th>
                          <th className="px-5 py-3 font-semibold">Catégorie</th>
                          <th className="px-5 py-3 font-semibold text-right">Stock</th>
                          <th className="px-5 py-3 font-semibold text-right">Seuil</th>
                          <th className="px-5 py-3 font-semibold text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E4E7] dark:divide-[#27272A]">
                        {estProducts.map((p) => {
                          const low = p.stockQty <= p.lowStockThreshold;
                          return (
                            <tr key={p.id}>
                              <td className="px-5 py-3 font-semibold">{p.name}</td>
                              <td className="px-5 py-3 text-xs text-[#52525B] dark:text-[#A1A1AA]">{p.category}</td>
                              <td className={`px-5 py-3 font-mono font-bold tabular-nums text-right ${low ? 'text-[#E11D48]' : ''}`}>
                                {p.stockQty}
                              </td>
                              <td className="px-5 py-3 font-mono tabular-nums text-right text-[#71717A]">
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

                <ElevatedCard interactive={false} className="p-5">
                  <h3 className="text-sm font-bold mb-3">Journal des mouvements de stock</h3>
                  <div className="space-y-2">
                    {estMovements.slice(0, 8).map((m) => (
                      <div key={m.id} className="flex items-center justify-between text-xs py-2 border-b border-[#E4E4E7] dark:border-[#27272A] last:border-0">
                        <div>
                          <span className="font-semibold">{m.productName}</span>
                          <span className="mx-2 text-[#71717A]">·</span>
                          <span className="text-[#52525B] dark:text-[#A1A1AA]">{m.reason}</span>
                        </div>
                        <span className={`font-mono font-bold tabular-nums ${m.deltaQty > 0 ? 'text-[#16A34A]' : 'text-[#E11D48]'}`}>
                          {m.deltaQty > 0 ? `+${m.deltaQty}` : m.deltaQty} → {m.resultingQty}
                        </span>
                      </div>
                    ))}
                  </div>
                </ElevatedCard>
              </div>
            )}

            {section === 'finance' && (
              <SalonFinanceView
                db={db}
                establishment={establishment}
                operatorName={activeOperator.fullName}
                onUpdateDb={onUpdateDb}
                onNotify={onNotify}
              />
            )}

            {section === 'boutique' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold">Mes produits &amp; commandes boutique</h2>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] mt-0.5">
                      Chaque produit soumis est vérifié par le webmaster. Majoration publique : +{markupPercent}% (livraison &amp; encaissement espèces coordonnés par la plateforme).
                    </p>
                  </div>
                  <MotionButton variant="accent" onClick={() => setNewProductOpen(true)}>
                    <Plus className="w-4 h-4" />
                    Soumettre un produit
                  </MotionButton>
                </div>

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
                        ? 'text-[#16A34A]'
                        : p.moderationStatus === 'pending'
                        ? 'text-[#D97706]'
                        : 'text-[#E11D48]';
                    return (
                      <ElevatedCard key={p.id} className="overflow-hidden flex flex-col">
                        <div className="aspect-[16/10] w-full bg-[#F4F4F5] dark:bg-[#141414] overflow-hidden">
                          <SafeImage src={p.imageUrl} alt={p.name} className="w-full h-full" />
                        </div>
                        <div className="p-4 flex-1 flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#71717A] truncate">{p.category}</span>
                            <span className={`font-semibold shrink-0 ${statusClass}`}>{statusLabel}</span>
                          </div>
                          <h3 className="font-bold text-sm">{p.name}</h3>
                          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] line-clamp-2 flex-1">
                            {p.description}
                          </p>
                          {p.rejectionReason && (
                            <p className="text-[11px] text-[#E11D48]">Motif : {p.rejectionReason}</p>
                          )}
                          <div className="pt-2 border-t border-[#E4E4E7] dark:border-[#27272A] space-y-1 text-xs font-mono tabular-nums">
                            <div className="flex justify-between">
                              <span className="text-[#71717A]">Prix salon</span>
                              <span className="font-semibold">{formatXof(pricing.vendorPriceXof)}</span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-[#71717A]">Prix public (+{pricing.markupPercent}%)</span>
                              <span className="font-bold text-[#0070F3]">{formatXof(pricing.publicPriceXof)}</span>
                            </div>
                            <p className="text-[11px] font-sans text-[#71717A] pt-0.5">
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

                <div className="space-y-3">
                  <h3 className="text-base font-bold">Commandes marketplace à préparer ({vendorSubOrders.length})</h3>
                  {vendorSubOrders.map(({ order, sub }) => (
                    <ElevatedCard key={sub.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                          {sub.reference} · Client : {order.customerName} · Net salon : {formatXof(sub.vendorNetXof)}
                        </p>
                        <p className="mt-1 text-sm font-semibold">
                          {sub.items.map((i) => `${i.qty}× ${i.productName}`).join(', ')}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span className="text-xs font-mono font-semibold text-[#0070F3] mr-2">
                          {sub.status}
                        </span>
                        {sub.status === 'pending' && (
                          <MotionButton size="sm" onClick={() => handleAdvanceOrder(order.id, sub.id, 'confirmed')}>
                            Confirmer
                          </MotionButton>
                        )}
                        {sub.status === 'confirmed' && (
                          <MotionButton size="sm" onClick={() => handleAdvanceOrder(order.id, sub.id, 'preparing')}>
                            Préparer
                          </MotionButton>
                        )}
                        {sub.status === 'preparing' && (
                          <MotionButton size="sm" variant="accent" onClick={() => handleAdvanceOrder(order.id, sub.id, 'ready')}>
                            Prête
                          </MotionButton>
                        )}
                        {sub.status === 'ready' && (
                          <MotionButton size="sm" variant="primary" onClick={() => handleAdvanceOrder(order.id, sub.id, 'delivered')}>
                            Livrée
                          </MotionButton>
                        )}
                      </div>
                    </ElevatedCard>
                  ))}
                </div>
              </div>
            )}

            {section === 'onboarding' && (
              <SalonOnboardingWizard
                db={db}
                establishment={establishment}
                operatorName={activeOperator.fullName}
                onUpdateDb={onUpdateDb}
                onNotify={onNotify}
                onComplete={() => setSection('overview')}
              />
            )}

            {section === 'settings' && (
              <div className="space-y-6">
                {/* Personalization Forms */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <ElevatedCard interactive={false} className="lg:col-span-7 p-6 space-y-4">
                    <div>
                      <h2 className="text-lg font-bold">Personnaliser mon salon</h2>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
                                      ? 'bg-[#0070F3] text-white border-[#0070F3]'
                                      : 'border-[#D4D4D8] dark:border-[#3F3F46] text-[#52525B] dark:text-[#A1A1AA]'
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
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                        Ajustez les catégories utilisées dans vos prestations et réservations.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {setCategories.map((cat) => (
                        <span
                          key={cat}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F4F4F5] dark:bg-[#18181B] border border-[#E4E4E7] dark:border-[#27272A] text-xs font-medium"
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
                            className="text-[#71717A] hover:text-[#E11D48] cursor-pointer"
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
                    <div className="pt-3 border-t border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between text-xs">
                      <span className="text-[#71717A]">{estServices.length} prestation(s) active(s)</span>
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
                    <p className="text-sm text-[#52525B] dark:text-[#A1A1AA]">
                      Organisation : <strong>{organization?.name}</strong>
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-[#F4F4F5] dark:bg-[#141414] space-y-1 text-sm">
                    <p className="font-bold text-base">{currentPlan?.name}</p>
                    <p className="font-mono tabular-nums">{formatXof(currentPlan?.monthlyPriceXof ?? 0)} / mois</p>
                    <p className="text-xs text-[#71717A]">
                      Max {currentPlan?.maxEstablishments} établissement(s) · {currentPlan?.maxStaff} membres · Statut : {organization?.subscriptionStatus}
                    </p>
                  </div>

                  {organization && (
                    <div className="pt-2 border-t border-[#E4E4E7] dark:border-[#27272A] space-y-3">
                      {(() => {
                        const orgEsts = db.establishments.filter((e) => e.organizationId === organization.id);
                        const maxEsts = currentPlan?.maxEstablishments ?? 1;
                        return (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <h3 className="text-sm font-semibold">Établissements rattachés</h3>
                                <p className="text-xs font-mono tabular-nums text-[#71717A]">
                                  Quota utilisé : {orgEsts.length} / {maxEsts}
                                </p>
                              </div>
                              <MotionButton
                                type="button"
                                variant="secondary"
                                onClick={() => setNewEstOpen(true)}
                                className="text-xs px-3 py-2"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                Ajouter un établissement
                              </MotionButton>
                            </div>
                            <div className="space-y-2">
                              {orgEsts.map((e) => (
                                <div
                                  key={e.id}
                                  className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#F4F4F5] dark:bg-[#141414] text-sm"
                                >
                                  <div>
                                    <p className="font-medium">{e.name}</p>
                                    <p className="text-xs text-[#71717A]">
                                      {e.commune} · {e.seatCount} sièges · {e.isPublished ? 'Publié' : 'Brouillon'}
                                    </p>
                                  </div>
                                  {e.id !== establishment.id ? (
                                    <button
                                      type="button"
                                      onClick={() => setActiveEstId(e.id)}
                                      className="text-xs font-medium text-[#0070F3] hover:underline cursor-pointer"
                                    >
                                      Ouvrir
                                    </button>
                                  ) : (
                                    <span className="text-xs text-[#16A34A] font-medium">Actif</span>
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
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                    Aucun abonnement n’est activé sans validation manuelle de la référence par le Superadmin.
                  </p>
                  <form
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!organization) return;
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
                    <MotionButton type="submit" variant="accent" className="w-full">
                      Soumettre pour validation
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
        subtitle="PIN démo : Propriétaire 1234 · Ibrahim 2222 · Mariam 3333 (verrouillage après 3 échecs)"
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

      {/* Refund Modal */}
      <ModalDialog open={Boolean(refundTargetId)} onClose={() => setRefundTargetId(null)} title="Rembourser le ticket" maxWidth="max-w-md">
        <form onSubmit={handleRefund} className="space-y-4">
          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
          onSubmit={(e) => {
            e.preventDefault();
            try {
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
                <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border-[1.5px] border-[#D4D4D8] dark:border-[#3F3F46] text-xs font-medium cursor-pointer hover:border-[#0A0A0A] dark:hover:border-white">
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
              {prdImageError && <p className="text-xs text-[#E11D48]">{prdImageError}</p>}
            </div>
            <div className="sm:col-span-4 flex justify-end">
              <div className="w-20 h-20 rounded-xl overflow-hidden border border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5] dark:bg-[#141414] flex items-center justify-center">
                {prdPreviewSrc ? (
                  <SafeImage src={prdPreviewSrc} alt="Aperçu" className="w-full h-full" />
                ) : (
                  <span className="text-[10px] text-[#71717A] text-center px-1">Aperçu</span>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div><label className={LABEL_CLASS}>Votre prix salon (FCFA)</label><input type="number" min={500} step={500} value={prdPrice} onChange={(e) => setPrdPrice(Number(e.target.value) || 0)} className={`${INPUT_CLASS} font-mono`} /></div>
            <div><label className={LABEL_CLASS}>Stock initial</label><input type="number" min={0} value={prdStock} onChange={(e) => setPrdStock(Number(e.target.value) || 0)} className={`${INPUT_CLASS} font-mono`} /></div>
          </div>

          {prdPublish && (
            <div className="p-3 rounded-xl bg-[#0070F3]/5 border border-[#0070F3]/30 text-xs font-mono tabular-nums space-y-0.5">
              <div className="flex justify-between">
                <span className="text-[#71717A]">Prix salon (vous)</span>
                <span>{formatXof(prdLivePricing.vendorPriceXof)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#71717A]">Majoration plateforme (+{prdLivePricing.markupPercent}%)</span>
                <span className="text-[#0070F3]">+{formatXof(prdLivePricing.markupXof)}</span>
              </div>
              <div className="flex justify-between font-bold pt-1 border-t border-[#0070F3]/20">
                <span>Prix public affiché</span>
                <span className="text-[#16A34A]">{formatXof(prdLivePricing.publicPriceXof)}</span>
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
              className="p-3.5 rounded-xl bg-[#F4F4F5] dark:bg-[#141414] border border-[#E4E4E7] dark:border-[#27272A]"
            >
              <div className="flex items-center justify-between text-[11px] text-[#71717A]">
                <span>{n.channel.toUpperCase()}</span>
                <span>{formatDateTimeFr(n.createdAt)}</span>
              </div>
              <p className="mt-1 text-sm font-semibold">{n.title}</p>
              <p className="mt-0.5 text-xs text-[#52525B] dark:text-[#A1A1AA]">{n.message}</p>
            </div>
          ))}
          {estNotifs.length > 0 && (
            <MotionButton
              variant="secondary"
              size="sm"
              className="w-full"
              onClick={() =>
                onUpdateDb({
                  ...db,
                  notifications: db.notifications.map((n) => ({ ...n, status: 'read' })),
                })
              }
            >
              Tout marquer comme lu
            </MotionButton>
          )}
        </div>
      </DrawerSheet>
    </div>
  );
}
