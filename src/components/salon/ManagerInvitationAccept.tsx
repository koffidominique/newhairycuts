/**
 * Page publique d'acceptation d'une invitation Gérant (Phase 4).
 * Accessible via `#/manager-invitation?t=<jeton>` : aperçu sans compte,
 * puis création du compte (nom + mot de passe) ou acceptation avec un
 * compte déjà connecté (l'e-mail doit correspondre à l'invitation).
 * Le jeton est à usage unique et expire après 48 h (contrôlé serveur).
 */
import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import {
  acceptManagerInvitation,
  acceptManagerInvitationAuthenticated,
  previewManagerInvitation,
  type ManagerInvitationPreviewDto,
} from '../../services/tenantApiClient';
import {
  fetchCurrentUser,
  loginUserAccount,
  describeAuthError,
  type AuthMembership,
  type AuthUser,
} from '../../services/userAuthClient';
import { ElevatedCard, INPUT_CLASS, LABEL_CLASS, MotionButton } from '../ui/MotionPrimitives';
import { BrandLogo } from '../shared/BrandLogo';
import { formatDateTimeFr } from '../../utils/format';

interface ManagerInvitationAcceptProps {
  invitationToken: string;
  currentUserToken: string | null;
  onAuthenticated: (token: string, user: AuthUser, memberships: AuthMembership[]) => void;
  onClose: () => void;
}

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; preview: ManagerInvitationPreviewDto };

export function ManagerInvitationAccept({
  invitationToken,
  currentUserToken,
  onAuthenticated,
  onClose,
}: ManagerInvitationAcceptProps) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    previewManagerInvitation(invitationToken)
      .then((res) => {
        if (!cancelled) setState({ kind: 'ready', preview: res.preview });
      })
      .catch((err) => {
        if (!cancelled) {
          setState({
            kind: 'error',
            message: err instanceof Error ? err.message : 'Invitation introuvable ou expirée.',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [invitationToken]);

  async function handleCreateAccount() {
    if (state.kind !== 'ready') return;
    setFormError(null);
    if (fullName.trim().length < 2) return setFormError('Indiquez votre nom complet.');
    if (password.length < 8) return setFormError('Mot de passe trop court (8 caractères minimum).');
    if (password !== passwordConfirm) return setFormError('Les mots de passe ne correspondent pas.');
    setBusy(true);
    try {
      await acceptManagerInvitation(invitationToken, { fullName: fullName.trim(), password });
      const login = await loginUserAccount(state.preview.email, password);
      if (!login.token || !login.user || !login.memberships) {
        throw new Error('Compte créé : connectez-vous avec votre e-mail et votre mot de passe.');
      }
      onAuthenticated(login.token, login.user, login.memberships);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Acceptation impossible. Réessayez dans un instant.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptWithCurrentAccount() {
    if (!currentUserToken || state.kind !== 'ready') return;
    setBusy(true);
    setFormError(null);
    try {
      await acceptManagerInvitationAuthenticated(currentUserToken, invitationToken);
      const me = await fetchCurrentUser(currentUserToken);
      if (!me.user || !me.memberships) {
        throw new Error('Invitation acceptée : rechargez votre espace salon.');
      }
      onAuthenticated(currentUserToken, me.user, me.memberships);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : describeAuthError('UNAUTHORIZED')
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-surface">
      <ElevatedCard interactive={false} className="max-w-md w-full p-6 space-y-4">
        <div className="flex items-center gap-3">
          <BrandLogo className="w-10 h-10" />
          <div>
            <h1 className="text-lg font-bold flex items-center gap-2">
              <KeyRound className="w-4 h-4" /> Invitation Gérant
            </h1>
            <p className="text-xs text-ink">HairyCut — accès salon par compte utilisateur</p>
          </div>
        </div>

        {state.kind === 'loading' && <p className="text-sm text-ink">Vérification de l’invitation…</p>}

        {state.kind === 'error' && (
          <div className="space-y-3">
            <p className="text-sm text-danger">{state.message}</p>
            <MotionButton variant="secondary" size="sm" onClick={onClose}>
              Fermer
            </MotionButton>
          </div>
        )}

        {state.kind === 'ready' && state.preview.status !== 'pending' && (
          <div className="space-y-3">
            <p className="text-sm text-ink">
              Cette invitation n’est plus en attente (statut : {state.preview.status}). Si nécessaire,
              demandez au propriétaire de vous en renvoyer une.
            </p>
            <MotionButton variant="secondary" size="sm" onClick={onClose}>
              Fermer
            </MotionButton>
          </div>
        )}

        {state.kind === 'ready' && state.preview.status === 'pending' && (
          <div className="space-y-4">
            <p className="text-sm">
              <strong>{state.preview.organizationName}</strong> vous invite comme <strong>Gérant</strong> du salon{' '}
              <strong>{state.preview.establishmentName}</strong> (compte {state.preview.email}). Invitation valable
              jusqu’au {formatDateTimeFr(state.preview.expiresAt)}.
            </p>

            {formError && <p className="text-sm text-danger">{formError}</p>}

            {currentUserToken ? (
              <div className="space-y-3">
                <p className="text-xs text-ink">
                  Vous êtes déjà connecté : l’invitation sera rattachée à votre compte si son e-mail correspond
                  à celui de l’invitation ({state.preview.email}).
                </p>
                <MotionButton variant="accent" disabled={busy} onClick={() => void handleAcceptWithCurrentAccount()}>
                  Accepter avec mon compte
                </MotionButton>
              </div>
            ) : (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCreateAccount();
                }}
              >
                <div>
                  <label className={LABEL_CLASS} htmlFor="inv-fullname">Nom complet</label>
                  <input
                    id="inv-fullname"
                    className={INPUT_CLASS}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    autoComplete="name"
                    required
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS} htmlFor="inv-password">Mot de passe du compte Gérant</label>
                  <input
                    id="inv-password"
                    type="password"
                    className={INPUT_CLASS}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="new-password"
                    required
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS} htmlFor="inv-password-confirm">Confirmer le mot de passe</label>
                  <input
                    id="inv-password-confirm"
                    type="password"
                    className={INPUT_CLASS}
                    value={passwordConfirm}
                    onChange={(e) => setPasswordConfirm(e.target.value)}
                    autoComplete="new-password"
                    required
                  />
                </div>
                <p className="text-[11px] text-ink">
                  Un compte existe déjà pour {state.preview.email} ? Connectez-vous dans HairyCut puis rouvrez ce lien pour l’accepter avec votre compte.
                </p>
                <div className="flex gap-2">
                  <MotionButton type="submit" variant="accent" disabled={busy}>
                    Créer mon compte Gérant
                  </MotionButton>
                  <MotionButton type="button" variant="secondary" onClick={onClose}>
                    Plus tard
                  </MotionButton>
                </div>
              </form>
            )}
          </div>
        )}
      </ElevatedCard>
    </div>
  );
}
