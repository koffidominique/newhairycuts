import React, { useState } from 'react';
import { Store, CheckCircle2 } from 'lucide-react';
import {
  INPUT_CLASS,
  LABEL_CLASS,
  ModalDialog,
  MotionButton,
} from '../ui/MotionPrimitives';
import type { HairyCutDatabase } from '../../types/domain';
import { registerNewSalonOwner } from '../../services/hairycutStore';

interface SalonSignupModalProps {
  open: boolean;
  onClose: () => void;
  db: HairyCutDatabase;
  onSuccess: (nextDb: HairyCutDatabase, newEstId: string, newOwnerStaffId: string) => void;
  onNotify: (title: string, kind?: 'success' | 'error' | 'info') => void;
}

export function SalonSignupModal({
  open,
  onClose,
  db,
  onSuccess,
  onNotify,
}: SalonSignupModalProps) {
  const [orgName, setOrgName] = useState('');
  const [salonName, setSalonName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [phone, setPhone] = useState('+225 07 ');
  const [commune, setCommune] = useState('Cocody');
  const [address, setAddress] = useState('');
  const [seatCount, setSeatCount] = useState(4);
  const [pin, setPin] = useState('1234');
  const [accepted, setAccepted] = useState(true);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!accepted) {
      onNotify('Veuillez accepter les conditions d’utilisation.', 'error');
      return;
    }
    try {
      const res = registerNewSalonOwner(db, {
        organizationName: orgName,
        salonName,
        ownerName,
        ownerEmail,
        phone,
        commune,
        address,
        seatCount,
        pin,
      });
      onSuccess(res.db, res.establishmentId, res.ownerStaffId);
      setOrgName('');
      setSalonName('');
      setOwnerName('');
      setOwnerEmail('');
      setAddress('');
      onClose();
      onNotify(`Bienvenue ! Votre salon ${salonName} est prêt (Essai gratuit 14 jours).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur lors de l’inscription.', 'error');
    }
  }

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Créer mon salon sur HairyCut"
      subtitle="Essai gratuit 14 jours · Isolation multi-tenant immédiate · Devise XOF"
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

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label className={LABEL_CLASS}>Adresse complète</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Boulevard principal, repère..."
              required
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className={LABEL_CLASS}>PIN opérateur (4 chiffres)</label>
            <input
              type="password"
              inputMode="numeric"
              minLength={4}
              maxLength={6}
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              required
              className={`${INPUT_CLASS} font-mono text-center tracking-widest`}
            />
          </div>
        </div>

        <label className="flex items-center gap-2.5 text-xs text-[#52525B] dark:text-[#A1A1AA] cursor-pointer pt-1">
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
          <MotionButton type="submit" variant="accent">
            <Store className="w-4 h-4" />
            Lancer mon salon
            <CheckCircle2 className="w-4 h-4" />
          </MotionButton>
        </div>
      </form>
    </ModalDialog>
  );
}
