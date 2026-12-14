import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../src/services/api/apiClient';
import { useAuthStore } from '../src/stores/authStore';
import { KnowledgePage } from '../src/features/knowledge/KnowledgePage';
import { LearnedDetectionsPage } from '../src/features/knowledge/detections/LearnedDetectionsPage';
import type { KnowledgeDocument, KnowledgeStats, LearningSummary, ThreatPattern } from '../src/types';

const doc = (over: Partial<KnowledgeDocument>): KnowledgeDocument => ({
  id: 'doc_mitre_t1110', title: 'MITRE ATT&CK T1110: Brute Force', category: 'MITRE_TECHNIQUE', version: '1.0.0',
  content_preview: 'Brute force...', chunk_count: 3, faiss_index_version: 'v', is_active: true,
  created_at: '2026-12-14T00:00:00Z', updated_at: '2026-12-14T00:00:00Z', source_type: 'SEEDED', char_count: 100,
  token_count: 40, uploaded_by: 'system', status: 'INDEXED', is_embedded: true, training_progress: 100,
  entity_count: 12, relation_count: 9, pattern_count: 9, ...over,
});

const stats = {
  documents_total: 2, documents_by_status: { DRAFT: 0, QUEUED: 0, PROCESSING: 0, INDEXED: 2, FAILED: 0 },
  chunks: 6, entities: 20, relations: 15, patterns: 18, embedding_model: 'ibm/granite', embedding_dimension: 384,
  embedding_backend: 'fastembed-onnx', index: { version: 'v', chunks: 6, entities: 20, relations: 15, built_at: 0 },
  chunk_token_size: 512, chunk_overlap_tokens: 64, max_upload_mb: 20,
} as KnowledgeStats;

const pattern = (over: Partial<ThreatPattern>): ThreatPattern => ({
  id: 'p1', document_id: 'doc_mitre_t1190', document_title: 'MITRE ATT&CK T1190', kind: 'SIGNATURE',
  name: 'SQL tautology (OR 1=1)', pattern: "'\\s*or\\s*'?\\d+", match_field: 'query', category: 'INITIAL_ACCESS',
  mitre_technique: 'T1190', severity: 'CRITICAL', event_type: 'SQL_INJECTION', rationale: 'Vetted detection.',
  evidence: 'The document discusses SQL injection.', learned_by: 'heuristic', status: 'ACTIVE', confidence: 0.82,
  prior_confidence: 0.75, hits: 140, true_positives: 3, false_positives: 0, created_at: '2026-12-14T00:00:00Z',
  updated_at: '2026-12-14T00:00:00Z', ...over,
});

const summary: LearningSummary = {
  total: 2, documents: 2, by_kind: { SIGNATURE: 1, WATCH: 1 }, by_status: { ACTIVE: 2, DISABLED: 0, NOISY: 0 },
  hits: 140, true_positives: 3, false_positives: 0,
  techniques: [{ technique: 'T1190', category: 'INITIAL_ACCESS', patterns: 2, kinds: { SIGNATURE: 1, WATCH: 1 }, hits: 140 }],
  live_matcher: { active: 1, by_kind: { SIGNATURE: 1, WATCH: 1 } },
};

function renderWith(ui: React.ReactElement, role = 'admin') {
  useAuthStore.setState({ user: { id: 'u1', username: 'admin', role } as never });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

afterEach(() => vi.restoreAllMocks());

describe('Knowledge page deletion', () => {
  it('lets an admin delete seeded documents and wipe everything behind a typed confirmation', async () => {
    vi.spyOn(api, 'getKnowledgeDocs').mockResolvedValue([doc({}), doc({ id: 'u1', title: 'Uploaded', source_type: 'PDF', uploaded_by: 'admin' })]);
    vi.spyOn(api, 'getKnowledgeStats').mockResolvedValue(stats);
    const wipe = vi.spyOn(api, 'deleteAllKnowledge').mockResolvedValue({ documents: 2, chunks: 6, entities: 20, relations: 15, patterns: 18 });
    renderWith(<KnowledgePage />);

    expect(await screen.findByRole('button', { name: 'Delete MITRE ATT&CK T1110: Brute Force' })).toBeInTheDocument();
    expect(screen.getAllByText(/9 detections/)).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Delete all' }));
    const confirm = screen.getByRole('button', { name: 'Delete everything' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Type DELETE ALL to confirm'), { target: { value: 'DELETE ALL' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(wipe).toHaveBeenCalled());
    expect(await screen.findByText(/Knowledge base cleared: 2 documents/)).toHaveTextContent('18 learned patterns');
  });

  it('hides delete-all and seeded deletes from analysts', async () => {
    vi.spyOn(api, 'getKnowledgeDocs').mockResolvedValue([doc({})]);
    vi.spyOn(api, 'getKnowledgeStats').mockResolvedValue(stats);
    renderWith(<KnowledgePage />, 'analyst');
    await screen.findByText('MITRE ATT&CK T1110: Brute Force');
    expect(screen.queryByRole('button', { name: 'Delete all' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete MITRE/ })).not.toBeInTheDocument();
  });
});

describe('LearnedDetectionsPage', () => {
  it('lists learned patterns, toggles them and tests a log line', async () => {
    vi.spyOn(api, 'getLearningSummary').mockResolvedValue(summary);
    vi.spyOn(api, 'getLearnedPatterns').mockResolvedValue([
      pattern({}),
      pattern({ id: 'w1', kind: 'WATCH', name: 'SQL injection: check for 500s', pattern: 'Check for 500 responses.', hits: 0 }),
    ]);
    const update = vi.spyOn(api, 'updateLearnedPattern').mockResolvedValue(pattern({ status: 'DISABLED' }));
    const probe = vi.spyOn(api, 'testLearnedPatterns').mockResolvedValue({
      detections: [{ pattern_id: 'p1', name: 'SQL tautology (OR 1=1)', kind: 'SIGNATURE', category: 'INITIAL_ACCESS',
                     mitre_technique: 'T1190', severity: 'CRITICAL', event_type: 'SQL_INJECTION', confidence: 0.82, matched: "' or '1" }],
      patterns_evaluated: 1, note: 'Thresholds are not evaluated here.',
    });
    renderWith(<LearnedDetectionsPage />);

    const table = await screen.findByRole('table');
    expect(within(table).getByText('SQL tautology (OR 1=1)')).toBeInTheDocument();
    expect(within(table).getAllByText('82%')).toHaveLength(2);
    expect(within(table).getByText('140')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    expect(within(table).queryByText('SQL tautology (OR 1=1)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All' }));

    fireEvent.click(screen.getByRole('switch', { name: 'Disable SQL tautology (OR 1=1)' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('p1', 'DISABLED'));

    fireEvent.click(screen.getByRole('button', { name: 'Run detections' }));
    await waitFor(() => expect(probe).toHaveBeenCalled());
    expect(await screen.findByText('1 of 1 patterns fired')).toBeInTheDocument();
  });
});
