import React, { useState } from 'react';
import { Download, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../../hooks/usePWAInstall';
import { ModalDialog, MotionButton } from '../ui/MotionPrimitives';

export function PWAInstallButton({ size = 'sm' }: { size?: 'sm' | 'md' }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <MotionButton variant="secondary" size={size} onClick={install}>
        <Download className="w-3.5 h-3.5" />
        Installer l’app
      </MotionButton>
    );
  }

  if (isIOS) {
    return (
      <>
        <MotionButton variant="secondary" size={size} onClick={() => setShowIOSGuide(true)}>
          <Download className="w-3.5 h-3.5" />
          Installer sur iOS
        </MotionButton>
        <ModalDialog
          open={showIOSGuide}
          onClose={() => setShowIOSGuide(false)}
          title="Installer HairyCut sur iPhone / iPad"
          maxWidth="max-w-sm"
        >
          <p className="text-sm text-[#52525B] dark:text-[#A1A1AA] leading-relaxed">
            1. Appuyez sur le bouton <strong>Partager</strong> dans la barre Safari.<br />
            2. Faites défiler et sélectionnez <strong>Sur l’écran d’accueil</strong>.
          </p>
          <MotionButton className="mt-5 w-full" onClick={() => setShowIOSGuide(false)}>
            Fermer
          </MotionButton>
        </ModalDialog>
      </>
    );
  }

  return null;
}

export function OfflineBanner() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="alert"
      className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-md z-[70] flex items-center gap-3 px-4 py-3 rounded-xl bg-[#D97706] text-white border-[1.5px] border-[#B45309] shadow-[0_12px_30px_rgba(0,0,0,0.3)] text-xs font-medium no-print"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>
        Mode hors ligne détecté — aucune vente ni paiement n’est enregistré sur le serveur tant que la connexion n’est pas rétablie.
      </span>
    </div>
  );
}
