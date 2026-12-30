import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, Zap } from 'lucide-react';
import type { HairyCutDatabase } from '../../types/domain';
import {
  VISIBILITY_BOOST_COST_POWERUPS,
  getOperatorPowerUpStats,
  getPowerUpBalance,
  isSalonBoosted,
} from '../../services/hairycutStore';

export interface PowerUpStickyWidgetProps {
  db: HairyCutDatabase;
  establishmentId: string;
  operatorId: string;
  onOpenTasks: () => void;
}

/** Nom de l'événement émis après l'exécution d'une tâche ou l'achat d'un boost. */
export const POWERUP_BURST_EVENT = 'hc-powerup-burst';

interface PowerUpBurstDetail {
  amount: number;
}

/**
 * Widget PowerUp sticky, collé au bord droit de l'écran salon.
 * Après chaque exécution (validation de tâche ou achat de boost), il jaillit
 * avec le gain/dépense en badge, puis se replie et se masque sur le côté droit,
 * ne laissant que l'onglet ⚡ cliquable pour le rouvrir.
 */
export function PowerUpStickyWidget({ db, establishmentId, operatorId, onOpenTasks }: PowerUpStickyWidgetProps) {
  const [hidden, setHidden] = useState(false);
  const [burst, setBurst] = useState<{ amount: number; key: number } | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const handleBurst = (event: Event) => {
      const detail = (event as CustomEvent<PowerUpBurstDetail>).detail;
      setBurst({ amount: detail?.amount ?? 0, key: Date.now() });
      setHidden(false);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => {
        setHidden(true);
        setBurst(null);
      }, 3000);
    };
    window.addEventListener(POWERUP_BURST_EVENT, handleBurst);
    return () => {
      window.removeEventListener(POWERUP_BURST_EVENT, handleBurst);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  const balance = getPowerUpBalance(db, operatorId);
  const stats = getOperatorPowerUpStats(db, operatorId);
  const boosted = isSalonBoosted(db, establishmentId);

  return (
    <motion.div
      className="fixed right-0 top-[34%] z-40 select-none"
      initial={false}
      animate={{ width: hidden ? 46 : 196 }}
      transition={{ type: 'spring', stiffness: 260, damping: 30 }}
    >
      <div className="relative flex w-full items-stretch overflow-hidden rounded-l-2xl border border-r-0 border-line bg-surface shadow-[0_8px_30px_rgba(46,24,48,0.22)]">
        <button
          type="button"
          aria-label={hidden ? 'Afficher les PowerUps' : 'Ouvrir les tâches et PowerUps'}
          title={hidden ? 'PowerUps' : 'Tâches & PowerUps'}
          className="flex w-[46px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 py-2.5"
          onClick={() => {
            if (hidden) {
              setHidden(false);
            } else {
              onOpenTasks();
              setHidden(true);
              setBurst(null);
            }
          }}
        >
          <Zap className="h-5 w-5 text-gold" />
          <span className="text-[10px] font-bold tabular-nums text-ink">{balance}⚡</span>
        </button>

        <div className="min-w-0 flex-1 py-2 pl-1 pr-2">
          <div className="flex items-start justify-between gap-1">
            <div className="min-w-0">
              <p className="truncate text-[11px] font-bold text-ink">PowerUps</p>
              <p className="truncate text-[10px] text-ink/70">
                Niv. {stats.level} · {stats.levelLabel}
              </p>
            </div>
            <button
              type="button"
              aria-label="Masquer le widget PowerUps"
              className="cursor-pointer p-0.5 text-ink/60 hover:text-ink"
              onClick={() => {
                setHidden(true);
                setBurst(null);
              }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-0.5 truncate text-[10px] font-medium">
            {boosted ? (
              <span className="text-ink">⚡ Salon boosté actif</span>
            ) : (
              <span className="text-ink/60">Boost de visibilité dès {VISIBILITY_BOOST_COST_POWERUPS} ⚡</span>
            )}
          </p>
        </div>

        <AnimatePresence>
          {burst && (
            <motion.span
              key={burst.key}
              initial={{ opacity: 0, y: 10, scale: 0.7 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ type: 'spring', stiffness: 400, damping: 22 }}
              className="absolute left-[52px] top-1 rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold text-night shadow"
            >
              {burst.amount > 0 ? `+${burst.amount}` : burst.amount} ⚡
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
