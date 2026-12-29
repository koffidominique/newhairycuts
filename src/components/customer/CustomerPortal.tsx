import React, { useState } from 'react';
import { ArrowLeft, Calendar, Package, Award, Sun, Moon } from 'lucide-react';
import type { AppUniverse, HairyCutDatabase } from '../../types/domain';
import { formatDateTimeFr, formatXof } from '../../utils/format';
import {
  ElevatedCard,
  MotionButton,
  PageTransition,
  SegmentedControl,
} from '../ui/MotionPrimitives';
import { updateBookingStatus } from '../../services/hairycutStore';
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
  const [section, setSection] = useState<'bookings' | 'orders' | 'loyalty'>('bookings');

  const clientProfile = db.customers.find((c) => c.id === 'cus_1');
  const myBookings = db.bookings.filter((b) => b.customerName.toLowerCase().includes('jean-marc') || b.customerId === 'cus_1');
  const myOrders = db.orders;

  function handleCancelBooking(id: string) {
    try {
      onUpdateDb(updateBookingStatus(db, id, 'cancelled', 'Jean-Marc Bamba'));
      onNotify('Réservation annulée.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    }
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
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
              Jean-Marc Bamba · +225 07 79 44 12 05
            </p>
            <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Mon historique HairyCut</h1>
          </div>
          <SegmentedControl
            layoutId="customer-tab"
            value={section}
            onChange={setSection}
            options={[
              { value: 'bookings', label: `Réservations (${myBookings.length})` },
              { value: 'orders', label: `Commandes (${myOrders.length})` },
              { value: 'loyalty', label: 'Fidélité' },
            ]}
          />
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
              {myOrders.map((ord) => (
                <ElevatedCard key={ord.id} interactive={false} className="p-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E4E4E7] dark:border-[#27272A]">
                    <div>
                      <p className="text-xs text-[#52525B] dark:text-[#A1A1AA]">
                        {ord.reference} · {formatDateTimeFr(ord.createdAt)} · {ord.fulfillmentMode === 'pickup' ? 'Retrait en salon' : 'Livraison vendeur'}
                      </p>
                      <h3 className="mt-1 text-lg font-bold">
                        {ord.subOrders.length} sous-commande(s) vendeur · {ord.paymentStatus === 'confirmed' ? 'Paiement confirmé' : 'Paiement à vérifier'}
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
              ))}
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
        </PageTransition>
      </main>
    </div>
  );
}
