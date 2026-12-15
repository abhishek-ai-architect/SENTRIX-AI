import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileText,
  FileUp,
  GraduationCap,
  Loader2,
  NotebookPen,
  Save,
  Type,
  UploadCloud,
  X,
} from 'lucide-react';
import { clsx } from 'clsx';
import { Link } from 'react-router-dom';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { PremiumModal } from '@/components/ui/PremiumModal';
import { api } from '@/services/api/apiClient';
import { KnowledgeDocument, KnowledgeUploadResult } from '@/types';
import {
  ACCEPT_ATTR,
  KNOWLEDGE_CATEGORIES,
  formatBytes,
  formatNumber,
  titleFromFilename,
  validateFile,
} from '../knowledgeUi';
import { TrainingStepper } from './TrainingProgress';
import { StopTrainingButton } from './StopTrainingButton';

type Step = 'form' | 'uploading' | 'decision' | 'training';
type SourceMode = 'file' | 'text';

interface UploadKnowledgeModalProps {
  isOpen: boolean;
  onClose: () => void;
  maxUploadMb?: number;
}

export const UploadKnowledgeModal: React.FC<UploadKnowledgeModalProps> = ({
  isOpen,
  onClose,
  maxUploadMb = 20,
}) => {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step>('form');
  const [mode, setMode] = useState<SourceMode>('file');
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('THREAT_RESEARCH');
  const [sourceRef, setSourceRef] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState({ loaded: 0, total: 0 });
  const [result, setResult] = useState<KnowledgeUploadResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const reset = useCallback(() => {
    setStep('form');
    setMode('file');
    setFile(null);
    setText('');
    setTitle('');
    setCategory('THREAT_RESEARCH');
    setSourceRef('');
    setFieldError(null);
    setUploadError(null);
    setProgress({ loaded: 0, total: 0 });
    setResult(null);
  }, []);

  useEffect(() => {
    if (!isOpen) reset();
  }, [isOpen, reset]);

  const handleClose = () => {
    abortRef.current?.abort();
    onClose();
  };

  const pickFile = (f: File | null) => {
    setUploadError(null);
    if (!f) return;
    const err = validateFile(f, maxUploadMb);
    if (err) {
      setFieldError(err);
      setFile(null);
      return;
    }
    setFieldError(null);
    setFile(f);
    if (!title.trim()) setTitle(titleFromFilename(f.name));
  };

  const upload = async () => {
    setFieldError(null);
    setUploadError(null);
    if (title.trim().length < 3) return setFieldError('Title must be at least 3 characters.');
    if (mode === 'file' && !file) return setFieldError('Choose a PDF, Word or text file to upload.');
    if (mode === 'text' && text.trim().length < 20) {
      return setFieldError('Paste at least 20 characters of text.');
    }
    const form = new FormData();
    form.append('title', title.trim());
    form.append('category', category);
    if (sourceRef.trim()) form.append('source_reference', sourceRef.trim());
    if (mode === 'file' && file) form.append('file', file);
    else form.append('text', text);

    const controller = new AbortController();
    abortRef.current = controller;
    setStep('uploading');
    setProgress({ loaded: 0, total: mode === 'file' && file ? file.size : new Blob([text]).size });
    try {
      const res = await api.uploadKnowledgeDocument(
        form,
        (loaded, total) => setProgress({ loaded, total }),
        controller.signal
      );
      setResult(res);
      setStep('decision');
      queryClient.invalidateQueries({ queryKey: ['knowledgeDocs'] });
      queryClient.invalidateQueries({ queryKey: ['knowledgeStats'] });
    } catch (e: any) {
      if (e?.code === 'ABORTED') return;
      setUploadError(e?.message || 'Upload failed');
      setStep('form');
    } finally {
      abortRef.current = null;
    }
  };

  const train = useMutation({
    mutationFn: (docId: string) => api.trainKnowledgeDocument(docId),
    onSuccess: () => {
      setStep('training');
      queryClient.invalidateQueries({ queryKey: ['knowledgeDocs'] });
    },
    onError: (e: any) => setUploadError(e?.message || 'Could not start training'),
  });

  const docId = result?.document.id;
  const { data: liveDoc } = useQuery({
    queryKey: ['knowledgeDoc', docId, 'training'],
    queryFn: () => api.getKnowledgeDoc(docId!),
    enabled: step === 'training' && !!docId,
    refetchInterval: (q) => {
      const d = q.state.data as KnowledgeDocument | undefined;
      return d && (d.status === 'INDEXED' || d.status === 'FAILED') ? false : 1000;
    },
  });

  useEffect(() => {
    if (liveDoc && (liveDoc.status === 'INDEXED' || liveDoc.status === 'FAILED')) {
      queryClient.invalidateQueries({ queryKey: ['knowledgeDocs'] });
      queryClient.invalidateQueries({ queryKey: ['knowledgeStats'] });
    }
  }, [liveDoc?.status, queryClient, liveDoc]);

  const pct = progress.total > 0 ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : 0;
  const serverProcessing = step === 'uploading' && pct >= 100;

  const headerTitle =
    step === 'decision'
      ? 'Upload complete'
      : step === 'training'
        ? 'Training knowledge'
        : 'Add knowledge to the RAG pipeline';
  const headerDescription =
    step === 'decision'
      ? 'Start training now or keep the document as a draft.'
      : step === 'training'
        ? 'Chunking, embedding and building graph nodes. You can close this window — training continues.'
        : 'Upload threat research, findings or playbooks as PDF, Word, text, or paste text directly.';

  return (
    <PremiumModal isOpen={isOpen} onClose={handleClose} title={headerTitle} description={headerDescription} maxWidth={step === 'training' ? '4xl' : '3xl'}>
      <AnimatePresence mode="wait">
        {/* ------------------------------------------------------------- FORM */}
        {step === 'form' && (
          <motion.div
            key="form"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="space-y-4"
          >
            <div role="tablist" aria-label="Source" className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#0E1118] border border-white/[0.06]">
              {(
                [
                  { key: 'file', label: 'Upload file', icon: FileUp },
                  { key: 'text', label: 'Paste / type text', icon: Type },
                ] as const
              ).map(({ key, label, icon: Icon }) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mode === key}
                  onClick={() => {
                    setMode(key);
                    setFieldError(null);
                  }}
                  className={clsx(
                    'flex items-center justify-center gap-2 py-2 rounded-md text-xs font-medium transition-colors',
                    mode === key ? 'bg-indigo-600 text-white' : 'text-neutral-400 hover:text-white hover:bg-white/[0.04]'
                  )}
                >
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              ))}
            </div>

            {mode === 'file' ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  pickFile(e.dataTransfer.files?.[0] ?? null);
                }}
                className={clsx(
                  'rounded-xl border-2 border-dashed p-6 text-center transition-colors',
                  dragOver ? 'border-indigo-400 bg-indigo-500/10' : 'border-white/[0.1] bg-[#0E1118]'
                )}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPT_ATTR}
                  className="hidden"
                  aria-label="Choose document file"
                  onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
                />
                {file ? (
                  <div className="flex items-center justify-between gap-3 text-left">
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="w-8 h-8 text-indigo-400 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm text-white truncate">{file.name}</p>
                        <p className="text-[11px] text-neutral-400 font-mono">{formatBytes(file.size)}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setFile(null)}
                      aria-label="Remove selected file"
                      className="p-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.08]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <button type="button" onClick={() => fileInputRef.current?.click()} className="w-full">
                    <UploadCloud className="w-10 h-10 mx-auto text-indigo-400 mb-2" />
                    <p className="text-sm text-white">
                      Drag & drop or <span className="text-indigo-400 underline">browse</span>
                    </p>
                    <p className="text-[11px] text-neutral-500 mt-1">
                      PDF, Word (.docx), .txt, .md — up to {maxUploadMb} MB
                    </p>
                  </button>
                )}
              </div>
            ) : (
              <div>
                <label htmlFor="kb-text" className="block text-xs text-neutral-400 mb-1">
                  Content
                </label>
                <textarea
                  id="kb-text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={9}
                  placeholder="Paste a threat research write-up, incident findings, IOCs, detection notes… Markdown headings (#, ##) are used as section boundaries."
                  className="w-full bg-[#0E1118] border border-white/[0.08] rounded-lg p-3 text-xs text-neutral-200 font-mono focus:outline-none focus:border-indigo-500 resize-y"
                />
                <p className="text-[10px] text-neutral-500 text-right font-mono">
                  {formatNumber(text.length)} characters
                </p>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="kb-title" className="block text-xs text-neutral-400 mb-1">
                  Title
                </label>
                <input
                  id="kb-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={255}
                  placeholder="e.g. Volt Typhoon living-off-the-land TTPs (2026)"
                  className="w-full bg-[#0E1118] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label htmlFor="kb-category" className="block text-xs text-neutral-400 mb-1">
                  Category
                </label>
                <select
                  id="kb-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full bg-[#0E1118] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                >
                  {KNOWLEDGE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="kb-source" className="block text-xs text-neutral-400 mb-1">
                  Source reference <span className="text-neutral-600">(optional)</span>
                </label>
                <input
                  id="kb-source"
                  value={sourceRef}
                  onChange={(e) => setSourceRef(e.target.value)}
                  maxLength={255}
                  placeholder="URL or citation"
                  className="w-full bg-[#0E1118] border border-white/[0.08] rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            {(fieldError || uploadError) && (
              <p role="alert" className="flex items-start gap-2 text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {fieldError || uploadError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <PremiumButton variant="ghost" onClick={handleClose}>
                Cancel
              </PremiumButton>
              <PremiumButton leftIcon={<UploadCloud className="w-4 h-4" />} onClick={upload}>
                Upload
              </PremiumButton>
            </div>
          </motion.div>
        )}

        {/* -------------------------------------------------------- UPLOADING */}
        {step === 'uploading' && (
          <motion.div
            key="uploading"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className="py-4 space-y-5"
          >
            <div className="flex flex-col items-center gap-3">
              <div className="relative w-24 h-24">
                <svg viewBox="0 0 100 100" className="w-24 h-24 -rotate-90">
                  <circle cx="50" cy="50" r="44" stroke="rgba(255,255,255,0.06)" strokeWidth="8" fill="none" />
                  <motion.circle
                    cx="50"
                    cy="50"
                    r="44"
                    stroke="url(#kbUploadGradient)"
                    strokeWidth="8"
                    strokeLinecap="round"
                    fill="none"
                    strokeDasharray={2 * Math.PI * 44}
                    animate={{ strokeDashoffset: 2 * Math.PI * 44 * (1 - pct / 100) }}
                    transition={{ type: 'spring', stiffness: 90, damping: 20 }}
                  />
                  <defs>
                    <linearGradient id="kbUploadGradient" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#6366f1" />
                      <stop offset="100%" stopColor="#d946ef" />
                    </linearGradient>
                  </defs>
                </svg>
                <div className="absolute inset-0 flex items-center justify-center">
                  {serverProcessing ? (
                    <Loader2 className="w-7 h-7 text-indigo-300 animate-spin" />
                  ) : (
                    <motion.span
                      key={pct}
                      initial={{ opacity: 0.6, y: 2 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="text-lg font-semibold text-white font-mono"
                    >
                      {pct}%
                    </motion.span>
                  )}
                </div>
              </div>
              <p className="text-sm text-white" aria-live="polite">
                {serverProcessing
                  ? mode === 'file'
                    ? 'Extracting text from document…'
                    : 'Saving text…'
                  : mode === 'file'
                    ? `Uploading ${file?.name}`
                    : 'Uploading text'}
              </p>
            </div>
            <div className="space-y-1.5">
              <div
                className="h-2.5 rounded-full bg-white/[0.06] overflow-hidden"
                role="progressbar"
                aria-label="Upload progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
              >
                <motion.div
                  className="h-full rounded-full progress-stripes"
                  animate={{ width: `${Math.max(pct, 2)}%` }}
                  transition={{ type: 'spring', stiffness: 90, damping: 20 }}
                />
              </div>
              <div className="flex justify-between text-[11px] font-mono text-neutral-400">
                <span>
                  {formatBytes(progress.loaded)} / {formatBytes(progress.total)}
                </span>
                <span>{serverProcessing ? 'Server processing' : 'Transferring'}</span>
              </div>
            </div>
            <div className="flex justify-center">
              <PremiumButton variant="ghost" size="sm" onClick={handleClose}>
                Cancel upload
              </PremiumButton>
            </div>
          </motion.div>
        )}

        {/* --------------------------------------------------------- DECISION */}
        {step === 'decision' && result && (
          <motion.div
            key="decision"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            className="space-y-5"
          >
            <div className="flex items-start gap-3 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
              <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }}>
                <CheckCircle2 className="w-7 h-7 text-emerald-400" />
              </motion.div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">{result.document.title}</p>
                <p className="text-xs text-emerald-200/80">
                  Uploaded and text extracted. Saved as <strong>Draft</strong> — not yet embedded.
                </p>
              </div>
            </div>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
              {[
                ['Source', result.document.source_type],
                ['Characters', formatNumber(result.document.char_count)],
                ['Tokens', formatNumber(result.document.token_count)],
                ['Pages', result.document.page_count ?? '—'],
              ].map(([label, value]) => (
                <div key={label as string} className="p-2.5 rounded-lg bg-[#0E1118] border border-white/[0.06]">
                  <dt className="text-[10px] uppercase tracking-wider text-neutral-500 font-mono">{label}</dt>
                  <dd className="text-sm text-white font-mono mt-0.5">{value}</dd>
                </div>
              ))}
            </dl>
            {result.warnings.length > 0 && (
              <ul className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5 space-y-1">
                {result.warnings.map((w) => (
                  <li key={w} className="flex gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    {w}
                  </li>
                ))}
              </ul>
            )}
            {uploadError && (
              <p role="alert" className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5">
                {uploadError}
              </p>
            )}
            <div>
              <p className="text-sm text-white font-medium mb-2">What would you like to do with it?</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => train.mutate(result.document.id)}
                  disabled={train.isPending}
                  className="text-left p-4 rounded-xl border border-indigo-500/40 bg-indigo-500/10 hover:bg-indigo-500/20 transition-colors disabled:opacity-60"
                >
                  <div className="flex items-center gap-2 text-indigo-200 font-semibold text-sm">
                    {train.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <GraduationCap className="w-4 h-4" />}
                    Start training
                  </div>
                  <p className="text-[11px] text-neutral-400 mt-1">
                    Chunk, embed and extract entities & relationships into the knowledge graph so agents can use it.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="text-left p-4 rounded-xl border border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.05] transition-colors"
                >
                  <div className="flex items-center gap-2 text-neutral-200 font-semibold text-sm">
                    <Save className="w-4 h-4" />
                    Keep as draft
                  </div>
                  <p className="text-[11px] text-neutral-400 mt-1">
                    Store it without chunking or embeddings. You can train it later from the knowledge base.
                  </p>
                </button>
              </div>
            </div>
          </motion.div>
        )}

        {/* --------------------------------------------------------- TRAINING */}
        {step === 'training' && result && (
          <motion.div key="training" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-5">
            <div className="flex items-center gap-2 text-sm text-white">
              <NotebookPen className="w-4 h-4 text-indigo-400" />
              <span className="truncate">{result.document.title}</span>
            </div>
            <TrainingStepper
              doc={liveDoc ?? { ...result.document, status: 'QUEUED', training_stage: 'QUEUED', training_progress: 0 }}
            />
            <Link
              to={`/knowledge/agents?doc=${encodeURIComponent(result.document.id)}`}
              onClick={handleClose}
              className="group flex items-center gap-3 rounded-xl border border-indigo-500/30 bg-gradient-to-r from-indigo-500/[0.12] to-sky-500/[0.06] px-3.5 py-3 hover:border-indigo-400/60 transition-colors"
            >
              <span className="relative w-9 h-9 rounded-lg bg-indigo-500/20 grid place-items-center shrink-0">
                <Building2 className="w-[18px] h-[18px] text-indigo-200" />
                {liveDoc?.status !== 'INDEXED' && liveDoc?.status !== 'FAILED' && (
                  <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#ff5f57] ring-2 ring-[#151924] animate-pulse" aria-hidden />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold text-white">Watch the agents work on it live</span>
                <span className="block text-[11px] text-neutral-400">
                  3D office: reading the document, pinning threats, writing detections and emulation code, sandbox tests and retries.
                </span>
              </span>
              <span className="text-indigo-300 text-sm transition-transform group-hover:translate-x-0.5" aria-hidden>→</span>
            </Link>
            {liveDoc?.status === 'INDEXED' && (
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                className="grid grid-cols-3 gap-2 text-center"
              >
                {[
                  ['Chunks', liveDoc.chunk_count],
                  ['Graph nodes', liveDoc.entity_count],
                  ['Relationships', liveDoc.relation_count],
                ].map(([label, value]) => (
                  <div key={label as string} className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30">
                    <div className="text-lg font-semibold text-emerald-200 font-mono">{formatNumber(value as number)}</div>
                    <div className="text-[10px] uppercase tracking-wider text-emerald-300/70 font-mono">{label}</div>
                  </div>
                ))}
              </motion.div>
            )}
            <div className="flex justify-end gap-2">
              {(!liveDoc || liveDoc.status === 'QUEUED' || liveDoc.status === 'PROCESSING') && (
                <StopTrainingButton documentId={result.document.id} title={result.document.title} size="md" className="mr-auto" onStopped={handleClose} />
              )}
              {liveDoc?.status === 'FAILED' && (
                <PremiumButton variant="outline" onClick={() => train.mutate(result.document.id)} isLoading={train.isPending}>
                  Retry training
                </PremiumButton>
              )}
              <PremiumButton variant={liveDoc?.status === 'INDEXED' ? 'primary' : 'ghost'} onClick={handleClose}>
                {liveDoc?.status === 'INDEXED' ? 'Done' : 'Close — continue in background'}
              </PremiumButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </PremiumModal>
  );
};
