import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { OctagonX } from 'lucide-react';
import { clsx } from 'clsx';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { api } from '@/services/api/apiClient';
import type { KnowledgeStopResult } from '@/types';

/**
 * Stops a document's training (the RAG pipeline or the emulation build that follows it) and
 * rolls back everything it did. Asks first: the rollback cannot be undone.
 */
export const StopTrainingButton: React.FC<{
  documentId: string;
  title: string;
  size?: 'sm' | 'md';
  className?: string;
  onStopped?: (result: KnowledgeStopResult) => void;
}> = ({ documentId, title, size = 'sm', className, onStopped }) => {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const stop = useMutation({
    mutationFn: () => api.stopKnowledgeTraining(documentId),
    onSuccess: (result) => {
      setOpen(false);
      for (const key of ['knowledgeDocs', 'knowledgeDoc', 'knowledgeStats', 'pipelineRuns', 'threats', 'knowledgeGraph']) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      onStopped?.(result);
    },
  });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          stop.reset();
          setOpen(true);
        }}
        className={clsx(
          'inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 font-medium text-red-200 hover:bg-red-500/20 hover:border-red-400/60 transition-colors',
          size === 'sm' ? 'px-2 py-1 text-[11px]' : 'px-3 py-1.5 text-xs',
          className,
        )}
      >
        <OctagonX className={size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4'} aria-hidden />
        Stop training
      </button>
      <ConfirmDialog
        isOpen={open}
        onClose={() => !stop.isPending && setOpen(false)}
        onConfirm={() => stop.mutate()}
        isLoading={stop.isPending}
        isDestructive
        title="Stop training and roll back?"
        description={`Training of "${title}" stops now and everything it did is undone.`}
        confirmLabel="Stop and roll back"
      >
        <ul className="space-y-1 text-[11px] text-neutral-400 list-disc pl-4">
          <li>Chunks, embeddings and its knowledge-graph nodes and links are removed.</li>
          <li>Detections it taught are switched off.</li>
          <li>Threats first learned from it, and emulations it built that are not approved, are deleted.</li>
          <li>The document stays as an untrained draft; you can train it again later.</li>
        </ul>
        {stop.isError && (
          <p className="mt-3 text-[11px] text-red-300" role="alert">
            {(stop.error as Error)?.message || 'Could not stop the training'}
          </p>
        )}
      </ConfirmDialog>
    </>
  );
};
