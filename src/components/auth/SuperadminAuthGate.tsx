import React, { useEffect, useState } from 'react';
import { ArrowLeft, Lock, ShieldCheck } from 'lucide-react';
import {
  claimAdminAccount,
  fetchAdminAuthStatus,
  loginAdminAccount,
  type AdminAuthStatus,
} from '../../services/authClient';
import { ElevatedCard, INPUT_CLASS, LABEL_CLASS, MotionButton } from '../ui/MotionPrimitives';
import { BrandLogo } from '../shared/BrandLogo';

interface SuperadminAuthGateProps {
  token: string | null;
  onAuthenticated: (token: string, email: string) => void;
  onBack: () => void;
}

export function SuperadminAuthGate({
  token,
  onAuthenticated,
  onBack,
}: SuperadminAuthGateProps) {
  const [status, setStatus] = useState<AdminAuthStatus | null>(null);
  const [email, setEmail] = useState('admin@hairycut.ci');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchAdminAuthStatus(token).then((s) => {
      if (!active) return;
      setStatus(s);
      if (s.authenticated && token && s.email) {
        onAuthenticated(token, s.email);
      }
    });
    return () => {
      active = false;
    };
  }, [token, onAuthenticated]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!status?.configured && password !== confirmPassword) {
      setError('Les mots de passe ne correspondent pas.');
      return;
    }
    if (password.length < 8) {
      setError('Le mot de passe doit contenir au moins 8 caractères.');
      return;
    }

    setSubmitting(true);
    try {
      const result = status?.configured
        ? await loginAdminAccount(email, password)
        : await claimAdminAccount(email, password);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPassword('');
      setConfirmPassword('');
      onAuthenticated(result.token, result.email);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen hc-grid-bg flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-md space-y-5">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0A0A0A] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Retour au site public
        </button>

        <ElevatedCard interactive={false} className="p-7 space-y-6">
          <div className="flex justify-center">
            <BrandLogo size="lg" showText={false} />
          </div>
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-[#0070F3]/10 text-[#0070F3]">
              {status?.configured ? <Lock className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
            </div>
            <div className="space-y-1">
              <h1 className="text-xl font-bold tracking-tight">
                {status === null
                  ? 'Vérification sécurisée...'
                  : status.configured
                  ? 'Connexion Superadmin'
                  : 'Initialiser l’accès Superadmin'}
              </h1>
              <p className="text-xs text-[#71717A] leading-relaxed">
                {status === null
                  ? 'Contrôle de la session serveur sur Neon PostgreSQL.'
                  : status.configured
                  ? 'Authentification requise pour accéder à la console webmaster et aux statistiques Neon.'
                  : 'Première exécution : définissez l’email et le mot de passe administrateur (chiffrés côté serveur). Cet accès sera ensuite verrouillé.'}
              </p>
            </div>
          </div>

          {status !== null && !status.neonAvailable && !status.configured ? (
            <div className="p-3.5 rounded-xl bg-[#FEF2F2] dark:bg-[#2A1010] border border-[#FECACA] dark:border-[#7F1D1D] text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
              La base Neon PostgreSQL n’est pas disponible actuellement. Vérifiez le secret <code>NEON_DATABASE_URL</code> avant d’initialiser le compte Superadmin.
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className={LABEL_CLASS}>Email administrateur</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={INPUT_CLASS}
                  autoComplete="username"
                />
              </div>
              <div>
                <label className={LABEL_CLASS}>Mot de passe</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 caractères"
                  className={INPUT_CLASS}
                  autoComplete={status?.configured ? 'current-password' : 'new-password'}
                />
              </div>
              {status !== null && !status.configured && (
                <div>
                  <label className={LABEL_CLASS}>Confirmer le mot de passe</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ressaisir le mot de passe"
                    className={INPUT_CLASS}
                    autoComplete="new-password"
                  />
                </div>
              )}

              {error && (
                <p className="text-xs font-medium text-[#DC2626] dark:text-[#F87171]">{error}</p>
              )}

              <MotionButton
                type="submit"
                variant="accent"
                disabled={submitting || status === null}
                className="w-full"
              >
                {submitting
                  ? 'Validation...'
                  : status?.configured
                  ? 'Se connecter'
                  : 'Créer et verrouiller l’accès'}
              </MotionButton>
            </form>
          )}
        </ElevatedCard>
      </div>
    </div>
  );
}
