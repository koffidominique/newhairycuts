import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  CalendarCheck,
  CheckCircle2,
  Clock,
  MonitorPlay,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  UserCheck,
  UserX,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  MotionButton,
} from '../ui/MotionPrimitives';
import type { Establishment, HairyCutDatabase } from '../../types/domain';
import { formatDateTimeFr, formatTimeFr } from '../../utils/format';
import {
  callNextQueueTicketViaApi,
  checkInQueueTicketViaApi,
  createQueueTicketViaApi,
  fetchQueueSettings,
  fetchQueueStats,
  fetchQueueTickets,
  transitionQueueTicketViaApi,
  updateQueueSettingsViaApi,
  type QueueSettingsDto,
  type QueueStatsDto,
  type QueueTicketDto,
} from '../../services/tenantApiClient';
import {
  getCustomerTier,
  resolveQueueCustomerTier,
  sortQueueWaiting,
  type CustomerTier,
} from '../../domain/queueInsights';

export interface SalonQueueViewProps {
  db: HairyCutDatabase;
  establishment: Establishment;
  authToken: string | null;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  onServerSynced?: () => void;
}

/** Nom d'affichage d'un ticket : les clientes de passage n'ont pas de nom enregistré. */
const ticketName = (t: { customerName?: string | null }) =>
  t.customerName?.trim() ? t.customerName : 'Client de passage';

const SOURCE_LABELS: Record<string, string> = {
  walkin: 'Sur place',
  online: 'En ligne',
  booking: 'Rendez-vous',
};

function formatWaitMinutes(minutes: number): string {
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

function liveWaitMinutes(ticket: QueueTicketDto, now: number): number {
  if (ticket.status === 'WAITING') {
    const since = ticket.checkedInAt ?? ticket.createdAt;
    if (since) return Math.max(0, Math.round((now - new Date(since).getTime()) / 60000));
  }
  return ticket.waitMinutes;
}

function minutesUntil(iso: string | null, now: number): number | null {
  if (!iso) return null;
  return Math.round((new Date(iso).getTime() - now) / 60000);
}

export function SalonQueueView({ db, establishment, authToken, onNotify, onServerSynced }: SalonQueueViewProps) {
  const establishmentCustomers = useMemo(
    () => db.customers.filter((c) => c.establishmentId === establishment.id),
    [db.customers, establishment.id]
  );

  /** Niveau de fidélité de la cliente d'un ticket (accueil VIP à la réception). */
  function tierForTicket(t: QueueTicketDto): CustomerTier | null {
    if (t.customerUserId) {
      const byId = establishmentCustomers.find((c) => c.id === t.customerUserId);
      if (byId) return getCustomerTier(byId);
    }
    return resolveQueueCustomerTier(establishmentCustomers, {
      phone: t.customerPhone,
      fullName: t.customerName,
    })?.tier ?? null;
  }
  const [tickets, setTickets] = useState<QueueTicketDto[]>([]);
  const [stats, setStats] = useState<QueueStatsDto | null>(null);
  const [settings, setSettings] = useState<QueueSettingsDto | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
  const [callBusy, setCallBusy] = useState(false);
  const [displayMode, setDisplayMode] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [showFinished, setShowFinished] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [graceInput, setGraceInput] = useState('15');
  const [earlyInput, setEarlyInput] = useState('20');
  const [settingsBusy, setSettingsBusy] = useState(false);

  const [serviceId, setServiceId] = useState('');
  const [preferredStylistId, setPreferredStylistId] = useState('');
  const [priority, setPriority] = useState(false);
  const [notes, setNotes] = useState('');
  const [createBusy, setCreateBusy] = useState(false);
  const [callStylistId, setCallStylistId] = useState('');
  const [callSeatLabel, setCallSeatLabel] = useState('');

  const services = useMemo(
    () => db.services.filter((s) => s.establishmentId === establishment.id && s.active),
    [db.services, establishment.id]
  );
  const stylists = useMemo(
    () =>
      db.staff.filter(
        (s) =>
          s.establishmentId === establishment.id &&
          s.active &&
          ['stylist', 'owner', 'manager', 'supervisor'].includes(s.role)
      ),
    [db.staff, establishment.id]
  );
  const seats = useMemo(
    () => db.seats.filter((s) => s.establishmentId === establishment.id),
    [db.seats, establishment.id]
  );

  const refresh = useCallback(async () => {
    if (!authToken) return;
    try {
      const [list, queueStats] = await Promise.all([
        fetchQueueTickets(authToken, establishment.id),
        fetchQueueStats(authToken, establishment.id),
      ]);
      setTickets(list.tickets);
      setStats(queueStats);
      setLoaded(true);
    } catch {
      setLoaded(true);
    }
  }, [authToken, establishment.id]);

  const refreshSettings = useCallback(async () => {
    if (!authToken) return;
    try {
      const current = await fetchQueueSettings(authToken, establishment.id);
      setSettings(current);
      setGraceInput(String(current.graceMinutes));
      setEarlyInput(String(current.earlyWindowMinutes));
    } catch {
      // réglages indisponibles (droits) : valeurs par défaut affichées
    }
  }, [authToken, establishment.id]);

  useEffect(() => {
    void refresh();
    void refreshSettings();
    const timer = setInterval(() => void refresh(), 8000);
    const clock = setInterval(() => setNowTick(Date.now()), 20000);
    return () => {
      clearInterval(timer);
      clearInterval(clock);
    };
  }, [refresh, refreshSettings]);

  const expected = tickets
    .filter((t) => t.status === 'EXPECTED')
    .sort((a, b) => (a.bookingStartAt ?? '').localeCompare(b.bookingStartAt ?? ''));
  const called = tickets.filter((t) => t.status === 'CALLED');
  const inService = tickets.filter((t) => t.status === 'IN_SERVICE');
  const waiting = tickets.filter((t) => t.status === 'WAITING');
  // Ordre d'appel affiché : aligné serveur (temps effectif, priorité) avec
  // la fidélité en départage — le premier est le « prochain appelé ».
  const sortedWaiting = sortQueueWaiting(waiting, tierForTicket);
  const finished = tickets.filter((t) => ['DONE', 'NO_SHOW', 'CANCELLED', 'EXPIRED'].includes(t.status));
  const occupiedSeats = new Set(
    [...called, ...inService].map((t) => t.seatLabel).filter((label) => label.length > 0)
  );
  const freeSeats = seats.filter((s) => !occupiedSeats.has(s.label));

  async function runTicketAction(ticket: QueueTicketDto, action: 'call' | 'start' | 'done' | 'noshow' | 'cancel' | 'release') {
    if (!authToken) return;
    setBusyTicketId(ticket.id);
    try {
      await transitionQueueTicketViaApi(authToken, establishment.id, ticket.id, action, {
        stylistId: callStylistId || undefined,
        seatLabel: action === 'call' ? callSeatLabel || undefined : undefined,
      });
      const labels: Record<string, string> = {
        call: `Client ${ticket.label} appelé${callSeatLabel ? ` au siège ${callSeatLabel}` : ''}.`,
        start: `${ticket.label} pris en charge.`,
        done: `${ticket.label} terminé. Merci !`,
        noshow: `${ticket.label} marqué absent.`,
        cancel: `${ticket.label} annulé.`,
        release: `Place libérée : le rendez-vous ${ticket.label} est expiré, le prochain présent passe devant.`,
      };
      onNotify(labels[action], 'success');
      await refresh();
      onServerSynced?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action impossible', 'error');
    } finally {
      setBusyTicketId(null);
    }
  }

  async function handleCheckIn(ticket: QueueTicketDto) {
    if (!authToken) return;
    setBusyTicketId(ticket.id);
    try {
      const res = await checkInQueueTicketViaApi(authToken, establishment.id, ticket.id);
      const t = res.ticket;
      onNotify(
        t.effectiveAt && t.bookingStartAt && new Date(t.effectiveAt).getTime() < new Date(t.checkedInAt ?? '').getTime()
          ? `${ticketName(t)} présent : rang effectif à son heure de RDV (${formatTimeFr(t.bookingStartAt)}).`
          : `${ticketName(t)} présent : ajouté en file à son heure d’arrivée.`,
        'success'
      );
      await refresh();
      onServerSynced?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Présentation impossible', 'error');
    } finally {
      setBusyTicketId(null);
    }
  }

  async function handleCallNext() {
    if (!authToken) return;
    setCallBusy(true);
    try {
      const res = await callNextQueueTicketViaApi(authToken, establishment.id, {
        stylistId: callStylistId || undefined,
        seatLabel: callSeatLabel || undefined,
      });
      onNotify(
        `Client ${res.ticket.label} appelé${res.ticket.seatLabel ? ` au siège ${res.ticket.seatLabel}` : ''}${res.ticket.stylistName ? ` avec ${res.ticket.stylistName}` : ''}.`,
        'success'
      );
      await refresh();
      onServerSynced?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Personne à appeler', 'error');
    } finally {
      setCallBusy(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!authToken) return;
    setCreateBusy(true);
    try {
      const chosenService = services.find((s) => s.id === serviceId);
      const res = await createQueueTicketViaApi(authToken, establishment.id, {
        source: 'walkin',
        serviceId: serviceId || undefined,
        serviceName: chosenService?.name,
        stylistId: preferredStylistId || undefined,
        priority,
        notes: notes.trim() || undefined,
      });
      onNotify(`Ticket ${res.ticket.label} créé (position ${res.ticket.position ?? '—'}).`, 'success');
      setPriority(false);
      setNotes('');
      await refresh();
      onServerSynced?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Création du ticket impossible', 'error');
    } finally {
      setCreateBusy(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!authToken) return;
    setSettingsBusy(true);
    try {
      const updated = await updateQueueSettingsViaApi(authToken, establishment.id, {
        graceMinutes: Number(graceInput),
        earlyWindowMinutes: Number(earlyInput),
      });
      setSettings(updated);
      onNotify('Réglages de la file enregistrés.', 'success');
      await refresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Enregistrement impossible', 'error');
    } finally {
      setSettingsBusy(false);
    }
  }

  if (!authToken) {
    return (
      <ElevatedCard interactive={false} className="p-8 text-center space-y-2">
        <Users className="w-8 h-8 mx-auto text-ink" />
        <p className="text-sm font-medium">File d’attente</p>
        <p className="text-xs text-ink">
          Connectez-vous avec votre compte salon pour numéroter vos clients présents, fusionner vos rendez-vous et suivre les temps d’attente en temps réel.
        </p>
      </ElevatedCard>
    );
  }

  const servingNow = [...called, ...inService];
  const graceMinutes = settings?.graceMinutes ?? 15;
  const statCards = [
    { label: 'RDV attendus', value: stats?.expected ?? expected.length },
    { label: 'Présents en attente', value: stats?.waiting ?? waiting.length },
    { label: 'Appelés', value: stats?.called ?? called.length },
    { label: 'En service', value: stats?.inService ?? inService.length },
    { label: 'Servis aujourd’hui', value: stats?.done ?? 0 },
    { label: 'Libérés (absents)', value: stats?.expired ?? 0 },
    {
      label: 'Attente moyenne',
      value: stats?.averageWaitMinutes != null ? formatWaitMinutes(stats.averageWaitMinutes) : '—',
    },
    {
      label: 'Service moyen',
      value: stats?.averageServiceMinutes != null ? formatWaitMinutes(stats.averageServiceMinutes) : '—',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Statistiques du jour */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        {statCards.map((card) => (
          <ElevatedCard key={card.label} interactive={false} className="p-3.5 text-center">
            <p className="text-lg font-extrabold tabular-nums">{card.value}</p>
            <p className="text-[11px] text-ink">{card.label}</p>
          </ElevatedCard>
        ))}
      </div>

      {/* Disponibilité instantanée des coiffeurs */}
      <ElevatedCard interactive={false} className="p-4">
        <h3 className="text-sm font-bold mb-2.5">Coiffeurs — disponibilité instantanée</h3>
        {stylists.length === 0 ? (
          <p className="text-xs text-ink">Aucun coiffeur actif dans cet établissement.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {stylists.map((stylist) => {
              const busy = inService.some((t) => t.stylistId === stylist.id);
              const calledFor = !busy && called.some((t) => t.stylistId === stylist.id);
              return (
                <span
                  key={stylist.id}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1.5 rounded-full border border-line bg-surface"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${busy ? 'bg-amber-500' : calledFor ? 'bg-sky-500' : 'bg-emerald-500'}`}
                  />
                  {stylist.fullName} · {busy ? 'En prestation' : calledFor ? 'Appelé' : 'Disponible'}
                </span>
              );
            })}
          </div>
        )}
      </ElevatedCard>

      <div className="grid grid-cols-1 xl:grid-cols-[340px_1fr] gap-4 items-start">
        {/* Colonne gauche : appel + ajout + réglages */}
        <div className="space-y-4">
          <ElevatedCard interactive={false} className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold">Appeler le prochain client présent</h3>
              <MotionButton variant="ghost" size="sm" onClick={() => setDisplayMode(true)}>
                <MonitorPlay className="w-3.5 h-3.5" />
                Écran
              </MotionButton>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className={LABEL_CLASS}>Coiffeur</label>
                <select value={callStylistId} onChange={(e) => setCallStylistId(e.target.value)} className={INPUT_CLASS}>
                  <option value="">Premier libre</option>
                  {stylists.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={LABEL_CLASS}>Siège libre</label>
                {seats.length > 0 ? (
                  <select value={callSeatLabel} onChange={(e) => setCallSeatLabel(e.target.value)} className={INPUT_CLASS}>
                    <option value="">Aucun / à définir</option>
                    {freeSeats.map((s) => (
                      <option key={s.id} value={s.label}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input value={callSeatLabel} onChange={(e) => setCallSeatLabel(e.target.value)} placeholder="Ex. Siège 2" className={INPUT_CLASS} />
                )}
              </div>
            </div>
            <MotionButton variant="accent" size="lg" className="w-full" disabled={callBusy || waiting.length === 0} onClick={() => void handleCallNext()}>
              <BellRing className="w-4 h-4" />
              {callBusy
                ? 'Appel…'
                : sortedWaiting.length > 0
                  ? `Appeler ${sortedWaiting[0].label} — ${ticketName(sortedWaiting[0])}`
                  : 'Aucun client présent en attente'}
            </MotionButton>
            <p className="text-[11px] text-ink">
              Ordre : temps effectif (heure d’arrivée ou heure de RDV honorée), puis priorité et fidélité (VIP/Fidèle), puis ancienneté. Un rendez-vous réservé n’est appelé que par son coiffeur.
            </p>
          </ElevatedCard>

          <ElevatedCard interactive={false} className="p-4">
            <h3 className="text-sm font-bold mb-3">Nouveau client sur place</h3>
            <form onSubmit={handleCreate} className="space-y-2.5">
              <p className="text-[11px] text-muted">
                Client de passage : seul le numéro de file est attribué, sans nom ni téléphone. Les clientes ayant réservé en ligne conservent leurs coordonnées.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={LABEL_CLASS}>Prestation</label>
                  <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={INPUT_CLASS}>
                    <option value="">Aucune</option>
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.durationMin} min)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Coiffeur souhaité</label>
                  <select value={preferredStylistId} onChange={(e) => setPreferredStylistId(e.target.value)} className={INPUT_CLASS}>
                    <option value="">Sans préférence</option>
                    {stylists.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input type="checkbox" checked={priority} onChange={(e) => setPriority(e.target.checked)} className="accent-black w-4 h-4" />
                Prioritaire (VIP)
              </label>
              <div>
                <label className={LABEL_CLASS}>Note (optionnel)</label>
                <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex. retard, accompagnant…" className={INPUT_CLASS} />
              </div>
              <MotionButton type="submit" variant="accent" className="w-full" disabled={createBusy}>
                <Plus className="w-4 h-4" />
                {createBusy ? 'Numérotation…' : 'Attribuer un numéro'}
              </MotionButton>
            </form>
          </ElevatedCard>

          <ElevatedCard interactive={false} className="p-4">
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="w-full flex items-center justify-between text-sm font-bold cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4" /> Réglages de la file
              </span>
              <span className="text-[11px] font-normal text-ink">grâce {graceMinutes} min</span>
            </button>
            {showSettings && (
              <form onSubmit={handleSaveSettings} className="mt-3 space-y-2.5">
                <div>
                  <label className={LABEL_CLASS}>Délai de grâce après le RDV (minutes)</label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={graceInput}
                    onChange={(e) => setGraceInput(e.target.value)}
                    className={INPUT_CLASS}
                  />
                  <p className="text-[11px] text-ink mt-1">
                    Passé ce délai sans présentation, la place réservée est libérée au profit du prochain client présent.
                  </p>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Anticipation d’accueil (minutes avant le RDV)</label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={earlyInput}
                    onChange={(e) => setEarlyInput(e.target.value)}
                    className={INPUT_CLASS}
                  />
                  <p className="text-[11px] text-ink mt-1">
                    Fenêtre pendant laquelle le client est attendu à l’accueil (affichage « attendu »).
                  </p>
                </div>
                <MotionButton type="submit" variant="accent" size="sm" className="w-full" disabled={settingsBusy}>
                  {settingsBusy ? 'Enregistrement…' : 'Enregistrer'}
                </MotionButton>
              </form>
            )}
          </ElevatedCard>
        </div>

        {/* Colonne droite */}
        <div className="space-y-4">
          {servingNow.length > 0 && (
            <div>
              <h3 className="text-sm font-bold mb-2">En cours</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {servingNow.map((t) => (
                  <ElevatedCard key={t.id} interactive={false} className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-2xl font-extrabold tabular-nums">{t.label}</p>
                        <p className="text-sm font-semibold">{ticketName(t)}</p>
                        <p className="text-[11px] text-ink">
                          {t.serviceName || 'Prestation libre'} · attente {formatWaitMinutes(t.waitMinutes)}
                          {t.stylistName ? ` · avec ${t.stylistName}` : ''}
                          {t.seatLabel ? ` · ${t.seatLabel}` : ''}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 text-[10px] font-bold px-2 py-1 rounded-full ${
                          t.status === 'CALLED'
                            ? 'bg-surface text-ink'
                            : 'bg-surface text-ink'
                        }`}
                      >
                        {t.status === 'CALLED' ? 'Appelé' : 'En service'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 mt-3">
                      {t.status === 'CALLED' && (
                        <MotionButton variant="accent" size="sm" disabled={busyTicketId === t.id} onClick={() => void runTicketAction(t, 'start')}>
                          <Play className="w-3.5 h-3.5" /> Commencer
                        </MotionButton>
                      )}
                      {t.status === 'CALLED' && (
                        <MotionButton variant="secondary" size="sm" disabled={busyTicketId === t.id} onClick={() => void runTicketAction(t, 'call')}>
                          <RotateCcw className="w-3.5 h-3.5" /> Rappeler
                        </MotionButton>
                      )}
                      {t.status === 'IN_SERVICE' && (
                        <MotionButton variant="accent" size="sm" disabled={busyTicketId === t.id} onClick={() => void runTicketAction(t, 'done')}>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Terminer
                        </MotionButton>
                      )}
                      {t.status === 'CALLED' && (
                        <MotionButton variant="ghost" size="sm" disabled={busyTicketId === t.id} onClick={() => void runTicketAction(t, 'noshow')}>
                          <UserX className="w-3.5 h-3.5" /> Absent
                        </MotionButton>
                      )}
                    </div>
                  </ElevatedCard>
                ))}
              </div>
            </div>
          )}

          <ElevatedCard interactive={false} className="p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold">Clients présents en attente ({waiting.length})</h3>
              <span className="text-[11px] text-ink flex items-center gap-1">
                <Clock className="w-3 h-3" /> actualisation automatique
              </span>
            </div>
            {loaded && waiting.length === 0 && servingNow.length === 0 && expected.length === 0 && (
              <p className="text-xs text-ink py-6 text-center">
                Aucun client en attente. Numérotez un client arrivé ou marquez un rendez-vous comme présent ci-dessous.
              </p>
            )}
            <div className="space-y-2">
              {sortedWaiting.map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center gap-3 p-3 rounded-xl bg-surface"
                >
                  <div className="text-center w-16 shrink-0">
                    <p className="text-xl font-extrabold tabular-nums leading-none">{t.label}</p>
                    <p className="text-[10px] text-ink mt-1">
                      {t.position ? `#${t.position}` : ''} · {SOURCE_LABELS[t.source] ?? t.source}
                    </p>
                  </div>
                  <div className="flex-1 min-w-[170px]">
                    <p className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                      {ticketName(t)}
                      {sortedWaiting[0]?.id === t.id && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-surface-2 text-ink">
                          Prochain appelé
                        </span>
                      )}
                      {t.priority && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-primary text-on-primary">
                          VIP
                        </span>
                      )}
                      {(() => {
                        const tier = tierForTicket(t);
                        return tier === 'VIP' || tier === 'Fidèle' ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-surface-2 text-ink">
                            {tier === 'VIP' ? 'Cliente VIP' : 'Fidèle'}
                          </span>
                        ) : null;
                      })()}
                      {t.kind === 'booking' && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-surface text-ink">
                          RDV {t.bookingStartAt ? formatTimeFr(t.bookingStartAt) : ''}
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-ink">
                      {t.serviceName || 'Prestation libre'}
                      {t.kind === 'booking' && t.reservedStylistId
                        ? ` · réservé pour ${t.stylistName || 'son coiffeur'}`
                        : t.stylistName
                          ? ` · souhaite ${t.stylistName}`
                          : ''}
                      {t.customerPhone ? ` · ${t.customerPhone}` : ''}
                      {t.checkedInAt ? ` · présent ${formatTimeFr(t.checkedInAt)}` : t.createdAt ? ` · arrivé ${formatTimeFr(t.createdAt)}` : ''}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-bold tabular-nums flex items-center gap-1 justify-end">
                      <Clock className="w-3 h-3" />
                      {formatWaitMinutes(liveWaitMinutes(t, nowTick))}
                    </p>
                    <p className="text-[10px] text-ink">
                      {t.estimatedWaitMinutes != null ? `≈ ${formatWaitMinutes(t.estimatedWaitMinutes)} avant appel` : ''}
                    </p>
                  </div>
                  <div className="flex gap-1.5 shrink-0">
                    <MotionButton variant="accent" size="sm" disabled={busyTicketId === t.id} onClick={() => void runTicketAction(t, 'call')}>
                      <BellRing className="w-3.5 h-3.5" /> Appeler
                    </MotionButton>
                    <MotionButton variant="ghost" size="sm" disabled={busyTicketId === t.id} onClick={() => void runTicketAction(t, 'noshow')} title="Marquer absent">
                      <UserX className="w-3.5 h-3.5" />
                    </MotionButton>
                    <MotionButton variant="ghost" size="sm" disabled={busyTicketId === t.id} onClick={() => void runTicketAction(t, 'cancel')} title="Annuler le ticket">
                      <XCircle className="w-3.5 h-3.5" />
                    </MotionButton>
                  </div>
                </div>
              ))}
            </div>

            {finished.length > 0 && (
              <div className="mt-4 pt-3 border-t border-line">
                <button
                  type="button"
                  onClick={() => setShowFinished((v) => !v)}
                  className="text-xs font-semibold text-ink cursor-pointer"
                >
                  {showFinished ? 'Masquer' : 'Afficher'} les tickets terminés aujourd’hui ({finished.length})
                </button>
                {showFinished && (
                  <div className="mt-2 space-y-1">
                    {finished.map((t) => (
                      <p key={t.id} className="text-[11px] text-ink flex justify-between gap-2">
                        <span>
                          <strong className="text-ink">{t.label}</strong> · {ticketName(t)} · {t.serviceName || '—'}
                        </span>
                        <span>
                          {t.status === 'DONE'
                            ? `Servi · attente ${formatWaitMinutes(t.waitMinutes)}`
                            : t.status === 'NO_SHOW'
                              ? 'Absent'
                              : t.status === 'EXPIRED'
                                ? 'Libéré — RDV absent'
                                : 'Annulé'}
                        </span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </ElevatedCard>

          {/* Rendez-vous du jour non encore présentés */}
          <ElevatedCard interactive={false} className="p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <CalendarCheck className="w-4 h-4" /> Rendez-vous du jour en attente d’arrivée ({expected.length})
              </h3>
              <span className="text-[11px] text-ink">grâce : {graceMinutes} min</span>
            </div>
            {expected.length === 0 ? (
              <p className="text-xs text-ink py-4 text-center">
                Aucun rendez-vous confirmé en attente d’arrivée aujourd’hui.
              </p>
            ) : (
              <div className="space-y-2">
                {expected.map((t) => {
                  const delta = minutesUntil(t.bookingStartAt, nowTick);
                  const overdue = delta !== null && delta < 0;
                  const dueSoon = delta !== null && delta >= 0 && delta <= (settings?.earlyWindowMinutes ?? 20);
                  return (
                    <div
                      key={t.id}
                      className={`flex flex-wrap items-center gap-3 p-3 rounded-xl border ${
                        overdue
                          ? 'border-line bg-surface'
                          : dueSoon
                            ? 'border-line bg-surface'
                            : 'border-transparent bg-surface'
                      }`}
                    >
                      <div className="text-center w-20 shrink-0">
                        <p className="text-lg font-extrabold tabular-nums leading-none">
                          {t.bookingStartAt ? formatTimeFr(t.bookingStartAt) : t.label}
                        </p>
                        <p className="text-[10px] text-ink mt-1">
                          {t.label}
                          {delta !== null
                            ? overdue
                              ? ` · retard ${formatWaitMinutes(-delta)}`
                              : ` · ${delta === 0 ? 'maintenant' : `dans ${formatWaitMinutes(delta)}`}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex-1 min-w-[170px]">
                        <p className="text-sm font-semibold">{ticketName(t)}</p>
                        <p className="text-[11px] text-ink">
                          {t.serviceName || 'Prestation libre'}
                          {t.stylistName ? ` · avec ${t.stylistName} (réservé)` : ''}
                          {t.customerPhone ? ` · ${t.customerPhone}` : ''}
                          {overdue ? ' · place libérable après le délai de grâce' : ''}
                        </p>
                      </div>
                      <div className="flex gap-1.5 shrink-0">
                        <MotionButton variant="accent" size="sm" disabled={busyTicketId === t.id} onClick={() => void handleCheckIn(t)}>
                          <UserCheck className="w-3.5 h-3.5" /> Présent — mettre en file
                        </MotionButton>
                        <MotionButton variant="ghost" size="sm" disabled={busyTicketId === t.id} onClick={() => void runTicketAction(t, 'release')} title="Libérer la place (client absent)">
                          <UserX className="w-3.5 h-3.5" /> Libérer
                        </MotionButton>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="text-[11px] text-ink mt-3">
              À l’heure réservée (+ grâce), un rendez-vous non présenté est libéré automatiquement : le prochain client présent prend la place. S’il se présente ensuite, il rejoint la file à son heure d’arrivée.
            </p>
          </ElevatedCard>
        </div>
      </div>

      {/* Mode écran d'affichage (TV d'accueil) */}
      {displayMode && (
        <div className="fixed inset-0 z-50 bg-night text-on-primary overflow-y-auto">
          <div className="max-w-6xl mx-auto px-6 py-8 min-h-full flex flex-col">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm uppercase tracking-widest text-on-primary/60">{establishment.name} · File d’attente</p>
                <h2 className="text-3xl font-extrabold mt-1">Clients appelés</h2>
              </div>
              <MotionButton variant="ghost" size="sm" onClick={() => setDisplayMode(false)} className="text-on-primary hover:text-on-primary hover:bg-on-primary/10">
                <X className="w-4 h-4" /> Fermer
              </MotionButton>
            </div>

            {servingNow.length === 0 ? (
              <p className="flex-1 flex items-center justify-center text-2xl text-on-primary/70 py-24">
                Aucun appel en cours — présentez-vous à l’accueil pour un numéro.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 mt-10">
                {servingNow.map((t) => (
                  <div key={t.id} className="rounded-3xl bg-surface text-ink p-6 text-center shadow-2xl">
                    <p className="text-6xl font-black tabular-nums tracking-tight">{t.label}</p>
                    <p className="mt-2 text-sm font-semibold text-ink">
                      {t.status === 'CALLED' ? 'Merci de vous présenter au siège indiqué' : 'Prise en charge en cours'}
                    </p>
                    <p className="text-xs text-ink mt-1">
                      {[t.seatLabel ? `Siège ${t.seatLabel}` : '', t.stylistName ? `avec ${t.stylistName}` : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-auto pt-10 flex flex-wrap gap-6 text-on-primary/70 text-sm">
              <span>
                Clients présents en attente : <strong className="text-on-primary text-lg">{waiting.length}</strong>
              </span>
              <span>
                Attente moyenne :{' '}
                <strong className="text-on-primary text-lg">
                  {stats?.averageWaitMinutes != null ? formatWaitMinutes(stats.averageWaitMinutes) : '—'}
                </strong>
              </span>
              <span>
                Prochain RDV :{' '}
                <strong className="text-on-primary text-lg">
                  {expected[0]?.bookingStartAt ? formatDateTimeFr(expected[0].bookingStartAt) : '—'}
                </strong>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
