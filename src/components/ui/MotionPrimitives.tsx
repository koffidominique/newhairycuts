import React, { useState } from 'react';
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
      className={`hc-elevated rounded-xl ${interactive ? 'hc-elevated-interactive' : ''} ${
        onClick ? 'cursor-pointer' : ''
      } ${className}`}
      {...(rest as React.ComponentProps<typeof motion.div>)}
    >
      {children}
    </motion.div>
  );
}

interface MotionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'accent' | 'danger' | 'ghost';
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
  const variantClasses: Record<string, string> = {
    primary:
      'bg-[#0A0A0A] text-white border-[1.5px] border-[#0A0A0A] hover:bg-[#262626] dark:bg-white dark:text-[#0A0A0A] dark:border-white dark:hover:bg-[#E4E4E7] hc-btn-shadow',
    secondary:
      'bg-white text-[#0A0A0A] border-[1.5px] border-[#D4D4D8] hover:border-[#0A0A0A] hover:bg-[#F4F4F5] dark:bg-[#0A0A0A] dark:text-white dark:border-[#3F3F46] dark:hover:border-white dark:hover:bg-[#18181B] hc-btn-shadow',
    accent:
      'bg-[#0070F3] text-white border-[1.5px] border-[#005DC7] hover:bg-[#005DC7] hc-btn-shadow',
    danger:
      'bg-[#E11D48] text-white border-[1.5px] border-[#BE123C] hover:bg-[#BE123C] hc-btn-shadow',
    ghost:
      'bg-transparent text-[#52525B] border border-transparent hover:text-[#0A0A0A] hover:bg-[#F4F4F5] dark:text-[#A1A1AA] dark:hover:text-white dark:hover:bg-[#18181B]',
  };

  const sizeClasses: Record<string, string> = {
    sm: 'px-3 py-1.5 text-xs gap-1.5 min-h-[34px]',
    md: 'px-4 py-2 text-sm gap-2 min-h-[40px]',
    lg: 'px-6 py-3 text-sm gap-2 min-h-[46px]',
  };

  return (
    <motion.button
      whileHover={disabled ? undefined : { scale: 1.03, y: -1 }}
      whileTap={disabled ? undefined : { scale: 0.96, y: 0 }}
      transition={{ duration: 0.16, ease: SPRING_EASE }}
      disabled={disabled}
      className={`inline-flex items-center justify-center rounded-lg font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-45 disabled:cursor-not-allowed ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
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
      className={`inline-flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F5] dark:bg-[#141414] border-[1.5px] border-[#D4D4D8] dark:border-[#2E2E32] shadow-[0_2px_6px_rgba(0,0,0,0.06)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.5)] overflow-x-auto max-w-full ${className}`}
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
                ? 'text-white dark:text-[#0A0A0A]'
                : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#0A0A0A] dark:hover:text-white'
            }`}
          >
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                className="absolute inset-0 rounded-lg bg-[#0A0A0A] dark:bg-white shadow-[0_2px_8px_rgba(0,0,0,0.22)]"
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
            className="fixed inset-0 bg-black/55 backdrop-blur-[3px]"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 10 }}
            transition={{ duration: 0.22, ease: SPRING_EASE }}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            className={`relative z-10 w-full ${maxWidth} max-h-[90vh] overflow-y-auto rounded-2xl hc-modal-shadow`}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-4 px-6 py-4 bg-white/95 dark:bg-[#0A0A0A]/95 backdrop-blur border-b border-[#E4E4E7] dark:border-[#27272A]">
              <div>
                <h3 className="text-lg font-semibold tracking-tight text-[#0A0A0A] dark:text-white">
                  {title}
                </h3>
                {subtitle && (
                  <p className="mt-0.5 text-xs text-[#52525B] dark:text-[#A1A1AA]">{subtitle}</p>
                )}
              </div>
              <motion.button
                type="button"
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                onClick={onClose}
                aria-label="Fermer"
                className="p-2 rounded-lg text-[#52525B] hover:text-[#0A0A0A] hover:bg-[#F4F4F5] dark:text-[#A1A1AA] dark:hover:text-white dark:hover:bg-[#18181B] cursor-pointer transition-colors"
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
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
          />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ duration: 0.26, ease: SPRING_EASE }}
            aria-label={title}
            className="relative z-10 flex flex-col w-full max-w-md h-full bg-white dark:bg-[#0A0A0A] border-l-[1.5px] border-[#D4D4D8] dark:border-[#2E2E32] shadow-[-16px_0_48px_rgba(0,0,0,0.28)]"
          >
            <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-[#E4E4E7] dark:border-[#27272A]">
              <div>
                <h3 className="text-lg font-semibold tracking-tight text-[#0A0A0A] dark:text-white">
                  {title}
                </h3>
                {subtitle && (
                  <p className="mt-0.5 text-xs text-[#52525B] dark:text-[#A1A1AA]">{subtitle}</p>
                )}
              </div>
              <motion.button
                type="button"
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                onClick={onClose}
                aria-label="Fermer"
                className="p-2 rounded-lg text-[#52525B] hover:text-[#0A0A0A] hover:bg-[#F4F4F5] dark:text-[#A1A1AA] dark:hover:text-white dark:hover:bg-[#18181B] cursor-pointer transition-colors"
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
        className={`flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#F4F4F5] via-[#E4E4E7] to-[#D4D4D8] dark:from-[#18181B] dark:via-[#111113] dark:to-[#09090B] text-[#52525B] dark:text-[#A1A1AA] ${className}`}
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
              <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
            ) : t.kind === 'error' ? (
              <AlertCircle className="w-4 h-4 text-[#E11D48] shrink-0" />
            ) : (
              <Info className="w-4 h-4 text-[#0070F3] shrink-0" />
            );
          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: 18, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.94 }}
              transition={{ duration: 0.2, ease: SPRING_EASE }}
              className="pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl hc-modal-shadow text-sm font-medium text-[#0A0A0A] dark:text-white"
            >
              {icon}
              <span className="flex-1 leading-snug">{t.title}</span>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                className="text-[#71717A] hover:text-[#0A0A0A] dark:hover:text-white cursor-pointer"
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
  'w-full px-3.5 py-2.5 text-sm rounded-lg bg-white dark:bg-[#0A0A0A] text-[#0A0A0A] dark:text-white border-[1.5px] border-[#D4D4D8] dark:border-[#3F3F46] placeholder:text-[#71717A] focus:outline-none focus:border-[#0070F3] dark:focus:border-[#3291FF] transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.04)]';

export const LABEL_CLASS =
  'block text-xs font-semibold text-[#3F3F46] dark:text-[#D4D4D8] mb-1.5';
