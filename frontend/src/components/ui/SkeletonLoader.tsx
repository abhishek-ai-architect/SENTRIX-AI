import React from 'react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  className?: string;
}

export const SkeletonLoader: React.FC<SkeletonProps> = ({ className, ...props }) => {
  return (
    <div
      className={twMerge(
        clsx('animate-pulse rounded-md bg-white/[0.06]', className)
      )}
      {...props}
    />
  );
};

export const CardSkeleton: React.FC<{ rows?: number }> = ({ rows = 3 }) => {
  return (
    <div className="bg-[#12151E] border border-white/[0.07] rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between">
        <SkeletonLoader className="h-5 w-32" />
        <SkeletonLoader className="h-4 w-16" />
      </div>
      <div className="space-y-2">
        {Array.from({ length: rows }).map((_, i) => (
          <SkeletonLoader key={i} className="h-4 w-full" />
        ))}
      </div>
    </div>
  );
};

