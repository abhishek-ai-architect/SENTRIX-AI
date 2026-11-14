import React from 'react';
import { Database, FolderSearch } from 'lucide-react';
import { PremiumButton } from './PremiumButton';

interface EmptyStateProps {
  title?: string;
  description?: string;
  icon?: React.ReactNode;
  actionText?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title = 'No records found',
  description = 'No matching items exist for the current filter criteria.',
  icon,
  actionText,
  onAction,
}) => {
  return (
    <div className="flex flex-col items-center justify-center p-12 text-center border border-dashed border-white/[0.08] rounded-xl bg-black/10">
      <div className="w-12 h-12 rounded-xl bg-white/[0.04] flex items-center justify-center text-neutral-400 mb-3 border border-white/[0.06]">
        {icon || <FolderSearch className="w-6 h-6 text-neutral-400" />}
      </div>
      <h3 className="text-sm font-semibold text-neutral-200">{title}</h3>
      <p className="text-xs text-neutral-400 max-w-sm mt-1 mb-4">{description}</p>
      {actionText && onAction && (
        <PremiumButton size="sm" variant="secondary" onClick={onAction}>
          {actionText}
        </PremiumButton>
      )}
    </div>
  );
};

