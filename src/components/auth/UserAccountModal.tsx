import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Send,
  Store,
  UserPlus,
} from 'lucide-react';
import {
  INPUT_CLASS,
  LABEL_CLASS,
  ModalDialog,
  MotionButton,
  SegmentedControl,
} from '../ui/MotionPrimitives';
import {
  describeAuthError,
  loginUserAccount,
  registerCustomerAccount,
  type AuthMembership,
  type AuthUser,
} from '../../services/userAuthClient';
import {
  fetchMySalonApplications,
  resubmitSalonApplication,
  salonApplicationStatusLabel,
  type ResubmitSalonApplicationPatch,
  type SalonApplication,
  type SalonApplicationStatus,
} from '../../services/salonApplicationsClient';
import { formatDateTimeFr } from '../../utils/format';

const STATUS_BADGE_CLASSES: Record<SalonApplicationStatus, string> = {
  DRAFT: 'bg-white text-black dark:bg-black dark:text-white',
  PENDING_REVIEW: 'bg-white text-black dark:bg-black dark:text-white',
  UNDER_REVIEW: 'bg-white text-black dark:bg-black dark:text-white',
  INFORMATION_REQUESTED: 'bg-white text-black dark:bg-black dark:text-white',
  APPROVED: 'bg-white text-black dark:bg-black dark:text-white',
  REJECTED: 'bg-white text-black dark:bg-black dark:text-white',
  SUSPENDED: 'bg-white text-black dark:text-white',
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

type AccountTab = 'login' | 'register';

interface UserAccountModalProps {
  open: boolean;
  onClose: () => void;
  token: string | null;
  user: AuthUser | null;
  memberships: AuthMembership[];
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  onAuthSuccess: (token: string, user: AuthUser, memberships: AuthMembership[]) => void | Promise<void>;
  onLogout: () => void;
  onRefreshSession: () => Promise<AuthMembership[]>;
  onEnterSalon: () => void;
  onOpenCustomerSpace: () => void;
  onOpenSignup: () => void;
}

export function UserAccountModal({
  open,
  onClose,
  token,
  user,
  memberships,
  onNotify,
  onAuthSuccess,
  onLogout,
  onRefreshSession,
  onEnterSalon,
  onOpenCustomerSpace,
  onOpenSignup,
}: UserAccountModalProps) {
  const [tab, setTab] = useState<AccountTab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('+225 07 ');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const [applications, setApplications] = useState<SalonApplication[]>([]);
  const [appsLoading, setAppsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [resubmitAppId, setResubmitAppId] = useState<string | null>(null);
  const [resubmitForm, setResubmitForm] = useState<ResubmitSalonApplicationPatch>({});
  const [resubmitting, setResubmitting] = useState(false);

  const loadApplications = useCallback(async () => {
    if (!token) return;
    setAppsLoading(true);
    try {
      const res = await fetchMySalonApplications(token);
      setApplications(res.applications ?? []);
    } catch {
      setApplications([]);
    } finally {
      setAppsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (open && user && token) {
      void loadApplications();
    }
  }, [open, user, token, loadApplications]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await loginUserAccount(email.trim(), password);
      if (!res.ok || !res.token || !res.user) {
        onNotify(describeAuthError(res.reason), 'error');
        return;
      }
      setPassword('');
      await onAuthSuccess(res.token, res.user, res.memberships ?? []);
    } catch {
      onNotify('Service de connexion indisponible. Vérifiez votre connexion puis réessayez.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRegisterCustomer(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      onNotify('Le mot de passe doit contenir au moins 8 caractères.', 'error');
      return;
    }
    if (password !== confirmPassword) {
      onNotify('Les mots de passe ne correspondent pas.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await registerCustomerAccount({
        fullName: fullName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        password,
      });
      if (!res.ok || !res.token || !res.user) {
        onNotify(describeAuthError(res.reason), 'error');
        return;
      }
      setPassword('');
      setConfirmPassword('');
      await onAuthSuccess(res.token, res.user, res.memberships ?? []);
    } catch {
      onNotify('Service d’inscription indisponible. Vérifiez votre connexion puis réessayez.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const actives = await onRefreshSession();
      await loadApplications();
      if (actives.length === 0) {
        onNotify('Statut actualisé avec le serveur.', 'info');
      }
    } catch {
      onNotify('Actualisation impossible pour le moment.', 'error');
    } finally {
      setRefreshing(false);
    }
  }

  function startResubmit(app: SalonApplication) {
    setResubmitAppId(app.id);
    setResubmitForm({
      organizationName: app.organizationName,
      salonName: app.salonName,
      ownerFullName: app.ownerFullName,
      phone: app.phone,
      commune: app.commune,
      quartier: app.quartier,
      address: app.address,
      description: app.description,
    });
  }

  async function handleResubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !resubmitAppId) return;
    const patch: ResubmitSalonApplicationPatch = {};
    (Object.entries(resubmitForm) as [keyof ResubmitSalonApplicationPatch, string | undefined][]).forEach(
      ([key, value]) => {
        if (value !== undefined && value.trim()) patch[key] = value.trim();
      }
    );
    setResubmitting(true);
    try {
      const res = await resubmitSalonApplication(token, resubmitAppId, patch);
      if (!res.ok) {
        onNotify('Resoumission refusée par le serveur.', 'error');
        return;
      }
      setResubmitAppId(null);
      onNotify('Dossier corrigé et resoumis au Webmaster.', 'success');
      await loadApplications();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Resoumission impossible.', 'error');
    } finally {
      setResubmitting(false);
    }
  }

  const activeMemberships = memberships.filter((m) => m.active);
  const resubmitTarget = applications.find((a) => a.id === resubmitAppId) ?? null;

  const field = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    props: React.InputHTMLAttributes<HTMLInputElement> = {}
  ) => (
    <div>
      <label className={LABEL_CLASS}>{label}</label>
      <input value={value} onChange={(e) => onChange(e.target.value)} className={INPUT_CLASS} {...props} />
    </div>
  );

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={user ? 'Mon compte HairyCut' : 'Connexion à HairyCut'}
      subtitle={
        user
          ? `${user.fullName} · ${user.email}`
          : 'Propriétaires de salon et clients — même compte, accès selon vos droits vérifiés côté serveur.'
      }
      maxWidth="max-w-xl"
    >
      {!user ? (
        <div className="space-y-4">
          <SegmentedControl
            options={[
              { value: 'login', label: 'Se connecter' },
              { value: 'register', label: 'Créer un compte client' },
            ]}
            value={tab}
            onChange={(value) => setTab(value)}
            layoutId="account-tab"
            className="w-full"
          />

          {tab === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              {field('Email', email, setEmail, {
                type: 'email',
                required: true,
                autoComplete: 'email',
                placeholder: 'vous@exemple.ci',
              })}
              {field('Mot de passe', password, setPassword, {
                type: 'password',
                required: true,
                autoComplete: 'current-password',
                placeholder: 'Votre mot de passe',
              })}
              <MotionButton type="submit" variant="accent" className="w-full" disabled={busy}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogIn className="w-4 h-4" />}
                {busy ? 'Connexion…' : 'Se connecter'}
              </MotionButton>
              <p className="text-[11px] leading-relaxed text-black dark:text-white">
                Vous êtes propriétaire ? Connectez-vous avec l’email et le mot de passe de votre
                demande salon : après approbation par le Webmaster, votre tableau de bord s’ouvre
                directement.
              </p>
            </form>
          ) : (
            <form onSubmit={handleRegisterCustomer} className="space-y-4">
              {field('Nom complet', fullName, setFullName, {
                required: true,
                autoComplete: 'name',
                placeholder: 'Aya Koné',
              })}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {field('Email', email, setEmail, {
                  type: 'email',
                  required: true,
                  autoComplete: 'email',
                  placeholder: 'aya@exemple.ci',
                })}
                {field('Téléphone', phone, setPhone, {
                  type: 'tel',
                  required: true,
                  autoComplete: 'tel',
                })}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {field('Mot de passe', password, setPassword, {
                  type: 'password',
                  required: true,
                  minLength: 8,
                  autoComplete: 'new-password',
                  placeholder: 'Minimum 8 caractères',
                })}
                {field('Confirmer', confirmPassword, setConfirmPassword, {
                  type: 'password',
                  required: true,
                  minLength: 8,
                  autoComplete: 'new-password',
                  placeholder: 'Répéter le mot de passe',
                })}
              </div>
              <MotionButton type="submit" variant="accent" className="w-full" disabled={busy}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
                {busy ? 'Création…' : 'Créer mon compte client'}
              </MotionButton>
            </form>
          )}

          <div className="pt-1 border-t border-black dark:border-white flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="text-xs text-black">Pas encore de salon sur HairyCut ?</p>
            <MotionButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                onClose();
                onOpenSignup();
              }}
            >
              <Store className="w-4 h-4" />
              Inscrire mon salon
            </MotionButton>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2">
            {activeMemberships.length > 0 && (
              <MotionButton variant="accent" size="sm" onClick={onEnterSalon}>
                <Building2 className="w-4 h-4" />
                Ouvrir mon espace Pro
              </MotionButton>
            )}
            {activeMemberships.length === 0 && (
              <MotionButton variant="secondary" size="sm" onClick={onOpenCustomerSpace}>
                Ouvrir mon espace client
              </MotionButton>
            )}
            <MotionButton variant="secondary" size="sm" onClick={handleRefresh} disabled={refreshing}>
              {refreshing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Actualiser le statut
            </MotionButton>
            <MotionButton variant="ghost" size="sm" onClick={onLogout}>
              <LogOut className="w-4 h-4" />
              Se déconnecter
            </MotionButton>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <h4 className="text-sm font-bold">Mes demandes salon</h4>
              {appsLoading && <Loader2 className="w-4 h-4 animate-spin text-black" />}
            </div>
            {applications.length === 0 ? (
              <p className="text-sm text-black leading-relaxed">
                Aucune demande associée à ce compte.
                {activeMemberships.length === 0
                  ? ' Si vous souhaitez ouvrir un salon, lancez une inscription ci-dessous.'
                  : ''}
              </p>
            ) : (
              <div className="space-y-3">
                {applications.map((app) => (
                  <div
                    key={app.id}
                    className="p-4 rounded-xl border border-black dark:border-white bg-white dark:bg-black space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold truncate">{app.salonName}</p>
                        <p className="text-xs text-black truncate">
                          {[app.commune, app.quartier, app.city].filter(Boolean).join(', ')} · soumise
                          le {formatDateTimeFr(app.submittedAt)}
                        </p>
                      </div>
                      <StatusBadge status={app.status} />
                    </div>
                    {app.decisionReason && app.status !== 'APPROVED' && (
                      <p className="text-xs leading-relaxed p-2.5 rounded-lg bg-white dark:bg-black/40 text-black dark:text-white">
                        <strong>Motif du Webmaster :</strong> {app.decisionReason}
                      </p>
                    )}
                    {app.status === 'APPROVED' ? (
                      <p className="text-xs leading-relaxed text-black dark:text-white">
                        Salon approuvé : connectez-vous à l’espace Pro pour terminer la
                        configuration en 3 étapes et publier votre salon.
                      </p>
                    ) : app.status === 'PENDING_REVIEW' || app.status === 'UNDER_REVIEW' ? (
                      <p className="text-xs leading-relaxed text-black">
                        Votre dossier est en cours de validation. Le tableau de bord s’ouvrira dès
                        l’approbation.
                      </p>
                    ) : null}
                    {(app.status === 'REJECTED' || app.status === 'INFORMATION_REQUESTED') && (
                      <MotionButton variant="secondary" size="sm" onClick={() => startResubmit(app)}>
                        Corriger et resoumettre
                      </MotionButton>
                    )}
                  </div>
                ))}
              </div>
            )}

            {activeMemberships.length === 0 && applications.length === 0 && (
              <MotionButton
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => {
                  onClose();
                  onOpenSignup();
                }}
              >
                <Store className="w-4 h-4" />
                Inscrire mon salon
              </MotionButton>
            )}
          </div>

          {resubmitTarget && (
            <form
              onSubmit={handleResubmit}
              className="p-4 rounded-xl border border-black/40 bg-black/5 dark:bg-black/10 space-y-3"
            >
              <h5 className="text-sm font-bold">
                Corriger — {resubmitTarget.salonName}
              </h5>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {field('Nom du salon', resubmitForm.salonName ?? '', (v) =>
                  setResubmitForm((f) => ({ ...f, salonName: v }))
                )}
                {field('Organisation', resubmitForm.organizationName ?? '', (v) =>
                  setResubmitForm((f) => ({ ...f, organizationName: v }))
                )}
                {field('Propriétaire', resubmitForm.ownerFullName ?? '', (v) =>
                  setResubmitForm((f) => ({ ...f, ownerFullName: v }))
                )}
                {field('Téléphone', resubmitForm.phone ?? '', (v) =>
                  setResubmitForm((f) => ({ ...f, phone: v }))
                )}
                {field('Commune', resubmitForm.commune ?? '', (v) =>
                  setResubmitForm((f) => ({ ...f, commune: v }))
                )}
                {field('Quartier', resubmitForm.quartier ?? '', (v) =>
                  setResubmitForm((f) => ({ ...f, quartier: v }))
                )}
              </div>
              {field('Adresse complète', resubmitForm.address ?? '', (v) =>
                setResubmitForm((f) => ({ ...f, address: v }))
              )}
              <div>
                <label className={LABEL_CLASS}>Description</label>
                <textarea
                  value={resubmitForm.description ?? ''}
                  onChange={(e) => setResubmitForm((f) => ({ ...f, description: e.target.value }))}
                  rows={3}
                  className={INPUT_CLASS}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <MotionButton type="submit" variant="accent" size="sm" disabled={resubmitting}>
                  {resubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  {resubmitting ? 'Resoumission…' : 'Resoumettre au Webmaster'}
                </MotionButton>
                <MotionButton
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={resubmitting}
                  onClick={() => setResubmitAppId(null)}
                >
                  Annuler
                </MotionButton>
              </div>
            </form>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
