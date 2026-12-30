import React, { useState } from 'react';
import { Store, CheckCircle2 } from 'lucide-react';
import {
  INPUT_CLASS,
  LABEL_CLASS,
  ModalDialog,
  MotionButton,
} from '../ui/MotionPrimitives';
import { describeAuthError, registerSalonOwnerApplication } from '../../services/userAuthClient';

interface SalonSignupModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
  /** Appele apres envoi reussi avec le jeton de session du compte cree (suivi de demande). */
  onSubmitted?: (token: string | null) => void;
}

export function SalonSignupModal({
  open,
  onClose,
  onNotify,
  onSubmitted,
}: SalonSignupModalProps) {
  const [orgName, setOrgName] = useState('');
  const [salonName, setSalonName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [phone, setPhone] = useState('+225 07 ');
  const [commune, setCommune] = useState('Cocody');
  const [address, setAddress] = useState('');
  const [seatCount, setSeatCount] = useState(4);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!accepted) {
      onNotify('Veuillez accepter les conditions d’utilisation.', 'error');
      return;
    }
    if (password.length < 8) {
      onNotify('Le mot de passe du compte doit contenir au moins 8 caractères.', 'error');
      return;
    }
    if (password !== confirmPassword) {
      onNotify('Les mots de passe ne correspondent pas.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const res = await registerSalonOwnerApplication({
        organizationName: orgName,
        salonName,
        ownerFullName: ownerName,
        email: ownerEmail,
        phone,
        commune,
        address,
        password,
      });
      if (!res.ok) {
        onNotify(describeAuthError(res.reason), 'error');
        return;
      }
      setOrgName('');
      setSalonName('');
      setOwnerName('');
      setOwnerEmail('');
      setAddress('');
      setPassword('');
      setConfirmPassword('');
      setAccepted(false);
      onClose();
      onNotify(
        'Demande envoyée ! Votre salon sera activé après validation par le Webmaster. Suivez son statut dans « Mon compte ».',
        'success'
      );
      onSubmitted?.(res.token ?? null);
    } catch {
      onNotify('Service d’inscription indisponible. Vérifiez votre connexion puis réessayez.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Créer mon salon sur HairyCut"
      subtitle="Validation par le Webmaster avant activation · Essai gratuit 14 jours après approbation · Devise XOF"
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={LABEL_CLASS}>Nom de l’organisation / groupe</label>
            <input
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="Ex. Studio Lumière CI"
              required
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Nom commercial du salon</label>
            <input
              value={salonName}
              onChange={(e) => setSalonName(e.target.value)}
              placeholder="Ex. Studio Lumière — Yopougon"
              required
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={LABEL_CLASS}>Nom complet du propriétaire</label>
            <input
              value={ownerName}
              onChange={(e) => setOwnerName(e.target.value)}
              required
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Email professionnel</label>
            <input
              type="email"
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              placeholder="contact@monsalon.ci"
              required
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className={LABEL_CLASS}>Téléphone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} required className={INPUT_CLASS} />
          </div>
          <div>
            <label className={LABEL_CLASS}>Commune</label>
            <select value={commune} onChange={(e) => setCommune(e.target.value)} className={INPUT_CLASS}>
              <option>Cocody</option>
              <option>Plateau</option>
              <option>Marcory</option>
              <option>Yopougon</option>
              <option>Treichville</option>
              <option>Koumassi</option>
              <option>Abobo</option>
              <option>Bingerville</option>
            </select>
          </div>
          <div>
            <label className={LABEL_CLASS}>Nombre de sièges</label>
            <input
              type="number"
              min={1}
              max={30}
              value={seatCount}
              onChange={(e) => setSeatCount(Number(e.target.value) || 1)}
              className={`${INPUT_CLASS} font-mono`}
            />
          </div>
        </div>

        <div>
          <label className={LABEL_CLASS}>Adresse complète</label>
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Boulevard principal, repère..."
            required
            className={INPUT_CLASS}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={LABEL_CLASS}>Mot de passe du compte</label>
            <input
              type="password"
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 caractères"
              autoComplete="new-password"
              required
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>Confirmer le mot de passe</label>
            <input
              type="password"
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Répéter le mot de passe"
              autoComplete="new-password"
              required
              className={INPUT_CLASS}
            />
          </div>
        </div>
        <p className="text-[11px] leading-relaxed text-black dark:text-white">
          Après validation par le Webmaster, vous configurerez votre salon en 3 étapes
          (informations, services et équipe). Aucun accès au tableau de bord n’est ouvert avant approbation.
        </p>

        <label className="flex items-center gap-2.5 text-xs text-black dark:text-white cursor-pointer pt-1">
          <input
            type="checkbox"
            checked={accepted}
            onChange={(e) => setAccepted(e.target.checked)}
          />
          <span>
            J’accepte les conditions d’utilisation HairyCut et la politique de confidentialité multi-tenant.
          </span>
        </label>

        <div className="pt-2 flex items-center justify-end gap-2">
          <MotionButton type="button" variant="secondary" onClick={onClose}>
            Annuler
          </MotionButton>
          <MotionButton type="submit" variant="accent" disabled={submitting}>
            <Store className="w-4 h-4" />
            {submitting ? 'Envoi de la demande…' : 'Soumettre ma demande'}
            <CheckCircle2 className="w-4 h-4" />
          </MotionButton>
        </div>
      </form>
    </ModalDialog>
  );
}
