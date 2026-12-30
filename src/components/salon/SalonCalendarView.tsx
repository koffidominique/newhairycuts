import React, { useMemo, useState } from 'react';
import { Plus, Calendar as CalendarIcon, Clock } from 'lucide-react';
import type { BookingStatus, Establishment, HairyCutDatabase } from '../../types/domain';
import { formatXof, todayIsoDate } from '../../utils/format';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  ModalDialog,
  MotionButton,
  SegmentedControl,
} from '../ui/MotionPrimitives';
import {
  createBookingWithConflictCheck,
  updateBookingStatus,
} from '../../services/hairycutStore';
import {
  createBookingViaApi,
  updateBookingStatusViaApi,
} from '../../services/tenantApiClient';

const STATUS_LABEL: Record<BookingStatus, string> = {
  pending: 'En attente',
  confirmed: 'Confirmé',
  in_progress: 'En cours',
  completed: 'Terminé',
  cancelled: 'Annulé',
  no_show: 'Absent',
};

export function SalonCalendarView({
  db,
  establishment,
  operatorName,
  onUpdateDb,
  onNotify,
  authToken,
  onServerSynced,
}: {
  db: HairyCutDatabase;
  establishment: Establishment;
  operatorName: string;
  onUpdateDb: (next: HairyCutDatabase) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  /** Si présent, création/transitions de réservations via l'API serveur. */
  authToken?: string | null;
  onServerSynced?: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [viewMode, setViewMode] = useState<'all' | 'today'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('+225 07 ');
  const [serviceId, setServiceId] = useState(
    db.services.find((s) => s.establishmentId === establishment.id && s.active)?.id ?? ''
  );
  const [stylistId, setStylistId] = useState(
    db.staff.find((s) => s.establishmentId === establishment.id && s.active)?.id ?? ''
  );
  const [date, setDate] = useState(todayIsoDate());
  const [startTime, setStartTime] = useState('10:00');
  const [notes, setNotes] = useState('');

  const services = db.services.filter((s) => s.establishmentId === establishment.id && s.active);
  const stylists = db.staff.filter((s) => s.establishmentId === establishment.id && s.active);

  const bookings = useMemo(() => {
    const today = todayIsoDate();
    return db.bookings
      .filter((b) => b.establishmentId === establishment.id)
      .filter((b) => (viewMode === 'today' ? b.date === today : true))
      .sort((a, b) => `${a.date}${a.startTime}`.localeCompare(`${b.date}${b.startTime}`));
  }, [db.bookings, establishment.id, viewMode]);

  const todaySummary = useMemo(() => {
    const today = todayIsoDate();
    const todays = db.bookings.filter((b) => b.establishmentId === establishment.id && b.date === today);
    const activeStatuses = ['pending', 'confirmed', 'in_progress'];
    const active = todays.filter((b) => activeStatuses.includes(b.status));
    const nowTime = new Date().toTimeString().slice(0, 5);
    const next =
      active
        .filter((b) => b.startTime >= nowTime)
        .sort((a, b) => a.startTime.localeCompare(b.startTime))[0] ?? null;
    return {
      total: todays.length,
      pending: todays.filter((b) => b.status === 'pending').length,
      valueXof: active.reduce((sum, b) => sum + b.amountXof, 0),
      next,
    };
  }, [db.bookings, establishment.id]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      if (authToken) {
        const { booking } = await createBookingViaApi(
          establishment.id,
          {
            serviceId,
            staffId: stylistId || undefined,
            date,
            startTime,
            customerName,
            customerPhone,
            notes: notes || undefined,
          },
          authToken
        );
        setModalOpen(false);
        setCustomerName('');
        setNotes('');
        onNotify(`Rendez-vous ${booking.reference} planifié sans conflit (serveur).`, 'success');
        await onServerSynced?.();
        return;
      }
      const { db: nextDb, booking } = createBookingWithConflictCheck(db, {
        establishmentId: establishment.id,
        customerName,
        customerPhone,
        serviceId,
        stylistId,
        date,
        startTime,
        notes,
        actorName: operatorName,
      });
      onUpdateDb(nextDb);
      setModalOpen(false);
      setCustomerName('');
      setNotes('');
      onNotify(`Rendez-vous ${booking.reference} planifié sans conflit.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Conflit horaire détecté.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleStatus(id: string, status: BookingStatus) {
    if (busy) return;
    setBusy(true);
    try {
      if (authToken) {
        await updateBookingStatusViaApi(authToken, id, status);
        onNotify(`Statut mis à jour : ${STATUS_LABEL[status]}`, 'info');
        await onServerSynced?.();
        return;
      }
      onUpdateDb(updateBookingStatus(db, id, status, operatorName));
      onNotify(`Statut mis à jour : ${STATUS_LABEL[status]}`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <SegmentedControl
          layoutId="calendar-view-mode"
          value={viewMode}
          onChange={setViewMode}
          options={[
            { value: 'all', label: `Tous (${db.bookings.filter((b) => b.establishmentId === establishment.id).length})` },
            { value: 'today', label: "Aujourd'hui" },
          ]}
        />
        <MotionButton variant="accent" onClick={() => setModalOpen(true)}>
          <Plus className="w-4 h-4" />
          Nouveau rendez-vous
        </MotionButton>
      </div>

      {/* Préparation du jour : charge, confirmations en attente, prochain RDV */}
      <ElevatedCard interactive={false} className="p-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
        <span className="font-bold flex items-center gap-2">
          <CalendarIcon className="w-4 h-4" /> Aujourd'hui
        </span>
        <span className="text-ink">
          {todaySummary.total} RDV · {formatXof(todaySummary.valueXof)} de réservations actives
        </span>
        {todaySummary.pending > 0 && (
          <span className="text-danger font-semibold flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" /> {todaySummary.pending} à confirmer
          </span>
        )}
        <span className="text-ink">
          {todaySummary.next ? (
            <>
              Prochain : <strong>{todaySummary.next.startTime}</strong> — {todaySummary.next.customerName} (
              {todaySummary.next.serviceName})
            </>
          ) : (
            'Aucun autre RDV aujourd’hui'
          )}
        </span>
      </ElevatedCard>

      {/* Stylist Columns Overview */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {bookings.length === 0 ? (
          <ElevatedCard interactive={false} className="col-span-full p-10 text-center">
            <CalendarIcon className="w-8 h-8 mx-auto text-ink mb-2" />
            <p className="text-sm font-medium">Aucun rendez-vous sur cette vue.</p>
          </ElevatedCard>
        ) : (
          bookings.map((b) => (
            <ElevatedCard key={b.id} className="p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between text-xs text-ink">
                  <span className="font-mono font-semibold">{b.reference}</span>
                  <span className="font-semibold text-ink">
                    {STATUS_LABEL[b.status]}
                  </span>
                </div>
                <h3 className="mt-2 text-base font-bold text-ink">
                  {b.customerName}
                </h3>
                <p className="text-xs text-ink">{b.serviceName}</p>
                <div className="mt-3 flex items-center gap-2 text-xs font-mono text-ink">
                  <Clock className="w-3.5 h-3.5" />
                  <span>
                    {b.date} · {b.startTime}–{b.endTime}
                  </span>
                </div>
                <p className="mt-1 text-xs text-ink">
                  Coiffeur : {b.stylistName} · {formatXof(b.amountXof)}
                </p>
              </div>
              <div className="pt-3 border-t border-line flex flex-wrap gap-2">
                {b.status === 'pending' && (
                  <MotionButton size="sm" onClick={() => handleStatus(b.id, 'confirmed')}>
                    Confirmer
                  </MotionButton>
                )}
                {b.status === 'confirmed' && (
                  <MotionButton size="sm" variant="accent" onClick={() => handleStatus(b.id, 'in_progress')}>
                    Démarrer
                  </MotionButton>
                )}
                {b.status === 'in_progress' && (
                  <MotionButton size="sm" onClick={() => handleStatus(b.id, 'completed')}>
                    Terminer
                  </MotionButton>
                )}
                {b.status !== 'cancelled' && b.status !== 'completed' && (
                  <MotionButton size="sm" variant="secondary" onClick={() => handleStatus(b.id, 'cancelled')}>
                    Annuler
                  </MotionButton>
                )}
              </div>
            </ElevatedCard>
          ))
        )}
      </div>

      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Planifier un rendez-vous"
        subtitle={
          authToken
            ? 'Disponibilité et conflits vérifiés par le serveur.'
            : 'Le moteur anti-conflit bloque automatiquement tout chevauchement coiffeur.'
        }
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Nom du client</label>
              <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} required className={INPUT_CLASS} />
            </div>
            <div>
              <label className={LABEL_CLASS}>Téléphone</label>
              <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} required className={INPUT_CLASS} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Prestation</label>
              <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={INPUT_CLASS}>
                {services.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.durationMin} min · {formatXof(s.priceXof)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={LABEL_CLASS}>Coiffeur</label>
              <select value={stylistId} onChange={(e) => setStylistId(e.target.value)} className={INPUT_CLASS}>
                {stylists.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={LABEL_CLASS}>Date</label>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className={INPUT_CLASS} />
            </div>
            <div>
              <label className={LABEL_CLASS}>Heure de début</label>
              <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required className={INPUT_CLASS} />
            </div>
          </div>
          <div>
            <label className={LABEL_CLASS}>Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className={INPUT_CLASS} />
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <MotionButton type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Annuler
            </MotionButton>
            <MotionButton type="submit" variant="accent" disabled={busy}>
              {busy ? 'Enregistrement…' : 'Créer le rendez-vous'}
            </MotionButton>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
