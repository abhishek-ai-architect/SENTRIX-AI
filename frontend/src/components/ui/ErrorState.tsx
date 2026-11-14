import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { PremiumButton } from './PremiumButton';

interface ErrorStateProps {
  title?: string;
  message?: string;
  onRetry?: () => void;
}

export const ErrorState: React.FC<ErrorStateProps> = ({
  title = 'Failed to load telemetry',
  message = 'An unexpected error occurred while communicating with the SENTRIX backend.',
  onRetry,
}) => {
  return (
    <div className="flex flex-col items-center justify-center p-8 text-center border border-red-500/20 bg-red-950/10 rounded-xl my-4">
      <div className="w-10 h-10 rounded-lg bg-red-500/10 border border-red-500/30 flex items-center justify-center text-red-400 mb-2.5">
        <AlertTriangle className="w-5 h-5" />
      </div>
      <h3 className="text-sm font-semibold text-red-200">{title}</h3>
      <p className="text-xs text-red-300/70 max-w-md mt-1 mb-4">{message}</p>
      {onRetry && (
        <PremiumButton
          size="sm"
          variant="outline"
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          onClick={onRetry}
        >
          Retry Request
        </PremiumButton>
      )}
    </div>
  );
};

