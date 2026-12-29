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
import {
  computeMarketplacePrice,
  getEffectiveCustomerPreferences,
  toggleFavoriteProduct,
  toggleFavoriteSalon,
  updateBookingStatus,
  updateCustomerPreferences,
} from '../../services/hairycutStore';
import { BrandLogo } from '../shared/BrandLogo';

interface CustomerPortalProps {
  db: HairyCutDatabase;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNavigateUniverse: (universe: AppUniverse) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  darkMode: boolean;
  onToggleTheme: () => void;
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
  darkMode,
  onToggleTheme,
}: CustomerPortalProps) {
  const prefs = getEffectiveCustomerPreferences(db);
  const [section, setSection] = useState<'bookings' | 'orders' | 'favorites' | 'loyalty' | 'profile'>('bookings');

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

  function handleCancelBooking(id: string) {
    try {
      onUpdateDb(updateBookingStatus(db, id, 'cancelled', prefs.fullName));
      onNotify('Réservation annulée.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    }
  }

  function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    onUpdateDb(updateCustomerPreferences(db, { fullName, phone, email, address }));
    onNotify('Informations personnelles enregistrées.', 'success');
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-black text-[#0A0A0A] dark:text-white">
      <header className="sticky top-0 z-30 h-16 bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur border-b-[1.5px] border-[#E4E4E7] dark:border-[#27272A]">
        <div className="max-w-6xl mx-auto h-full px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <MotionButton variant="ghost" size="sm" onClick={() => onNavigateUniverse('public')}>
              <ArrowLeft className="w-4 h-4" />
              Accueil
            </MotionButton>
            <BrandLogo size="sm" />
            <span className="hidden sm:inline text-xs font-medium text-[#71717A] whitespace-nowrap">
              · Espace Client
            </span>
          </div>
          <div className="flex items-center gap-2">
            <MotionButton variant="secondary" size="sm" onClick={onToggleTheme}>
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </MotionButton>
            <MotionButton size="sm" onClick={() => onNavigateUniverse('salon')}>
              Espace Pro
            </MotionButton>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-10">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 mb-8">
          <div>
            <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
                  <Calendar className="w-8 h-8 mx-auto text-[#71717A] mb-2" />
                  <p className="text-sm font-medium">Aucune réservation enregistrée.</p>
                </ElevatedCard>
              ) : (
                myBookings.map((b) => {
                  const est = db.establishments.find((e) => e.id === b.establishmentId);
                  return (
                    <ElevatedCard key={b.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                          {b.reference} · {est?.name ?? 'Salon'} · {BOOKING_STATUS_FR[b.status]}
                        </p>
                        <h3 className="mt-1 text-base font-bold">{b.serviceName}</h3>
                        <p className="mt-1 text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
                  <Package className="w-8 h-8 mx-auto text-[#71717A] mb-2" />
                  <p className="text-sm font-medium">Aucun achat boutique pour le moment.</p>
                </ElevatedCard>
              ) : (
                myOrders.map((ord) => (
                  <ElevatedCard key={ord.id} interactive={false} className="p-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E4E4E7] dark:border-[#27272A]">
                      <div>
                        <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
                          className="p-4 rounded-xl bg-[#F4F4F5] dark:bg-[#141414] border border-[#E4E4E7] dark:border-[#27272A]"
                        >
                          <div className="flex items-center justify-between text-xs text-[#52525B] dark:text-[#A1A1AA]">
                            <span className="font-mono font-semibold">{sub.reference}</span>
                            <span className="font-semibold text-[#0070F3] dark:text-[#3291FF]">
                              {ORDER_STATUS_FR[sub.status]}
                            </span>
                          </div>
                          <p className="mt-1 text-sm font-semibold flex items-center gap-1.5">
                            <Package className="w-3.5 h-3.5" />
                            {sub.establishmentName}
                          </p>
                          <ul className="mt-2 space-y-1 text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
                  <Store className="w-4 h-4 text-[#0070F3]" />
                  Salons favoris ({favSalons.length})
                </h2>
                {favSalons.length === 0 ? (
                  <p className="text-xs text-[#71717A]">
                    Ajoutez un salon en favori depuis la page Salons pour le retrouver ici.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {favSalons.map((salon) => (
                      <ElevatedCard key={salon.id} className="p-4 flex items-center gap-4">
                        <div className="w-20 h-20 rounded-xl overflow-hidden shrink-0 bg-[#F4F4F5] dark:bg-[#141414]">
                          <SafeImage src={salon.imageUrl} alt={salon.name} className="w-full h-full" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3 className="font-bold text-sm truncate">{salon.name}</h3>
                          <p className="text-xs text-[#71717A]">{salon.commune} · {salon.phone}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateDb(toggleFavoriteSalon(db, salon.id));
                            onNotify('Retiré des favoris.', 'info');
                          }}
                          className="p-2 text-[#E11D48] cursor-pointer"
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
                  <Heart className="w-4 h-4 text-[#E11D48]" />
                  Produits favoris ({favProducts.length})
                </h2>
                {favProducts.length === 0 ? (
                  <p className="text-xs text-[#71717A]">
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
                          <div className="w-20 h-20 rounded-xl overflow-hidden shrink-0 bg-[#F4F4F5] dark:bg-[#141414]">
                            <SafeImage src={prod.imageUrl} alt={prod.name} className="w-full h-full" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <h3 className="font-bold text-sm truncate">{prod.name}</h3>
                            <p className="font-mono font-semibold text-xs text-[#0070F3]">{formatXof(pub)}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateDb(toggleFavoriteProduct(db, prod.id));
                              onNotify('Retiré des favoris.', 'info');
                            }}
                            className="p-2 text-[#E11D48] cursor-pointer"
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
                <Award className="w-6 h-6 text-[#0070F3] mb-3" />
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Points fidélité cumulés</p>
                <p className="mt-1 text-3xl font-extrabold font-mono tabular-nums">
                  {clientProfile?.loyaltyPoints ?? 0} pts
                </p>
              </ElevatedCard>
              <ElevatedCard className="p-6">
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Visites enregistrées</p>
                <p className="mt-1 text-3xl font-extrabold font-mono tabular-nums">
                  {clientProfile?.totalVisits ?? 0}
                </p>
              </ElevatedCard>
              <ElevatedCard className="p-6">
                <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">Dépenses cumulées</p>
                <p className="mt-1 text-3xl font-extrabold font-mono tabular-nums">
                  {formatXof(clientProfile?.totalSpentXof ?? 0)}
                </p>
              </ElevatedCard>
            </div>
          )}

          {section === 'profile' && (
            <ElevatedCard interactive={false} className="p-6 max-w-xl space-y-4">
              <div className="flex items-center gap-2.5">
                <User className="w-5 h-5 text-[#0070F3]" />
                <div>
                  <h2 className="text-lg font-bold">Informations personnelles</h2>
                  <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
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
