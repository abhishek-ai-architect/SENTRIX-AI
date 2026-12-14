import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';

const PHRASE = 'DELETE ALL';

interface DeleteAllButtonProps {
  /** Plural noun shown on the dialog, e.g. "security events". */
  noun: string;
  /** What exactly is removed (and kept), shown in the confirmation dialog. */
  description: string;
  onDelete: () => Promise<Record<string, number>>;
  /** Turns the server's counts into the success toast message. */
  summarize: (counts: Record<string, number>) => string;
  /** Query keys whose data changes (prefix match). */
  invalidate: string[];
  disabled?: boolean;
}

/** Administrator-only "Delete all" with a typed DELETE ALL confirmation. */
export const DeleteAllButton: React.FC<DeleteAllButtonProps> = ({
  noun,
  description,
  onDelete,
  summarize,
  invalidate,
  disabled = false,
}) => {
  const user = useAuthStore((s) => s.user);
  const { addToast } = useNotificationStore();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');

  const wipe = useMutation({
    mutationFn: onDelete,
    onSuccess: (counts) => {
      setOpen(false);
      setTyped('');
      invalidate.forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
      addToast({ type: 'success', title: `All ${noun} deleted`, message: summarize(counts) });
    },
  });

  if (user?.role !== 'admin') return null;

  const close = () => {
    setOpen(false);
    setTyped('');
    wipe.reset();
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={disabled}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-red-300 bg-red-500/10 border border-red-500/30 hover:bg-red-500/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <Trash2 className="w-4 h-4" />
        Delete all
      </button>
      <ConfirmDialog
        isOpen={open}
        onClose={close}
        onConfirm={() => wipe.mutate()}
        isLoading={wipe.isPending}
        confirmDisabled={typed !== PHRASE}
        isDestructive
        title={`Delete all ${noun}?`}
        description={description}
        confirmLabel="Delete everything"
      >
        <label className="block text-[11px] text-neutral-400">
          Type <span className="font-mono text-red-300">{PHRASE}</span> to confirm
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-label="Type DELETE ALL to confirm"
            autoComplete="off"
            className="mt-1.5 w-full rounded-lg bg-[#0E1118] border border-white/[0.1] px-2.5 py-1.5 font-mono text-xs text-white focus:outline-none focus:border-red-500"
          />
        </label>
        {wipe.isError && (
          <p role="alert" className="mt-2 text-[11px] text-red-300">
            {(wipe.error as Error).message}
          </p>
        )}
      </ConfirmDialog>
    </>
  );
};
