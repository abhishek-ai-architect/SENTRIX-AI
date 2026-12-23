import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useNotificationStore } from '@/stores/notificationStore';

export const ToastContainer: React.FC = () => {
  const { toasts, removeToast } = useNotificationStore();

  const iconMap = {
    success: <CheckCircle2 className="w-[18px] h-[18px] text-emerald-500 shrink-0" aria-hidden />,
    error: <AlertCircle className="w-[18px] h-[18px] text-red-500 shrink-0" aria-hidden />,
    warning: <AlertTriangle className="w-[18px] h-[18px] text-amber-500 shrink-0" aria-hidden />,
    info: <Info className="w-[18px] h-[18px] text-sky-500 shrink-0" aria-hidden />,
  };

  // theme surfaces (light and dark), a coloured accent bar and icon carry the type
  const accentMap = {
    success: 'bg-emerald-500',
    error: 'bg-red-500',
    warning: 'bg-amber-500',
    info: 'bg-sky-500',
  };

  return (
    <div className="fixed bottom-5 right-5 z-[70] flex flex-col gap-2.5 max-w-sm w-[calc(100%-2.5rem)] pointer-events-none" aria-live="polite">
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 15, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }}
            role={toast.type === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto relative flex items-start gap-3 pl-4 pr-3 py-3.5 rounded-xl border border-white/[0.1] bg-raised shadow-xl shadow-black/20 overflow-hidden"
          >
            <span className={`absolute left-0 inset-y-0 w-1 ${accentMap[toast.type]}`} aria-hidden />
            <div className="mt-px">{iconMap[toast.type]}</div>
            <div className="flex-1 min-w-0">
              {toast.title && (
                <div className="text-[13px] font-semibold text-white mb-0.5">{toast.title}</div>
              )}
              <div className="text-[12.5px] text-neutral-300 leading-relaxed break-words">{toast.message}</div>
            </div>
            <button
              onClick={() => removeToast(toast.id)}
              aria-label="Dismiss"
              className="text-neutral-500 hover:text-white p-0.5 rounded transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};

