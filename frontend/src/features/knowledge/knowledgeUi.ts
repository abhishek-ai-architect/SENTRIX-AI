import { KnowledgeDocument, KnowledgeStage, KnowledgeStatus } from '@/types';

export const KNOWLEDGE_CATEGORIES: { value: string; label: string }[] = [
  { value: 'THREAT_RESEARCH', label: 'Threat Research' },
  { value: 'THREAT_INTEL', label: 'Threat Intelligence' },
  { value: 'FINDINGS', label: 'Findings / Post-Incident' },
  { value: 'DEFENSIVE_PLAYBOOK', label: 'Defensive Playbook' },
  { value: 'MITRE_TECHNIQUE', label: 'MITRE Technique' },
  { value: 'INCIDENT_POLICY', label: 'Incident Policy' },
];

export const STATUS_META: Record<
  KnowledgeStatus,
  { label: string; className: string; description: string }
> = {
  DRAFT: {
    label: 'Draft',
    className: 'bg-neutral-500/10 text-neutral-300 border-neutral-500/30',
    description: 'Uploaded and text extracted. Not chunked or embedded yet.',
  },
  QUEUED: {
    label: 'Queued',
    className: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
    description: 'Waiting for a pipeline worker.',
  },
  PROCESSING: {
    label: 'Training',
    className: 'bg-indigo-500/10 text-indigo-300 border-indigo-500/30',
    description: 'Chunking, embedding and building the knowledge graph.',
  },
  INDEXED: {
    label: 'Trained',
    className: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
    description: 'Chunks, embeddings and graph nodes are searchable by agents.',
  },
  FAILED: {
    label: 'Failed',
    className: 'bg-red-500/10 text-red-300 border-red-500/30',
    description: 'The pipeline stopped with an error. You can retry training.',
  },
};

/** Ordered pipeline stages shown in the progress stepper. */
export const PIPELINE_STAGES: { key: KnowledgeStage; label: string; hint: string }[] = [
  { key: 'CHUNKING', label: 'Chunk', hint: 'Structure-aware token chunking with sentence overlap' },
  { key: 'EMBEDDING', label: 'Embed', hint: 'Local open-source embedding model (ONNX)' },
  { key: 'EXTRACTING', label: 'Extract', hint: 'Entities & relationships per chunk' },
  { key: 'LEARNING', label: 'Learn', hint: 'Detection patterns: signatures, IOCs, thresholds, watch items' },
  { key: 'GRAPH', label: 'Graph', hint: 'Merge nodes/edges into the knowledge graph' },
  { key: 'INDEXING', label: 'Index', hint: 'Publish dual-level retrieval index' },
];

export function stageIndex(stage?: KnowledgeStage | null): number {
  if (!stage || stage === 'QUEUED') return -1;
  if (stage === 'INDEXED') return PIPELINE_STAGES.length;
  return PIPELINE_STAGES.findIndex((s) => s.key === stage);
}

export function isTraining(doc: Pick<KnowledgeDocument, 'status'>): boolean {
  return doc.status === 'QUEUED' || doc.status === 'PROCESSING';
}

export function canTrain(doc: Pick<KnowledgeDocument, 'status'>): boolean {
  return doc.status === 'DRAFT' || doc.status === 'FAILED' || doc.status === 'INDEXED';
}

export function formatBytes(bytes?: number | null): string {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatNumber(n?: number | null): string {
  return n == null ? '—' : n.toLocaleString('en-US');
}

export const ACCEPTED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.markdown', '.log'];
export const ACCEPT_ATTR = ACCEPTED_EXTENSIONS.join(',');

export function validateFile(file: File, maxMb: number): string | null {
  const name = file.name.toLowerCase();
  if (name.endsWith('.doc')) return 'Legacy .doc is not supported. Save as .docx or PDF.';
  if (!ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return 'Unsupported file type. Use PDF, Word (.docx), .txt or .md.';
  }
  if (file.size === 0) return 'The file is empty.';
  if (file.size > maxMb * 1024 * 1024) return `File exceeds the ${maxMb} MB limit.`;
  return null;
}

export function titleFromFilename(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
