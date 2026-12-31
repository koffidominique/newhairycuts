import React, { useState } from 'react';
import {
  ArrowLeft,
  Award,
  Calendar,
  CheckCircle2,
  Heart,
  Moon,
  Package,
  RotateCcw,
  Star,
  Store,
  Sun,
  User,
} from 'lucide-react';
import type { AppUniverse, HairyCutDatabase, MarketplaceOrder } from '../../types/domain';
import { formatDateTimeFr, formatXof } from '../../utils/format';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  MotionButton,
  PageTransition,
  SafeImage,
  SegmentedControl,
} from '../ui/MotionPrimitives';
import { InternalChat } from '../shared/InternalChat';
import {
  addProductReview,
  cancelSubOrderByCustomer,
  requestSubOrderReturn,
  computeMarketplacePrice,
  getEffectiveCustomerPreferences,
  toggleFavoriteProduct,
  toggleFavoriteSalon,
  updateBookingStatus,
  updateCustomerPreferences,
} from '../../services/hairycutStore';
import { BrandLogo } from '../shared/BrandLogo';
import { updateBookingStatusViaApi } from '../../services/tenantApiClient';
import {
  canCustomerCancelSubOrder,
  SUBORDER_FLOW_LABELS_FR,
  subOrderProgressIndex,
} from '../../domain/marketplaceOrders';
import {
  getProductReviews,
  hasCustomerReviewed,
  reviewCustomerKey,
  REVIEWABLE_SUBORDER_STATUSES,
} from '../../domain/productReviews';
import {
  canRequestSubOrderReturn,
  getSubOrderReturn,
  RETURN_REQUEST_STATUS_LABELS_FR,
} from '../../domain/marketplaceReturns';
import {
  getLoyaltyAccount,
  listCustomerLoyaltyTransactions,
  loyaltyCustomerKey,
  resolveLoyaltySettings,
} from '../../domain/marketplaceLoyalty';

interface CustomerPortalProps {
  db: HairyCutDatabase;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNavigateUniverse: (universe: AppUniverse) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  onOpenAccount?: () => void;
  accountLabel?: string;
  darkMode: boolean;
  onToggleTheme: () => void;
  /** Si présent, l'annulation de réservation passe par l'API serveur. */
  userToken?: string | null;
  onServerSynced?: () => void | Promise<void>;
  /** Panier marketplace (rachat des anciens achats), le cas échéant. */
  cart?: { productId: string; qty: number }[];
  onChangeCart?: (next: { productId: string; qty: number }[]) => void;
}

const ORDER_STATUS_FR: Record<string, string> = {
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

const BOOKING_STATUS_FR: Record<string, string> = {
  pending: 'En attente',
  confirmed: 'Confirmée',
  in_progress: 'En cours',
  completed: 'Terminée',
  cancelled: 'Annulée',
  no_show: 'Absent',
};

export function CustomerPortal({
  db,
  onUpdateDb,
  onNavigateUniverse,
  onNotify,
  onOpenAccount,
  accountLabel,
  darkMode,
  onToggleTheme,
  userToken,
  onServerSynced,
  cart = [],
  onChangeCart,
}: CustomerPortalProps) {
  const prefs = getEffectiveCustomerPreferences(db);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [orderBusy, setOrderBusy] = useState(false);
  const [cancelSubId, setCancelSubId] = useState<string | null>(null);
  const [reviewProductId, setReviewProductId] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [returnSubId, setReturnSubId] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [section, setSection] = useState<'bookings' | 'orders' | 'favorites' | 'loyalty' | 'messages' | 'profile'>('bookings');

  const [fullName, setFullName] = useState(prefs.fullName);
  const [phone, setPhone] = useState(prefs.phone);
  const [email, setEmail] = useState(prefs.email);
  const [address, setAddress] = useState(prefs.address);

  const clientProfile = db.customers.find((c) => c.id === 'cus_1');
  const loyaltySettings = resolveLoyaltySettings(db);
  const loyaltyKey = loyaltyCustomerKey({ customerPhone: prefs.phone, customerName: prefs.fullName });
  const loyaltyAccount = getLoyaltyAccount(db, loyaltyKey);
  const loyaltyBalance = loyaltyAccount?.balancePoints ?? 0;
  const loyaltyHistory = listCustomerLoyaltyTransactions(db, loyaltyKey, 30);
  const myBookings = db.bookings.filter(
    (b) =>
      b.customerName.toLowerCase() === prefs.fullName.trim().toLowerCase() ||
      b.customerPhone === prefs.phone ||
      b.customerId === 'cus_1'
  );
  const myOrders = db.orders;
  const favSalons = db.establishments.filter((e) => prefs.favoriteSalonIds.includes(e.id));
  const favProducts = db.products.filter((p) => prefs.favoriteProductIds.includes(p.id));
  const markupPercent = db.platformSettings.marketplaceCommissionRate;

  async function handleCancelBooking(id: string) {
    if (cancelBusy) return;
    setCancelBusy(true);
    try {
      if (userToken) {
        await updateBookingStatusViaApi(userToken, id, 'cancelled');
        onNotify('Réservation annulée.', 'info');
        await onServerSynced?.();
        return;
      }
      onUpdateDb(updateBookingStatus(db, id, 'cancelled', prefs.fullName));
      onNotify('Réservation annulée.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    } finally {
      setCancelBusy(false);
    }
  }

  const reviewIdentity = { customerName: prefs.fullName, customerPhone: prefs.phone };

  function handleCancelSubOrder(orderId: string, subId: string) {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      onUpdateDb(cancelSubOrderByCustomer(db, orderId, subId, reviewIdentity));
      setCancelSubId(null);
      onNotify('Sous-commande annulée — le salon a été notifié et le stock restitué.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    } finally {
      setOrderBusy(false);
    }
  }

  function handleSubmitItemReview(productId: string) {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      const result = addProductReview(db, {
        productId,
        rating: reviewRating,
        comment: reviewComment,
        customerName: prefs.fullName,
        customerPhone: prefs.phone,
      });
      onUpdateDb(result.db);
      setReviewProductId(null);
      setReviewComment('');
      onNotify('Merci ! Votre avis a été publié.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de publier l’avis.', 'error');
    } finally {
      setOrderBusy(false);
    }
  }

  function handleRequestReturn(orderId: string, subOrderId: string) {
    if (orderBusy) return;
    setOrderBusy(true);
    try {
      const result = requestSubOrderReturn(db, {
        orderId,
        subOrderId,
        reason: returnReason,
        customerName: prefs.fullName,
        customerPhone: prefs.phone,
      });
      onUpdateDb(result.db);
      setReturnSubId(null);
      setReturnReason('');
      onNotify('Demande de retour envoyée au salon.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    } finally {
      setOrderBusy(false);
    }
  }

  function handleReorder(order: MarketplaceOrder) {
    if (!onChangeCart) return;
    const merged = new Map<string, number>(cart.map((entry) => [entry.productId, entry.qty]));
    let addedUnits = 0;
    for (const sub of order.subOrders) {
      if (sub.status === 'cancelled' || sub.status === 'refunded') continue;
      for (const item of sub.items) {
        const product = db.products.find((prod) => prod.id === item.productId);
        if (!product || product.stockQty <= 0) continue;
        const current = merged.get(item.productId) ?? 0;
        const target = Math.min(current + item.qty, product.stockQty);
        if (target > current) addedUnits += target - current;
        merged.set(item.productId, target);
      }
    }
    if (addedUnits === 0) {
      onNotify('Ces articles sont actuellement en rupture de stock.', 'error');
      return;
    }
    onChangeCart([...merged.entries()].map(([productId, qty]) => ({ productId, qty })));
    onNotify(`${addedUnits} article(s) ajouté(s) au panier.`, 'success');
    onNavigateUniverse('public');
  }

  function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    onUpdateDb(updateCustomerPreferences(db, { fullName, phone, email, address }));
    onNotify('Informations personnelles enregistrées.', 'success');
  }

  return (
    <div className="min-h-screen bg-surface text-ink">
      <header className="sticky top-0 z-30 h-16 bg-surface/95 backdrop-blur border-b-[1.5px] border-line">
        <div className="max-w-6xl mx-auto h-full px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <MotionButton variant="ghost" size="sm" onClick={() => onNavigateUniverse('public')}>
              <ArrowLeft className="w-4 h-4" />
              Accueil
            </MotionButton>
            <BrandLogo size="sm" />
            <span className="hidden sm:inline text-xs font-medium text-ink whitespace-nowrap">
              · Espace Client
            </span>
          </div>
          <div className="flex items-center gap-2">
            <MotionButton variant="secondary" size="sm" aria-label="Changer de thème" onClick={onToggleTheme}>
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </MotionButton>
            {onOpenAccount && (
              <MotionButton variant="ghost" size="sm" onClick={onOpenAccount}>
                <User className="w-4 h-4" />
                {accountLabel ?? 'Compte'}
              </MotionButton>
            )}
            <MotionButton size="sm" onClick={() => onNavigateUniverse('salon')}>
              Espace Pro
            </MotionButton>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-10">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-8">
          <div>
            <p className="text-xs text-ink">
              {prefs.fullName} · {prefs.phone}
            </p>
            <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Mon espace personnel</h1>
          </div>
          <div className="overflow-x-auto pb-1">
            <SegmentedControl
              layoutId="customer-tab"
              value={section}
              onChange={setSection}
              options={[
                { value: 'bookings', label: `RDV (${myBookings.length})` },
                { value: 'orders', label: `Achats (${myOrders.length})` },
                { value: 'favorites', label: `Favoris (${favSalons.length + favProducts.length})` },
                { value: 'loyalty', label: 'Fidélité' },
                { value: 'messages', label: 'Messages' },
                { value: 'profile', label: 'Profil' },
              ]}
            />
          </div>
        </div>

        <PageTransition pageKey={section}>
          {section === 'bookings' && (
            <div className="space-y-4">
              {myBookings.length === 0 ? (
                <ElevatedCard interactive={false} className="p-10 text-center">
                  <Calendar className="w-8 h-8 mx-auto text-ink mb-2" />
                  <p className="text-sm font-medium">Aucune réservation enregistrée.</p>
                </ElevatedCard>
              ) : (
                myBookings.map((b) => {
                  const est = db.establishments.find((e) => e.id === b.establishmentId);
                  return (
                    <ElevatedCard key={b.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-ink">
                          {b.reference} · {est?.name ?? 'Salon'} · {BOOKING_STATUS_FR[b.status]}
                        </p>
                        <h3 className="mt-1 text-base font-bold">{b.serviceName}</h3>
                        <p className="mt-1 text-xs text-ink">
                          {b.date} de {b.startTime} à {b.endTime} · Coiffeur : {b.stylistName}
                        </p>
                      </div>
                      <div className="flex items-center gap-4 shrink-0">
                        <span className="font-mono font-bold tabular-nums">{formatXof(b.amountXof)}</span>
                        {(b.status === 'pending' || b.status === 'confirmed') && (
                          <MotionButton variant="secondary" size="sm" onClick={() => handleCancelBooking(b.id)}>
                            Annuler
                          </MotionButton>
                        )}
                      </div>
                    </ElevatedCard>
                  );
                })
              )}
            </div>
          )}

          {section === 'orders' && (
            <div className="space-y-5">
              {myOrders.length === 0 ? (
                <ElevatedCard interactive={false} className="p-10 text-center">
                  <Package className="w-8 h-8 mx-auto text-ink mb-2" />
                  <p className="text-sm font-medium">Aucun achat boutique pour le moment.</p>
                </ElevatedCard>
              ) : (
                myOrders.map((ord) => (
                  <ElevatedCard key={ord.id} interactive={false} className="p-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-line">
                      <div>
                        <p className="text-xs text-ink">
                          {ord.reference} · {formatDateTimeFr(ord.createdAt)} ·{' '}
                          {ord.fulfillmentMode === 'pickup' ? 'Retrait en salon' : 'Livraison coordonnée'}
                        </p>
                        <h3 className="mt-1 text-lg font-bold">
                          {ord.subOrders.length} sous-commande(s) ·{' '}
                          {ord.paymentStatus === 'confirmed' ? 'Paiement encaissé' : 'Paiement à régler / vérifier'}
                        </h3>
                      </div>
                      <div className="flex flex-col items-start sm:items-end gap-2">
                        <span className="text-lg font-mono font-bold tabular-nums">
                          {formatXof(ord.totalXof)}
                        </span>
                        {onChangeCart && (
                          <MotionButton size="sm" variant="secondary" onClick={() => handleReorder(ord)}>
                            <RotateCcw className="w-3.5 h-3.5" />
                            Racheter ces articles
                          </MotionButton>
                        )}
                      </div>
                    </div>
                    <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                      {ord.subOrders.map((sub) => {
                        const subReturn = getSubOrderReturn(db, sub.id);
                        return (
                        <div
                          key={sub.id}
                          className="p-4 rounded-xl bg-surface border border-line"
                        >
                          <div className="flex items-center justify-between text-xs text-ink">
                            <span className="font-mono font-semibold">{sub.reference}</span>
                            <span className="font-semibold text-ink">
                              {ORDER_STATUS_FR[sub.status]}
                            </span>
                          </div>
                          {(sub.discountXof ?? 0) > 0 && (
                            <p className="mt-1 text-xs font-medium text-success">
                              Remise code {ord.couponCode ?? ''} : −{formatXof(sub.discountXof ?? 0)}
                            </p>
                          )}
                          <ul className="mt-2 space-y-1.5 text-xs text-ink">
                            {sub.items.map((it) => {
                              const reviewable = REVIEWABLE_SUBORDER_STATUSES.includes(sub.status);
                              const myReview = getProductReviews(db, it.productId).find(
                                (review) => review.customerKey === reviewCustomerKey(reviewIdentity)
                              );
                              const alreadyReviewed = hasCustomerReviewed(db, it.productId, reviewIdentity);
                              return (
                                <li key={it.productId}>
                                  <div className="flex justify-between gap-2">
                                    <span>
                                      {it.qty} × {it.productName}
                                    </span>
                                    <span className="font-mono tabular-nums shrink-0">{formatXof(it.lineTotalXof)}</span>
                                  </div>
                                  {reviewable && alreadyReviewed && myReview && (
                                    <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-success font-medium">
                                      <Star className="w-3 h-3 fill-current" /> Avis laissé : {myReview.rating}/5
                                    </p>
                                  )}
                                  {reviewable && !alreadyReviewed && reviewProductId !== it.productId && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReviewProductId(it.productId);
                                        setReviewRating(5);
                                        setReviewComment('');
                                      }}
                                      className="mt-0.5 text-[11px] font-medium text-primary hover:underline underline-offset-4 cursor-pointer"
                                    >
                                      Évaluer ce produit
                                    </button>
                                  )}
                                  {reviewable && !alreadyReviewed && reviewProductId === it.productId && (
                                    <div className="mt-2 rounded-lg bg-surface border border-line p-3 space-y-2">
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
                                            <Star className={`w-5 h-5 ${star <= reviewRating ? 'fill-current text-amber-500' : 'text-muted'}`} />
                                          </button>
                                        ))}
                                        <span className="ml-1 font-mono font-bold tabular-nums">{reviewRating}/5</span>
                                      </div>
                                      <input
                                        className={INPUT_CLASS}
                                        value={reviewComment}
                                        maxLength={500}
                                        onChange={(e) => setReviewComment(e.target.value)}
                                        placeholder="Votre commentaire (optionnel)"
                                        aria-label="Votre commentaire"
                                      />
                                      <div className="flex gap-2">
                                        <MotionButton size="sm" disabled={orderBusy} onClick={() => handleSubmitItemReview(it.productId)}>
                                          Publier l’avis
                                        </MotionButton>
                                        <MotionButton size="sm" variant="secondary" disabled={orderBusy} onClick={() => setReviewProductId(null)}>
                                          Annuler
                                        </MotionButton>
                                      </div>
                                    </div>
                                  )}
                                </li>
                              );
                            })}
                          </ul>

                          {subOrderProgressIndex(sub.status) >= 0 ? (
                            <div className="mt-3">
                              <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
                                <div
                                  className="h-full bg-primary transition-all duration-500"
                                  style={{
                                    width: `${(subOrderProgressIndex(sub.status) / (SUBORDER_FLOW_LABELS_FR.length - 1)) * 100}%`,
                                  }}
                                />
                              </div>
                              <div className="flex justify-between text-[10px] text-muted mt-1">
                                <span>{SUBORDER_FLOW_LABELS_FR[subOrderProgressIndex(sub.status)]}</span>
                                <span>
                                  Étape {subOrderProgressIndex(sub.status) + 1}/{SUBORDER_FLOW_LABELS_FR.length}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <p
                              className={`mt-3 text-xs font-semibold ${
                                sub.status === 'return_requested' ? 'text-warning' : 'text-danger'
                              }`}
                            >
                              {sub.status === 'cancelled'
                                ? 'Annulée — stock restitué au salon'
                                : sub.status === 'return_requested'
                                  ? 'Retour demandé — en attente de la décision du salon'
                                  : ORDER_STATUS_FR[sub.status]}
                            </p>
                          )}

                          {canCustomerCancelSubOrder(sub.status) &&
                            (cancelSubId === sub.id ? (
                              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-medium">Confirmer l’annulation de cette sous-commande ?</span>
                                <MotionButton
                                  size="sm"
                                  variant="danger"
                                  disabled={orderBusy}
                                  onClick={() => handleCancelSubOrder(ord.id, sub.id)}
                                >
                                  Oui, annuler
                                </MotionButton>
                                <MotionButton
                                  size="sm"
                                  variant="secondary"
                                  disabled={orderBusy}
                                  onClick={() => setCancelSubId(null)}
                                >
                                  Garder
                                </MotionButton>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setCancelSubId(sub.id)}
                                className="mt-3 text-xs font-medium text-danger hover:underline underline-offset-4 cursor-pointer"
                              >
                                Annuler cette sous-commande
                              </button>
                            ))}

                          {subReturn && (
                            <p className="mt-3 text-xs font-medium">
                              Retour {subReturn.reference} : {RETURN_REQUEST_STATUS_LABELS_FR[subReturn.status]}
                              {subReturn.status === 'pending' ? ' — en attente de la décision du salon' : ''}
                            </p>
                          )}

                          {canRequestSubOrderReturn(sub.status) && subReturn?.status !== 'pending' &&
                            (returnSubId === sub.id ? (
                              <div className="mt-3 space-y-2">
                                <input
                                  className={INPUT_CLASS}
                                  value={returnReason}
                                  maxLength={300}
                                  onChange={(e) => setReturnReason(e.target.value)}
                                  placeholder="Motif du retour (ex. produit endommagé, taille inadaptée…)"
                                  aria-label="Motif du retour"
                                />
                                <div className="flex gap-2">
                                  <MotionButton size="sm" disabled={orderBusy} onClick={() => handleRequestReturn(ord.id, sub.id)}>
                                    Envoyer la demande
                                  </MotionButton>
                                  <MotionButton size="sm" variant="secondary" disabled={orderBusy} onClick={() => setReturnSubId(null)}>
                                    Annuler
                                  </MotionButton>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setReturnSubId(sub.id);
                                  setReturnReason('');
                                }}
                                className="mt-3 text-xs font-medium text-primary hover:underline underline-offset-4 cursor-pointer"
                              >
                                Demander un retour
                              </button>
                            ))}
                        </div>
                        );
                      })}
                    </div>
                  </ElevatedCard>
                ))
              )}
            </div>
          )}

          {section === 'favorites' && (
            <div className="space-y-8">
              <div className="space-y-3">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Store className="w-4 h-4 text-ink" />
                  Salons favoris ({favSalons.length})
                </h2>
                {favSalons.length === 0 ? (
                  <p className="text-xs text-ink">
                    Ajoutez un salon en favori depuis la page Salons pour le retrouver ici.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {favSalons.map((salon) => (
                      <ElevatedCard key={salon.id} className="p-4 flex items-center gap-4">
                        <div className="w-20 h-20 rounded-xl overflow-hidden shrink-0 bg-surface">
                          <SafeImage src={salon.imageUrl} alt={salon.name} className="w-full h-full" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="font-bold text-sm truncate">{salon.name}</h3>
                          <p className="text-xs text-ink">{salon.commune} · {salon.phone}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateDb(toggleFavoriteSalon(db, salon.id));
                            onNotify('Retiré des favoris.', 'info');
                          }}
                          className="p-2 text-ink cursor-pointer"
                          aria-label="Retirer des favoris"
                        >
                          <Heart className="w-4 h-4 fill-current" />
                        </button>
                      </ElevatedCard>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Heart className="w-4 h-4 text-ink" />
                  Produits favoris ({favProducts.length})
                </h2>
                {favProducts.length === 0 ? (
                  <p className="text-xs text-ink">
                    Ajoutez des soins et produits en favori depuis la Boutique.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {favProducts.map((prod) => {
                      const pub = computeMarketplacePrice(
                        prod.promoPriceXof ?? prod.priceXof,
                        markupPercent
                      ).publicPriceXof;
                      return (
                        <ElevatedCard key={prod.id} className="p-4 flex items-center gap-4">
                          <div className="w-20 h-20 rounded-xl overflow-hidden shrink-0 bg-surface">
                            <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="font-bold text-sm truncate">{prod.name}</h3>
                            <p className="font-mono font-semibold text-xs text-ink">{formatXof(pub)}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateDb(toggleFavoriteProduct(db, prod.id));
                              onNotify('Retiré des favoris.', 'info');
                            }}
                            className="p-2 text-ink cursor-pointer"
                            aria-label="Retirer des favoris"
                          >
                            <Heart className="w-4 h-4 fill-current" />
                          </button>
                        </ElevatedCard>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'loyalty' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <ElevatedCard className="p-6">
                  <Award className="w-6 h-6 text-ink mb-3" />
                  <p className="text-xs text-ink">Solde points boutique</p>
                  <p className="mt-1 text-3xl font-extrabold font-mono tabular-nums">
                    {loyaltyBalance} pts
                  </p>
                  <p className="text-xs text-muted mt-1">
                    ≈ {formatXof(loyaltyBalance * loyaltySettings.pointValueXof)} de remise au panier
                  </p>
                </ElevatedCard>
                <ElevatedCard className="p-6">
                  <p className="text-xs text-ink">Points gagnés (total)</p>
                  <p className="mt-1 text-3xl font-extrabold font-mono tabular-nums">
                    {loyaltyAccount?.lifetimeEarnedPoints ?? 0} pts
                  </p>
                </ElevatedCard>
                <ElevatedCard className="p-6">
                  <p className="text-xs text-ink">Points échangés (total)</p>
                  <p className="mt-1 text-3xl font-extrabold font-mono tabular-nums">
                    {loyaltyAccount?.lifetimeRedeemedPoints ?? 0} pts
                  </p>
                </ElevatedCard>
              </div>

              {loyaltySettings.enabled ? (
                <p className="text-xs text-muted">
                  Vous gagnez 1 pt par tranche de {formatXof(loyaltySettings.earnUnitXof)} achetée dans la
                  boutique (à la livraison). Chaque point vaut {formatXof(loyaltySettings.pointValueXof)} :
                  échangeables dès {loyaltySettings.minRedeemPoints} pts, jusqu’à{' '}
                  {loyaltySettings.maxRedeemPercentOfSubtotal} % du panier, au moment du paiement.
                </p>
              ) : (
                <p className="text-xs text-muted">
                  Le programme de points boutique est momentanément désactivé : vos points sont conservés.
                </p>
              )}

              <ElevatedCard className="p-6">
                <h3 className="font-bold mb-3">Historique de vos points</h3>
                {loyaltyHistory.length === 0 ? (
                  <p className="text-sm text-muted">
                    Aucun mouvement pour le moment : vos achats boutique livrés créditent des points ici.
                  </p>
                ) : (
                  <ul className="divide-y divide-line">
                    {loyaltyHistory.map((tx) => (
                      <li key={tx.id} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                        <div className="min-w-0">
                          <p className="font-medium truncate">{tx.label}</p>
                          <p className="text-xs text-muted">
                            {formatDateTimeFr(tx.createdAt)} — solde après : {tx.balanceAfter} pts
                          </p>
                        </div>
                        <span
                          className={`font-mono font-bold tabular-nums shrink-0 ${
                            tx.points >= 0 ? 'text-success' : 'text-danger'
                          }`}
                        >
                          {tx.points >= 0 ? `+${tx.points}` : tx.points} pts
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </ElevatedCard>

              <p className="text-[11px] text-muted">
                Salon : {clientProfile?.totalVisits ?? 0} visites · {formatXof(clientProfile?.totalSpentXof ?? 0)}{' '}
                de dépenses cumulées en salon.
              </p>
            </div>
          )}

          {section === 'messages' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold">Messagerie</h2>
                <p className="text-xs text-ink">
                  Discutez avec un salon partenaire ou avec l’équipe HairyCut.
                </p>
              </div>
              <InternalChat
                variant="customer"
                authToken={userToken ?? null}
                establishments={db.establishments
                  .filter((e) => e.isPublished)
                  .map((e) => ({ id: e.id, name: e.name }))}
                onNotify={onNotify}
              />
            </div>
          )}

          {section === 'profile' && (
            <ElevatedCard interactive={false} className="p-6 max-w-xl space-y-4">
              <div className="flex items-center gap-2.5">
                <User className="w-5 h-5 text-ink" />
                <div>
                  <h2 className="text-lg font-bold">Informations personnelles</h2>
                  <p className="text-xs text-ink">
                    Pré-remplissent automatiquement vos réservations et commandes boutique.
                  </p>
                </div>
              </div>
              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div>
                  <label className={LABEL_CLASS}>Nom complet</label>
                  <input value={fullName} onChange={(e) => setFullName(e.target.value)} required className={INPUT_CLASS} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={LABEL_CLASS}>Téléphone</label>
                    <input value={phone} onChange={(e) => setPhone(e.target.value)} required className={INPUT_CLASS} />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>E-mail</label>
                    <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT_CLASS} />
                  </div>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Adresse de livraison par défaut</label>
                  <input value={address} onChange={(e) => setAddress(e.target.value)} className={INPUT_CLASS} />
                </div>
                <MotionButton type="submit" variant="accent">
                  <CheckCircle2 className="w-4 h-4" />
                  Enregistrer mes informations
                </MotionButton>
              </form>
            </ElevatedCard>
          )}
        </PageTransition>
      </main>
    </div>
  );
}
