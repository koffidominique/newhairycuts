import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, Clock, Ticket, Users } from 'lucide-react';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  MotionButton,
} from '../ui/MotionPrimitives';
import {
  cancelPublicQueueTicketViaApi,
  createPublicQueueTicketViaApi,
  fetchPublicQueueBoard,
  fetchPublicQueueTicket,
  type PublicQueueBoardDto,
  type PublicQueueTicketDto,
} from '../../services/tenantApiClient';

export interface QueueWidgetProps {
  establishmentId: string;
  establishmentName: string;
  services: { id: string; name: string; durationMin: number }[];
  stylists?: { id: string; name: string }[];
  /** Token optionnel : relie le ticket au compte connecté. */
  userToken?: string | null;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
}

interface StoredTicket {
  ticketId: string;
  phone: string;
}

function storageKey(establishmentId: string): string {
  return `hc_queue_ticket_${establishmentId}`;
}

function readStored(establishmentId: string): StoredTicket | null {
  try {
    const raw = localStorage.getItem(storageKey(establishmentId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredTicket;
    return parsed.ticketId ? parsed : null;
  } catch {
    return null;
  }
}

function formatMinutes(minutes: number): string {
  if (minutes < 1) return 'quelques instants';
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

const TERMINAL: Record<string, { title: string; detail: string }> = {
  DONE: { title: 'Prestation terminée', detail: 'Merci de votre visite ! Au plaisir de vous revoir.' },
  NO_SHOW: { title: 'Ticket expiré', detail: 'Vous ne vous êtes pas présenté à votre appel. Prenez un nouveau numéro si besoin.' },
  CANCELLED: { title: 'Ticket annulé', detail: 'Ce ticket a été annulé. Prenez un nouveau numéro quand vous serez sur place.' },
};

export function QueueWidget({
  establishmentId,
  establishmentName,
  services,
  stylists = [],
  userToken,
  onNotify,
}: QueueWidgetProps) {
  const [board, setBoard] = useState<PublicQueueBoardDto | null>(null);
  const [myTicket, setMyTicket] = useState<PublicQueueTicketDto | null>(null);
  const [stored, setStored] = useState<StoredTicket | null>(() => readStored(establishmentId));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [stylistId, setStylistId] = useState('');
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const cancelledRef = useRef(false);

  const refreshBoard = useCallback(async () => {
    try {
      setBoard(await fetchPublicQueueBoard(establishmentId));
    } catch {
      // Salon encore en mode local démo : le widget reste discret.
    }
  }, [establishmentId]);

  const refreshTicket = useCallback(
    async (ticketId: string) => {
      try {
        const fresh = await fetchPublicQueueTicket(ticketId);
        setMyTicket(fresh);
      } catch {
        // ticket inconnu côté serveur : on oublie le stockage local
        try {
          localStorage.removeItem(storageKey(establishmentId));
        } catch {
          // stockage indisponible
        }
        setStored(null);
        setMyTicket(null);
      }
    },
    [establishmentId]
  );

  useEffect(() => {
    cancelledRef.current = false;
    void refreshBoard();
    if (stored) void refreshTicket(stored.ticketId);
    const timer = setInterval(() => {
      if (cancelledRef.current) return;
      void refreshBoard();
      setStored((current) => {
        if (current) void refreshTicket(current.ticketId);
        return current;
      });
    }, 10000);
    return () => {
      cancelledRef.current = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [establishmentId]);

  async function handleTakeTicket(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2 || phone.trim().length < 6) {
      onNotify('Nom (min. 2 caractères) et téléphone (min. 6) requis.', 'error');
      return;
    }
    setCreating(true);
    try {
      const chosen = services.find((s) => s.id === serviceId);
      const chosenStylist = stylists.find((s) => s.id === stylistId);
      const res = await createPublicQueueTicketViaApi(
        establishmentId,
        {
          customerName: name.trim(),
          customerPhone: phone.trim(),
          serviceId: serviceId || undefined,
          serviceName: chosen?.name,
          stylistId: stylistId || undefined,
          stylistName: chosenStylist?.name,
        },
        userToken
      );
      const nextStored: StoredTicket = { ticketId: res.ticket.id, phone: phone.trim() };
      try {
        localStorage.setItem(storageKey(establishmentId), JSON.stringify(nextStored));
      } catch {
        // stockage indisponible : le suivi reste en mémoire
      }
      setStored(nextStored);
      setMyTicket({
        id: res.ticket.id,
        label: res.ticket.label,
        status: res.ticket.status,
        position: res.ticket.position,
        estimatedWaitMinutes: res.ticket.estimatedWaitMinutes,
        waitingAhead: Math.max(0, (res.ticket.position ?? 1) - 1),
      });
      onNotify(`Votre numéro : ${res.ticket.label}. Gardez cette page ouverte pour suivre votre rang.`, 'success');
      void refreshBoard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Prise de numéro impossible', 'error');
    } finally {
      setCreating(false);
    }
  }

  async function handleCancelMine() {
    if (!stored || !myTicket) return;
    setCancelling(true);
    try {
      await cancelPublicQueueTicketViaApi(stored.ticketId, stored.phone);
      onNotify('Ticket annulé.', 'success');
      setMyTicket(null);
      try {
        localStorage.removeItem(storageKey(establishmentId));
      } catch {
        // stockage indisponible
      }
      setStored(null);
      void refreshBoard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Annulation impossible', 'error');
    } finally {
      setCancelling(false);
    }
  }

  const terminalInfo = myTicket ? TERMINAL[myTicket.status] : undefined;

  return (
    <div className="mt-10">
      <h2 className="text-xl font-bold text-black dark:text-white mb-5 flex items-center gap-2">
        <Users className="w-5 h-5" />
        File d’attente en direct — {establishmentName}
      </h2>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* Tableau public : numéros appelés (aucune donnée personnelle) */}
        <ElevatedCard interactive={false} className="p-5">
          <p className="text-xs font-bold uppercase tracking-wide text-black flex items-center gap-1.5">
            <BellRing className="w-3.5 h-3.5" /> Numéros appelés maintenant
          </p>
          {board && board.nowServing.length > 0 ? (
            <div className="flex flex-wrap gap-2 mt-3">
              {board.nowServing.map((n) => (
                <span
                  key={n.label}
                  className="inline-flex flex-col items-center px-4 py-2 rounded-2xl bg-black text-white dark:bg-white dark:text-black"
                >
                  <span className="text-xl font-extrabold tabular-nums leading-none">{n.label}</span>
                  {(n.seatLabel || n.stylistName) && (
                    <span className="text-[10px] opacity-70 mt-0.5">
                      {[n.seatLabel ? `Siège ${n.seatLabel}` : '', n.stylistName].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-sm text-black mt-3">Aucun appel en cours pour le moment.</p>
          )}
          <div className="mt-4 pt-3 border-t border-black dark:border-white flex flex-wrap gap-x-6 gap-y-1 text-xs text-black dark:text-white">
            <span className="flex items-center gap-1">
              <Users className="w-3.5 h-3.5" /> {board?.waitingCount ?? '—'} en attente
            </span>
            <span className="flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" /> Nouveau ticket : ≈{' '}
              {board ? formatMinutes(board.estimatedWaitMinutes) : '—'}
            </span>
            {board?.averageWaitMinutes != null && (
              <span>Attente moyenne observée : {formatMinutes(board.averageWaitMinutes)}</span>
            )}
          </div>
        </ElevatedCard>

        {/* Mon ticket / prise de numéro */}
        {myTicket && stored ? (
          <ElevatedCard interactive={false} className="p-5 text-center">
            <p className="text-xs font-bold uppercase tracking-wide text-black">Votre numéro</p>
            <p className="text-5xl font-black tabular-nums mt-2">{myTicket.label}</p>
            {terminalInfo ? (
              <>
                <p className="mt-3 text-sm font-bold">{terminalInfo.title}</p>
                <p className="text-xs text-black mt-1">{terminalInfo.detail}</p>
                <MotionButton
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  onClick={() => {
                    try {
                      localStorage.removeItem(storageKey(establishmentId));
                    } catch {
                      // stockage indisponible
                    }
                    setStored(null);
                    setMyTicket(null);
                  }}
                >
                  Prendre un nouveau numéro
                </MotionButton>
              </>
            ) : myTicket.status === 'CALLED' ? (
              <>
                <p className="mt-3 text-sm font-bold text-black">C’est à vous !</p>
                <p className="text-xs text-black mt-1">Présentez-vous à l’accueil, votre numéro est appelé.</p>
              </>
            ) : myTicket.status === 'IN_SERVICE' ? (
              <>
                <p className="mt-3 text-sm font-bold">Vous êtes pris en charge</p>
                <p className="text-xs text-black mt-1">Bonne séance chez {establishmentName}.</p>
              </>
            ) : (
              <>
                <p className="mt-3 text-sm font-semibold">
                  Rang n°{myTicket.position ?? '—'}
                  {myTicket.waitingAhead > 0
                    ? ` · ${myTicket.waitingAhead} client${myTicket.waitingAhead > 1 ? 's' : ''} devant vous`
                    : ' · vous êtes le prochain'}
                </p>
                {myTicket.estimatedWaitMinutes != null && (
                  <p className="text-xs text-black mt-1">
                    Attente estimée : ≈ {formatMinutes(myTicket.estimatedWaitMinutes)}
                  </p>
                )}
                <p className="text-[11px] text-black mt-2">
                  Gardez cette page ouverte : votre rang se met à jour tout seul.
                </p>
                <MotionButton
                  variant="ghost"
                  size="sm"
                  className="mt-3"
                  disabled={cancelling}
                  onClick={() => void handleCancelMine()}
                >
                  Annuler mon ticket
                </MotionButton>
              </>
            )}
          </ElevatedCard>
        ) : (
          <ElevatedCard interactive={false} className="p-5">
            <p className="text-sm font-bold flex items-center gap-2">
              <Ticket className="w-4 h-4" /> Prendre un numéro en ligne
            </p>
            <p className="text-xs text-black mt-1">
              Réservez votre place dans la file avant d’arriver au salon : votre numéro (préfixe B) vous attend, et vous suivez votre rang ici même.
            </p>
            <form onSubmit={handleTakeTicket} className="mt-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className={LABEL_CLASS}>Votre nom *</label>
                  <input value={name} onChange={(e) => setName(e.target.value)} required placeholder="Ex. Aya Koné" className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Téléphone *</label>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="+225…" className={INPUT_CLASS} />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className={LABEL_CLASS}>Prestation</label>
                  <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={INPUT_CLASS}>
                    <option value="">Sans préférence</option>
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.durationMin} min)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Coiffeur souhaité</label>
                  <select value={stylistId} onChange={(e) => setStylistId(e.target.value)} className={INPUT_CLASS}>
                    <option value="">Sans préférence</option>
                    {stylists.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <MotionButton type="submit" variant="accent" className="w-full" disabled={creating}>
                <Ticket className="w-4 h-4" />
                {creating ? 'Attribution…' : 'Recevoir mon numéro'}
              </MotionButton>
            </form>
          </ElevatedCard>
        )}
      </div>
    </div>
  );
}
