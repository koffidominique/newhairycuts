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
  Heart,
  Phone,
  BookOpen,
  Globe,
  TrendingUp,
} from 'lucide-react';
import type {
  AppUniverse,
  Establishment,
  HairyCutDatabase,
  PaymentMethod,
  ProductItem,
  PublicTab,
  SalonAudience,
} from '../../types/domain';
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
import { QueueWidget } from './QueueWidget';
import {
  computeMarketplacePrice,
  createBookingWithConflictCheck,
  createMarketplaceOrder,
  getEffectiveCms,
  getEffectiveCustomerPreferences,
  toggleFavoriteProduct,
  toggleFavoriteSalon,
} from '../../services/hairycutStore';
import { PWAInstallButton } from '../shared/PWAControls';
import { BrandLogo } from '../shared/BrandLogo';
import {
  createBookingViaApi,
  createMarketplaceOrderViaApi,
} from '../../services/tenantApiClient';

export interface CartEntry {
  productId: string;
  qty: number;
}

interface PublicPortalProps {
  db: HairyCutDatabase;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNavigateUniverse: (universe: AppUniverse) => void;
  onOpenSignup: () => void;
  onOpenAccount?: () => void;
  accountLabel?: string;
  cart: CartEntry[];
  onChangeCart: (next: CartEntry[]) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  /** Si présent, réservation et commande passent par les API serveur. */
  userToken?: string | null;
  onServerSynced?: () => void | Promise<void>;
}

export function PublicPortal({
  db,
  onUpdateDb,
  onNavigateUniverse,
  onOpenSignup,
  onOpenAccount,
  accountLabel,
  cart,
  onChangeCart,
  onNotify,
  darkMode,
  onToggleTheme,
  userToken,
  onServerSynced,
}: PublicPortalProps) {
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const cms = getEffectiveCms(db);
  const clientPrefs = getEffectiveCustomerPreferences(db);

  const [tab, setTab] = useState<PublicTab>('home');
  const [selectedSalonId, setSelectedSalonId] = useState<string | null>(null);
  const [salonQuery, setSalonQuery] = useState('');
  const [communeFilter, setCommuneFilter] = useState<string>('all');
  const [audienceFilter, setAudienceFilter] = useState<'all' | SalonAudience>('all');
  const [productQuery, setProductQuery] = useState('');
  const [productCategory, setProductCategory] = useState<string>('all');
  const [productSort, setProductSort] = useState<'popular' | 'price_asc' | 'price_desc'>('popular');
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedArticleId, setSelectedArticleId] = useState<string | null>(null);
  const [editorialQuery, setEditorialQuery] = useState('');
  const [editorialTheme, setEditorialTheme] = useState<string>('all');

  const publishedArticles = useMemo(
    () => cms.articles.filter((a) => a.published),
    [cms.articles]
  );

  const editorialThemes = useMemo(() => {
    const unique = Array.from(new Set(publishedArticles.map((a) => a.tag).filter(Boolean)));
    return unique;
  }, [publishedArticles]);

  const filteredArticles = useMemo(() => {
    const q = editorialQuery.trim().toLowerCase();
    return publishedArticles.filter((a) => {
      if (editorialTheme !== 'all' && a.tag !== editorialTheme) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.summary.toLowerCase().includes(q) ||
        a.tag.toLowerCase().includes(q) ||
        (a.body ?? '').toLowerCase().includes(q)
      );
    });
  }, [publishedArticles, editorialQuery, editorialTheme]);

  const selectedArticle = useMemo(
    () => publishedArticles.find((a) => a.id === selectedArticleId) ?? null,
    [publishedArticles, selectedArticleId]
  );

  function openArticle(articleId: string) {
    setSelectedArticleId(articleId);
    setTab('editorial_detail');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // Booking modal state
  const [bookingModalEst, setBookingModalEst] = useState<Establishment | null>(null);
  const [bookingServiceId, setBookingServiceId] = useState<string>('');
  const [bookingStylistId, setBookingStylistId] = useState<string>('');
  const [bookingDate, setBookingDate] = useState<string>(todayIsoDate());
  const [bookingTime, setBookingTime] = useState<string>('14:30');
  const [bookingName, setBookingName] = useState(clientPrefs.fullName);
  const [bookingPhone, setBookingPhone] = useState(clientPrefs.phone);
  const [bookingNotes, setBookingNotes] = useState('');

  // Checkout state
  const [checkoutMode, setCheckoutMode] = useState<'seller_delivery' | 'pickup'>('seller_delivery');
  const [checkoutPayment, setCheckoutPayment] = useState<Exclude<PaymentMethod, 'combined'>>('cash');
  const [checkoutName, setCheckoutName] = useState(clientPrefs.fullName);
  const [checkoutPhone, setCheckoutPhone] = useState(clientPrefs.phone);
  const [checkoutAddress, setCheckoutAddress] = useState(clientPrefs.address);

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
      const matchAudience =
        audienceFilter === 'all' ||
        !s.audiences?.length ||
        s.audiences.includes(audienceFilter);
      const matchQ =
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.commune.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q);
      return matchCommune && matchAudience && matchQ;
    });
  }, [publishedSalons, communeFilter, audienceFilter, salonQuery]);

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

  const markupPercent = db.platformSettings.marketplaceCommissionRate;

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
      return [...list].sort(
        (a, b) =>
          computeMarketplacePrice(a.promoPriceXof ?? a.priceXof, markupPercent).publicPriceXof -
          computeMarketplacePrice(b.promoPriceXof ?? b.priceXof, markupPercent).publicPriceXof
      );
    }
    if (productSort === 'price_desc') {
      return [...list].sort(
        (a, b) =>
          computeMarketplacePrice(b.promoPriceXof ?? b.priceXof, markupPercent).publicPriceXof -
          computeMarketplacePrice(a.promoPriceXof ?? a.priceXof, markupPercent).publicPriceXof
      );
    }
    return [...list].sort((a, b) => b.rating - a.rating);
  }, [marketplaceProducts, productCategory, productQuery, productSort, markupPercent]);

  const cartDetails = useMemo(() => {
    return cart
      .map((entry) => {
        const product = db.products.find((p) => p.id === entry.productId);
        if (!product) return null;
        const est = db.establishments.find((e) => e.id === product.establishmentId);
        const unit = computeMarketplacePrice(product.promoPriceXof ?? product.priceXof, markupPercent).publicPriceXof;
        return {
          ...entry,
          product,
          establishmentName: est?.name ?? 'Salon partenaire',
          unitPriceXof: unit,
          lineTotalXof: unit * entry.qty,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [cart, db.products, db.establishments, markupPercent]);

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

  async function handleConfirmBooking(e: React.FormEvent) {
    e.preventDefault();
    if (!bookingModalEst || checkoutBusy) return;
    setCheckoutBusy(true);
    try {
      if (userToken) {
        const { booking } = await createBookingViaApi(
          bookingModalEst.id,
          {
            serviceId: bookingServiceId,
            staffId: bookingStylistId || undefined,
            date: bookingDate,
            startTime: bookingTime,
            customerName: bookingName,
            customerPhone: bookingPhone,
            notes: bookingNotes || undefined,
          },
          userToken
        );
        setBookingModalEst(null);
        setBookingNotes('');
        onNotify(
          `Rendez-vous enregistré (${booking.reference}) le ${booking.date} à ${booking.startTime} — en attente de confirmation du salon.`,
          'success'
        );
        await onServerSynced?.();
        return;
      }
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
    } finally {
      setCheckoutBusy(false);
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

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (checkoutBusy) return;
    setCheckoutBusy(true);
    try {
      if (userToken) {
        const { order } = await createMarketplaceOrderViaApi(
          {
            items: cart,
            fulfillmentMode: checkoutMode,
            deliveryAddress: checkoutAddress,
            paymentMethod: checkoutPayment,
            customerName: checkoutName,
            customerPhone: checkoutPhone,
            idempotencyKey: generateId('idem_ord'),
          },
          userToken
        );
        onChangeCart([]);
        setCartOpen(false);
        onNotify(
          `Commande ${order.reference} enregistrée (${order.subOrders.length} sous-commande(s) vendeur, total ${formatXof(order.totalXof)})`,
          'success'
        );
        await onServerSynced?.();
        onNavigateUniverse('customer');
        return;
      }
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
    } finally {
      setCheckoutBusy(false);
    }
  }

  const totalServicesCount = db.services.filter((s) => s.active).length;

  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-black text-black dark:text-white">
      {/* CMS Campaign / Announcement Banner */}
      {cms.announcementEnabled && cms.announcementText.trim() && (
        <div className="bg-black text-white dark:bg-white dark:text-black px-4 py-2 text-xs">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-center gap-3 text-center">
            <span>{cms.announcementText}</span>
            {cms.announcementCta.trim() && (
              <button
                type="button"
                onClick={() => setTab('boutique')}
                className="font-semibold underline underline-offset-2 cursor-pointer"
              >
                {cms.announcementCta}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 h-16 bg-white/95 dark:bg-black/95 backdrop-blur-md border-b-[1.5px] border-black dark:border-white shadow-[0_2px_12px_rgba(0,0,0,0.06)] dark:shadow-[0_2px_18px_rgba(0,0,0,0.6)]">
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

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-black dark:text-white">
            <button
              type="button"
              onClick={() => setTab('home')}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'home'
                  ? 'text-black dark:text-white border-black dark:border-white'
                  : 'border-transparent hover:text-black dark:hover:text-white'
              }`}
            >
              Accueil
            </button>
            <button
              type="button"
              onClick={() => setTab('salons')}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'salons' || tab === 'salon_detail'
                  ? 'text-black dark:text-white border-black dark:border-white'
                  : 'border-transparent hover:text-black dark:hover:text-white'
              }`}
            >
              Salons
            </button>
            <button
              type="button"
              onClick={() => setTab('boutique')}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'boutique'
                  ? 'text-black dark:text-white border-black dark:border-white'
                  : 'border-transparent hover:text-black dark:hover:text-white'
              }`}
            >
              Boutique
            </button>
            <button
              type="button"
              onClick={() => {
                setSelectedArticleId(null);
                setTab('editorial');
              }}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'editorial' || tab === 'editorial_detail'
                  ? 'text-black dark:text-white border-black dark:border-white'
                  : 'border-transparent hover:text-black dark:hover:text-white'
              }`}
            >
              Conseil &amp; Actu
            </button>
            <button
              type="button"
              onClick={() => (onOpenAccount ? onOpenAccount() : onNavigateUniverse('customer'))}
              className="whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 border-transparent hover:text-black dark:hover:text-white transition-colors duration-150"
            >
              {accountLabel ?? 'Mon compte'}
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
      <div className="md:hidden flex items-center gap-2 overflow-x-auto px-4 py-2 bg-white dark:bg-black border-b border-black dark:border-white">
        {(
          [
            ['home', 'Accueil'],
            ['salons', 'Salons'],
            ['boutique', 'Boutique'],
            ['editorial', 'Conseil & Actu'],
          ] as [PublicTab, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 ${
              tab === k || (k === 'editorial' && tab === 'editorial_detail')
                ? 'bg-black text-white dark:bg-white dark:text-black'
                : 'text-black dark:text-white'
            }`}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => (onOpenAccount ? onOpenAccount() : onNavigateUniverse('customer'))}
          className="px-3 py-1.5 text-xs font-medium text-black dark:text-white whitespace-nowrap shrink-0"
        >
          {accountLabel ?? 'Mon compte'}
        </button>
      </div>

      {/* Main Content */}
      <main className="flex-1">
        <PageTransition pageKey={tab + (selectedSalonId ?? '') + (selectedArticleId ?? '')}>
          {tab === 'home' && (
            <div>
              {/* Hero Split with Vercel grid & strong elevation */}
              <section className="hc-grid-bg border-b-[1.5px] border-black dark:border-white">
                <div className="max-w-7xl mx-auto px-6 py-12 lg:py-20">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
                    <div className="lg:col-span-6 flex flex-col justify-center">
                      <p className="text-xs font-medium text-black dark:text-white mb-4">
                        {cms.heroEyebrow}
                      </p>
                      <h1 className="text-3xl sm:text-5xl lg:text-[3.1rem] font-extrabold tracking-tight leading-[1.08] text-black dark:text-white">
                        {cms.heroTitle}
                      </h1>
                      <p className="mt-5 text-base sm:text-lg text-black dark:text-white max-w-xl leading-relaxed">
                        {cms.heroSubtitle}
                      </p>
                      <p className="mt-4 text-base sm:text-lg font-bold text-black dark:text-white max-w-xl leading-relaxed">
                        HairyCut : gérez votre salon, développez votre clientèle et faites grandir votre activité. Une plateforme. Des professionnels. Un univers capillaire connecté.
                      </p>
                      <div className="mt-8 flex flex-wrap items-center gap-3">
                        <MotionButton size="lg" onClick={onOpenSignup}>
                          {cms.heroPrimaryCta}
                          <ArrowRight className="w-4 h-4" />
                        </MotionButton>
                        <MotionButton variant="secondary" size="lg" onClick={() => setTab('editorial')}>
                          {cms.heroSecondaryCta}
                        </MotionButton>
                        <MotionButton variant="ghost" size="lg" onClick={() => setTab('salons')}>
                          Découvrir les salons
                        </MotionButton>
                      </div>
                    </div>

                    <div className="lg:col-span-6">
                      <ElevatedCard className="h-full overflow-hidden rounded-2xl p-0" interactive>
                        <div className="relative h-72 sm:h-96 lg:h-full w-full">
                          <SafeImage
                            src={cms.heroImageUrl}
                            alt={cms.heroTitle}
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
                      { label: 'Paiement boutique', value: 'Espèces', hint: 'À la livraison coordonnée' },
                    ].map((kpi) => (
                      <ElevatedCard key={kpi.label} className="p-5">
                        <p className="text-xs font-medium text-black dark:text-white">{kpi.label}</p>
                        <p className="mt-2 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-black dark:text-white">
                          {kpi.value}
                        </p>
                        <p className="mt-1 text-xs text-black dark:text-white">{kpi.hint}</p>
                      </ElevatedCard>
                    ))}
                  </div>
                </div>
              </section>

              {/* Featured Salons Section */}
              <section className="max-w-7xl mx-auto px-6 py-16">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-black dark:text-white">
                      Salons à la une à Abidjan
                    </h2>
                    <p className="mt-1.5 text-sm text-black dark:text-white">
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
                        <div className="aspect-[4/3] w-full overflow-hidden bg-white dark:bg-black">
                          <SafeImage
                            src={salon.imageUrl}
                            alt={salon.name}
                            className="w-full h-full transition-transform duration-300 hover:scale-105"
                          />
                        </div>
                        <div className="p-5 flex-1 flex flex-col">
                          <div className="flex items-center gap-2 text-xs text-black dark:text-white">
                            <span>{salon.commune}</span>
                            <span aria-hidden="true">·</span>
                            <span>{salon.rating.toFixed(1)} ({salon.reviewCount} avis)</span>
                            <span aria-hidden="true">·</span>
                            <span>{srvCount} prestations</span>
                          </div>
                          <h3 className="mt-2 text-lg font-bold text-black dark:text-white">
                            {salon.name}
                          </h3>
                          <p className="mt-1.5 text-sm text-black dark:text-white line-clamp-2 flex-1">
                            {salon.description}
                          </p>
                          <div className="mt-4 pt-4 border-t border-black dark:border-white flex items-center justify-between gap-2">
                            <span className="text-sm font-mono font-semibold tabular-nums text-black dark:text-white">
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
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-black dark:text-white">
                      Boutique multi-vendeurs
                    </h2>
                    <p className="mt-1.5 text-sm text-black dark:text-white">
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
                    const publicPrice = computeMarketplacePrice(
                      prod.promoPriceXof ?? prod.priceXof,
                      markupPercent
                    ).publicPriceXof;
                    const originalPublicPrice = computeMarketplacePrice(
                      prod.priceXof,
                      markupPercent
                    ).publicPriceXof;
                    return (
                      <ElevatedCard key={prod.id} className="overflow-hidden flex flex-col">
                        <div className="aspect-[4/3] w-full overflow-hidden bg-white dark:bg-black">
                          <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                        </div>
                        <div className="p-5 flex-1 flex flex-col">
                          <div className="text-xs text-black dark:text-white">
                            {prod.category} · {vendor?.commune ?? 'Abidjan'} · {prod.stockQty} en stock
                          </div>
                          <h3 className="mt-2 text-base font-bold text-black dark:text-white">
                            {prod.name}
                          </h3>
                          <p className="mt-1 text-xs text-black dark:text-white line-clamp-2 flex-1">
                            {prod.description}
                          </p>
                          <div className="mt-4 pt-4 border-t border-black dark:border-white flex items-center justify-between gap-3">
                            <div>
                              <span className="text-base font-bold font-mono tabular-nums text-black dark:text-white">
                                {formatXof(publicPrice)}
                              </span>
                              {prod.promoPriceXof && (
                                <span className="ml-2 text-xs font-mono line-through text-black">
                                  {formatXof(originalPublicPrice)}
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

              {/* Dynamic CMS: Vision & Features */}
              {cms.features.some((f) => f.active) && (
                <section className="border-y-[1.5px] border-black dark:border-white bg-white dark:bg-black">
                  <div className="max-w-7xl mx-auto px-6 py-16">
                    <div className="max-w-2xl mb-10">
                      <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-black dark:text-white">
                        {cms.visionTitle}
                      </h2>
                      <p className="mt-2.5 text-sm sm:text-base text-black dark:text-white leading-relaxed">
                        {cms.visionBody}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      {cms.features
                        .filter((f) => f.active)
                        .map((feat, idx) => (
                          <ElevatedCard key={feat.id} interactive={false} className="p-5 flex flex-col gap-2">
                            <span className="font-mono text-xs font-semibold text-black">
                              0{idx + 1}
                            </span>
                            <h3 className="text-base font-bold text-black dark:text-white">
                              {feat.title}
                            </h3>
                            <p className="text-xs text-black dark:text-white leading-relaxed">
                              {feat.description}
                            </p>
                          </ElevatedCard>
                        ))}
                    </div>
                  </div>
                </section>
              )}

              {/* Dynamic CMS: Testimonials */}
              {cms.testimonials.some((t) => t.visible) && (
                <section className="max-w-7xl mx-auto px-6 py-16">
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-black dark:text-white mb-8">
                    {cms.testimonialsTitle}
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {cms.testimonials
                      .filter((t) => t.visible)
                      .map((t) => (
                        <ElevatedCard key={t.id} interactive={false} className="p-6 flex flex-col justify-between gap-4">
                          <p className="text-sm text-black dark:text-white leading-relaxed">
                            « {t.quote} »
                          </p>
                          <div className="pt-3 border-t border-black dark:border-white">
                            <p className="text-sm font-bold">{t.author}</p>
                            <p className="text-xs text-black">{t.role}</p>
                          </div>
                        </ElevatedCard>
                      ))}
                  </div>
                </section>
              )}

              {/* Dynamic CMS: Conseil & Actu preview */}
              {publishedArticles.length > 0 && (
                <section className="max-w-7xl mx-auto px-6 py-16">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                    <div>
                      <p className="text-xs font-mono uppercase tracking-wider text-black mb-1.5">
                        Espace éditorial
                      </p>
                      <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-black dark:text-white">
                        {cms.newsTitle}
                      </h2>
                    </div>
                    <MotionButton variant="secondary" size="sm" onClick={() => setTab('editorial')}>
                      <BookOpen className="w-3.5 h-3.5" />
                      Tous les articles ({publishedArticles.length})
                    </MotionButton>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {publishedArticles.slice(0, 3).map((art) => (
                      <ElevatedCard
                        key={art.id}
                        className="overflow-hidden flex flex-col cursor-pointer"
                        onClick={() => openArticle(art.id)}
                      >
                        {art.imageUrl && (
                          <div className="aspect-[16/10] w-full bg-white dark:bg-black overflow-hidden">
                            <SafeImage src={art.imageUrl} alt={art.title} className="w-full h-full" />
                          </div>
                        )}
                        <div className="p-5 flex-1 flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span className="text-black truncate">{art.tag}</span>
                            <span className="text-black shrink-0">
                              {art.readTimeMin ?? 3} min
                            </span>
                          </div>
                          <h3 className="text-base font-bold leading-snug line-clamp-2">{art.title}</h3>
                          <p className="text-xs text-black dark:text-white leading-relaxed line-clamp-3 flex-1">
                            {art.summary}
                          </p>
                          <div className="pt-2 text-xs font-semibold text-black dark:text-white inline-flex items-center gap-1">
                            Lire l’article <ArrowRight className="w-3.5 h-3.5" />
                          </div>
                        </div>
                      </ElevatedCard>
                    ))}
                  </div>
                </section>
              )}

              {/* Dynamic CMS: Business Model */}
              {(cms.revenuePillars ?? []).some((p) => p.active) && (
                <section className="border-y-[1.5px] border-black dark:border-white bg-white dark:bg-black">
                  <div className="max-w-7xl mx-auto px-6 py-16">
                    <div className="max-w-2xl mb-10">
                      <p className="text-xs font-mono uppercase tracking-wider text-black mb-2">
                        Croissance durable
                      </p>
                      <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-black dark:text-white">
                        {cms.businessModelTitle}
                      </h2>
                      <p className="mt-2 text-sm text-black dark:text-white leading-relaxed">
                        {cms.businessModelSubtitle}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      {(cms.revenuePillars ?? [])
                        .filter((p) => p.active)
                        .map((pillar, idx) => (
                          <ElevatedCard key={pillar.id} interactive={false} className="p-5 flex flex-col gap-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs text-black">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              {pillar.badge && (
                                <span className="text-[11px] font-mono text-black">
                                  {pillar.badge}
                                </span>
                              )}
                            </div>
                            <div className="flex items-start gap-2">
                              <TrendingUp className="w-4 h-4 text-black dark:text-white shrink-0 mt-0.5" />
                              <h3 className="text-sm font-bold leading-snug">{pillar.title}</h3>
                            </div>
                            <p className="text-xs text-black dark:text-white leading-relaxed">
                              {pillar.description}
                            </p>
                          </ElevatedCard>
                        ))}
                    </div>
                  </div>
                </section>
              )}

              {/* Dynamic CMS: Ambition & Closing Manifesto */}
              {cms.ambitionTitle && (
                <section className="max-w-7xl mx-auto px-6 py-20">
                  <ElevatedCard
                    interactive={false}
                    className="p-8 sm:p-12 bg-black dark:bg-black text-white border-black relative overflow-hidden"
                  >
                    <div className="relative z-10 max-w-3xl space-y-5">
                      <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-black">
                        <Globe className="w-4 h-4" />
                        Côte d’Ivoire · Afrique francophone
                      </div>
                      <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
                        {cms.ambitionTitle}
                      </h2>
                      <p className="text-sm sm:text-base text-black leading-relaxed">
                        {cms.ambitionBody}
                      </p>
                      {cms.ambitionTagline && (
                        <p className="pt-2 text-xs sm:text-sm font-medium text-black border-t border-black">
                          {cms.ambitionTagline}
                        </p>
                      )}
                      <div className="pt-2 flex flex-wrap gap-3">
                        <MotionButton
                          variant="accent"
                          size="lg"
                          onClick={onOpenSignup}
                        >
                          {cms.ambitionCta || 'Inscrire mon salon'}
                          <ArrowRight className="w-4 h-4" />
                        </MotionButton>
                        <MotionButton
                          variant="secondary"
                          size="lg"
                          onClick={() => setTab('editorial')}
                          className="!bg-white/10 !text-white !border-white/20 hover:!bg-white/15"
                        >
                          Lire Conseil &amp; Actu
                        </MotionButton>
                      </div>
                    </div>
                  </ElevatedCard>
                </section>
              )}
            </div>
          )}

          {tab === 'salons' && (
            <section className="max-w-7xl mx-auto px-6 py-12">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
                <div>
                  <h1 className="text-3xl font-extrabold tracking-tight text-black dark:text-white">
                    Découvrir les salons
                  </h1>
                  <p className="mt-1.5 text-sm text-black dark:text-white">
                    Recherchez un établissement vérifié par commune, consultez ses tarifs et réservez en ligne.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-black absolute left-3 top-1/2 -translate-y-1/2" />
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
                  <SegmentedControl
                    layoutId="audience-filter"
                    value={audienceFilter}
                    onChange={setAudienceFilter}
                    options={[
                      { value: 'all', label: 'Tous' },
                      { value: 'homme', label: 'Homme' },
                      { value: 'dame', label: 'Dame' },
                      { value: 'enfant', label: 'Enfant' },
                    ]}
                  />
                </div>
              </div>

              {filteredSalons.length === 0 ? (
                <ElevatedCard interactive={false} className="p-12 text-center">
                  <p className="text-base font-semibold text-black dark:text-white">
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
                          <p className="text-xs text-black dark:text-white">
                            {salon.commune}, {salon.city} · {salon.seatCount} sièges · {salon.rating.toFixed(1)} / 5
                          </p>
                          <h3 className="mt-2 text-lg font-bold text-black dark:text-white">
                            {salon.name}
                          </h3>
                          <p className="mt-1.5 text-sm text-black dark:text-white flex-1">
                            {salon.description}
                          </p>
                          <div className="mt-4 pt-4 border-t border-black dark:border-white flex items-center justify-between gap-2">
                            <span className="text-xs text-black dark:text-white">
                              {services.length} prestations
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  onUpdateDb(toggleFavoriteSalon(db, salon.id));
                                  onNotify(
                                    clientPrefs.favoriteSalonIds.includes(salon.id)
                                      ? 'Salon retiré des favoris.'
                                      : 'Salon ajouté aux favoris.',
                                    'info'
                                  );
                                }}
                                className={`p-2 rounded-lg border border-black dark:border-white cursor-pointer ${
                                  clientPrefs.favoriteSalonIds.includes(salon.id)
                                    ? 'text-black'
                                    : 'text-black hover:text-black'
                                }`}
                                aria-label="Favori salon"
                              >
                                <Heart
                                  className={`w-4 h-4 ${
                                    clientPrefs.favoriteSalonIds.includes(salon.id) ? 'fill-current' : ''
                                  }`}
                                />
                              </button>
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
                      <p className="text-xs text-black dark:text-white">
                        {selectedSalon.commune} · {selectedSalon.city} · Note {selectedSalon.rating.toFixed(1)} ({selectedSalon.reviewCount} avis)
                      </p>
                      <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-black dark:text-white">
                        {selectedSalon.name}
                      </h1>
                      <p className="mt-3 text-sm text-black dark:text-white leading-relaxed">
                        {selectedSalon.description}
                      </p>
                      <div className="mt-5 space-y-2 text-sm text-black dark:text-white">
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
                          <span>
                            {selectedSalon.seatCount} sièges disponibles
                            {selectedSalon.audiences?.length
                              ? ` · ${selectedSalon.audiences
                                  .map((a) => (a === 'homme' ? 'Homme' : a === 'dame' ? 'Dame' : 'Enfant'))
                                  .join(' · ')}`
                              : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Phone className="w-4 h-4 shrink-0" />
                          <a href={`tel:${selectedSalon.phone.replace(/\s+/g, '')}`} className="hover:underline">
                            {selectedSalon.phone}
                          </a>
                        </div>
                      </div>
                      {selectedSalon.openingHours?.length > 0 && (
                        <div className="mt-4 pt-3 border-t border-black dark:border-white grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-black">
                          {selectedSalon.openingHours.slice(0, 6).map((h) => (
                            <div key={h.day} className="flex justify-between">
                              <span>{h.day.slice(0, 3)}</span>
                              <span className="font-mono">{h.closed ? 'Fermé' : `${h.open}-${h.close}`}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="mt-6 flex gap-2">
                      <MotionButton size="lg" className="flex-1" onClick={() => openBookingFor(selectedSalon)}>
                        <Calendar className="w-4 h-4" />
                        Réserver un créneau
                      </MotionButton>
                      <MotionButton
                        variant="secondary"
                        size="lg"
                        onClick={() => {
                          onUpdateDb(toggleFavoriteSalon(db, selectedSalon.id));
                          onNotify(
                            clientPrefs.favoriteSalonIds.includes(selectedSalon.id)
                              ? 'Salon retiré des favoris.'
                              : 'Salon ajouté aux favoris.',
                            'info'
                          );
                        }}
                        aria-label="Ajouter aux favoris"
                      >
                        <Heart
                          className={`w-4 h-4 ${
                            clientPrefs.favoriteSalonIds.includes(selectedSalon.id)
                              ? 'text-black fill-current'
                              : ''
                          }`}
                        />
                      </MotionButton>
                    </div>
                  </ElevatedCard>
                </div>
              </div>

              <QueueWidget
                establishmentId={selectedSalon.id}
                establishmentName={selectedSalon.name}
                services={db.services
                  .filter((s) => s.establishmentId === selectedSalon.id && s.active)
                  .map((s) => ({ id: s.id, name: s.name, durationMin: s.durationMin }))}
                stylists={db.staff
                  .filter(
                    (s) =>
                      s.establishmentId === selectedSalon.id &&
                      s.active &&
                      ['stylist', 'owner', 'manager', 'supervisor'].includes(s.role)
                  )
                  .map((s) => ({ id: s.id, name: s.fullName }))}
                userToken={userToken ?? null}
                onNotify={onNotify}
              />

              <div className="mt-10">
                <h2 className="text-xl font-bold text-black dark:text-white mb-5">
                  Carte des prestations &amp; tarifs
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {db.services
                    .filter((s) => s.establishmentId === selectedSalon.id && s.active)
                    .map((srv) => (
                      <ElevatedCard key={srv.id} className="p-5 flex items-center justify-between gap-4">
                        <div>
                          <p className="text-xs text-black dark:text-white">
                            {srv.category} · {srv.durationMin} min
                          </p>
                          <h3 className="mt-1 font-semibold text-black dark:text-white">{srv.name}</h3>
                          <p className="mt-1 text-xs text-black dark:text-white">{srv.description}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-mono font-bold tabular-nums text-black dark:text-white">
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
                  <h1 className="text-3xl font-extrabold tracking-tight text-black dark:text-white">
                    Marketplace Boutique
                  </h1>
                  <p className="mt-1.5 text-sm text-black dark:text-white">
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
                    <Search className="w-4 h-4 text-black absolute left-3 top-1/2 -translate-y-1/2" />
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
                  const publicPrice = computeMarketplacePrice(
                    prod.promoPriceXof ?? prod.priceXof,
                    markupPercent
                  ).publicPriceXof;
                  const originalPublicPrice = computeMarketplacePrice(
                    prod.priceXof,
                    markupPercent
                  ).publicPriceXof;
                  return (
                    <ElevatedCard key={prod.id} className="overflow-hidden flex flex-col">
                      <div className="aspect-[4/3] w-full overflow-hidden">
                        <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                      </div>
                      <div className="p-5 flex-1 flex flex-col">
                        <div className="flex items-center justify-between gap-2 text-xs text-black dark:text-white">
                          <span className="truncate flex items-center gap-1">
                            <Store className="w-3.5 h-3.5 shrink-0" />
                            {vendor?.name ?? 'Salon'}
                          </span>
                          <span className="shrink-0">{prod.stockQty} disp.</span>
                        </div>
                        <h3 className="mt-2 text-base font-bold text-black dark:text-white">
                          {prod.name}
                        </h3>
                        <p className="mt-1 text-xs text-black dark:text-white line-clamp-2 flex-1">
                          {prod.description}
                        </p>
                        <div className="mt-4 pt-4 border-t border-black dark:border-white flex items-center justify-between">
                          <div>
                            <span className="font-mono font-bold tabular-nums text-black dark:text-white">
                              {formatXof(publicPrice)}
                            </span>
                            {prod.promoPriceXof && (
                              <span className="ml-2 text-xs font-mono line-through text-black">
                                {formatXof(originalPublicPrice)}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateDb(toggleFavoriteProduct(db, prod.id));
                                onNotify(
                                  clientPrefs.favoriteProductIds.includes(prod.id)
                                    ? 'Produit retiré des favoris.'
                                    : 'Produit ajouté aux favoris.',
                                  'info'
                                );
                              }}
                              className={`p-2 rounded-lg border border-black dark:border-white cursor-pointer ${
                                clientPrefs.favoriteProductIds.includes(prod.id)
                                  ? 'text-black'
                                  : 'text-black hover:text-black'
                              }`}
                              aria-label="Favori produit"
                            >
                              <Heart
                                className={`w-3.5 h-3.5 ${
                                  clientPrefs.favoriteProductIds.includes(prod.id) ? 'fill-current' : ''
                                }`}
                              />
                            </button>
                            <MotionButton size="sm" disabled={prod.stockQty <= 0} onClick={() => addToCart(prod)}>
                              <Plus className="w-3.5 h-3.5" />
                              {prod.stockQty > 0 ? 'Ajouter' : 'Épuisé'}
                            </MotionButton>
                          </div>
                        </div>
                      </div>
                    </ElevatedCard>
                  );
                })}
              </div>
            </section>
          )}

          {tab === 'editorial' && (
            <section className="max-w-7xl mx-auto px-6 py-12 space-y-10">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
                <div className="max-w-2xl">
                  <p className="text-xs font-mono uppercase tracking-wider text-black mb-2">
                    Espace éditorial · Communauté &amp; expertise
                  </p>
                  <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-black dark:text-white">
                    {cms.editorialTitle || 'Conseil & Actu'}
                  </h1>
                  <p className="mt-2 text-sm text-black dark:text-white leading-relaxed">
                    {cms.editorialSubtitle}
                  </p>
                </div>
                <div className="relative w-full lg:w-72">
                  <Search className="w-4 h-4 text-black absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={editorialQuery}
                    onChange={(e) => setEditorialQuery(e.target.value)}
                    placeholder="Rechercher un article, soin..."
                    className={`${INPUT_CLASS} pl-9`}
                  />
                </div>
              </div>

              {/* Theme filter row */}
              <div className="flex flex-wrap items-center gap-2 border-b border-black dark:border-white pb-4">
                <button
                  type="button"
                  onClick={() => setEditorialTheme('all')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    editorialTheme === 'all'
                      ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                      : 'border-black dark:border-white text-black dark:text-white hover:border-black dark:hover:border-white'
                  }`}
                >
                  Toutes les rubriques ({publishedArticles.length})
                </button>
                {editorialThemes.map((theme) => (
                  <button
                    key={theme}
                    type="button"
                    onClick={() => setEditorialTheme(theme)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                      editorialTheme === theme
                        ? 'bg-black text-white border-black dark:bg-white dark:text-black dark:border-white'
                        : 'border-black dark:border-white text-black dark:text-white hover:border-black dark:hover:border-white'
                    }`}
                  >
                    {theme}
                  </button>
                ))}
              </div>

              {/* Featured article banner when unfiltered */}
              {editorialTheme === 'all' && !editorialQuery.trim() && (() => {
                const featured =
                  publishedArticles.find((a) => a.featured) ?? publishedArticles[0];
                if (!featured) return null;
                return (
                  <ElevatedCard
                    className="overflow-hidden grid grid-cols-1 lg:grid-cols-12 cursor-pointer"
                    onClick={() => openArticle(featured.id)}
                  >
                    <div className="lg:col-span-6 aspect-[16/10] lg:aspect-auto bg-white dark:bg-black">
                      <SafeImage src={featured.imageUrl} alt={featured.title} className="w-full h-full" />
                    </div>
                    <div className="lg:col-span-6 p-7 sm:p-10 flex flex-col justify-center gap-4">
                      <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                        <span className="text-black font-semibold">À la une · {featured.tag}</span>
                        <span className="text-black">{featured.publishedAt}</span>
                        <span className="text-black">{featured.readTimeMin ?? 4} min de lecture</span>
                      </div>
                      <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-snug">
                        {featured.title}
                      </h2>
                      <p className="text-sm text-black dark:text-white leading-relaxed">
                        {featured.summary}
                      </p>
                      <div className="flex items-center justify-between pt-2">
                        <span className="text-xs text-black">
                          {featured.authorName || 'Équipe Éditoriale HairyCut'}
                        </span>
                        <span className="text-xs font-bold inline-flex items-center gap-1.5 text-black dark:text-white">
                          Lire le guide <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  </ElevatedCard>
                );
              })()}

              {/* Articles grid */}
              {filteredArticles.length === 0 ? (
                <ElevatedCard interactive={false} className="p-10 text-center space-y-2">
                  <p className="text-sm font-semibold">Aucun article trouvé</p>
                  <p className="text-xs text-black">
                    Essayez un autre mot-clé ou affichez toutes les rubriques.
                  </p>
                </ElevatedCard>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredArticles.map((art) => (
                    <ElevatedCard
                      key={art.id}
                      className="overflow-hidden flex flex-col cursor-pointer"
                      onClick={() => openArticle(art.id)}
                    >
                      {art.imageUrl && (
                        <div className="aspect-[16/10] w-full bg-white dark:bg-black">
                          <SafeImage src={art.imageUrl} alt={art.title} className="w-full h-full" />
                        </div>
                      )}
                      <div className="p-5 flex-1 flex flex-col gap-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="text-black truncate">{art.tag}</span>
                          <span className="text-black shrink-0">{art.readTimeMin ?? 3} min</span>
                        </div>
                        <h3 className="text-base font-bold leading-snug">{art.title}</h3>
                        <p className="text-xs text-black dark:text-white leading-relaxed flex-1">
                          {art.summary}
                        </p>
                        <div className="pt-3 border-t border-black dark:border-white flex items-center justify-between text-[11px]">
                          <span className="text-black truncate">
                            {art.authorName || 'Équipe Éditoriale'} · {art.publishedAt}
                          </span>
                          <span className="font-semibold text-black dark:text-white inline-flex items-center gap-1 shrink-0">
                            Lire <ArrowRight className="w-3 h-3" />
                          </span>
                        </div>
                      </div>
                    </ElevatedCard>
                  ))}
                </div>
              )}
            </section>
          )}

          {tab === 'editorial_detail' && selectedArticle && (
            <article className="max-w-4xl mx-auto px-6 py-12 space-y-8">
              <MotionButton variant="ghost" size="sm" onClick={() => setTab('editorial')}>
                <ArrowLeft className="w-4 h-4" />
                Retour à Conseil &amp; Actu
              </MotionButton>

              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                  <span className="text-black font-semibold">{selectedArticle.tag}</span>
                  <span className="text-black">·</span>
                  <span className="text-black">{selectedArticle.publishedAt}</span>
                  <span className="text-black">·</span>
                  <span className="text-black">
                    {selectedArticle.readTimeMin ?? 3} min de lecture
                  </span>
                </div>
                <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight text-black dark:text-white">
                  {selectedArticle.title}
                </h1>
                <p className="text-base text-black dark:text-white leading-relaxed">
                  {selectedArticle.summary}
                </p>
                <p className="text-xs font-medium text-black">
                  Par {selectedArticle.authorName || 'Équipe Éditoriale HairyCut'}
                </p>
              </div>

              {selectedArticle.imageUrl && (
                <div className="aspect-[16/9] w-full rounded-2xl overflow-hidden border border-black dark:border-white bg-white dark:bg-black">
                  <SafeImage src={selectedArticle.imageUrl} alt={selectedArticle.title} className="w-full h-full" />
                </div>
              )}

              <ElevatedCard interactive={false} className="p-7 sm:p-10 space-y-4">
                {(selectedArticle.body || selectedArticle.summary)
                  .split(/\n{2,}/)
                  .map((para) => para.trim())
                  .filter(Boolean)
                  .map((para, idx) => (
                    <p
                      key={idx}
                      className="text-sm sm:text-base text-black dark:text-white leading-relaxed whitespace-pre-line"
                    >
                      {para}
                    </p>
                  ))}
              </ElevatedCard>

              <ElevatedCard interactive={false} className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white dark:bg-black">
                <div>
                  <h3 className="text-base font-bold">Passer de la lecture à l’action</h3>
                  <p className="text-xs text-black dark:text-white">
                    Réservez un soin en salon partenaire ou commandez vos essentiels capillaires.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <MotionButton size="sm" onClick={() => setTab('salons')}>
                    Trouver un salon
                  </MotionButton>
                  <MotionButton variant="secondary" size="sm" onClick={() => setTab('boutique')}>
                    Voir la boutique
                  </MotionButton>
                </div>
              </ElevatedCard>

              {publishedArticles.filter((a) => a.id !== selectedArticle.id).length > 0 && (
                <div className="pt-4 space-y-4">
                  <h2 className="text-xl font-bold">Autres lectures recommandées</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {publishedArticles
                      .filter((a) => a.id !== selectedArticle.id)
                      .slice(0, 2)
                      .map((related) => (
                        <ElevatedCard
                          key={related.id}
                          className="p-5 cursor-pointer space-y-1.5"
                          onClick={() => openArticle(related.id)}
                        >
                          <p className="text-[11px] font-mono text-black">
                            {related.tag} · {related.readTimeMin ?? 3} min
                          </p>
                          <h3 className="text-sm font-bold leading-snug">{related.title}</h3>
                          <p className="text-xs text-black line-clamp-2">{related.summary}</p>
                        </ElevatedCard>
                      ))}
                  </div>
                </div>
              )}
            </article>
          )}
        </PageTransition>
      </main>

      {/* Footer */}
      <footer className="border-t-[1.5px] border-black dark:border-white bg-white dark:bg-black">
        <div className="max-w-7xl mx-auto px-6 py-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-black dark:text-white">
            <div className="flex flex-wrap items-center gap-3">
              <BrandLogo size="sm" />
              <span>·</span>
              <span>Abidjan, Côte d’Ivoire</span>
              <span>·</span>
              <span>XOF (Franc CFA)</span>
              <span>·</span>
              <span>Africa/Abidjan</span>
            </div>
            <div className="flex flex-wrap items-center gap-4 font-medium">
              <button type="button" onClick={() => setTab('salons')} className="hover:text-black dark:hover:text-white cursor-pointer">
                Salons
              </button>
              <button type="button" onClick={() => setTab('boutique')} className="hover:text-black dark:hover:text-white cursor-pointer">
                Boutique
              </button>
              <button type="button" onClick={() => setTab('editorial')} className="hover:text-black dark:hover:text-white cursor-pointer">
                Conseil &amp; Actu
              </button>
              <PWAInstallButton size="sm" />
              <MotionButton variant="secondary" size="sm" onClick={onToggleTheme}>
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                {darkMode ? 'Thème clair' : 'Thème sombre'}
              </MotionButton>
            </div>
          </div>
          <p className="text-[11px] text-black border-t border-black dark:border-white pt-4">
            Une plateforme. Des professionnels. Un univers capillaire connecté.
          </p>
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
            <ShoppingBag className="w-10 h-10 mx-auto text-black mb-3" />
            <p className="text-sm font-medium text-black dark:text-white">Votre panier est vide.</p>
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
                  className="p-3.5 rounded-xl bg-white dark:bg-black border border-black dark:border-white flex gap-3"
                >
                  <SafeImage
                    src={item.product.imageUrl}
                    alt={item.product.name}
                    className="w-16 h-16 rounded-lg shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-black dark:text-white truncate">
                      {item.product.name}
                    </p>
                    <p className="text-xs text-black dark:text-white truncate">
                      {item.establishmentName}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, -1)}
                          className="w-7 h-7 rounded-md border border-black dark:border-white bg-white dark:bg-black flex items-center justify-center cursor-pointer"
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
                          className="w-7 h-7 rounded-md border border-black dark:border-white bg-white dark:bg-black flex items-center justify-center cursor-pointer"
                          aria-label="Augmenter"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, -999)}
                          className="ml-1 text-black hover:text-black cursor-pointer"
                          aria-label="Retirer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <span className="text-xs font-mono font-bold tabular-nums text-black dark:text-white">
                        {formatXof(item.lineTotalXof)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-3 pt-4 border-t border-black dark:border-white">
              <SegmentedControl
                layoutId="checkout-mode"
                value={checkoutMode}
                onChange={setCheckoutMode}
                options={[
                  { value: 'seller_delivery', label: 'Livraison coordonnée' },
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
                  <option value="cash">Espèces à la livraison (coordonné par la plateforme)</option>
                  <option value="wave">Wave Côte d’Ivoire</option>
                  <option value="orange_money">Orange Money</option>
                  <option value="mtn_momo">MTN MoMo</option>
                </select>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-white dark:bg-black border border-black dark:border-white space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-black dark:text-white">Sous-total</span>
                <span className="font-mono tabular-nums">{formatXof(cartSubtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-black dark:text-white">Frais de livraison</span>
                <span className="font-mono tabular-nums">{formatXof(deliveryFee)}</span>
              </div>
              <div className="pt-2 border-t border-black dark:border-white flex justify-between font-bold text-black dark:text-white">
                <span>Total à régler</span>
                <span className="font-mono tabular-nums">{formatXof(cartSubtotal + deliveryFee)}</span>
              </div>
              <p className="text-[11px] text-black flex items-center gap-1.5 pt-1">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                Livraison et encaissement coordonnés directement par l’équipe Hair&amp;Cuts 225.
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
