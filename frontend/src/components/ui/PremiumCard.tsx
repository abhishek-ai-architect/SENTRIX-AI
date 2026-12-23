import React from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

interface PremiumCardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'elevated' | 'subtle';
  hoverEffect?: boolean;
}

export const PremiumCard: React.FC<PremiumCardProps> = ({
  className,
  variant = 'default',
  hoverEffect = false,
  children,
  ...props
}) => {
  const variantStyles = {
    default: 'bg-panel border border-white/[0.07] shadow-lg shadow-black/40',
    elevated: 'bg-raised border border-white/[0.1] shadow-xl shadow-black/60',
    subtle: 'bg-panel-2 border border-white/[0.04]',
  };

  return (
    <div
      className={twMerge(
        clsx(
          'rounded-xl overflow-hidden transition-all duration-200',
          variantStyles[variant],
          hoverEffect && 'hover:border-white/[0.15] hover:bg-panel',
          className
        )
      )}
      {...props}
    >
      {children}
    </div>
  );
};

export const PremiumCardHeader: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  children,
  ...props
}) => (
  <div
    className={twMerge(
      clsx('px-5 py-4 border-b border-white/[0.06] flex items-center justify-between', className)
    )}
    {...props}
  >
    {children}
  </div>
);

export const PremiumCardBody: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  children,
  ...props
}) => (
  <div className={twMerge(clsx('p-5', className))} {...props}>
    {children}
  </div>
);

export const PremiumCardFooter: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  children,
  ...props
}) => (
  <div
    className={twMerge(
      clsx('px-5 py-3.5 bg-black/20 border-t border-white/[0.05] flex items-center justify-between', className)
    )}
    {...props}
  >
    {children}
  </div>
);

