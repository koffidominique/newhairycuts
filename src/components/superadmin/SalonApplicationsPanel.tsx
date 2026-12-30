import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Ban,
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  History,
  Info,
  Loader2,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  User,
  XCircle,
} from 'lucide-react';
import { formatDateTimeFr } from '../../utils/format';
import {
  ElevatedCard,
  INPUT_CLASS,
  LABEL_CLASS,
  MotionButton,
  SegmentedControl,
} from '../ui/MotionPrimitives';
import {
  approveSalonApplication,
  fetchAdminSalonApplication,
  fetchAdminSalonApplications,
  rejectSalonApplication,
  requestSalonApplicationInformation,
  salonApplicationStatusLabel,
  startSalonApplicationReview,
  suspendSalonApplication,
  type SalonApplication,
  type SalonApplicationDetailResponse,
  type SalonApplicationStatus,
} from '../../services/salonApplicationsClient';
import {
  SALON_APPLICATION_TRANSITIONS,
  canTransition,
} from '../../domain/workflows';

type StatusFilter = 'ALL' | SalonApplicationStatus;
type DecisionAction = 'start-review' | 'request-information' | 'approve' | 'reject' | 'suspend';

const STATUS_BADGE_CLASSES: Record<SalonApplicationStatus, string> = {
  DRAFT: 'bg-white text-black dark:bg-black dark:text-white',
  PENDING_REVIEW: 'bg-white text-black dark:bg-black dark:text-white',
  UNDER_REVIEW: 'bg-white text-black dark:bg-black dark:text-white',
  INFORMATION_REQUESTED: 'bg-white text-black dark:bg-black dark:text-white',
  APPROVED: 'bg-white text-black dark:bg-black dark:text-white',
  REJECTED: 'bg-white text-black dark:bg-black dark:text-white',
  SUSPENDED: 'bg-white text-black dark:bg-black dark:text-white',
};

function StatusBadge({ status }: { status: SalonApplicationStatus }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold whitespace-nowrap ${STATUS_BADGE_CLASSES[status]}`}
    >
      {salonApplicationStatusLabel(status)}
    </span>
  );
}

function DetailField({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-[11px] font-medium text-black flex items-center gap-1.5">
        {icon}
        {label}
      </p>
      <div className="mt-0.5 text-sm font-medium break-words">{children}</div>
    </div>
  );
}

export function SalonApplicationsPanel({
  authToken,
  onNotify,
  onDbRefresh,
  onPendingCountChange,
}: {
  authToken?: string | null;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  onDbRefresh?: () => void | Promise<void>;
  onPendingCountChange?: (count: number) => void;
}) {
  const [applications, setApplications] = useState<SalonApplication[]>([]);
  const [counts, setCounts] = useState<Record<SalonApplicationStatus, number> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterStatus, setFilterStatus] = useState<StatusFilter>('PENDING_REVIEW');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<SalonApplicationDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [note, setNote] = useState('');
  const [busyAction, setBusyAction] = useState<DecisionAction | null>(null);
  const [confirmAction, setConfirmAction] = useState<DecisionAction | null>(null);
  const searchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
    searchTimerRef.current = window.setTimeout(() => setSearchQuery(searchInput.trim()), 350);
    return () => {
      if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
    };
  }, [searchInput]);

  const loadDetail = useCallback(
    async (applicationId: string) => {
      if (!authToken) return;
      setDetailLoading(true);
      try {
        const res = await fetchAdminSalonApplication(authToken, applicationId);
        setDetail(res);
        setSelectedId(res.application.id);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Chargement du détail impossible.', 'error');
      } finally {
        setDetailLoading(false);
      }
    },
    [authToken, onNotify]
  );

  const loadList = useCallback(async () => {
    if (!authToken) {
      setError('Session Webmaster absente. Reconnectez-vous pour consulter les demandes.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminSalonApplications(authToken, {
        status: filterStatus === 'ALL' ? undefined : filterStatus,
        query: searchQuery || undefined,
        limit: 50,
        offset: 0,
      });
      setApplications(res.applications);
      setCounts(res.counts);
      onPendingCountChange?.(res.counts.PENDING_REVIEW ?? 0);
      if (selectedId && !res.applications.some((a) => a.id === selectedId)) {
        // Le détail sélectionné reste consultable ; seule la liste est filtrée.
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Chargement des demandes impossible.');
    } finally {
      setLoading(false);
    }
  }, [authToken, filterStatus, searchQuery, onPendingCountChange, selectedId]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const selected = detail?.application ?? applications.find((a) => a.id === selectedId) ?? null;
  const cleanNote = note.trim();
  const noteValid = cleanNote.length >= 3;

  function canGoTo(to: SalonApplicationStatus): boolean {
    if (!selected) return false;
    return canTransition(SALON_APPLICATION_TRANSITIONS, selected.status, to);
  }

  async function handleSelect(applicationId: string) {
    setSelectedId(applicationId);
    setNote('');
    setConfirmAction(null);
    await loadDetail(applicationId);
  }

  async function runAction(action: DecisionAction) {
    if (!selected || !authToken || busyAction) return;
    setBusyAction(action);
    try {
      const id = selected.id;
      const res =
        action === 'start-review'
          ? await startSalonApplicationReview(authToken, id, cleanNote)
          : action === 'request-information'
            ? await requestSalonApplicationInformation(authToken, id, cleanNote)
            : action === 'approve'
              ? await approveSalonApplication(authToken, id, cleanNote)
              : action === 'reject'
                ? await rejectSalonApplication(authToken, id, cleanNote)
                : await suspendSalonApplication(authToken, id, cleanNote);

      const messages: Record<DecisionAction, string> = {
        'start-review': 'Demande prise en examen.',
        'request-information': 'Demande d’informations envoyée au propriétaire.',
        approve: res.alreadyApproved
          ? 'Ce salon était déjà approuvé (aucun doublon créé).'
          : 'Salon approuvé ! Essai gratuit 14 jours activé, onboarding à compléter par le propriétaire.',
        reject: 'Demande refusée. Le propriétaire peut corriger puis resoumettre.',
        suspend: 'Demande suspendue.',
      };
      onNotify(messages[action], 'success');
      setNote('');
      setConfirmAction(null);
      await loadList();
      await loadDetail(id);
      if (action === 'approve' || action === 'suspend') {
        await onDbRefresh?.();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action impossible.', 'error');
      await loadList();
      if (selectedId) await loadDetail(selectedId);
    } finally {
      setBusyAction(null);
    }
  }

  const totalAll = counts
    ? Object.values(counts).reduce((sum, n) => sum + n, 0)
    : 0;

  const filterOptions: { value: StatusFilter; label: string }[] = [
    { value: 'ALL', label: `Toutes (${totalAll})` },
    { value: 'PENDING_REVIEW', label: `En attente (${counts?.PENDING_REVIEW ?? 0})` },
    { value: 'UNDER_REVIEW', label: `En examen (${counts?.UNDER_REVIEW ?? 0})` },
    { value: 'INFORMATION_REQUESTED', label: `Infos demandées (${counts?.INFORMATION_REQUESTED ?? 0})` },
    { value: 'APPROVED', label: `Approuvées (${counts?.APPROVED ?? 0})` },
    { value: 'REJECTED', label: `Refusées (${counts?.REJECTED ?? 0})` },
    { value: 'SUSPENDED', label: `Suspendues (${counts?.SUSPENDED ?? 0})` },
  ];

  return (
    <div className="space-y-5">
      <ElevatedCard interactive={false} className="p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Building2 className="w-5 h-5 text-black" />
              Demandes d’inscription salon
            </h2>
            <p className="mt-1 text-sm text-black dark:text-white leading-relaxed max-w-2xl">
              Validez uniquement l’engagement initial du salon. Après approbation, le propriétaire
              configure librement ses services, prix, équipe et horaires — sans validation au
              quotidien. Toute décision est historisée ci-dessous.
            </p>
          </div>
          <MotionButton
            variant="secondary"
            size="sm"
            onClick={() => void loadList()}
            disabled={loading}
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </MotionButton>
        </div>

        <div className="mt-5 flex flex-col xl:flex-row gap-3 xl:items-center">
          <SegmentedControl
            options={filterOptions}
            value={filterStatus}
            onChange={(value) => setFilterStatus(value)}
            layoutId="salon-applications-filter"
          />
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-black pointer-events-none" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Rechercher (salon, propriétaire, email, téléphone, commune)…"
              className={`${INPUT_CLASS} pl-9`}
              aria-label="Rechercher une demande"
            />
          </div>
        </div>
      </ElevatedCard>

      {error && (
        <div className="p-4 rounded-xl bg-white dark:bg-black border border-black dark:border-white text-sm text-black dark:text-white">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[400px_1fr] gap-5 items-start">
        <ElevatedCard interactive={false} className="overflow-hidden">
          <div className="px-4 py-3 border-b border-black dark:border-white flex items-center justify-between">
            <h3 className="text-sm font-bold">File de validation</h3>
            <span className="text-xs text-black font-mono tabular-nums">
              {loading ? '…' : `${applications.length} demande(s)`}
            </span>
          </div>
          {loading ? (
            <div className="p-8 flex flex-col items-center gap-3 text-sm text-black">
              <Loader2 className="w-6 h-6 animate-spin" />
              Chargement des demandes…
            </div>
          ) : applications.length === 0 ? (
            <div className="p-8 text-center text-sm text-black">
              Aucune demande pour ce filtre.
              <br />
              Les nouvelles inscriptions salon apparaîtront ici dès leur soumission.
            </div>
          ) : (
            <div className="divide-y divide-black dark:divide-white max-h-[720px] overflow-y-auto">
              {applications.map((app) => {
                const isSelected = selected?.id === app.id;
                return (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => void handleSelect(app.id)}
                    className={`w-full text-left px-4 py-3.5 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-black/5 dark:bg-black/10'
                        : 'hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                    aria-current={isSelected ? 'true' : undefined}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-sm leading-snug">{app.salonName}</span>
                      <StatusBadge status={app.status} />
                    </div>
                    <p className="mt-0.5 text-xs text-black dark:text-white truncate">
                      {app.organizationName}
                    </p>
                    <p className="mt-1 text-xs text-black flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{app.ownerFullName}</span>
                      <span>·</span>
                      <span>
                        {[app.commune, app.quartier, app.city].filter(Boolean).join(', ')}
                      </span>
                    </p>
                    <p className="mt-1 text-[11px] text-black flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      Soumise le {formatDateTimeFr(app.submittedAt)}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </ElevatedCard>

        <div className="space-y-5 min-w-0">
          {!selected ? (
            <ElevatedCard interactive={false} className="p-8 text-center text-sm text-black">
              Sélectionnez une demande dans la file de validation pour consulter le dossier complet,
              son historique et prendre une décision.
            </ElevatedCard>
          ) : (
            <>
              <ElevatedCard interactive={false} className="p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-lg font-bold leading-snug">{selected.salonName}</h3>
                    <p className="text-sm text-black dark:text-white">
                      {selected.organizationName}
                    </p>
                    <p className="mt-1 text-xs text-black">
                      Demande <span className="font-mono">{selected.id}</span> · soumise le{' '}
                      {formatDateTimeFr(selected.submittedAt)}
                    </p>
                  </div>
                  <StatusBadge status={selected.status} />
                </div>

                {detailLoading && (
                  <p className="text-xs text-black flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Chargement du détail…
                  </p>
                )}

                {selected.status === 'APPROVED' && (
                  <div className="p-4 rounded-xl bg-white dark:bg-black/40 border border-black dark:border-white text-sm text-black dark:text-white">
                    <strong>Salon approuvé.</strong> Organisation en essai gratuit 14 jours, salon
                    non publié tant que le propriétaire n’a pas terminé son onboarding 3 étapes.
                    {selected.establishmentId && (
                      <span className="block mt-1 text-xs font-mono break-all">
                        Établissement : {selected.establishmentId}
                      </span>
                    )}
                  </div>
                )}
                {selected.decisionReason && selected.status !== 'APPROVED' && (
                  <div className="p-4 rounded-xl bg-white dark:bg-black/40 border border-black dark:border-white text-sm text-black dark:text-white">
                    <strong>Dernière décision :</strong> {selected.decisionReason}
                    {selected.reviewedBy && (
                      <span className="block mt-0.5 text-xs">
                        par {selected.reviewedBy}
                        {selected.reviewedAt ? ` · ${formatDateTimeFr(selected.reviewedAt)}` : ''}
                      </span>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <DetailField icon={<User className="w-3.5 h-3.5" />} label="Propriétaire">
                    {selected.ownerFullName}
                  </DetailField>
                  <DetailField icon={<Building2 className="w-3.5 h-3.5" />} label="Organisation">
                    {selected.organizationName}
                  </DetailField>
                  <DetailField icon={<Mail className="w-3.5 h-3.5" />} label="Email">
                    <a className="text-black hover:underline" href={`mailto:${selected.email}`}>
                      {selected.email}
                    </a>
                  </DetailField>
                  <DetailField icon={<Phone className="w-3.5 h-3.5" />} label="Téléphone">
                    <a className="text-black hover:underline" href={`tel:${selected.phone.replace(/\s/g, '')}`}>
                      {selected.phone}
                    </a>
                  </DetailField>
                  <DetailField icon={<MapPin className="w-3.5 h-3.5" />} label="Localisation">
                    {[selected.address, selected.quartier, selected.commune, selected.city]
                      .filter(Boolean)
                      .join(', ') || '—'}
                  </DetailField>
                  <DetailField icon={<Info className="w-3.5 h-3.5" />} label="Catégorie principale">
                    {selected.mainCategory || 'Non précisée'}
                  </DetailField>
                </div>

                {selected.description && (
                  <div>
                    <p className="text-[11px] font-medium text-black">Description initiale</p>
                    <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap">
                      {selected.description}
                    </p>
                  </div>
                )}

                <p className="text-[11px] text-black font-mono">
                  CGU acceptées le {formatDateTimeFr(selected.termsAcceptedAt)} · Confidentialité
                  acceptée le {formatDateTimeFr(selected.privacyAcceptedAt)}
                </p>
              </ElevatedCard>

              <ElevatedCard interactive={false} className="p-6 space-y-4">
                <h3 className="text-sm font-bold">Décision du Webmaster</h3>
                <div>
                  <label className={LABEL_CLASS} htmlFor="salon-application-note">
                    Note ou motif
                  </label>
                  <textarea
                    id="salon-application-note"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    rows={3}
                    placeholder="Motif obligatoire pour un rejet ou une demande d’informations (min. 3 caractères). Note optionnelle pour une approbation."
                    className={INPUT_CLASS}
                  />
                </div>

                {confirmAction && (
                  <div className="p-4 rounded-xl bg-white dark:bg-black border border-black dark:border-white text-sm">
                    <p className="font-semibold text-black dark:text-white">
                      Confirmer{' '}
                      {confirmAction === 'reject' ? 'le rejet' : 'la suspension'} de{' '}
                      {selected.salonName} ?
                    </p>
                    <p className="mt-1 text-xs text-black dark:text-white">
                      Décision historisée et notifiée au propriétaire dans l’application.
                      {confirmAction === 'reject'
                        ? ' Le propriétaire pourra corriger puis resoumettre son dossier.'
                        : ''}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <MotionButton
                        variant="danger"
                        size="sm"
                        disabled={Boolean(busyAction)}
                        onClick={() => void runAction(confirmAction)}
                      >
                        {busyAction ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                        Confirmer
                      </MotionButton>
                      <MotionButton
                        variant="secondary"
                        size="sm"
                        disabled={Boolean(busyAction)}
                        onClick={() => setConfirmAction(null)}
                      >
                        Annuler
                      </MotionButton>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {canGoTo('UNDER_REVIEW') && (
                    <MotionButton
                      variant="secondary"
                      size="sm"
                      disabled={Boolean(busyAction)}
                      onClick={() => void runAction('start-review')}
                    >
                      {busyAction === 'start-review' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                      Commencer l’examen
                    </MotionButton>
                  )}
                  {canGoTo('INFORMATION_REQUESTED') && (
                    <MotionButton
                      variant="secondary"
                      size="sm"
                      disabled={Boolean(busyAction) || !noteValid}
                      onClick={() => void runAction('request-information')}
                    >
                      {busyAction === 'request-information' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Info className="w-4 h-4" />
                      )}
                      Demander des informations
                    </MotionButton>
                  )}
                  {canGoTo('APPROVED') && (
                    <MotionButton
                      variant="accent"
                      size="sm"
                      disabled={Boolean(busyAction)}
                      onClick={() => void runAction('approve')}
                    >
                      {busyAction === 'approve' ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      Approuver le salon
                    </MotionButton>
                  )}
                  {canGoTo('SUSPENDED') && confirmAction !== 'suspend' && (
                    <MotionButton
                      variant="secondary"
                      size="sm"
                      disabled={Boolean(busyAction)}
                      onClick={() => setConfirmAction('suspend')}
                    >
                      <Ban className="w-4 h-4" />
                      Suspendre
                    </MotionButton>
                  )}
                  {canGoTo('REJECTED') && confirmAction !== 'reject' && (
                    <MotionButton
                      variant="danger"
                      size="sm"
                      disabled={Boolean(busyAction) || !noteValid}
                      onClick={() => setConfirmAction('reject')}
                    >
                      <XCircle className="w-4 h-4" />
                      Rejeter…
                    </MotionButton>
                  )}
                </div>
                {((canGoTo('REJECTED') && !noteValid) ||
                  (canGoTo('INFORMATION_REQUESTED') && !noteValid)) && (
                  <p className="text-[11px] text-black">
                    Saisissez un motif d’au moins 3 caractères pour rejeter ou demander des
                    informations complémentaires.
                  </p>
                )}
              </ElevatedCard>

              <ElevatedCard interactive={false} className="p-6">
                <h3 className="text-sm font-bold flex items-center gap-2 mb-4">
                  <History className="w-4 h-4 text-black" />
                  Historique des validations
                </h3>
                {!detail || detail.events.length === 0 ? (
                  <p className="text-sm text-black">
                    {detailLoading ? 'Chargement…' : 'Aucun événement enregistré.'}
                  </p>
                ) : (
                  <div className="space-y-0">
                    {detail.events.map((evt) => (
                      <div key={evt.id} className="flex gap-3">
                        <div className="flex flex-col items-center">
                          <span className="w-2.5 h-2.5 rounded-full bg-black dark:bg-white mt-1.5 shrink-0" />
                          <span className="w-px flex-1 bg-white dark:bg-black" />
                        </div>
                        <div className="pb-5 min-w-0">
                          <p className="text-sm font-semibold">
                            {evt.fromStatus ? `${evt.fromStatus} → ` : ''}
                            {evt.toStatus}
                            <span className="ml-2 font-normal text-xs text-black">
                              {evt.actorRole} · {formatDateTimeFr(evt.createdAt)}
                            </span>
                          </p>
                          {evt.note && (
                            <p className="mt-0.5 text-sm text-black dark:text-white leading-relaxed">
                              {evt.note}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </ElevatedCard>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
