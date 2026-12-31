import React, { useEffect, useMemo, useState } from 'react';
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
  Zap,
  Tag,
  Gift,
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
import { formatDateTimeFr, formatXof, generateId, todayIsoDate } from '../../utils/format';
import { FEATURE_LABELS, resolvePlanFeatures } from '../../domain/featureCatalog';
import { resolveCartAddition } from '../../domain/marketplaceCart';
import { quoteCoupon, type CouponQuoteResult } from '../../domain/marketplacePromotions';
import {
  getLoyaltyAccount,
  loyaltyCustomerKey,
  quoteLoyaltyRedemption,
  resolveLoyaltySettings,
  type LoyaltyQuoteResult,
} from '../../domain/marketplaceLoyalty';
import {
  findReviewablePurchase,
  getProductReviews,
  hasCustomerReviewed,
  productReviewsAverage,
} from '../../domain/productReviews';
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
  addProductReview,
  createMarketplaceOrder,
  getEffectiveCms,
  getEffectiveCustomerPreferences,
  toggleFavoriteProduct,
  toggleFavoriteSalon,
  isSalonBoosted,
} from '../../services/hairycutStore';
import { PWAInstallButton } from '../shared/PWAControls';
import { BrandLogo } from '../shared/BrandLogo';
import {
  createBookingViaApi,
  createMarketplaceOrderViaApi,
  fetchPublicGallery,
  type GalleryItemDto,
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
  const [salonGallery, setSalonGallery] = useState<GalleryItemDto[]>([]);
  const [galleryCategory, setGalleryCategory] = useState<string>('all');
  const galleryCategories = useMemo(
    () => ['all', ...Array.from(new Set(salonGallery.map((item) => item.category)))],
    [salonGallery]
  );
  const filteredSalonGallery = useMemo(
    () =>
      galleryCategory === 'all'
        ? salonGallery
        : salonGallery.filter((item) => item.category === galleryCategory),
    [salonGallery, galleryCategory]
  );

  // Galerie vitrine publique du salon consulté (réalisations publiées).
  useEffect(() => {
    let cancelled = false;
    setGalleryCategory('all');
    if (!selectedSalonId) {
      setSalonGallery([]);
      return;
    }
    fetchPublicGallery(selectedSalonId)
      .then((res) => {
        if (!cancelled) setSalonGallery(res.items);
      })
      .catch(() => {
        if (!cancelled) setSalonGallery([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSalonId]);
  const [salonQuery, setSalonQuery] = useState('');
  const [communeFilter, setCommuneFilter] = useState<string>('all');
  const [audienceFilter, setAudienceFilter] = useState<'all' | SalonAudience>('all');
  const [productQuery, setProductQuery] = useState('');
  const [productCategory, setProductCategory] = useState<string>('all');
  const [productSort, setProductSort] = useState<'popular' | 'price_asc' | 'price_desc'>('popular');
  const [cartOpen, setCartOpen] = useState(false);
  // Fiche produit marketplace (modale détail depuis l'accueil ou la boutique)
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [productQty, setProductQty] = useState(1);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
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
  const [couponInput, setCouponInput] = useState('');
  const [appliedCouponCode, setAppliedCouponCode] = useState<string | null>(null);
  const [loyaltyPointsInput, setLoyaltyPointsInput] = useState('');
  const [appliedLoyaltyPoints, setAppliedLoyaltyPoints] = useState<number | null>(null);

  const publishedSalons = useMemo(() => {
    const published = db.establishments.filter((e) => e.isPublished && e.status === 'active');
    // Le boost de visibilité (acheté avec les PowerUps du salon) passe en tête des résultats.
    return [...published].sort(
      (a, b) => Number(isSalonBoosted(db, b.id)) - Number(isSalonBoosted(db, a.id))
    );
  }, [db.establishments, db.establishmentBoosts]);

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
        const unit = computeMarketplacePrice(product.promoPriceXof ?? product.priceXof, markupPercent).publicPriceXof;
        return {
          ...entry,
          product,
          establishmentId: product.establishmentId,
          unitPriceXof: unit,
          lineTotalXof: unit * entry.qty,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [cart, db.products, db.establishments, markupPercent]);

  const cartCount = cartDetails.reduce((s, i) => s + i.qty, 0);
  const cartSubtotal = cartDetails.reduce((s, i) => s + i.lineTotalXof, 0);
  const deliveryFee = checkoutMode === 'seller_delivery' && cartCount > 0 ? db.platformSettings.deliveryFeeXof : 0;

  // Devis code promo en direct : recalculé à chaque changement du panier,
  // revalidé par le store/serveur au moment de la commande.
  const couponQuoteResult: CouponQuoteResult | null = useMemo(() => {
    if (!appliedCouponCode) return null;
    return quoteCoupon(
      db,
      cartDetails.map((item) => ({
        productId: item.productId,
        establishmentId: item.establishmentId,
        qty: item.qty,
        lineTotalXof: item.lineTotalXof,
      })),
      appliedCouponCode
    );
  }, [appliedCouponCode, cartDetails, db]);
  const couponDiscountXof = couponQuoteResult?.ok ? couponQuoteResult.quote.discountXof : 0;

  // Points boutique : solde du compte (clé = téléphone de commande) et
  // devis d'échange en direct — revalidé au checkout. Non cumulable
  // avec un code promo.
  const loyaltySettings = resolveLoyaltySettings(db);
  const loyaltyIdentity = { customerPhone: checkoutPhone, customerName: checkoutName };
  const loyaltyBalance =
    getLoyaltyAccount(db, loyaltyCustomerKey(loyaltyIdentity))?.balancePoints ?? 0;
  const loyaltyQuoteResult: LoyaltyQuoteResult | null = useMemo(() => {
    if (appliedLoyaltyPoints == null) return null;
    return quoteLoyaltyRedemption(
      db,
      loyaltyIdentity,
      cartDetails.map((item) => ({
        productId: item.productId,
        establishmentId: item.establishmentId,
        qty: item.qty,
        lineTotalXof: item.lineTotalXof,
      })),
      appliedLoyaltyPoints
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedLoyaltyPoints, cartDetails, db, checkoutPhone, checkoutName]);
  const loyaltyDiscountXof = loyaltyQuoteResult?.ok ? loyaltyQuoteResult.quote.discountXof : 0;
  const loyaltyMaxUsablePoints = Math.min(
    loyaltyBalance,
    Math.floor(
      Math.floor((cartSubtotal * loyaltySettings.maxRedeemPercentOfSubtotal) / 100) /
        Math.max(1, loyaltySettings.pointValueXof)
    )
  );

  function handleApplyLoyalty(pointsToUse?: number) {
    const points = Math.round(pointsToUse ?? Number(loyaltyPointsInput.replace(/\s/g, '')));
    if (!Number.isFinite(points) || points <= 0) {
      onNotify('Indiquez un nombre de points à échanger.', 'error');
      return;
    }
    const result = quoteLoyaltyRedemption(
      db,
      loyaltyIdentity,
      cartDetails.map((item) => ({
        productId: item.productId,
        establishmentId: item.establishmentId,
        qty: item.qty,
        lineTotalXof: item.lineTotalXof,
      })),
      points
    );
    if (!result.ok) {
      onNotify(result.reason, 'error');
      return;
    }
    setAppliedCouponCode(null);
    setCouponInput('');
    setAppliedLoyaltyPoints(result.quote.pointsUsed);
    onNotify(
      `${result.quote.pointsUsed} pts échangés : −${formatXof(result.quote.discountXof)} (solde restant : ${result.quote.balanceAfterPoints} pts).`,
      'success'
    );
  }

  function handleApplyCoupon() {
    const code = couponInput.trim();
    if (!code) return;
    const result = quoteCoupon(
      db,
      cartDetails.map((item) => ({
        productId: item.productId,
        establishmentId: item.establishmentId,
        qty: item.qty,
        lineTotalXof: item.lineTotalXof,
      })),
      code
    );
    if (!result.ok) {
      onNotify(result.reason, 'error');
      return;
    }
    setAppliedCouponCode(result.quote.coupon.code);
    setAppliedLoyaltyPoints(null);
    setLoyaltyPointsInput('');
    onNotify(
      `Code ${result.quote.coupon.code} appliqué : −${formatXof(result.quote.discountXof)}.`,
      'success'
    );
  }

  const selectedProduct = selectedProductId
    ? db.products.find((prod) => prod.id === selectedProductId) ?? null
    : null;
  const selectedProductCartQty = selectedProduct
    ? cart.find((c) => c.productId === selectedProduct.id)?.qty ?? 0
    : 0;
  const selectedProductUnitPriceXof = selectedProduct
    ? computeMarketplacePrice(selectedProduct.promoPriceXof ?? selectedProduct.priceXof, markupPercent).publicPriceXof
    : 0;
  const selectedProductOriginalPriceXof = selectedProduct
    ? computeMarketplacePrice(selectedProduct.priceXof, markupPercent).publicPriceXof
    : 0;
  const selectedProductPromoPercent =
    selectedProduct?.promoPriceXof && selectedProduct.promoPriceXof < selectedProduct.priceXof
      ? Math.round((1 - selectedProduct.promoPriceXof / selectedProduct.priceXof) * 100)
      : 0;
  const selectedReviewIdentity = { customerName: clientPrefs.fullName, customerPhone: clientPrefs.phone };
  const selectedProductReviews = selectedProduct ? getProductReviews(db, selectedProduct.id) : [];
  const selectedProductReviewsAverage = selectedProduct
    ? productReviewsAverage(db, selectedProduct.id)
    : null;
  const selectedProductReviewEligibility = selectedProduct
    ? findReviewablePurchase(db, selectedProduct.id, selectedReviewIdentity)
    : null;
  const selectedProductAlreadyReviewed = selectedProduct
    ? hasCustomerReviewed(db, selectedProduct.id, selectedReviewIdentity)
    : false;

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

  function openProduct(product: ProductItem) {
    setSelectedProductId(product.id);
    const inCart = cart.find((c) => c.productId === product.id)?.qty ?? 0;
    setProductQty(product.stockQty <= 0 ? 0 : Math.max(1, Math.min(inCart || 1, product.stockQty)));
    setReviewRating(5);
    setReviewComment('');
  }

  function addProductToCart(product: ProductItem, qty: number): boolean {
    if (product.stockQty <= 0) {
      onNotify('Ce produit est actuellement en rupture de stock.', 'error');
      return false;
    }
    const existingQty = cart.find((c) => c.productId === product.id)?.qty ?? 0;
    const addition = resolveCartAddition(existingQty, product.stockQty, qty);
    if (addition.addedQty <= 0) {
      onNotify(`Stock maximal atteint (${product.stockQty}).`, 'info');
      return false;
    }
    onChangeCart(
      existingQty > 0
        ? cart.map((c) => (c.productId === product.id ? { ...c, qty: addition.cartQty } : c))
        : [...cart, { productId: product.id, qty: addition.cartQty }]
    );
    onNotify(
      addition.capped
        ? `${product.name} : seuls ${addition.addedQty} restant(s) en stock ont été ajoutés au panier`
        : `${product.name} ajouté au panier`,
      addition.capped ? 'info' : 'success'
    );
    return true;
  }

  function addToCart(product: ProductItem) {
    addProductToCart(product, 1);
  }

  function buyNowProduct(product: ProductItem, qty: number) {
    if (addProductToCart(product, qty)) {
      setSelectedProductId(null);
      setCartOpen(true);
    }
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
            couponCode: couponQuoteResult?.ok ? appliedCouponCode ?? undefined : undefined,
            loyaltyPointsToUse: loyaltyQuoteResult?.ok ? appliedLoyaltyPoints ?? undefined : undefined,
          },
          userToken
        );
        onChangeCart([]);
        setAppliedCouponCode(null);
        setCouponInput('');
        setAppliedLoyaltyPoints(null);
        setLoyaltyPointsInput('');
        setCartOpen(false);
        onNotify(
          `Commande ${order.reference} enregistrée (total ${formatXof(order.totalXof)})`,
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
        couponCode: couponQuoteResult?.ok ? appliedCouponCode ?? undefined : undefined,
        loyaltyPointsToUse: loyaltyQuoteResult?.ok ? appliedLoyaltyPoints ?? undefined : undefined,
      });
      onUpdateDb(nextDb);
      onChangeCart([]);
      setAppliedCouponCode(null);
      setCouponInput('');
      setAppliedLoyaltyPoints(null);
      setLoyaltyPointsInput('');
      setCartOpen(false);
      onNotify(
        `Commande ${order.reference} enregistrée (total ${formatXof(order.totalXof)})`,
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
    <div className="min-h-screen flex flex-col bg-surface text-ink">
      {/* CMS Campaign / Announcement Banner */}
      {cms.announcementEnabled && cms.announcementText.trim() && (
        <div className="bg-primary text-on-primary px-4 py-2 text-xs">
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
      <header className="sticky top-0 z-40 h-16 bg-surface/95 backdrop-blur-md border-b-[1.5px] border-line shadow-[0_2px_12px_rgba(46,24,48,0.06)]">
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

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-ink">
            <button
              type="button"
              onClick={() => setTab('home')}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'home'
                  ? 'text-ink border-line'
                  : 'border-transparent hover:text-ink'
              }`}
            >
              Accueil
            </button>
            <button
              type="button"
              onClick={() => setTab('salons')}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'salons' || tab === 'salon_detail'
                  ? 'text-ink border-line'
                  : 'border-transparent hover:text-ink'
              }`}
            >
              Salons
            </button>
            <button
              type="button"
              onClick={() => setTab('boutique')}
              className={`whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 transition-colors duration-150 ${
                tab === 'boutique'
                  ? 'text-ink border-line'
                  : 'border-transparent hover:text-ink'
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
                  ? 'text-ink border-line'
                  : 'border-transparent hover:text-ink'
              }`}
            >
              Conseil &amp; Actu
            </button>
            <button
              type="button"
              onClick={() => (onOpenAccount ? onOpenAccount() : onNavigateUniverse('customer'))}
              className="whitespace-nowrap shrink-0 cursor-pointer pb-0.5 border-b-2 border-transparent hover:text-ink transition-colors duration-150"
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
      <div className="md:hidden flex items-center gap-2 overflow-x-auto px-4 py-2 bg-surface border-b border-line">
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
                ? 'bg-primary text-on-primary'
                : 'text-ink'
            }`}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => (onOpenAccount ? onOpenAccount() : onNavigateUniverse('customer'))}
          className="px-3 py-1.5 text-xs font-medium text-ink whitespace-nowrap shrink-0"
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
              <section className="hc-grid-bg border-b-[1.5px] border-line">
                <div className="max-w-7xl mx-auto px-6 py-12 lg:py-20">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
                    <div className="lg:col-span-6 flex flex-col justify-center">
                      <p className="inline-flex w-fit items-center text-xs font-semibold text-ink bg-gold/15 border border-gold/40 rounded-full px-3 py-1 mb-4">
                        {cms.heroEyebrow}
                      </p>
                      <h1 className="text-3xl sm:text-5xl lg:text-[3.1rem] font-extrabold tracking-tight leading-[1.08] text-ink">
                        {cms.heroTitle}
                      </h1>
                      <p className="mt-5 text-base sm:text-lg text-ink max-w-xl leading-relaxed">
                        {cms.heroSubtitle}
                      </p>
                      <p className="mt-4 text-base sm:text-lg font-bold text-ink max-w-xl leading-relaxed">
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
                          <div className="absolute inset-0 bg-gradient-to-t from-night/80 via-night/25 to-transparent flex flex-col justify-end p-6">
                            <p className="text-xs font-medium text-on-primary/80">
                              Cocody Riviera · Le Plateau · Marcory Zone 4
                            </p>
                            <p className="mt-1 text-xl font-bold text-on-primary">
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
                      { label: 'Produits marketplace', value: String(marketplaceProducts.length), hint: 'Sélection vérifiée par notre équipe' },
                      { label: 'Paiement boutique', value: 'Espèces', hint: 'À la livraison coordonnée' },
                    ].map((kpi) => (
                      <ElevatedCard key={kpi.label} className="p-5">
                        <p className="text-xs font-medium text-ink">{kpi.label}</p>
                        <p className="mt-2 text-2xl sm:text-3xl font-bold font-mono tabular-nums text-ink">
                          {kpi.value}
                        </p>
                        <p className="mt-1 text-xs text-ink">{kpi.hint}</p>
                      </ElevatedCard>
                    ))}
                  </div>
                </div>
              </section>

              {/* Featured Salons Section */}
              <section className="max-w-7xl mx-auto px-6 py-16">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
                  <div>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
                      Salons à la une à Abidjan
                    </h2>
                    <p className="mt-1.5 text-sm text-ink">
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
                    const boosted = isSalonBoosted(db, salon.id);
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
                        <div className="relative aspect-[4/3] w-full overflow-hidden bg-surface">
                          <SafeImage
                            src={salon.imageUrl}
                            alt={salon.name}
                            className="w-full h-full transition-transform duration-300 hover:scale-105"
                          />
                          {boosted && (
                            <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-gold px-2.5 py-1 text-[11px] font-bold text-night shadow">
                              <Zap className="h-3 w-3" /> Salon boosté
                            </span>
                          )}
                        </div>
                        <div className="p-5 flex-1 flex flex-col">
                          <div className="flex items-center gap-2 text-xs text-ink">
                            <span>{salon.commune}</span>
                            <span aria-hidden="true">·</span>
                            <span>{salon.rating.toFixed(1)} ({salon.reviewCount} avis)</span>
                            <span aria-hidden="true">·</span>
                            <span>{srvCount} prestations</span>
                          </div>
                          <h3 className="mt-2 text-lg font-bold text-ink">
                            {salon.name}
                          </h3>
                          <p className="mt-1.5 text-sm text-ink line-clamp-2 flex-1">
                            {salon.description}
                          </p>
                          <div className="mt-4 pt-4 border-t border-line flex items-center justify-between gap-2">
                            <span className="text-sm font-mono font-semibold tabular-nums text-ink">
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
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
                      La boutique HairyCuts 225
                    </h2>
                    <p className="mt-1.5 text-sm text-ink">
                      Soins capillaires, élixirs barbe et matériel professionnel, sélectionnés par nos équipes et expédiés en toute simplicité.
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
                        <button
                          type="button"
                          onClick={() => openProduct(prod)}
                          aria-label={`Voir les détails de ${prod.name}`}
                          className="block w-full aspect-[4/3] overflow-hidden bg-surface cursor-pointer transition-opacity hover:opacity-90"
                        >
                          <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                        </button>
                        <div className="p-5 flex-1 flex flex-col">
                          <div className="text-xs text-ink">
                            {prod.category} · {prod.stockQty} en stock
                          </div>
                          <h3 className="mt-2 text-base font-bold text-ink">
                            <button
                              type="button"
                              onClick={() => openProduct(prod)}
                              aria-label={`Voir les détails de ${prod.name}`}
                              className="text-left cursor-pointer hover:underline underline-offset-4"
                            >
                              {prod.name}
                            </button>
                          </h3>
                          <p className="mt-1 text-xs text-ink line-clamp-2 flex-1">
                            {prod.description}
                          </p>
                          <div className="mt-4 pt-4 border-t border-line flex items-center justify-between gap-3">
                            <div>
                              <span className="text-base font-bold font-mono tabular-nums text-ink">
                                {formatXof(publicPrice)}
                              </span>
                              {prod.promoPriceXof && (
                                <span className="ml-2 text-xs font-mono line-through text-ink">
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
                <section className="border-y-[1.5px] border-line bg-surface">
                  <div className="max-w-7xl mx-auto px-6 py-16">
                    <div className="max-w-2xl mb-10">
                      <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
                        {cms.visionTitle}
                      </h2>
                      <p className="mt-2.5 text-sm sm:text-base text-ink leading-relaxed">
                        {cms.visionBody}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      {cms.features
                        .filter((f) => f.active)
                        .map((feat, idx) => (
                          <ElevatedCard key={feat.id} interactive={false} className="p-5 flex flex-col gap-2">
                            <span className="font-mono text-xs font-semibold text-ink">
                              0{idx + 1}
                            </span>
                            <h3 className="text-base font-bold text-ink">
                              {feat.title}
                            </h3>
                            <p className="text-xs text-ink leading-relaxed">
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
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink mb-8">
                    {cms.testimonialsTitle}
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {cms.testimonials
                      .filter((t) => t.visible)
                      .map((t) => (
                        <ElevatedCard key={t.id} interactive={false} className="p-6 flex flex-col justify-between gap-4">
                          <p className="text-sm text-ink leading-relaxed">
                            « {t.quote} »
                          </p>
                          <div className="pt-3 border-t border-line">
                            <p className="text-sm font-bold">{t.author}</p>
                            <p className="text-xs text-ink">{t.role}</p>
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
                      <p className="text-xs font-mono uppercase tracking-wider text-ink mb-1.5">
                        Espace éditorial
                      </p>
                      <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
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
                          <div className="aspect-[16/10] w-full bg-surface overflow-hidden">
                            <SafeImage src={art.imageUrl} alt={art.title} className="w-full h-full" />
                          </div>
                        )}
                        <div className="p-5 flex-1 flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span className="text-ink truncate">{art.tag}</span>
                            <span className="text-ink shrink-0">
                              {art.readTimeMin ?? 3} min
                            </span>
                          </div>
                          <h3 className="text-base font-bold leading-snug line-clamp-2">{art.title}</h3>
                          <p className="text-xs text-ink leading-relaxed line-clamp-3 flex-1">
                            {art.summary}
                          </p>
                          <div className="pt-2 text-xs font-semibold text-ink inline-flex items-center gap-1">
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
                <section className="border-y-[1.5px] border-line bg-surface">
                  <div className="max-w-7xl mx-auto px-6 py-16">
                    <div className="max-w-2xl mb-10">
                      <p className="text-xs font-mono uppercase tracking-wider text-ink mb-2">
                        Croissance durable
                      </p>
                      <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
                        {cms.businessModelTitle}
                      </h2>
                      <p className="mt-2 text-sm text-ink leading-relaxed">
                        {cms.businessModelSubtitle}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                      {(cms.revenuePillars ?? [])
                        .filter((p) => p.active)
                        .map((pillar, idx) => (
                          <ElevatedCard key={pillar.id} interactive={false} className="p-5 flex flex-col gap-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs text-ink">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              {pillar.badge && (
                                <span className="text-[11px] font-mono text-ink">
                                  {pillar.badge}
                                </span>
                              )}
                            </div>
                            <div className="flex items-start gap-2">
                              <TrendingUp className="w-4 h-4 text-ink shrink-0 mt-0.5" />
                              <h3 className="text-sm font-bold leading-snug">{pillar.title}</h3>
                            </div>
                            <p className="text-xs text-ink leading-relaxed">
                              {pillar.description}
                            </p>
                          </ElevatedCard>
                        ))}
                    </div>
                  </div>
                </section>
              )}

              {/* Dynamic CMS: Ambition & Closing Manifesto */}
              <>
                {/* Plans tarifaires — pilotés par le catalogue SuperAdmin */}
                <section id="tarifs" className="max-w-7xl mx-auto px-6 py-16">
                  <div className="text-center max-w-2xl mx-auto mb-10">
                    <p className="text-xs font-mono uppercase tracking-wider text-ink mb-1.5">Tarifs</p>
                    <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
                      Des plans simples, du salon unique au réseau
                    </h2>
                    <p className="text-sm text-ink mt-3">
                      Commencez gratuitement, évoluez quand votre salon grandit. Sans engagement caché :
                      changez ou résiliez quand vous voulez, vos données restent les vôtres.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
                    {db.plans
                      .filter((plan) => plan.visible && !plan.archived)
                      .sort((a, b) => a.sortOrder - b.sortOrder)
                      .map((plan) => {
                        const features = resolvePlanFeatures(plan);
                        return (
                          <ElevatedCard
                            key={plan.id}
                            interactive={false}
                            className={`p-6 flex flex-col gap-4 ${plan.recommended ? 'border-primary' : ''}`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <h3 className="text-lg font-bold">{plan.name}</h3>
                                {plan.recommended && (
                                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary text-on-primary font-semibold">
                                    Recommandé
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-ink mt-1">{plan.description}</p>
                            </div>
                            <p className="font-mono tabular-nums text-2xl font-extrabold">
                              {plan.monthlyPriceXof > 0 ? formatXof(plan.monthlyPriceXof) : '0'}
                              <span className="text-sm font-medium text-ink"> / mois</span>
                            </p>
                            <ul className="text-xs text-ink space-y-1.5">
                              <li>· {plan.maxEstablishments} établissement(s)</li>
                              <li>· Jusqu’à {plan.maxStaff} collaborateurs</li>
                              <li>· Jusqu’à {plan.maxManagerAccounts} compte(s) Gérant</li>
                              {plan.trialDays > 0 && <li>· {plan.trialDays} jours d’essai gratuits</li>}
                            </ul>
                            <ul className="text-xs space-y-1.5 pt-3 border-t border-line">
                              {features.slice(0, 7).map((feature) => (
                                <li key={feature} className="flex items-center gap-2">
                                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> {FEATURE_LABELS[feature]}
                                </li>
                              ))}
                              {features.length > 7 && (
                                <li className="text-ink">+ {features.length - 7} autres fonctionnalités</li>
                              )}
                            </ul>
                            <MotionButton
                              variant={plan.recommended ? 'accent' : 'secondary'}
                              className="mt-auto w-full"
                              onClick={onOpenSignup}
                            >
                              {plan.monthlyPriceXof === 0 ? 'Démarrer l’essai gratuit' : `Choisir ${plan.name}`}
                            </MotionButton>
                          </ElevatedCard>
                        );
                      })}
                  </div>
                </section>

                {cms.ambitionTitle && (
                <section className="max-w-7xl mx-auto px-6 py-20">
                  <ElevatedCard
                    interactive={false}
                    className="p-8 sm:p-12 hc-night-panel relative overflow-hidden"
                  >
                    <div className="relative z-10 max-w-3xl space-y-5">
                      <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-gold">
                        <Globe className="w-4 h-4" />
                        Côte d’Ivoire · Afrique francophone
                      </div>
                      <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight">
                        {cms.ambitionTitle}
                      </h2>
                      <p className="text-sm sm:text-base text-on-primary/80 leading-relaxed">
                        {cms.ambitionBody}
                      </p>
                      {cms.ambitionTagline && (
                        <p className="pt-2 text-xs sm:text-sm font-medium text-on-primary/80 border-t border-on-primary/20">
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
                          className="!bg-on-primary/10 !text-on-primary !border-on-primary/20 hover:!bg-on-primary/15"
                        >
                          Lire Conseil &amp; Actu
                        </MotionButton>
                      </div>
                    </div>
                  </ElevatedCard>
                </section>
                )}
              </>
            </div>
          )}

          {tab === 'salons' && (
            <section className="max-w-7xl mx-auto px-6 py-12">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-8">
                <div>
                  <h1 className="text-3xl font-extrabold tracking-tight text-ink">
                    Découvrir les salons
                  </h1>
                  <p className="mt-1.5 text-sm text-ink">
                    Recherchez un établissement vérifié par commune, consultez ses tarifs et réservez en ligne.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative w-full sm:w-64">
                    <Search className="w-4 h-4 text-ink absolute left-3 top-1/2 -translate-y-1/2" />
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
                  <p className="text-base font-semibold text-ink">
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
                    const boosted = isSalonBoosted(db, salon.id);
                    return (
                      <ElevatedCard
                        key={salon.id}
                        className="overflow-hidden flex flex-col"
                        onClick={() => {
                          setSelectedSalonId(salon.id);
                          setTab('salon_detail');
                        }}
                      >
                        <div className="relative aspect-[4/3] w-full overflow-hidden">
                          <SafeImage src={salon.imageUrl} alt={salon.name} className="w-full h-full" />
                          {boosted && (
                            <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-full bg-gold px-2.5 py-1 text-[11px] font-bold text-night shadow">
                              <Zap className="h-3 w-3" /> Salon boosté
                            </span>
                          )}
                        </div>
                        <div className="p-5 flex-1 flex flex-col">
                          <p className="text-xs text-ink">
                            {salon.commune}, {salon.city} · {salon.seatCount} sièges · {salon.rating.toFixed(1)} / 5
                          </p>
                          <h3 className="mt-2 text-lg font-bold text-ink">
                            {salon.name}
                          </h3>
                          <p className="mt-1.5 text-sm text-ink flex-1">
                            {salon.description}
                          </p>
                          <div className="mt-4 pt-4 border-t border-line flex items-center justify-between gap-2">
                            <span className="text-xs text-ink">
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
                                className={`p-2 rounded-lg border border-line cursor-pointer ${
                                  clientPrefs.favoriteSalonIds.includes(salon.id)
                                    ? 'text-ink'
                                    : 'text-ink hover:text-ink'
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
                      <p className="text-xs text-ink">
                        {selectedSalon.commune} · {selectedSalon.city} · Note {selectedSalon.rating.toFixed(1)} ({selectedSalon.reviewCount} avis)
                      </p>
                      <h1 className="mt-2 text-2xl sm:text-3xl font-extrabold text-ink">
                        {selectedSalon.name}
                      </h1>
                      <p className="mt-3 text-sm text-ink leading-relaxed">
                        {selectedSalon.description}
                      </p>
                      <div className="mt-5 space-y-2 text-sm text-ink">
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
                        <div className="mt-4 pt-3 border-t border-line grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-ink">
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
                              ? 'text-ink fill-current'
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

              {salonGallery.length > 0 && (
                <div className="mt-10">
                  <h2 className="text-xl font-bold text-ink mb-1.5">Réalisations du salon</h2>
                  <p className="text-sm text-ink mb-5">
                    Le savoir-faire de l'équipe en images — coupes, coiffures et modèles réalisés ici.
                  </p>
                  {galleryCategories.length > 2 && (
                    <div className="mb-5">
                      <SegmentedControl
                        value={galleryCategory}
                        onChange={(value) => setGalleryCategory(value)}
                        layoutId="gallery-category-filter"
                        options={galleryCategories.map((category) => ({
                          value: category,
                          label: category === 'all' ? 'Toutes' : category,
                        }))}
                      />
                    </div>
                  )}
                  {filteredSalonGallery.length === 0 ? (
                    <p className="text-sm text-ink rounded-xl border border-line bg-surface px-4 py-3">
                      Aucune réalisation dans cette catégorie pour le moment.
                    </p>
                  ) : (
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                    {filteredSalonGallery.map((item) => (
                      <ElevatedCard key={item.id} interactive={false} className="overflow-hidden">
                        <div className="aspect-[4/3] w-full relative">
                          <SafeImage src={item.imageUrl} alt={item.title} className="w-full h-full" />
                          {item.featured && (
                            <span className="absolute top-2 left-2 flex items-center gap-1 text-[10px] font-bold px-2 py-1 rounded-full bg-surface-2 text-ink">
                              <Star className="w-3 h-3 fill-current" /> À la une
                            </span>
                          )}
                        </div>
                        <div className="p-3.5">
                          <p className="text-sm font-semibold leading-snug">{item.title}</p>
                          <p className="text-[11px] text-ink mt-0.5">
                            {item.category}{item.stylistName ? ` · par ${item.stylistName}` : ''}
                          </p>
                          {item.description && (
                            <p className="text-xs text-ink mt-1 line-clamp-2">{item.description}</p>
                          )}
                        </div>
                      </ElevatedCard>
                    ))}
                  </div>
                  )}
                </div>
              )}

              <div className="mt-10">
                <h2 className="text-xl font-bold text-ink mb-5">
                  Carte des prestations &amp; tarifs
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {db.services
                    .filter((s) => s.establishmentId === selectedSalon.id && s.active)
                    .map((srv) => (
                      <ElevatedCard key={srv.id} className="p-5 flex items-center justify-between gap-4">
                        <div>
                          <p className="text-xs text-ink">
                            {srv.category} · {srv.durationMin} min
                          </p>
                          <h3 className="mt-1 font-semibold text-ink">{srv.name}</h3>
                          <p className="mt-1 text-xs text-ink">{srv.description}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-mono font-bold tabular-nums text-ink">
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
                  <h1 className="text-3xl font-extrabold tracking-tight text-ink">
                    Marketplace Boutique
                  </h1>
                  <p className="mt-1.5 text-sm text-ink">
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
                    <Search className="w-4 h-4 text-ink absolute left-3 top-1/2 -translate-y-1/2" />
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
                      <button
                        type="button"
                        onClick={() => openProduct(prod)}
                        aria-label={`Voir les détails de ${prod.name}`}
                        className="block w-full aspect-[4/3] overflow-hidden cursor-pointer transition-opacity hover:opacity-90"
                      >
                        <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                      </button>
                      <div className="p-5 flex-1 flex flex-col">
                        <div className="flex items-center justify-between gap-2 text-xs text-ink">
                          <span className="truncate">{prod.category}</span>
                          <span className="shrink-0">{prod.stockQty} disp.</span>
                        </div>
                        <h3 className="mt-2 text-base font-bold text-ink">
                          <button
                            type="button"
                            onClick={() => openProduct(prod)}
                            aria-label={`Voir les détails de ${prod.name}`}
                            className="text-left cursor-pointer hover:underline underline-offset-4"
                          >
                            {prod.name}
                          </button>
                        </h3>
                        <p className="mt-1 text-xs text-ink line-clamp-2 flex-1">
                          {prod.description}
                        </p>
                        <div className="mt-4 pt-4 border-t border-line flex items-center justify-between">
                          <div>
                            <span className="font-mono font-bold tabular-nums text-ink">
                              {formatXof(publicPrice)}
                            </span>
                            {prod.promoPriceXof && (
                              <span className="ml-2 text-xs font-mono line-through text-ink">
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
                              className={`p-2 rounded-lg border border-line cursor-pointer ${
                                clientPrefs.favoriteProductIds.includes(prod.id)
                                  ? 'text-ink'
                                  : 'text-ink hover:text-ink'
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
                  <p className="text-xs font-mono uppercase tracking-wider text-ink mb-2">
                    Espace éditorial · Communauté &amp; expertise
                  </p>
                  <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-ink">
                    {cms.editorialTitle || 'Conseil & Actu'}
                  </h1>
                  <p className="mt-2 text-sm text-ink leading-relaxed">
                    {cms.editorialSubtitle}
                  </p>
                </div>
                <div className="relative w-full lg:w-72">
                  <Search className="w-4 h-4 text-ink absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={editorialQuery}
                    onChange={(e) => setEditorialQuery(e.target.value)}
                    placeholder="Rechercher un article, soin..."
                    className={`${INPUT_CLASS} pl-9`}
                  />
                </div>
              </div>

              {/* Theme filter row */}
              <div className="flex flex-wrap items-center gap-2 border-b border-line pb-4">
                <button
                  type="button"
                  onClick={() => setEditorialTheme('all')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    editorialTheme === 'all'
                      ? 'bg-primary text-on-primary border-primary'
                      : 'border-line text-ink hover:border-linestrong'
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
                        ? 'bg-primary text-on-primary border-primary'
                        : 'border-line text-ink hover:border-linestrong'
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
                    <div className="lg:col-span-6 aspect-[16/10] lg:aspect-auto bg-surface">
                      <SafeImage src={featured.imageUrl} alt={featured.title} className="w-full h-full" />
                    </div>
                    <div className="lg:col-span-6 p-7 sm:p-10 flex flex-col justify-center gap-4">
                      <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                        <span className="text-ink font-semibold">À la une · {featured.tag}</span>
                        <span className="text-ink">{featured.publishedAt}</span>
                        <span className="text-ink">{featured.readTimeMin ?? 4} min de lecture</span>
                      </div>
                      <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-snug">
                        {featured.title}
                      </h2>
                      <p className="text-sm text-ink leading-relaxed">
                        {featured.summary}
                      </p>
                      <div className="flex items-center justify-between pt-2">
                        <span className="text-xs text-ink">
                          {featured.authorName || 'Équipe Éditoriale HairyCut'}
                        </span>
                        <span className="text-xs font-bold inline-flex items-center gap-1.5 text-ink">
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
                  <p className="text-xs text-ink">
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
                        <div className="aspect-[16/10] w-full bg-surface">
                          <SafeImage src={art.imageUrl} alt={art.title} className="w-full h-full" />
                        </div>
                      )}
                      <div className="p-5 flex-1 flex flex-col gap-2.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="text-ink truncate">{art.tag}</span>
                          <span className="text-ink shrink-0">{art.readTimeMin ?? 3} min</span>
                        </div>
                        <h3 className="text-base font-bold leading-snug">{art.title}</h3>
                        <p className="text-xs text-ink leading-relaxed flex-1">
                          {art.summary}
                        </p>
                        <div className="pt-3 border-t border-line flex items-center justify-between text-[11px]">
                          <span className="text-ink truncate">
                            {art.authorName || 'Équipe Éditoriale'} · {art.publishedAt}
                          </span>
                          <span className="font-semibold text-ink inline-flex items-center gap-1 shrink-0">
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
                  <span className="text-ink font-semibold">{selectedArticle.tag}</span>
                  <span className="text-ink">·</span>
                  <span className="text-ink">{selectedArticle.publishedAt}</span>
                  <span className="text-ink">·</span>
                  <span className="text-ink">
                    {selectedArticle.readTimeMin ?? 3} min de lecture
                  </span>
                </div>
                <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-tight text-ink">
                  {selectedArticle.title}
                </h1>
                <p className="text-base text-ink leading-relaxed">
                  {selectedArticle.summary}
                </p>
                <p className="text-xs font-medium text-ink">
                  Par {selectedArticle.authorName || 'Équipe Éditoriale HairyCut'}
                </p>
              </div>

              {selectedArticle.imageUrl && (
                <div className="aspect-[16/9] w-full rounded-2xl overflow-hidden border border-line bg-surface">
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
                      className="text-sm sm:text-base text-ink leading-relaxed whitespace-pre-line"
                    >
                      {para}
                    </p>
                  ))}
              </ElevatedCard>

              <ElevatedCard interactive={false} className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-surface">
                <div>
                  <h3 className="text-base font-bold">Passer de la lecture à l’action</h3>
                  <p className="text-xs text-ink">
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
                          <p className="text-[11px] font-mono text-ink">
                            {related.tag} · {related.readTimeMin ?? 3} min
                          </p>
                          <h3 className="text-sm font-bold leading-snug">{related.title}</h3>
                          <p className="text-xs text-ink line-clamp-2">{related.summary}</p>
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
      <footer className="border-t-[1.5px] border-line bg-surface">
        <div className="max-w-7xl mx-auto px-6 py-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-ink">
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
              <button type="button" onClick={() => setTab('salons')} className="hover:text-ink cursor-pointer">
                Salons
              </button>
              <button type="button" onClick={() => setTab('boutique')} className="hover:text-ink cursor-pointer">
                Boutique
              </button>
              <button type="button" onClick={() => setTab('editorial')} className="hover:text-ink cursor-pointer">
                Conseil &amp; Actu
              </button>
              <PWAInstallButton size="sm" />
              <MotionButton variant="secondary" size="sm" onClick={onToggleTheme}>
                {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                {darkMode ? 'Thème clair' : 'Thème sombre'}
              </MotionButton>
            </div>
          </div>
          <p className="text-[11px] text-ink border-t border-line pt-4">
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

      {/* Fiche produit marketplace : infos détaillées, quantité, panier / commande */}
      <ModalDialog
        open={Boolean(selectedProduct)}
        onClose={() => setSelectedProductId(null)}
        title={selectedProduct?.name ?? 'Produit'}
        subtitle={selectedProduct ? selectedProduct.category : undefined}
        maxWidth="max-w-3xl"
      >
        {selectedProduct && (
          <div className="grid md:grid-cols-2 gap-6">
            <div className="relative">
              <div className="aspect-[4/3] w-full overflow-hidden rounded-xl bg-surface">
                <SafeImage src={selectedProduct.imageUrl} alt={selectedProduct.name} className="w-full h-full" />
              </div>
              {selectedProductPromoPercent > 0 && (
                <span className="absolute top-3 left-3 text-[11px] font-bold px-2 py-1 rounded-full bg-primary text-on-primary">
                  −{selectedProductPromoPercent} %
                </span>
              )}
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-surface-2 text-ink">
                  {selectedProduct.category}
                </span>
                <span className="text-[11px] font-bold px-2 py-1 rounded-full bg-surface-2 text-ink">
                  {selectedProduct.stockQty > 0 ? `${selectedProduct.stockQty} en stock` : 'Rupture de stock'}
                </span>
                {(selectedProduct.rating > 0 || selectedProduct.reviewCount > 0) && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
                    <Star className="w-3.5 h-3.5 fill-current" />
                    {selectedProduct.rating.toFixed(1)}
                    {selectedProduct.reviewCount > 0 && (
                      <span className="font-normal text-muted">({selectedProduct.reviewCount} avis)</span>
                    )}
                  </span>
                )}
              </div>

              <div>
                <span className="text-2xl font-bold font-mono tabular-nums text-ink">
                  {formatXof(selectedProductUnitPriceXof)}
                </span>
                {selectedProductPromoPercent > 0 && (
                  <span className="ml-2 text-sm font-mono line-through text-muted">
                    {formatXof(selectedProductOriginalPriceXof)}
                  </span>
                )}
                <p className="text-[11px] text-muted mt-0.5">
                  Prix public · frais de livraison calculés au panier selon le mode choisi.
                </p>
              </div>

              <p className="text-sm text-ink whitespace-pre-line leading-relaxed">{selectedProduct.description}</p>

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm rounded-xl bg-surface border border-line p-4">
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-muted">Disponibilité</dt>
                  <dd className="mt-0.5 font-medium">
                    {selectedProduct.stockQty > 0
                      ? selectedProduct.stockQty <= selectedProduct.lowStockThreshold
                        ? `Plus que ${selectedProduct.stockQty} en stock`
                        : 'En stock'
                      : 'Rupture de stock'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-muted">Livraison</dt>
                  <dd className="mt-0.5 font-medium">
                    {formatXof(db.platformSettings.deliveryFeeXof)} ou retrait gratuit au salon
                  </dd>
                </div>
              </dl>

              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <span className="text-sm font-medium text-ink block mb-1.5">Quantité</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={productQty <= 1 || selectedProduct.stockQty <= 0}
                      onClick={() => setProductQty((q) => Math.max(1, q - 1))}
                      className="w-9 h-9 rounded-lg border border-line bg-surface flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      aria-label="Diminuer la quantité"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-10 text-center font-mono font-semibold tabular-nums" aria-live="polite">
                      {productQty}
                    </span>
                    <button
                      type="button"
                      disabled={productQty >= selectedProduct.stockQty || selectedProduct.stockQty <= 0}
                      onClick={() => setProductQty((q) => Math.min(selectedProduct.stockQty, q + 1))}
                      className="w-9 h-9 rounded-lg border border-line bg-surface flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      aria-label="Augmenter la quantité"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-muted">Total produit</p>
                  <p className="font-mono font-bold tabular-nums text-ink">
                    {formatXof(selectedProductUnitPriceXof * productQty)}
                  </p>
                </div>
              </div>

              {selectedProductCartQty > 0 && (
                <p className="text-xs text-muted">
                  Déjà {selectedProductCartQty} au panier — l’ajout ci-dessous s’additionne, dans la limite du stock.
                </p>
              )}

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <MotionButton
                  variant="secondary"
                  className="flex-1"
                  disabled={selectedProduct.stockQty <= 0}
                  onClick={() => addProductToCart(selectedProduct, productQty)}
                >
                  <ShoppingBag className="w-4 h-4" />
                  {selectedProduct.stockQty > 0 ? 'Ajouter au panier' : 'Épuisé'}
                </MotionButton>
                <MotionButton
                  variant="accent"
                  className="flex-1"
                  disabled={selectedProduct.stockQty <= 0}
                  onClick={() => buyNowProduct(selectedProduct, productQty)}
                >
                  Commander maintenant
                </MotionButton>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onUpdateDb(toggleFavoriteProduct(db, selectedProduct.id));
                    onNotify(
                      clientPrefs.favoriteProductIds.includes(selectedProduct.id)
                        ? 'Produit retiré des favoris.'
                        : 'Produit ajouté aux favoris.',
                      'info'
                    );
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-ink hover:underline underline-offset-4 cursor-pointer"
                >
                  <Heart
                    className={`w-4 h-4 ${clientPrefs.favoriteProductIds.includes(selectedProduct.id) ? 'fill-current' : ''}`}
                  />
                  {clientPrefs.favoriteProductIds.includes(selectedProduct.id)
                    ? 'Retirer des favoris'
                    : 'Ajouter aux favoris'}
                </button>
                <p className="text-[11px] text-muted flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  Paiement espèces, Wave, Orange Money ou MTN MoMo — confirmée dans le panier.
                </p>
              </div>
            </div>

            <div className="md:col-span-2 border-t border-line pt-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold">Avis clients</h4>
                {selectedProductReviewsAverage !== null && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
                    <Star className="w-3.5 h-3.5 fill-current" />
                    {selectedProductReviewsAverage.toFixed(1)}/5
                    <span className="font-normal text-muted">({selectedProductReviews.length} avis déposé(s))</span>
                  </span>
                )}
              </div>

              {selectedProductReviews.length === 0 ? (
                <p className="text-sm text-muted">
                  Aucun avis pour le moment — les clients ayant reçu ce produit peuvent partager leur expérience.
                </p>
              ) : (
                <ul className="space-y-3 max-h-56 overflow-y-auto pr-1">
                  {selectedProductReviews.map((review) => (
                    <li key={review.id} className="text-sm border-b border-line pb-3 last:border-b-0 last:pb-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{review.customerName}</span>
                        <span className="inline-flex items-center gap-0.5" aria-label={`Note ${review.rating} sur 5`}>
                          {[1, 2, 3, 4, 5].map((star) => (
                            <Star
                              key={star}
                              className={`w-3.5 h-3.5 ${star <= review.rating ? 'fill-current text-amber-500' : 'text-muted'}`}
                            />
                          ))}
                        </span>
                        <span className="text-[11px] text-muted">{formatDateTimeFr(review.createdAt)}</span>
                      </div>
                      {review.comment && <p className="mt-1 text-ink leading-relaxed">{review.comment}</p>}
                    </li>
                  ))}
                </ul>
              )}

              {selectedProductReviewEligibility && !selectedProductAlreadyReviewed ? (
                <div className="rounded-xl bg-surface border border-line p-4 space-y-3">
                  <p className="text-sm font-semibold">Vous avez acheté ce produit — laissez votre avis</p>
                  <div className="flex items-center gap-1" role="radiogroup" aria-label="Votre note">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        role="radio"
                        aria-checked={reviewRating === star}
                        aria-label={`Noter ${star}/5`}
                        onClick={() => setReviewRating(star)}
                        className="cursor-pointer p-0.5"
                      >
                        <Star className={`w-6 h-6 ${star <= reviewRating ? 'fill-current text-amber-500' : 'text-muted'}`} />
                      </button>
                    ))}
                    <span className="ml-2 text-sm font-mono font-bold tabular-nums">{reviewRating}/5</span>
                  </div>
                  <div>
                    <label className={LABEL_CLASS} htmlFor="product-review-comment">
                      Votre commentaire
                    </label>
                    <textarea
                      id="product-review-comment"
                      className={INPUT_CLASS}
                      rows={3}
                      maxLength={500}
                      value={reviewComment}
                      onChange={(e) => setReviewComment(e.target.value)}
                      placeholder="Ce qui vous a plu, la qualité, la livraison…"
                    />
                  </div>
                  <MotionButton
                    variant="accent"
                    size="sm"
                    onClick={() => {
                      try {
                        const result = addProductReview(db, {
                          productId: selectedProduct.id,
                          rating: reviewRating,
                          comment: reviewComment,
                          customerName: clientPrefs.fullName,
                          customerPhone: clientPrefs.phone,
                        });
                        onUpdateDb(result.db);
                        setReviewComment('');
                        onNotify('Merci ! Votre avis a été publié.', 'success');
                      } catch (err) {
                        onNotify(err instanceof Error ? err.message : 'Impossible de publier l’avis.', 'error');
                      }
                    }}
                  >
                    Publier l’avis
                  </MotionButton>
                </div>
              ) : selectedProductAlreadyReviewed ? (
                <p className="text-sm text-success font-medium flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" /> Merci — vous avez déjà évalué ce produit.
                </p>
              ) : (
                <p className="text-xs text-muted">
                  Les avis sont réservés aux clients ayant reçu ce produit (commande expédiée ou livrée).
                </p>
              )}
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Multi-Vendor Cart Drawer */}
      <DrawerSheet
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        title="Panier marketplace"
        subtitle={`${cartCount} article(s) · Expédition coordonnée par HairyCuts 225`}
      >
        {cartDetails.length === 0 ? (
          <div className="text-center py-12">
            <ShoppingBag className="w-10 h-10 mx-auto text-ink mb-3" />
            <p className="text-sm font-medium text-ink">Votre panier est vide.</p>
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
                  className="p-3.5 rounded-xl bg-surface border border-line flex gap-3"
                >
                  <SafeImage
                    src={item.product.imageUrl}
                    alt={item.product.name}
                    className="w-16 h-16 rounded-lg shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-ink truncate">
                      {item.product.name}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, -1)}
                          className="w-7 h-7 rounded-md border border-line bg-surface flex items-center justify-center cursor-pointer"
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
                          className="w-7 h-7 rounded-md border border-line bg-surface flex items-center justify-center cursor-pointer"
                          aria-label="Augmenter"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateCartQty(item.productId, -999)}
                          className="ml-1 text-ink hover:text-ink cursor-pointer"
                          aria-label="Retirer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <span className="text-xs font-mono font-bold tabular-nums text-ink">
                        {formatXof(item.lineTotalXof)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-3 pt-4 border-t border-line">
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

            <div className="space-y-2">
              <label className={LABEL_CLASS} htmlFor="cart-coupon-code">
                Code promo
              </label>
              {appliedCouponCode && couponQuoteResult?.ok ? (
                <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-surface border border-line text-sm">
                  <span className="flex items-center gap-2 font-semibold">
                    <Tag className="w-4 h-4 shrink-0" />
                    {appliedCouponCode} : −{formatXof(couponDiscountXof)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedCouponCode(null);
                      setCouponInput('');
                    }}
                    className="text-xs font-medium text-danger hover:underline underline-offset-4 cursor-pointer"
                  >
                    Retirer
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <input
                    id="cart-coupon-code"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="Ex. BIENVENUE10"
                    className={INPUT_CLASS}
                  />
                  <MotionButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!couponInput.trim()}
                    onClick={handleApplyCoupon}
                  >
                    Appliquer
                  </MotionButton>
                </div>
              )}
              {appliedCouponCode && couponQuoteResult && !couponQuoteResult.ok && (
                <p className="text-xs text-danger">{couponQuoteResult.reason}</p>
              )}
            </div>

            {loyaltySettings.enabled && (
              <div className="space-y-2">
                <label className={LABEL_CLASS} htmlFor="cart-loyalty-points">
                  Points boutique — solde : {loyaltyBalance} pts
                </label>
                {appliedLoyaltyPoints != null && loyaltyQuoteResult?.ok ? (
                  <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-surface border border-line text-sm">
                    <span className="flex items-center gap-2 font-semibold">
                      <Gift className="w-4 h-4 shrink-0" />
                      {loyaltyQuoteResult.quote.pointsUsed} pts : −{formatXof(loyaltyDiscountXof)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedLoyaltyPoints(null);
                        setLoyaltyPointsInput('');
                      }}
                      className="text-xs font-medium text-danger hover:underline underline-offset-4 cursor-pointer"
                    >
                      Retirer
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      id="cart-loyalty-points"
                      type="number"
                      min={loyaltySettings.minRedeemPoints}
                      step={1}
                      value={loyaltyPointsInput}
                      onChange={(e) => setLoyaltyPointsInput(e.target.value)}
                      placeholder={`Min. ${loyaltySettings.minRedeemPoints} pts`}
                      disabled={!!appliedCouponCode || loyaltyBalance < loyaltySettings.minRedeemPoints}
                      className={INPUT_CLASS}
                    />
                    <MotionButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={
                        !!appliedCouponCode ||
                        loyaltyBalance < loyaltySettings.minRedeemPoints ||
                        !loyaltyPointsInput.trim()
                      }
                      onClick={() => handleApplyLoyalty()}
                    >
                      Échanger
                    </MotionButton>
                  </div>
                )}
                {appliedLoyaltyPoints != null && loyaltyQuoteResult && !loyaltyQuoteResult.ok && (
                  <p className="text-xs text-danger">{loyaltyQuoteResult.reason}</p>
                )}
                <p className="text-[11px] text-muted">
                  1 pt = {formatXof(loyaltySettings.pointValueXof)} · échange dès{' '}
                  {loyaltySettings.minRedeemPoints} pts, jusqu’à {loyaltySettings.maxRedeemPercentOfSubtotal} % du
                  panier. Non cumulable avec un code promo.
                  {loyaltyMaxUsablePoints >= loyaltySettings.minRedeemPoints && appliedLoyaltyPoints == null && (
                    <>
                      {' '}
                      <button
                        type="button"
                        disabled={!!appliedCouponCode}
                        onClick={() => handleApplyLoyalty(loyaltyMaxUsablePoints)}
                        className="font-semibold underline underline-offset-2 cursor-pointer disabled:cursor-not-allowed"
                      >
                        Utiliser {loyaltyMaxUsablePoints} pts
                      </button>
                    </>
                  )}
                </p>
              </div>
            )}

            <div className="p-4 rounded-xl bg-surface border border-line space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-ink">Sous-total</span>
                <span className="font-mono tabular-nums">{formatXof(cartSubtotal)}</span>
              </div>
              {couponDiscountXof > 0 && (
                <div className="flex justify-between text-success font-medium">
                  <span>Remise code promo ({appliedCouponCode})</span>
                  <span className="font-mono tabular-nums">−{formatXof(couponDiscountXof)}</span>
                </div>
              )}
              {loyaltyDiscountXof > 0 && (
                <div className="flex justify-between text-success font-medium">
                  <span>Remise points boutique ({loyaltyQuoteResult?.ok ? loyaltyQuoteResult.quote.pointsUsed : 0} pts)</span>
                  <span className="font-mono tabular-nums">−{formatXof(loyaltyDiscountXof)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-ink">Frais de livraison</span>
                <span className="font-mono tabular-nums">{formatXof(deliveryFee)}</span>
              </div>
              <div className="pt-2 border-t border-line flex justify-between font-bold text-ink">
                <span>Total à régler</span>
                <span className="font-mono tabular-nums">{formatXof(cartSubtotal - couponDiscountXof - loyaltyDiscountXof + deliveryFee)}</span>
              </div>
              <p className="text-[11px] text-ink flex items-center gap-1.5 pt-1">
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
