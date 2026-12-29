import React from 'react';

export const BRAND_LOGO_SRC = '/assets/aistudio/logoHair_Cuts_225_4f0cb7bf.webp';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<BrandLogoProps['size']>, string> = {
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-10 h-10 rounded-xl',
  lg: 'w-20 h-20 rounded-2xl',
};

export function BrandLogo({ size = 'md', showText = true, className = '' }: BrandLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 shrink-0 ${className}`}>
      <img
        src={BRAND_LOGO_SRC}
        alt="Hair&Cuts 225"
        className={`${SIZE_CLASSES[size]} object-cover bg-[#262626] ring-1 ring-black/10 dark:ring-white/15 shadow-[0_2px_8px_rgba(0,0,0,0.18)] shrink-0`}
      />
      {showText && (
        <span className="font-extrabold tracking-tight text-[#0A0A0A] dark:text-white whitespace-nowrap leading-none">
          Hair<span className="text-[#C9A23F]">&amp;</span>Cuts{' '}
          <span className="text-[#C9A23F]">225</span>
        </span>
      )}
    </span>
  );
}
