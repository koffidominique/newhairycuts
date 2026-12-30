import React, { useState } from 'react';
import {
  ArrowLeft,
  Award,
  Calendar,
  CheckCircle2,
  Heart,
  Moon,
  Package,
  Store,
  Sun,
  User,
} from 'lucide-react';
import type { AppUniverse, HairyCutDatabase } from '../../types/domain';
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
  computeMarketplacePrice,
  getEffectiveCustomerPreferences,
  toggleFavoriteProduct,
  toggleFavoriteSalon,
  updateBookingStatus,
  updateCustomerPreferences,
} from '../../services/hairycutStore';
import { BrandLogo } from '../shared/BrandLogo';
import { updateBookingStatusViaApi } from '../../services/tenantApiClient';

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
}

const ORDER_STATUS_FR: Record<string, string> = {
  pending: 'En attente',
  confirmed: 'Confirmée',
  preparing: 'En préparation',
  ready: 'Prête',
  shipped: 'Expédiée',
  delivered: 'Livrée',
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
}: CustomerPortalProps) {
  const prefs = getEffectiveCustomerPreferences(db);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [section, setSection] = useState<'bookings' | 'orders' | 'favorites' | 'loyalty' | 'messages' | 'profile'>('bookings');

  const [fullName, setFullName] = useState(prefs.fullName);
  const [phone, setPhone] = useState(prefs.phone);
  const [email, setEmail] = useState(prefs.email);
  const [address, setAddress] = useState(prefs.address);

  const clientProfile = db.customers.find((c) => c.id === 'cus_1');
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

  function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    onUpdateDb(updateCustomerPreferences(db, { fullName, phone, email, address }));
    onNotify('Informations personnelles enregistrées.', 'success');
  }

  return (
    <div className="min-h-screen bg-white dark:bg-black text-black dark:text-white">
      <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-black/95 backdrop-blur border-b-[1.5px] border-black dark:border-white">
        <div className="max-w-6xl mx-auto h-full px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <MotionButton variant="ghost" size="sm" onClick={() => onNavigateUniverse('public')}>
              <ArrowLeft className="w-4 h-4" />
              Accueil
            </MotionButton>
            <BrandLogo size="sm" />
            <span className="hidden sm:inline text-xs font-medium text-black whitespace-nowrap">
              · Espace Client
            </span>
          </div>
          <div className="flex items-center gap-2">
            <MotionButton variant="secondary" size="sm" onClick={onToggleTheme}>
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
            <p className="text-xs text-black dark:text-white">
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
                  <Calendar className="w-8 h-8 mx-auto text-black mb-2" />
                  <p className="text-sm font-medium">Aucune réservation enregistrée.</p>
                </ElevatedCard>
              ) : (
                myBookings.map((b) => {
                  const est = db.establishments.find((e) => e.id === b.establishmentId);
                  return (
                    <ElevatedCard key={b.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-black dark:text-white">
                          {b.reference} · {est?.name ?? 'Salon'} · {BOOKING_STATUS_FR[b.status]}
                        </p>
                        <h3 className="mt-1 text-base font-bold">{b.serviceName}</h3>
                        <p className="mt-1 text-xs text-black dark:text-white">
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
                  <Package className="w-8 h-8 mx-auto text-black mb-2" />
                  <p className="text-sm font-medium">Aucun achat boutique pour le moment.</p>
                </ElevatedCard>
              ) : (
                myOrders.map((ord) => (
                  <ElevatedCard key={ord.id} interactive={false} className="p-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-black dark:border-white">
                      <div>
                        <p className="text-xs text-black dark:text-white">
                          {ord.reference} · {formatDateTimeFr(ord.createdAt)} ·{' '}
                          {ord.fulfillmentMode === 'pickup' ? 'Retrait en salon' : 'Livraison coordonnée'}
                        </p>
                        <h3 className="mt-1 text-lg font-bold">
                          {ord.subOrders.length} sous-commande(s) ·{' '}
                          {ord.paymentStatus === 'confirmed' ? 'Paiement encaissé' : 'Paiement à régler / vérifier'}
                        </h3>
                      </div>
                      <span className="text-lg font-mono font-bold tabular-nums">
                        {formatXof(ord.totalXof)}
                      </span>
                    </div>
                    <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                      {ord.subOrders.map((sub) => (
                        <div
                          key={sub.id}
                          className="p-4 rounded-xl bg-white dark:bg-black border border-black dark:border-white"
                        >
                          <div className="flex items-center justify-between text-xs text-black dark:text-white">
                            <span className="font-mono font-semibold">{sub.reference}</span>
                            <span className="font-semibold text-black dark:text-white">
                              {ORDER_STATUS_FR[sub.status]}
                            </span>
                          </div>
                          <p className="mt-1 text-sm font-semibold flex items-center gap-1.5">
                            <Package className="w-3.5 h-3.5" />
                            {sub.establishmentName}
                          </p>
                          <ul className="mt-2 space-y-1 text-xs text-black dark:text-white">
                            {sub.items.map((it) => (
                              <li key={it.productId} className="flex justify-between">
                                <span>
                                  {it.qty} × {it.productName}
                                </span>
                                <span className="font-mono tabular-nums">{formatXof(it.lineTotalXof)}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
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
                  <Store className="w-4 h-4 text-black" />
                  Salons favoris ({favSalons.length})
                </h2>
                {favSalons.length === 0 ? (
                  <p className="text-xs text-black">
                    Ajoutez un salon en favori depuis la page Salons pour le retrouver ici.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {favSalons.map((salon) => (
                      <ElevatedCard key={salon.id} className="p-4 flex items-center gap-4">
                        <div className="w-20 h-20 rounded-xl overflow-hidden shrink-0 bg-white dark:bg-black">
                          <SafeImage src={salon.imageUrl} alt={salon.name} className="w-full h-full" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="font-bold text-sm truncate">{salon.name}</h3>
                          <p className="text-xs text-black">{salon.commune} · {salon.phone}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateDb(toggleFavoriteSalon(db, salon.id));
                            onNotify('Retiré des favoris.', 'info');
                          }}
                          className="p-2 text-black cursor-pointer"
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
                  <Heart className="w-4 h-4 text-black" />
                  Produits favoris ({favProducts.length})
                </h2>
                {favProducts.length === 0 ? (
                  <p className="text-xs text-black">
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
                          <div className="w-20 h-20 rounded-xl overflow-hidden shrink-0 bg-white dark:bg-black">
                            <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="font-bold text-sm truncate">{prod.name}</h3>
                            <p className="font-mono font-semibold text-xs text-black">{formatXof(pub)}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateDb(toggleFavoriteProduct(db, prod.id));
                              onNotify('Retiré des favoris.', 'info');
                            }}
                            className="p-2 text-black cursor-pointer"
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
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <ElevatedCard className="p-6">
                <Award className="w-6 h-6 text-black mb-3" />
                <p className="text-xs text-black dark:text-white">Points fidélité cumulés</p>
                <p className="mt-1 text-3xl font-extrabold font-mono tabular-nums">
                  {clientProfile?.loyaltyPoints ?? 0} pts
                </p>
              </ElevatedCard>
              <ElevatedCard className="p-6">
                <p className="text-xs text-black dark:text-white">Visites enregistrées</p>
                <p className="mt-1 text-3xl font-extrabold font-mono tabular-nums">
                  {clientProfile?.totalVisits ?? 0}
                </p>
              </ElevatedCard>
              <ElevatedCard className="p-6">
                <p className="text-xs text-black dark:text-white">Dépenses cumulées</p>
                <p className="mt-1 text-3xl font-extrabold font-mono tabular-nums">
                  {formatXof(clientProfile?.totalSpentXof ?? 0)}
                </p>
              </ElevatedCard>
            </div>
          )}

          {section === 'messages' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-bold">Messagerie</h2>
                <p className="text-xs text-black dark:text-white">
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
                <User className="w-5 h-5 text-black" />
                <div>
                  <h2 className="text-lg font-bold">Informations personnelles</h2>
                  <p className="text-xs text-black dark:text-white">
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
