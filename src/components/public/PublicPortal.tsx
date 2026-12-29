import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Search,
  ShoppingBag,
  MapPin,
  Clock,
  Star,
  ArrowRight,
  Plus,
  Minus,
  Trash2,
  Sun,
  Moon,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ShieldCheck,
  Store,
} from 'lucide-react';
import type {
  AppUniverse,
  Establishment,
  HairyCutDatabase,
  PaymentMethod,
  ProductItem,
  PublicTab,
} from '../../types/domain';
import { HERO_IMAGE } from '../../data/seedData';
import { formatXof, generateId, todayIsoDate } from '../../utils/format';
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
  SPRING_EASE,
} from '../ui/MotionPrimitives';
import {
  createBookingWithConflictCheck,
  createMarketplaceOrder,
} from '../../services/hairycutStore';
import { PWAInstallButton } from '../shared/PWAControls';
import { BrandLogo } from '../shared/BrandLogo';

export interface CartEntry {
  productId: string;
  qty: number;
}

interface PublicPortalProps {
  db: HairyCutDatabase;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNavigateUniverse: (universe: AppUniverse) => void;
  onOpenSignup: () => void;
  cart: CartEntry[];
  onChangeCart: (next: CartEntry[]) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  darkMode: boolean;
  onToggleTheme: () => void;
}

export function PublicPortal({
  db,
  onUpdateDb,
  onNavigateUniverse,
  onOpenSignup,
  cart,
  onChangeCart,
  onNotify,
  darkMode,
  onToggleTheme,
}: PublicPortalProps) {
  const [tab, setTab] = useState<PublicTab>('home');
  const [selectedSalonId, setSelectedSalonId] = useState<string | null>(null);
  const [salonQuery, setSalonQuery] = useState('');
  const [communeFilter, setCommuneFilter] = useState<string>('all');
  const [productQuery, setProductQuery] = useState('');
  const [productCategory, setProductCategory] = useState<string>('all');
  const [productSort, setProductSort] = useState<'popular' | 'price_asc' | 'price_desc'>('popular');
  const [cartOpen, setCartOpen] = useState(false);

  // Booking modal state
  const [bookingModalEst, setBookingModalEst] = useState<Establishment | null>(null);
  const [bookingServiceId, setBookingServiceId] = useState<string>('');
  const [bookingStylistId, setBookingStylistId] = useState<string>('');
  const [bookingDate, setBookingDate] = useState<string>(todayIsoDate());
  const [bookingTime, setBookingTime] = useState<string>('14:30');
  const [bookingName, setBookingName] = useState('Jean-Marc Bamba');
  const [bookingPhone, setBookingPhone] = useState('+225 07 79 44 12 05');
  const [bookingNotes, setBookingNotes] = useState('');

  // Checkout state
  const [checkoutMode, setCheckoutMode] = useState<'seller_delivery' | 'pickup'>('seller_delivery');
  const [checkoutPayment, setCheckoutPayment] = useState<Exclude<PaymentMethod, 'combined'>>('wave');
  const [checkoutName, setCheckoutName] = useState('Jean-Marc Bamba');
  const [checkoutPhone, setCheckoutPhone] = useState('+225 07 79 44 12 05');
  const [checkoutAddress, setCheckoutAddress] = useState('Cocody Deux-Plateaux, Abidjan');

  const publishedSalons = useMemo(
    () => db.establishments.filter((e) => e.isPublished && e.status === 'active'),
    [db.establishments]
  );

  const communes = useMemo(() => {
    const set = new Set(publishedSalons.map((s) => s.commune));
    return ['all', ...Array.from(set)];
  }, [publishedSalons]);

  const filteredSalons = useMemo(() => {
    const q = salonQuery.trim().toLowerCase();
    return publishedSalons.filter((s) => {
      const matchCommune = communeFilter === 'all' || s.commune === communeFilter;
      const matchQ =
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.commune.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q);
      return matchCommune && matchQ;
    });
  }, [publishedSalons, communeFilter, salonQuery]);

  const marketplaceProducts = useMemo(
    () =>
      db.products.filter(
        (p) =>
          p.publishedToMarketplace &&
          p.moderationStatus === 'approved' &&
          db.establishments.some((e) => e.id === p.establishmentId && e.status === 'active')
      ),
    [db.products, db.establishments]
  );

  const productCategories = useMemo(() => {
    const set = new Set(marketplaceProducts.map((p) => p.category));
    return ['all', ...Array.from(set)];
  }, [marketplaceProducts]);

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    const list = marketplaceProducts.filter((p) => {
      const matchCat = productCategory === 'all' || p.category === productCategory;
      const matchQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      return matchCat && matchQ;
    });
    if (productSort === 'price_asc') {
      return [...list].sort((a, b) => (a.promoPriceXof ?? a.priceXof) - (b.promoPriceXof ?? b.priceXof));
    }
    if (productSort === 'price_desc') {
      return [...list].sort((a, b) => (b.promoPriceXof ?? b.priceXof) - (a.promoPriceXof ?? a.priceXof));
    }
    return [...list].sort((a, b) => b.rating - a.rating);
  }, [marketplaceProducts, productCategory, productQuery, productSort]);

  const cartDetails = useMemo(() => {
    return cart
      .map((entry) => {
        const product = db.products.find((p) => p.id === entry.productId);
        if (!product) return null;
        const est = db.establishments.find((e) => e.id === product.establishmentId);
        const unit = product.promoPriceXof ?? product.priceXof;
        return {
          ...entry,
          product,
          establishmentName: est?.name ?? 'Salon partenaire',
          unitPriceXof: unit,
          lineTotalXof: unit * entry.qty,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [cart, db.products, db.establishments]);

  const cartCount = cartDetails.reduce((s, i) => s + i.qty, 0);
  const cartSubtotal = cartDetails.reduce((s, i) => s + i.lineTotalXof, 0);
  const deliveryFee = checkoutMode === 'seller_delivery' && cartCount > 0 ? db.platformSettings.deliveryFeeXof : 0;

  const selectedSalon = selectedSalonId
    ? db.establishments.find((e) => e.id === selectedSalonId) ?? null
    : null;

  function openBookingFor(est: Establishment, defaultServiceId?: string) {
    const services = db.services.filter((s) => s.establishmentId === est.id && s.active);
    const stylists = db.staff.filter(
      (s) => s.establishmentId === est.id && s.active && (s.role === 'stylist' || s.role === 'owner' || s.role === 'manager')
    );
    setBookingModalEst(est);
    setBookingServiceId(defaultServiceId ?? services[0]?.id ?? '');
    setBookingStylistId(stylists[0]?.id ?? '');
    setBookingDate(todayIsoDate());
  }

  function handleConfirmBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!bookingModalEst) return;
    try {
      const { db: nextDb, booking } = createBookingWithConflictCheck(db, {
        establishmentId: bookingModalEst.id,
        customerName: bookingName,
        customerPhone: bookingPhone,
        serviceId: bookingServiceId,
        stylistId: bookingStylistId,
        date: bookingDate,
        startTime: bookingTime,
        notes: bookingNotes,
        actorName: bookingName,
      });
      onUpdateDb(nextDb);
      setBookingModalEst(null);
      setBookingNotes('');
      onNotify(`Rendez-vous confirmé (${booking.reference}) à ${booking.startTime}`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de créer la réservation.', 'error');
    }
  }

  function addToCart(product: ProductItem) {
    if (product.stockQty <= 0) {
      onNotify('Ce produit est actuellement en rupture de stock.', 'error');
      return;
    }
    const existing = cart.find((c) => c.productId === product.id);
    if (existing) {
      if (existing.qty >= product.stockQty) {
        onNotify(`Stock maximal atteint (${product.stockQty}).`, 'info');
        return;
      }
      onChangeCart(cart.map((c) => (c.productId === product.id ? { ...c, qty: c.qty + 1 } : c)));
    } else {
      onChangeCart([...cart, { productId: product.id, qty: 1 }]);
    }
    onNotify(`${product.name} ajouté au panier`, 'success');
  }

  function updateCartQty(productId: string, delta: number) {
    const prod = db.products.find((p) => p.id === productId);
    const next = cart
      .map((c) => {
        if (c.productId !== productId) return c;
        const target = c.qty + delta;
        if (target <= 0) return null;
        if (prod && target > prod.stockQty) return c;
        return { ...c, qty: target };
      })
      .filter((x): x is CartEntry => x !== null);
    onChangeCart(next);
  }

  function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { db: nextDb, order } = createMarketplaceOrder(db, {
        customerUserId: 'usr_client_1',
        customerName: checkoutName,
        customerPhone: checkoutPhone,
        deliveryAddress: checkoutAddress,
        fulfillmentMode: checkoutMode,
        paymentMethod: checkoutPayment,
        cartItems: cart,
        idempotencyKey: generateId('idem_ord'),
      });
      onUpdateDb(nextDb);
      onChangeCart([]);
      setCartOpen(false);
      onNotify(
        `Commande ${order.reference} enregistrée (${order.subOrders.length} sous-commande(s) vendeur)`,
        'success'
      );
      onNavigateUniverse('customer');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur lors de la commande.', 'error');
    }
  }

  const totalServicesCount = db.services.filter((s) => s.active).length;

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] dark:bg-black text-[#0A0A0A] dark:text-[#FAFAFA]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 h-16 bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur-md border-b-[1.5px] border-[#E4E4E7] dark:border-[#27272A] shadow-[0_2px_12px_rgba(0,0,0,0.06)] dark:shadow-[0_2px_18px_rgba(0,0,0,0.6)]">
        <div className="max-w-7xl mx-auto h-full px-6 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => {
              setTab('home');
              setSelectedSalonId(null);
            }}
            className="cursor-pointer transition-transform duration-150 hover:scale-[1.03]"
          >
            <BrandLogo size="md" />
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#52525B] dark:text-[#A1A1AA]">
            <button
              type="button"
              onClick={() => setTab('home')}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'home'
                  ? 'text-[#0A0A0A] dark:text-white border-[#0A0A0A] dark:border-white'
                  : 'border-transparent hover:text-[#0A0A0A] dark:hover:text-white'
              }`}
            >
              Accueil
            </button>
            <button
              type="button"
              onClick={() => setTab('salons')}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'salons' || tab === 'salon_detail'
                  ? 'text-[#0A0A0A] dark:text-white border-[#0A0A0A] dark:border-white'
                  : 'border-transparent hover:text-[#0A0A0A] dark:hover:text-white'
              }`}
            >
              Salons
            </button>
            <button
              type="button"
              onClick={() => setTab('boutique')}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'boutique'
                  ? 'text-[#0A0A0A] dark:text-white border-[#0A0A0A] dark:border-white'
                  : 'border-transparent hover:text-[#0A0A0A] dark:hover:text-white'
              }`}
            >
              Boutique
            </button>
            <button
              type="button"
              onClick={() => onNavigateUniverse('customer')}
              className="whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 border-transparent hover:text-[#0A0A0A] dark:hover:text-white transition-colors duration-150"
            >
              Mon compte
            </button>
            <button
              type="button"
              onClick={() => onNavigateUniverse('superadmin')}
              className="whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 border-transparent hover:text-[#0A0A0A] dark:hover:text-white transition-colors duration-150"
            >
              Superadmin
            </button>
          </nav>

          <div className="shrink-0">
            <MotionButton size="sm" onClick={() => onNavigateUniverse('salon')}>
              Espace Pro
            </MotionButton>
          </div>
        </div>
      </header>

      {/* Mobile navigation strip */}
      <div className="md:hidden flex items-center gap-2 overflow-x-auto px-4 py-2 bg-white dark:bg-[#0A0A0A] border-b border-[#E4E4E7] dark:border-[#27272A]">
        {(
          [
            ['home', 'Accueil'],
            ['salons', 'Salons'],
            ['boutique', 'Boutique'],
          ] as [PublicTab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 ${
              tab === k
                ? 'bg-[#0A0A0A] text-white dark:bg-white dark:text-[#0A0A0A]'
                : 'text-[#52525B] dark:text-[#A1A1AA]'
            }`}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onNavigateUniverse('customer')}
          className="px-3 py-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap shrink-0"
        >
          Mon compte
        </button>
        <button
          type="button"
          onClick={() => onNavigateUniverse('superadmin')}
          className="px-3 py-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] whitespace-nowrap shrink-0"
        >
          Superadmin
        </button>
      </div>

      {/* Main Content */}
      <main className="flex-1">
        <PageTransition pageKey={tab + (selectedSalonId ?? '')}>
          {tab === 'home' && (
            <div>
              {/* Hero Split with Vercel grid & strong elevation */}
              <section className="hc-grid-bg border-b-[1.5px] border-[#E4E4E7] dark:border-[#27272A]">
                <div className="max-w-7xl mx-auto px-6 py-12 lg:py-20">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
                    <div className="lg:col-span-6 flex flex-col justify-center">
                      <p className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] mb-4">
                        Plateforme SaaS &amp; Marketplace · Abidjan, Côte d’Ivoire · Devise XOF
                      </p>
                      <h1 className="text-4xl sm:text-5xl lg:text-[3.4rem] font-extrabold tracking-tight leading-[1.06] text-[#0A0A0A] dark:text-white">
                        Pilotez votre salon avec une précision chirurgicale.
                      </h1>
                      <p className="mt-5 text-base sm:text-lg text-[#52525B] dark:text-[#A1A1AA] max-w-xl leading-relaxed">
                        HairyCut réunit la gestion complète de vos établissements — caisse, sièges, tickets,
                        réservations, stocks et commissions — et une marketplace multi-vendeurs ouverte à
                        tous vos clients.
                      </p>
                      <div className="mt-8 flex flex-wrap items-center gap-3">
                        <MotionButton size="lg" onClick={() => setTab('salons')}>
                          Réserver un salon
                          <ArrowRight className="w-4 h-4" />
                        </MotionButton>
                        <MotionButton variant="secondary" size="lg" onClick={() => setTab('boutique')}>
                          Explorer la boutique
                        </MotionButton>
                        <MotionButton
                          variant="accent"
                          size="lg"
                          onClick={() => onNavigateUniverse('salon')}
                        >
                          Ouvrir le Dashboard Pro
                        </MotionButton>
                        <MotionButton
                          variant="ghost"
                          size="lg"
                          onClick={onOpenSignup}
                        >
                          Inscrire mon salon
                        </MotionButton>
                      </div>
                    </div>

                    <div className="lg:col-span-6">
                      <ElevatedCard className="h-full overflow-hidden rounded-2xl p-0" interactive>
                        <div className="relative h-72 sm:h-96 lg:h-full w-full">
                          <SafeImage
                            src={HERO_IMAGE}
                            alt="Intérieur architectural d'un salon de coiffure HairyCut à Abidjan"
                            className="w-full h-full"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent flex flex-col justify-end p-6">
                            <p className="text-xs font-medium text-white/80">
                              Cocody Riviera · Le Plateau · Marcory Zone 4
                            </p>
                            <p className="mt-1 text-xl font-bold text-white">
                              {publishedSalons.length} établissements connectés en temps réel
                            </p>
                          </div>
                        </div>
                      </ElevatedCard>
                    </div>
                  </div>

                  {/* Full-width 4-column metric strip below hero split */}
                  <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 gap-5">
                    {[
                      { label: 'Salons partenaires', value: String(publishedSalons.length), hint: 'Abidjan & périphérie' },
                      { label: 'Prestations actives', value: String(totalServicesCount), hint: 'Réservation anti-conflit' },
                      { label: 'Produits marketplace', value: String(marketplaceProducts.length), hint: 'Multi-vendeurs vérifiés' },
                      { label: 'Commission plateforme', value: `${db.platformSettings.marketplaceCommissionRate}%`, hint: 'Configurable par Superadmin' },
                    ].map((kpi) => (
                      <ElevatedCard key={kpi.label} className="p-5">
                        <p className="text-xs font-medium text-[#52525B] dark:text-[#A1A1AA]">{kpi.label}</p>
                        <p className="mt-2 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-[#0A0A0A] dark:text-white">
                          {kpi.value}
                        </p>
                        <p className="mt-1 text-xs text-[#71717A] dark:text-[#A1A1AA]">{kpi.hint}</p>
                      </ElevatedCard>
                    ))}
                  </div>
                </div>
              </section>

              {/* Featured Salons Section */}
              <section className="max-w-7xl mx-auto px-6 py-16">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0A0A0A] dark:text-white">
                      Salons à la une à Abidjan
                    </h2>
                    <p className="mt-1.5 text-sm text-[#52525B] dark:text-[#A1A1AA]">
                      Consultez les prestations, les tarifs en FCFA et réservez un créneau garanti.
                    </p>
                  </div>
                  <MotionButton variant="secondary" size="sm" onClick={() => setTab('salons')}>
                    Voir tous les salons
                    <ArrowRight className="w-3.5 h-3.5" />
                  </MotionButton>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {publishedSalons.map((salon) => {
                    const srvCount = db.services.filter((s) => s.establishmentId === salon.id && s.active).length;
                    const minPrice = Math.min(
                      ...db.services
                        .filter((s) => s.establishmentId === salon.id && s.active)
                        .map((s) => s.priceXof)
                    );
                    return (
                      <ElevatedCard
                        key={salon.id}
                        className="overflow-hidden flex flex-col"
                        onClick={() => {
                          setSelectedSalonId(salon.id);
                          setTab('salon_detail');
                        }}
                      >
                        <div className="aspect-[4/3] w-full overflow-hidden bg-[#F4F4F5] dark:bg-[#141414]">
                          <SafeImage
                            src={salon.imageUrl}
                            alt={salon.name}
                            className="w-full h-full transition-transform duration-300 hover:scale-105"
                          />
                        </div>
                        <div className="p-5 flex-1 flex flex-col">
                          <div className="flex items-center gap-2 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                            <span>{salon.commune}</span>
                            <span aria-hidden="true">·</span>
                            <span>{salon.rating.toFixed(1)} ({salon.reviewCount} avis)</span>
                            <span aria-hidden="true">·</span>
                            <span>{srvCount} prestations</span>
                          </div>
                          <h3 className="mt-2 text-lg font-bold text-[#0A0A0A] dark:text-white">
                            {salon.name}
                          </h3>
                          <p className="mt-1.5 text-sm text-[#52525B] dark:text-[#A1A1AA] line-clamp-2 flex-1">
                            {salon.description}
                          </p>
                          <div className="mt-4 pt-4 border-t border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between gap-2">
                            <span className="text-sm font-mono font-semibold tabular-nums text-[#0A0A0A] dark:text-white">
                              Dès {formatXof(Number.isFinite(minPrice) ? minPrice : 5000)}
                            </span>
                            <MotionButton
                              size="sm"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                openBookingFor(salon);
                              }}
                            >
                              Réserver
                            </MotionButton>
                          </div>
                        </div>
                      </ElevatedCard>
                    );
                  })}
                </div>
              </section>

              {/* Featured Marketplace Section */}
              <section className="max-w-7xl mx-auto px-6 pb-20">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#0A0A0A] dark:text-white">
                      Boutique multi-vendeurs
                    </h2>
                    <p className="mt-1.5 text-sm text-[#52525B] dark:text-[#A1A1AA]">
                      Soins capillaires, élixirs barbe et matériel professionnel vendus directement par les salons.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <MotionButton variant="secondary" size="sm" onClick={() => setCartOpen(true)}>
                      <ShoppingBag className="w-3.5 h-3.5" />
                      Panier ({cartCount})
                    </MotionButton>
                    <MotionButton size="sm" onClick={() => setTab('boutique')}>
                      Tout voir
                    </MotionButton>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {marketplaceProducts.slice(0, 3).map((prod) => {
                    const vendor = db.establishments.find((e) => e.id === prod.establishmentId);
                    const price = prod.promoPriceXof ?? prod.priceXof;
                    return (
                      <ElevatedCard key={prod.id} className="overflow-hidden flex flex-col">
                        <div className="aspect-[4/3] w-full overflow-hidden bg-[#F4F4F5] dark:bg-[#141414]">
                          <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                        </div>
                        <div className="p-5 flex-1 flex flex-col">
                          <div className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                            {prod.category} · {vendor?.commune ?? 'Abidjan'} · {prod.stockQty} en stock
                          </div>
                          <h3 className="mt-2 text-base font-bold text-[#0A0A0A] dark:text-white">
                            {prod.name}
                          </h3>
                          <p className="mt-1 text-xs text-[#52525B] dark:text-[#A1A1AA] line-clamp-2 flex-1">
                            {prod.description}
                          </p>
                          <div className="mt-4 pt-4 border-t border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between gap-3">
                            <div>
                              <span className="text-base font-bold font-mono tabular-nums text-[#0A0A0A] dark:text-white">
                                {formatXof(price)}
                              </span>
                              {prod.promoPriceXof && (
                                <span className="ml-2 text-xs font-mono line-through text-[#71717A]">
                                  {formatXof(prod.priceXof)}
                                </span>
                              )}
                            </div>
                            <MotionButton size="sm" onClick={() => addToCart(prod)}>
                              <Plus className="w-3.5 h-3.5" />
                              Ajouter
                            </MotionButton>
                          </div>
                        </div>
                      </ElevatedCard>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          {tab === 'salons' && (
            <section className="max-w-7xl mx-auto px-6 py-12">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
                <div>
                  <h1 className="text-3xl font-extrabold tracking-tight text-[#0A0A0A] dark:text-white">
                    Découvrir les salons
                  </h1>
                  <p className="mt-1.5 text-sm text-[#52525B] dark:text-[#A1A1AA]">
                    Recherchez un établissement vérifié par commune, consultez ses tarifs et réservez en ligne.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={salonQuery}
                      onChange={(e) => setSalonQuery(e.target.value)}
                      placeholder="Rechercher un salon..."
                      className={`${INPUT_CLASS} pl-9`}
                    />
                  </div>
                  <SegmentedControl
                    layoutId="commune-filter"
                    value={communeFilter}
                    onChange={setCommuneFilter}
                    options={communes.map((c) => ({ value: c, label: c === 'all' ? 'Toutes' : c }))}
                  />
                </div>
              </div>

              {filteredSalons.length === 0 ? (
                <ElevatedCard interactive={false} className="p-12 text-center">
                  <p className="text-base font-semibold text-[#0A0A0A] dark:text-white">
                    Aucun salon ne correspond à votre recherche.
                  </p>
                  <MotionButton
                    variant="secondary"
                    size="sm"
                    className="mt-4"
                    onClick={() => {
                      setSalonQuery('');
                      setCommuneFilter('all');
                    }}
                  >
                    Réinitialiser les filtres
                  </MotionButton>
                </ElevatedCard>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {filteredSalons.map((salon) => {
                    const services = db.services.filter((s) => s.establishmentId === salon.id && s.active);
                    return (
                      <ElevatedCard
                        key={salon.id}
                        className="overflow-hidden flex flex-col"
                        onClick={() => {
                          setSelectedSalonId(salon.id);
                          setTab('salon_detail');
                        }}
                      >
                        <div className="aspect-[4/3] w-full overflow-hidden">
                          <SafeImage src={salon.imageUrl} alt={salon.name} className="w-full h-full" />
                        </div>
                        <div className="p-5 flex-1 flex flex-col">
                          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                            {salon.commune}, {salon.city} · {salon.seatCount} sièges · {salon.rating.toFixed(1)} / 5
                          </p>
                          <h3 className="mt-2 text-lg font-bold text-[#0A0A0A] dark:text-white">
                            {salon.name}
                          </h3>
                          <p className="mt-1.5 text-sm text-[#52525B] dark:text-[#A1A1AA] flex-1">
                            {salon.description}
                          </p>
                          <div className="mt-4 pt-4 border-t border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between">
                            <span className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                              {services.length} prestations
                            </span>
                            <MotionButton
                              size="sm"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                openBookingFor(salon);
                              }}
                            >
                              Prendre rendez-vous
                            </MotionButton>
                          </div>
                        </div>
                      </ElevatedCard>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {tab === 'salon_detail' && selectedSalon && (
            <section className="max-w-7xl mx-auto px-6 py-10">
              <MotionButton variant="ghost" size="sm" onClick={() => setTab('salons')} className="mb-6">
                <ArrowLeft className="w-4 h-4" />
                Retour aux salons
              </MotionButton>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
                <div className="lg:col-span-7">
                  <ElevatedCard interactive={false} className="overflow-hidden h-full">
                    <div className="aspect-[16/10] w-full">
                      <SafeImage
                        src={selectedSalon.imageUrl}
                        alt={selectedSalon.name}
                        className="w-full h-full"
                      />
                    </div>
                  </ElevatedCard>
                </div>
                <div className="lg:col-span-5">
                  <ElevatedCard interactive={false} className="p-6 h-full flex flex-col justify-between">
                    <div>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                        {selectedSalon.commune} · {selectedSalon.city} · Note {selectedSalon.rating.toFixed(1)} ({selectedSalon.reviewCount} avis)
                      </p>
                      <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-[#0A0A0A] dark:text-white">
                        {selectedSalon.name}
                      </h1>
                      <p className="mt-3 text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
                        {selectedSalon.description}
                      </p>
                      <div className="mt-5 space-y-2 text-sm text-[#3F3F46] dark:text-[#D4D4D8]">
                        <div className="flex items-center gap-2">
                          <MapPin className="w-4 h-4 shrink-0" />
                          <span>{selectedSalon.address}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Clock className="w-4 h-4 shrink-0" />
                          <span>Ouvert 7j/7 · Horaires Abidjan (GMT)</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Star className="w-4 h-4 shrink-0" />
                          <span>{selectedSalon.seatCount} sièges disponibles</span>
                        </div>
                      </div>
                    </div>
                    <MotionButton size="lg" className="mt-6 w-full" onClick={() => openBookingFor(selectedSalon)}>
                      <Calendar className="w-4 h-4" />
                      Réserver un créneau
                    </MotionButton>
                  </ElevatedCard>
                </div>
              </div>

              <div className="mt-10">
                <h2 className="text-xl font-bold text-[#0A0A0A] dark:text-white mb-5">
                  Carte des prestations &amp; tarifs
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {db.services
                    .filter((s) => s.establishmentId === selectedSalon.id && s.active)
                    .map((srv) => (
                      <ElevatedCard key={srv.id} className="p-5 flex items-center justify-between gap-4">
                        <div>
                          <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                            {srv.category} · {srv.durationMin} min
                          </p>
                          <h3 className="mt-1 font-semibold text-[#0A0A0A] dark:text-white">{srv.name}</h3>
                          <p className="mt-1 text-xs text-[#52525B] dark:text-[#A1A1AA]">{srv.description}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-mono font-bold tabular-nums text-[#0A0A0A] dark:text-white">
                            {formatXof(srv.priceXof)}
                          </p>
                          <MotionButton
                            size="sm"
                            variant="secondary"
                            className="mt-2"
                            onClick={() => openBookingFor(selectedSalon, srv.id)}
                          >
                            Choisir
                          </MotionButton>
                        </div>
                      </ElevatedCard>
                    ))}
                </div>
              </div>
            </section>
          )}

          {tab === 'boutique' && (
            <section className="max-w-7xl mx-auto px-6 py-12">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
                <div>
                  <h1 className="text-3xl font-extrabold tracking-tight text-[#0A0A0A] dark:text-white">
                    Marketplace Boutique
                  </h1>
                  <p className="mt-1.5 text-sm text-[#52525B] dark:text-[#A1A1AA]">
                    Commandez auprès de plusieurs salons en un seul panier : les sous-commandes sont réparties automatiquement.
                  </p>
                </div>
                <MotionButton variant="accent" onClick={() => setCartOpen(true)}>
                  <ShoppingBag className="w-4 h-4" />
                  Mon panier ({cartCount}) · {formatXof(cartSubtotal)}
                </MotionButton>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
                <SegmentedControl
                  layoutId="product-category-filter"
                  value={productCategory}
                  onChange={setProductCategory}
                  options={productCategories.map((c) => ({ value: c, label: c === 'all' ? 'Tous' : c }))}
                />
                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <div className="relative flex-1 sm:w-60">
                    <Search className="w-4 h-4 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={productQuery}
                      onChange={(e) => setProductQuery(e.target.value)}
                      placeholder="Rechercher un produit..."
                      className={`${INPUT_CLASS} pl-9`}
                    />
                  </div>
                  <select
                    value={productSort}
                    onChange={(e) => setProductSort(e.target.value as typeof productSort)}
                    className={`${INPUT_CLASS} w-auto`}
                    aria-label="Trier les produits"
                  >
                    <option value="popular">Populaires</option>
                    <option value="price_asc">Prix croissant</option>
                    <option value="price_desc">Prix décroissant</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredProducts.map((prod) => {
                  const vendor = db.establishments.find((e) => e.id === prod.establishmentId);
                  const price = prod.promoPriceXof ?? prod.priceXof;
                  return (
                    <ElevatedCard key={prod.id} className="overflow-hidden flex flex-col">
                      <div className="aspect-[4/3] w-full overflow-hidden">
                        <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                      </div>
                      <div className="p-5 flex-1 flex flex-col">
                        <div className="flex items-center justify-between gap-2 text-xs text-[#52525B] dark:text-[#A1A1AA]">
                          <span className="truncate flex items-center gap-1">
                            <Store className="w-3.5 h-3.5 shrink-0" />
                            {vendor?.name ?? 'Salon'}
                          </span>
                          <span className="shrink-0">{prod.stockQty} disp.</span>
                        </div>
                        <h3 className="mt-2 text-base font-bold text-[#0A0A0A] dark:text-white">
                          {prod.name}
                        </h3>
                        <p className="mt-1 text-xs text-[#52525B] dark:text-[#A1A1AA] line-clamp-2 flex-1">
                          {prod.description}
                        </p>
                        <div className="mt-4 pt-4 border-t border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between">
                          <div>
                            <span className="font-mono font-bold tabular-nums text-[#0A0A0A] dark:text-white">
                              {formatXof(price)}
                            </span>
                            {prod.promoPriceXof && (
                              <span className="ml-2 text-xs font-mono line-through text-[#71717A]">
                                {formatXof(prod.priceXof)}
                              </span>
                            )}
                          </div>
                          <MotionButton size="sm" disabled={prod.stockQty <= 0} onClick={() => addToCart(prod)}>
                            <Plus className="w-3.5 h-3.5" />
                            {prod.stockQty > 0 ? 'Ajouter' : 'Épuisé'}
                          </MotionButton>
                        </div>
                      </div>
                    </ElevatedCard>
                  );
                })}
              </div>
            </section>
          )}
        </PageTransition>
      </main>

      {/* Footer */}
      <footer className="border-t-[1.5px] border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#0A0A0A]">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#52525B] dark:text-[#A1A1AA]">
          <div className="flex flex-wrap items-center gap-3">
            <BrandLogo size="sm" />
            <span>·</span>
            <span>Abidjan, Côte d’Ivoire</span>
            <span>·</span>
            <span>XOF (Franc CFA)</span>
            <span>·</span>
            <span>Africa/Abidjan</span>
          </div>
          <div className="flex items-center gap-3">
            <PWAInstallButton size="sm" />
            <MotionButton variant="secondary" size="sm" onClick={onToggleTheme}>
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {darkMode ? 'Thème clair' : 'Thème sombre'}
            </MotionButton>
          </div>
        </div>
      </footer>

      {/* Floating Cart Button when items present */}
      <AnimatePresence>
        {cartCount > 0 && !cartOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.85, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.85, y: 20 }}
            transition={{ duration: 0.2, ease: SPRING_EASE }}
            className="fixed bottom-6 left-6 z-40"
          >
            <MotionButton variant="primary" size="lg" onClick={() => setCartOpen(true)}>
              <ShoppingBag className="w-4 h-4" />
              Panier ({cartCount}) · {formatXof(cartSubtotal)}
            </MotionButton>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Booking Modal */}
      <ModalDialog
        open={Boolean(bookingModalEst)}
        onClose={() => setBookingModalEst(null)}
        title={bookingModalEst ? `Réserver — ${bookingModalEst.name}` : 'Réserver'}
        subtitle="Vérification instantanée des disponibilités coiffeur et anti-doublon."
      >
        {bookingModalEst && (
          <form onSubmit={handleConfirmBooking} className="space-y-4">
            <div>
              <label className={LABEL_CLASS}>Prestation</label>
              <select
                value={bookingServiceId}
                onChange={(e) => setBookingServiceId(e.target.value)}
                required
                className={INPUT_CLASS}
              >
                {db.services
                  .filter((s) => s.establishmentId === bookingModalEst.id && s.active)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} — {formatXof(s.priceXof)} ({s.durationMin} min)
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>Coiffeur</label>
              <select
                value={bookingStylistId}
                onChange={(e) => setBookingStylistId(e.target.value)}
                required
                className={INPUT_CLASS}
              >
                {db.staff
                  .filter(
                    (s) =>
                      s.establishmentId === bookingModalEst.id &&
                      s.active &&
                      (s.role === 'stylist' || s.role === 'owner' || s.role === 'manager')
                  )
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName} — {s.specialty}
                    </option>
                  ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>Date</label>
                <input
                  type="date"
                  value={bookingDate}
                  onChange={(e) => setBookingDate(e.target.value)}
                  required
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Heure de début</label>
                <input
                  type="time"
                  value={bookingTime}
                  onChange={(e) => setBookingTime(e.target.value)}
                  required
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={LABEL_CLASS}>Nom complet</label>
                <input
                  value={bookingName}
                  onChange={(e) => setBookingName(e.target.value)}
                  required
                  className={INPUT_CLASS}
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Téléphone</label>
                <input
                  value={bookingPhone}
                  onChange={(e) => setBookingPhone(e.target.value)}
                  required
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            <div>
              <label className={LABEL_CLASS}>Notes (facultatif)</label>
              <textarea
                rows={2}
                value={bookingNotes}
                onChange={(e) => setBookingNotes(e.target.value)}
                placeholder="Précisions pour le coiffeur..."
                className={INPUT_CLASS}
              />
            </div>
            <div className="pt-2 flex items-center justify-end gap-3">
              <MotionButton type="button" variant="secondary" onClick={() => setBookingModalEst(null)}>
                Annuler
              </MotionButton>
              <MotionButton type="submit" variant="accent">
                <CheckCircle2 className="w-4 h-4" />
                Confirmer le rendez-vous
              </MotionButton>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Multi-Vendor Cart Drawer */}
      <DrawerSheet
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        title="Panier marketplace"
        subtitle={`${cartCount} article(s) · Fractionnement automatique par salon vendeur`}
      >
        {cartDetails.length === 0 ? (
          <div className="text-center py-12">
            <ShoppingBag className="w-10 h-10 mx-auto text-[#A1A1AA] mb-3" />
            <p className="text-sm font-medium text-[#0A0A0A] dark:text-white">Votre panier est vide.</p>
            <MotionButton
              variant="secondary"
              size="sm"
              className="mt-4"
              onClick={() => {
                setCartOpen(false);
                setTab('boutique');
              }}
            >
              Découvrir la boutique
            </MotionButton>
          </div>
        ) : (
          <form onSubmit={handleCheckout} className="space-y-6">
            <div className="space-y-3">
              {cartDetails.map((item) => (
                <div
                  key={item.productId}
                  className="p-3.5 rounded-xl bg-[#F4F4F5] dark:bg-[#141414] border border-[#E4E4E7] dark:border-[#27272A] flex gap-3"
                >
                  <SafeImage
                    src={item.product.imageUrl}
                    alt={item.product.name}
                    className="w-16 h-16 rounded-lg shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-[#0A0A0A] dark:text-white truncate">
                      {item.product.name}
                    </p>
                    <p className="text-xs text-[#52525B] dark:text-[#A1A1AA] truncate">
                      {item.establishmentName}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, -1)}
                          className="w-7 h-7 rounded-md border border-[#D4D4D8] dark:border-[#3F3F46] bg-white dark:bg-[#0A0A0A] flex items-center justify-center cursor-pointer"
                          aria-label="Diminuer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-6 text-center text-xs font-mono font-semibold tabular-nums">
                          {item.qty}
                        </span>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, 1)}
                          className="w-7 h-7 rounded-md border border-[#D4D4D8] dark:border-[#3F3F46] bg-white dark:bg-[#0A0A0A] flex items-center justify-center cursor-pointer"
                          aria-label="Augmenter"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, -999)}
                          className="ml-1 text-[#71717A] hover:text-[#E11D48] cursor-pointer"
                          aria-label="Retirer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <span className="text-xs font-mono font-bold tabular-nums text-[#0A0A0A] dark:text-white">
                        {formatXof(item.lineTotalXof)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-3 pt-4 border-t border-[#E4E4E7] dark:border-[#27272A]">
              <SegmentedControl
                layoutId="checkout-mode"
                value={checkoutMode}
                onChange={setCheckoutMode}
                options={[
                  { value: 'seller_delivery', label: 'Livraison vendeur' },
                  { value: 'pickup', label: 'Retrait au salon' },
                ]}
              />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Nom</label>
                  <input value={checkoutName} onChange={(e) => setCheckoutName(e.target.value)} required className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Téléphone</label>
                  <input value={checkoutPhone} onChange={(e) => setCheckoutPhone(e.target.value)} required className={INPUT_CLASS} />
                </div>
              </div>
              {checkoutMode === 'seller_delivery' && (
                <div>
                  <label className={LABEL_CLASS}>Adresse de livraison</label>
                  <input value={checkoutAddress} onChange={(e) => setCheckoutAddress(e.target.value)} required className={INPUT_CLASS} />
                </div>
              )}
              <div>
                <label className={LABEL_CLASS}>Mode de paiement</label>
                <select
                  value={checkoutPayment}
                  onChange={(e) => setCheckoutPayment(e.target.value as typeof checkoutPayment)}
                  className={INPUT_CLASS}
                >
                  <option value="wave">Wave (confirmation manuelle / webhook)</option>
                  <option value="orange_money">Orange Money</option>
                  <option value="mtn_momo">MTN MoMo</option>
                  <option value="cash">Espèces à la livraison / retrait</option>
                </select>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#F4F4F5] dark:bg-[#141414] border border-[#E4E4E7] dark:border-[#27272A] space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-[#52525B] dark:text-[#A1A1AA]">Sous-total</span>
                <span className="font-mono tabular-nums">{formatXof(cartSubtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#52525B] dark:text-[#A1A1AA]">Frais de livraison</span>
                <span className="font-mono tabular-nums">{formatXof(deliveryFee)}</span>
              </div>
              <div className="pt-2 border-t border-[#D4D4D8] dark:border-[#2E2E32] flex justify-between font-bold text-[#0A0A0A] dark:text-white">
                <span>Total à régler</span>
                <span className="font-mono tabular-nums">{formatXof(cartSubtotal + deliveryFee)}</span>
              </div>
              <p className="text-[11px] text-[#71717A] flex items-center gap-1.5 pt-1">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                Paiement vérifié côté vendeur — aucune confirmation simulée.
              </p>
            </div>

            <MotionButton type="submit" variant="accent" size="lg" className="w-full">
              Valider la commande
            </MotionButton>
          </form>
        )}
      </DrawerSheet>
    </div>
  );
}
