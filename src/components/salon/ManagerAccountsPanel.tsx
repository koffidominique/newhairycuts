/**
 * Panneau « Comptes utilisateurs — Gérants » de l'écran Équipe (Phase 4).
 *
 * Deux mondes distincts, explicitement séparés dans l'UI :
 * - les COMPTES UTILISATEURS Gérants (e-mail + mot de passe, invités par le
 *   Propriétaire, quota du plan, invitations à usage unique) — ce panneau ;
 * - les OPÉRATEURS LOCAUX à PIN (créés dans la grille Équipe ci-dessous).
 *
 * Sans jeton de session (mode démo local), aucun appel serveur n'est simulé :
 * un avis explique que les invitations requièrent un compte connecté.
 * Quand un prestataire e-mail est configuré sur le serveur, le lien part
 * directement à la personne invitée ; sinon il est affiché une seule fois
 * au Propriétaire, qui le transmet manuellement.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, KeyRound, MailPlus, Send, ShieldCheck, UserX } from 'lucide-react';
import type { Establishment, Permission } from '../../types/domain';
import type { OrganizationEntitlements } from '../../domain/entitlements';
import { isQuotaAvailable } from '../../domain/entitlements';
import { PERMISSION_CATALOG, getEffectivePermissions } from '../../config/permissions';
import {
  createManagerInvitation,
  listManagerInvitations,
  fetchOrganizationManagers,
  resendManagerInvitation,
  revokeManagerInvitation,
  revokeManagerSessions,
  setManagerCustomPermissions,
  setManagerMembershipActive,
  type ManagerInvitationDto,
  type ManagerInvitationEmailOutcome,
  type ManagerInvitationEmailStatus,
  type ManagerSummaryDto,
} from '../../services/tenantApiClient';
import { ElevatedCard, INPUT_CLASS, LABEL_CLASS, MotionButton } from '../ui/MotionPrimitives';
import { formatDateTimeFr } from '../../utils/format';

interface ManagerAccountsPanelProps {
  organizationId: string;
  establishment: Establishment;
  userToken: string | null;
  isOwner: boolean;
  entitlements: OrganizationEntitlements;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
}

const STATUS_LABELS: Record<ManagerInvitationDto['status'], string> = {
  pending: 'En attente',
  accepted: 'Acceptée',
  revoked: 'Révoquée',
  expired: 'Expirée',
};

export function ManagerAccountsPanel({
  organizationId,
  establishment,
  userToken,
  isOwner,
  entitlements,
  onNotify,
}: ManagerAccountsPanelProps) {
  const [managers, setManagers] = useState<ManagerSummaryDto[]>([]);
  const [invitations, setInvitations] = useState<ManagerInvitationDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [email, setEmail] = useState('');
  const [permSelection, setPermSelection] = useState<Permission[]>([]);
  const [busy, setBusy] = useState(false);
  const [createdLink, setCreatedLink] = useState<{
    email: string;
    link: string;
    emailStatus: ManagerInvitationEmailStatus;
    emailError: string | null;
  } | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingPerms, setEditingPerms] = useState<Permission[]>([]);

  const managerPermissions = useMemo(() => new Set(getEffectivePermissions('manager')), []);
  const catalogByGroup = useMemo(() => {
    const groups = new Map<string, { permission: Permission; label: string }[]>();
    for (const entry of PERMISSION_CATALOG) {
      if (!managerPermissions.has(entry.permission)) continue;
      const list = groups.get(entry.group) ?? [];
      list.push({ permission: entry.permission, label: entry.label });
      groups.set(entry.group, list);
    }
    return [...groups.entries()];
  }, [managerPermissions]);

  const pendingCount = invitations.filter((i) => i.status === 'pending').length;
  const quotaFull = !isQuotaAvailable(entitlements, 'maxManagerAccounts', pendingCount);

  const reload = useCallback(async () => {
    if (!userToken || !isOwner) return;
    setLoading(true);
    try {
      const [managersRes, invitationsRes] = await Promise.all([
        fetchOrganizationManagers(userToken, organizationId),
        listManagerInvitations(userToken, organizationId),
      ]);
      setManagers(managersRes.managers);
      setInvitations(invitationsRes.invitations);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Chargement des comptes Gérants impossible.', 'error');
    } finally {
      setLoading(false);
    }
  }, [userToken, isOwner, organizationId, onNotify]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const togglePerm = (list: Permission[], setList: (next: Permission[]) => void, permission: Permission) => {
    setList(list.includes(permission) ? list.filter((p) => p !== permission) : [...list, permission]);
  };

  function applyInvitationOutcome(email: string, outcome: ManagerInvitationEmailOutcome, token: string) {
    if (outcome.status === 'sent') {
      setCreatedLink(null);
      onNotify(`Invitation envoyée par e-mail à ${email}. La personne invitée définit son mot de passe via le lien reçu.`, 'success');
      return;
    }
    const link = `${window.location.origin}${window.location.pathname}#/manager-invitation?t=${token}`;
    setCreatedLink({ email, link, emailStatus: outcome.status, emailError: outcome.error });
    if (outcome.status === 'failed') {
      onNotify(`E-mail non envoyé (${outcome.error ?? 'erreur du prestataire'}) : transmettez le lien ci-dessous à ${email}.`, 'error');
    } else {
      onNotify('Invitation créée. Envoi e-mail non configuré sur le serveur : transmettez le lien ci-dessous.', 'info');
    }
  }

  async function handleInvite() {
    if (!userToken) return;
    setBusy(true);
    try {
      const res = await createManagerInvitation(userToken, organizationId, {
        establishmentId: establishment.id,
        email: email.trim(),
        // Aucune case cochée = matrice complète du rôle Gérant (restrictif uniquement).
        customPermissions: permSelection.length > 0 ? permSelection : undefined,
      });
      applyInvitationOutcome(res.invitation.email, res.email, res.token);
      setEmail('');
      setPermSelection([]);
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Création de l’invitation impossible.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(invitationId: string) {
    if (!userToken) return;
    setBusy(true);
    try {
      await revokeManagerInvitation(userToken, organizationId, invitationId);
      onNotify('Invitation révoquée.', 'success');
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Révocation impossible.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleResend(invitationId: string) {
    if (!userToken) return;
    setBusy(true);
    try {
      const res = await resendManagerInvitation(userToken, organizationId, invitationId);
      applyInvitationOutcome(res.invitation.email, res.email, res.token);
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Renvoi de l’invitation impossible.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSetActive(userId: string, active: boolean) {
    if (!userToken) return;
    setBusy(true);
    try {
      await setManagerMembershipActive(userToken, organizationId, userId, { establishmentId: null, active });
      onNotify(active ? 'Compte Gérant réactivé.' : 'Compte Gérant suspendu (sessions révoquées).', 'success');
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Mise à jour impossible.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeSessions(userId: string) {
    if (!userToken) return;
    setBusy(true);
    try {
      await revokeManagerSessions(userToken, organizationId, userId);
      onNotify('Toutes les sessions du Gérant ont été révoquées.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Révocation des sessions impossible.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePermissions(userId: string, membershipEstablishmentId: string) {
    if (!userToken) return;
    setBusy(true);
    try {
      // Sélection complète de la matrice = retour au rôle complet (aucune restriction).
      const fullSelection = editingPerms.length >= managerPermissions.size;
      await setManagerCustomPermissions(userToken, organizationId, userId, {
        establishmentId: membershipEstablishmentId,
        customPermissions: fullSelection ? [] : editingPerms,
      });
      setEditingKey(null);
      onNotify('Accès du Gérant mis à jour.', 'success');
      await reload();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Enregistrement des accès impossible.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function copyCreatedLink() {
    if (!createdLink) return;
    navigator.clipboard?.writeText(createdLink.link).then(
      () => onNotify('Lien d’invitation copié.', 'success'),
      () => onNotify('Copie impossible : sélectionnez et copiez le lien manuellement.', 'error')
    );
  }

  return (
    <ElevatedCard interactive={false} className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold flex items-center gap-2">
            <KeyRound className="w-4 h-4" /> Comptes utilisateurs — Gérants
          </h3>
          <p className="text-xs text-ink mt-1 max-w-xl">
            Un Gérant « compte utilisateur » se connecte avec son e-mail et un mot de passe (pas de PIN).
            Il est invité par le propriétaire : le lien à usage unique (48 h) lui est envoyé par e-mail
            quand le serveur est configuré, sinon le propriétaire le transmet manuellement.
          </p>
        </div>
        {entitlements.quotas && (
          <p className="text-xs font-mono tabular-nums text-ink">
            Quota : {entitlements.quotas.usedManagers} actif(s) · {pendingCount} en attente / {entitlements.quotas.maxManagerAccounts}
          </p>
        )}
      </div>

      {!userToken ? (
        <p className="text-xs text-ink rounded-lg bg-surface-2 px-3.5 py-3">
          Mode local (démo) : les invitations par e-mail nécessitent un compte connecté au serveur.
          Connectez-vous avec un compte utilisateur pour inviter un Gérant. Les opérateurs à PIN
          ci-dessous restent utilisables hors ligne.
        </p>
      ) : !isOwner ? (
        <p className="text-xs text-ink rounded-lg bg-surface-2 px-3.5 py-3">
          La gestion des comptes Gérants est réservée au propriétaire de l’organisation.
        </p>
      ) : (
        <>
          {/* Formulaire d'invitation */}
          <div className="space-y-3 rounded-xl bg-surface px-4 py-4">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end">
              <div>
                <label className={LABEL_CLASS} htmlFor="manager-invite-email">E-mail du futur Gérant ({establishment.name})</label>
                <input
                  id="manager-invite-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="gerante@salon.ci"
                  className={INPUT_CLASS}
                  disabled={busy || quotaFull}
                />
              </div>
              <MotionButton variant="accent" onClick={() => void handleInvite()} disabled={busy || quotaFull || !email.trim()}>
                <MailPlus className="w-4 h-4" /> Inviter un Gérant
              </MotionButton>
            </div>
            {quotaFull && (
              <p className="text-[11px] text-danger">
                Quota de comptes Gérants atteint pour ce plan (actifs + invitations en attente). Passez à un plan supérieur ou révoquez une invitation.
              </p>
            )}
            <details>
              <summary className="text-xs font-semibold cursor-pointer text-ink">
                Accès personnalisés (optionnel — restrictif uniquement)
              </summary>
              <p className="text-[11px] text-ink mt-1">
                Aucune case cochée = droits complets du rôle Gérant. Cochez uniquement les accès accordés
                pour restreindre ce compte.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1.5 mt-2">
                {catalogByGroup.map(([group, entries]) => (
                  <div key={group}>
                    <p className="text-[11px] font-bold uppercase tracking-wide text-muted mt-2">{group}</p>
                    {entries.map((entry) => (
                      <label key={entry.permission} className="flex items-center gap-2 text-xs py-0.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={permSelection.includes(entry.permission)}
                          onChange={() => togglePerm(permSelection, setPermSelection, entry.permission)}
                        />
                        {entry.label}
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            </details>
            {createdLink && (
              <div className="rounded-lg border border-dashed border-line px-3.5 py-3 space-y-2">
                <p className="text-xs font-semibold">
                  {createdLink.emailStatus === 'failed'
                    ? `E-mail non envoyé${createdLink.emailError ? ` (${createdLink.emailError})` : ''} — transmettez ce lien à ${createdLink.email} :`
                    : `Envoi e-mail non configuré sur le serveur — transmettez ce lien à ${createdLink.email} :`}{' '}
                  (valable 48 h, à usage unique — copiez-le maintenant, il ne sera plus réaffiché)
                </p>
                <div className="flex items-center gap-2">
                  <input readOnly value={createdLink.link} className={`${INPUT_CLASS} font-mono text-[11px]`} onFocus={(e) => e.currentTarget.select()} />
                  <MotionButton variant="secondary" size="sm" onClick={copyCreatedLink}>
                    <Copy className="w-3.5 h-3.5" /> Copier
                  </MotionButton>
                </div>
              </div>
            )}
          </div>

          {/* Invitations */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wide text-muted">Invitations</h4>
            {loading && invitations.length === 0 ? (
              <p className="text-xs text-ink">Chargement…</p>
            ) : invitations.length === 0 ? (
              <p className="text-xs text-ink">Aucune invitation pour le moment.</p>
            ) : (
              invitations.slice(0, 8).map((invitation) => (
                <div key={invitation.id} className="flex flex-wrap items-center gap-2 justify-between px-3.5 py-2.5 rounded-xl bg-surface text-sm">
                  <div>
                    <span className="font-medium">{invitation.email}</span>
                    <span className="text-xs text-ink ml-2">
                      {STATUS_LABELS[invitation.status]} · expire le {formatDateTimeFr(invitation.expiresAt)}
                      {invitation.status === 'pending' && invitation.emailStatus === 'sent' && (
                        <> · <span className="font-semibold">e-mail envoyé{invitation.emailSentAt ? ` le ${formatDateTimeFr(invitation.emailSentAt)}` : ''}</span></>
                      )}
                      {invitation.status === 'pending' && invitation.emailStatus === 'failed' && (
                        <> · <span className="text-danger font-semibold">e-mail non envoyé</span></>
                      )}
                      {invitation.status === 'pending' && (!invitation.emailStatus || invitation.emailStatus === 'not_configured') && (
                        <> · e-mail non configuré</>
                      )}
                    </span>
                  </div>
                  {invitation.status === 'pending' && (
                    <div className="flex flex-wrap gap-1.5">
                      <MotionButton variant="secondary" size="sm" disabled={busy} onClick={() => void handleResend(invitation.id)}>
                        <Send className="w-3.5 h-3.5" /> Renvoyer
                      </MotionButton>
                      <MotionButton variant="secondary" size="sm" disabled={busy} onClick={() => void handleRevoke(invitation.id)}>
                        <UserX className="w-3.5 h-3.5" /> Révoquer
                      </MotionButton>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Comptes Gérants existants */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wide text-muted">Comptes Gérants actifs</h4>
            {loading && managers.length === 0 ? (
              <p className="text-xs text-ink">Chargement…</p>
            ) : managers.length === 0 ? (
              <p className="text-xs text-ink">Aucun compte Gérant utilisateur pour le moment — les opérateurs à PIN ci-dessous sont des profils locaux distincts.</p>
            ) : (
              managers.map((manager) => (
                <div key={manager.userId} className="rounded-xl bg-surface px-4 py-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">{manager.fullName}</p>
                      <p className="text-xs text-ink">{manager.email}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <MotionButton
                        variant="secondary"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          const key = `${manager.userId}:${manager.memberships[0]?.establishmentId ?? ''}`;
                          setEditingKey(editingKey === key ? null : key);
                          const perms = manager.memberships[0]?.customPermissions ?? [];
                          setEditingPerms(perms.length > 0 ? (perms as Permission[]) : [...managerPermissions]);
                        }}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" /> Accès
                      </MotionButton>
                      <MotionButton variant="secondary" size="sm" disabled={busy} onClick={() => void handleRevokeSessions(manager.userId)}>
                        Révoquer les sessions
                      </MotionButton>
                      {manager.memberships.some((m) => m.active) ? (
                        <MotionButton variant="danger" size="sm" disabled={busy} onClick={() => void handleSetActive(manager.userId, false)}>
                          Suspendre
                        </MotionButton>
                      ) : (
                        <MotionButton variant="accent" size="sm" disabled={busy} onClick={() => void handleSetActive(manager.userId, true)}>
                          Réactiver
                        </MotionButton>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {manager.memberships.map((membership) => (
                      <span key={membership.membershipId} className="text-[11px] px-2 py-1 rounded-full bg-surface-2">
                        {membership.establishmentName || membership.establishmentId} ·{' '}
                        {membership.active ? 'actif' : 'suspendu'} ·{' '}
                        {membership.customPermissions.length > 0
                          ? `${membership.customPermissions.length} accès restreint(s)`
                          : 'rôle complet'}
                      </span>
                    ))}
                  </div>
                  {editingKey === `${manager.userId}:${manager.memberships[0]?.establishmentId ?? ''}` && manager.memberships[0] && (
                    <div className="rounded-lg border border-line px-3.5 py-3 space-y-2">
                      <p className="text-xs font-semibold">
                        Accès pour {manager.memberships[0].establishmentName || 'cet établissement'} (restrictif uniquement)
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1.5">
                        {catalogByGroup.map(([group, entries]) => (
                          <div key={group}>
                            <p className="text-[11px] font-bold uppercase tracking-wide text-muted mt-2">{group}</p>
                            {entries.map((entry) => (
                              <label key={entry.permission} className="flex items-center gap-2 text-xs py-0.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={editingPerms.includes(entry.permission)}
                                  onChange={() => togglePerm(editingPerms, setEditingPerms, entry.permission)}
                                />
                                {entry.label}
                              </label>
                            ))}
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-2 pt-1">
                        <MotionButton variant="accent" size="sm" disabled={busy} onClick={() => void handleSavePermissions(manager.userId, manager.memberships[0].establishmentId)}>
                          Enregistrer les accès
                        </MotionButton>
                        <MotionButton variant="secondary" size="sm" onClick={() => setEditingKey(null)}>
                          Annuler
                        </MotionButton>
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </ElevatedCard>
  );
}
