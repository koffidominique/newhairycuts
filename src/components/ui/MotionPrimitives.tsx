import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Scissors, AlertCircle, CheckCircle2, Info } from 'lucide-react';

export const SPRING_EASE = [0.16, 1, 0.3, 1] as const;

interface ElevatedCardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  children: React.ReactNode;
  className?: string;
}

export function ElevatedCard({
  interactive = true,
  children,
  className = '',
  onClick,
  ...rest
}: ElevatedCardProps) {
  return (
    <motion.div
      whileHover={interactive ? { scale: 1.016, y: -3 } : undefined}
      whileTap={interactive && onClick ? { scale: 0.985, y: 0 } : undefined}
      transition={{ duration: 0.2, ease: SPRING_EASE }}
      onClick={onClick}
      className={`hc-elevated rounded-2xl ${interactive ? 'hc-elevated-interactive' : ''} ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
      {...(rest as React.ComponentProps<typeof motion.div>)}
    >
      {children}
    </motion.div>
  );
}

interface MotionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'accent' | 'danger' | 'ghost' | 'outline' | 'success' | 'warning';
  size?: 'sm' | 'md' | 'lg';
  children: React.ReactNode;
}

export function MotionButton({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  disabled,
  ...props
}: MotionButtonProps) {
  // Hiérarchie Beauty Tech sur tokens sémantiques (P0) :
  // - primary : aubergine plein (action produit canonique) ;
  // - accent : aubergine plein emphase (CTA marketing, tracking large, survol plus profond) ;
  // - secondary : fond doux surface-2 bordé ; outline : transparent, bordure forte ;
  // - danger/success/warning : contour sémantique, fond teinté assorti au survol ;
  // - ghost : transparent, texte discret, survol surface-2.
  // Le champagne doré est réservé aux accents éditoriaux (badges, hero),
  // pas aux boutons produit — il resterait illisible en texte blanc et bruyant en action.
  const variantClasses: Record<string, string> = {
    primary:
      'bg-primary text-on-primary border-[1.5px] border-primary hover:bg-primary-hover hover:border-primary-hover active:bg-primary-active active:border-primary-active hc-btn-shadow',
    accent:
      'bg-primary text-on-primary border-[1.5px] border-primary tracking-wide hover:bg-primary-hover hover:border-primary-hover active:bg-primary-active active:border-primary-active hc-btn-shadow',
    secondary:
      'bg-surface-2 text-ink border-[1.5px] border-line hover:bg-surface-3 hover:border-linestrong active:bg-surface-2 hc-btn-shadow',
    outline:
      'bg-transparent text-ink border-[1.5px] border-linestrong hover:bg-surface-2 active:bg-surface-3',
    danger:
      'bg-transparent text-danger border-2 border-danger hover:bg-danger-bg active:bg-danger-bg hc-btn-shadow',
    success:
      'bg-transparent text-success border-[1.5px] border-success hover:bg-success-bg active:bg-success-bg hc-btn-shadow',
    warning:
      'bg-transparent text-warning border-[1.5px] border-warning hover:bg-warning-bg active:bg-warning-bg hc-btn-shadow',
    ghost:
      'bg-transparent text-muted border-[1.5px] border-transparent hover:text-ink hover:bg-surface-2 active:bg-surface-3',
  };

  const sizeClasses: Record<string, string> = {
    sm: 'px-3 py-1.5 text-xs gap-1.5 min-h-[36px]',
    md: 'px-4 py-2.5 text-sm gap-2 min-h-[44px]',
    lg: 'px-6 py-3 text-[15px] gap-2 min-h-[50px]',
  };

  return (
    <motion.button
      whileHover={disabled ? undefined : { scale: 1.03, y: -1 }}
      whileTap={disabled ? undefined : { scale: 0.96, y: 0 }}
      transition={{ duration: 0.16, ease: SPRING_EASE }}
      disabled={disabled}
      className={`inline-flex items-center justify-center rounded-lg font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...(props as React.ComponentProps<typeof motion.button>)}
    >
      {children}
    </motion.button>
  );
}

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  layoutId = 'segmented-active',
  className = '',
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  layoutId?: string;
  className?: string;
}) {
  return (
    <div
      className={`inline-flex items-center gap-1 p-1 rounded-xl bg-surface-2 border-[1.5px] border-line shadow-[0_1px_2px_rgba(46,24,48,0.06)] overflow-x-auto max-w-full ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`relative px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer ${
              active
                ? 'text-on-primary'
                : 'text-muted hover:text-ink'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                className="absolute inset-0 rounded-lg bg-primary shadow-[0_2px_8px_rgba(46,24,48,0.28)]"
              />
            )}
            <span className="relative z-10">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PageTransition({
  pageKey,
  children,
  className = '',
}: {
  pageKey: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={pageKey}
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.22, ease: SPRING_EASE }}
        className={className}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

/** Accessibilité des dialogues : Échap pour fermer, focus initial dans le panneau, restauration du focus précédent. */
function useDialogA11y<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T | null>(null);
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, [open, onClose]);
  return ref;
}

export function ModalDialog({
  open,
  onClose,
  title,
  subtitle,
  maxWidth = 'max-w-xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  const panelRef = useDialogA11y<HTMLDivElement>(open, onClose);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 no-print">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
            className="fixed inset-0 bg-night/60 backdrop-blur-[3px]"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: 0.22, ease: SPRING_EASE }}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            ref={panelRef}
            tabIndex={-1}
            className={`relative z-10 w-full ${maxWidth} max-h-[90vh] overflow-y-auto rounded-2xl hc-modal-shadow outline-none`}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 px-6 py-4 bg-surface-3/95 backdrop-blur border-b border-line">
              <div>
                <h3 className="text-lg font-semibold tracking-tight text-ink">
                  {title}
                </h3>
                {subtitle && (
                  <p className="mt-0.5 text-xs text-muted">{subtitle}</p>
                )}
              </div>
              <motion.button
                type="button"
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                onClick={onClose}
                aria-label="Fermer"
                className="p-2.5 min-h-9 min-w-9 inline-flex items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-surface-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <X className="w-4 h-4" />
              </motion.button>
            </div>
            <div className="p-6">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function DrawerSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  const drawerRef = useDialogA11y<HTMLElement>(open, onClose);
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end no-print">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-night/55 backdrop-blur-[2px]"
          />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.26, ease: SPRING_EASE }}
            aria-label={title}
            ref={drawerRef}
            tabIndex={-1}
            className="relative z-10 flex flex-col w-full max-w-md h-full bg-surface text-ink border-l border-line shadow-[-16px_0_48px_rgba(28,10,28,0.35)] outline-none"
          >
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-line">
              <div>
                <h3 className="text-lg font-semibold tracking-tight text-ink">
                  {title}
                </h3>
                {subtitle && (
                  <p className="mt-0.5 text-xs text-muted">{subtitle}</p>
                )}
              </div>
              <motion.button
                type="button"
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                onClick={onClose}
                aria-label="Fermer"
                className="p-2.5 min-h-9 min-w-9 inline-flex items-center justify-center rounded-lg text-muted hover:text-ink hover:bg-surface-2 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <X className="w-4 h-4" />
              </motion.button>
            </div>
            <div className="flex-1 overflow-y-auto p-6">{children}</div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackTitle,
}: {
  src?: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 bg-surface-2 text-faint ${className}`}
      >
        <Scissors className="w-7 h-7 opacity-60" />
        <span className="text-xs font-medium text-center px-3 line-clamp-2">
          {fallbackTitle ?? alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}

export interface ToastMessage {
  id: string;
  title: string;
  kind: 'success' | 'error' | 'info';
}

export function ToastHost({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  return (
    <div className="fixed bottom-5 right-5 z-[80] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none no-print px-4 sm:px-0">
      <AnimatePresence>
        {toasts.map((t) => {
          const icon =
            t.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
            ) : t.kind === 'error' ? (
              <AlertCircle className="w-4 h-4 text-danger shrink-0" />
            ) : (
              <Info className="w-4 h-4 text-info shrink-0" />
            );
          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 18, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.94 }}
              transition={{ duration: 0.2, ease: SPRING_EASE }}
              className="pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl hc-modal-shadow text-sm font-medium text-ink"
            >
              {icon}
              <span className="flex-1 leading-snug">{t.title}</span>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                className="p-2 -m-0.5 rounded-md text-muted hover:text-ink cursor-pointer transition-colors"
                aria-label="Fermer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

export const INPUT_CLASS =
  'w-full px-3.5 py-2.5 text-sm rounded-lg bg-surface text-ink border-[1.5px] border-line placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-focus/25 focus:border-linestrong transition-colors shadow-[0_1px_2px_rgba(46,24,48,0.05)]';

export const LABEL_CLASS =
  'block text-xs font-semibold text-ink mb-1.5';
