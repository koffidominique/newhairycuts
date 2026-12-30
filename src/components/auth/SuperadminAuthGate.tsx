import React, { useEffect, useState } from 'react';
import { ArrowLeft, Lock, ShieldCheck } from 'lucide-react';
import {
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
  const [email, setEmail] = useState('admin@haircuts.com');
  const [password, setPassword] = useState('');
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

    if (!status?.configured) {
      setError('Le compte Webmaster doit être initialisé par la configuration sécurisée du serveur.');
      return;
    }
    if (password.length < 8) {
      setError('Le mot de passe doit contenir au moins 8 caractères.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await loginAdminAccount(email, password);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setPassword('');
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
          className="inline-flex items-center gap-2 text-sm text-ink hover:text-ink transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          Retour au site public
        </button>

        <ElevatedCard interactive={false} className="p-7 space-y-6">
          <div className="flex justify-center">
            <BrandLogo size="lg" showText={false} />
          </div>
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-surface-2 text-ink">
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
              <p className="text-xs text-ink leading-relaxed">
                {status === null
                  ? 'Contrôle de la session serveur sur Neon PostgreSQL.'
                  : status.configured
                  ? 'Authentification requise pour accéder à la console webmaster et aux statistiques Neon.'
                  : 'L’accès est réservé au compte Webmaster provisionné sur le serveur.'}
              </p>
            </div>
          </div>

          {status !== null && !status.neonAvailable ? (
            <div className="p-3.5 rounded-xl bg-surface border border-line text-xs text-ink">
              La base de données PostgreSQL n’est pas disponible. Vérifiez la variable serveur <code>NEON_DATABASE_URL</code>.
            </div>
          ) : status !== null && !status.configured ? (
            <div className="p-3.5 rounded-xl bg-surface border border-line text-xs text-ink leading-relaxed">
              Aucun compte Webmaster n’est encore initialisé. Configurez côté hébergeur les variables secrètes <code>SUPER_ADMIN_EMAIL</code> et <code>SUPER_ADMIN_INITIAL_PASSWORD</code>, puis rechargez cette page. L’initialisation publique est désactivée.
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
              {error && (
                <p className="text-xs font-medium text-ink">{error}</p>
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
                  : 'Se connecter'}
              </MotionButton>
            </form>
          )}
        </ElevatedCard>
      </div>
    </div>
  );
}
