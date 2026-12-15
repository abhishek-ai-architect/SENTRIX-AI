import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { api } from '../src/services/api/apiClient';
import { UploadKnowledgeModal } from '../src/features/knowledge/components/UploadKnowledgeModal';
import { KnowledgeStatusBadge, TrainingStepper } from '../src/features/knowledge/components/TrainingProgress';
import { formatBytes, stageIndex, titleFromFilename, validateFile } from '../src/features/knowledge/knowledgeUi';
import type { KnowledgeDocument } from '../src/types';

const baseDoc: KnowledgeDocument = {
  id: 'doc-1',
  title: 'Volt Typhoon research',
  category: 'THREAT_RESEARCH',
  version: '1.0.0',
  source_reference: null,
  content: 'Volt Typhoon exploits CVE-2024-3400.',
  content_preview: 'Volt Typhoon exploits CVE-2024-3400.',
  chunk_count: 0,
  faiss_index_version: 'none',
  is_active: true,
  created_at: '2026-12-14T00:00:00Z',
  updated_at: '2026-12-14T00:00:00Z',
  source_type: 'PDF',
  original_filename: 'volt.pdf',
  mime_type: 'application/pdf',
  file_size_bytes: 2048,
  page_count: 3,
  char_count: 1200,
  token_count: 300,
  uploaded_by: 'admin',
  status: 'DRAFT',
  is_embedded: false,
  training_stage: null,
  training_progress: 0,
  training_error: null,
  entity_count: 0,
  relation_count: 0,
};

function renderModal(onClose = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <UploadKnowledgeModal isOpen onClose={onClose} maxUploadMb={20} />
      </MemoryRouter>
    </QueryClientProvider>
  );
  return onClose;
}

describe('knowledgeUi helpers', () => {
  it('validates file types and size', () => {
    const pdf = new File(['%PDF-1.4'], 'report.pdf', { type: 'application/pdf' });
    expect(validateFile(pdf, 20)).toBeNull();
    expect(validateFile(new File(['x'], 'old.doc'), 20)).toMatch(/Legacy \.doc/);
    expect(validateFile(new File(['x'], 'pic.png'), 20)).toMatch(/Unsupported/);
    expect(validateFile(new File([], 'empty.txt'), 20)).toMatch(/empty/);
    const big = new File(['x'], 'big.pdf');
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
    expect(validateFile(big, 20)).toMatch(/20 MB/);
  });

  it('formats bytes, titles and stages', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(titleFromFilename('apt_29-report_2026.pdf')).toBe('apt 29 report 2026');
    expect(stageIndex('QUEUED')).toBe(-1);
    expect(stageIndex('EMBEDDING')).toBe(1);
    expect(stageIndex('INDEXED')).toBe(6);
    expect(stageIndex('LEARNING')).toBe(3);
  });
});

describe('Training status UI', () => {
  it('shows live percentage while training and the error when failed', () => {
    const { rerender } = render(<KnowledgeStatusBadge status="PROCESSING" progress={42} />);
    expect(screen.getByText(/Training 42%/)).toBeInTheDocument();
    rerender(
      <TrainingStepper doc={{ ...baseDoc, status: 'FAILED', training_stage: 'FAILED', training_error: 'Document too large' }} />
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Document too large');
  });

  it('marks every stage complete when indexed', () => {
    render(<TrainingStepper doc={{ ...baseDoc, status: 'INDEXED', training_stage: 'INDEXED', training_progress: 100 }} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  });
});

describe('UploadKnowledgeModal', () => {
  let resolveUpload: (v: any) => void;
  let progressCb: ((loaded: number, total: number) => void) | undefined;

  beforeEach(() => {
    vi.spyOn(api, 'uploadKnowledgeDocument').mockImplementation((_form, onProgress) => {
      progressCb = onProgress;
      return new Promise((resolve) => (resolveUpload = resolve));
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('requires a title and content before uploading', () => {
    renderModal();
    fireEvent.click(screen.getByRole('tab', { name: /Paste/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Title must be at least 3/);
    expect(api.uploadKnowledgeDocument).not.toHaveBeenCalled();
  });

  it('shows live upload progress, then offers training or draft', async () => {
    const onClose = renderModal();
    const input = screen.getByLabelText('Choose document file') as HTMLInputElement;
    const file = new File(['%PDF-1.4 content'], 'volt_typhoon.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [file] } });
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('volt typhoon');

    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await act(async () => progressCb?.(40, 100));
    // AnimatePresence(mode="wait") mounts the next step after the exit animation.
    const bar = await screen.findByRole('progressbar', { name: 'Upload progress' });
    expect(bar).toHaveAttribute('aria-valuenow', '40');
    expect(screen.getByText('40%')).toBeInTheDocument();

    await act(async () => progressCb?.(100, 100));
    expect(screen.getByText(/Extracting text from document/)).toBeInTheDocument();

    await act(async () => resolveUpload({ document: baseDoc, warnings: ['1 of 3 pages had no extractable text'] }));
    expect(await screen.findByText('Upload complete')).toBeInTheDocument();
    // The header switches immediately; the step body mounts after the exit animation.
    expect(await screen.findByText(/1 of 3 pages/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Start training/ })).toBeInTheDocument();

    // Keep as draft: nothing else is called, modal closes.
    const trainSpy = vi.spyOn(api, 'trainKnowledgeDocument');
    fireEvent.click(screen.getByRole('button', { name: /Keep as draft/ }));
    expect(onClose).toHaveBeenCalled();
    expect(trainSpy).not.toHaveBeenCalled();
  });

  it('starts training and follows pipeline progress until indexed', async () => {
    renderModal();
    fireEvent.click(screen.getByRole('tab', { name: /Paste/ }));
    fireEvent.change(screen.getByLabelText('Content'), { target: { value: 'Volt Typhoon exploits CVE-2024-3400 on firewalls.' } });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Volt notes' } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await act(async () => resolveUpload({ document: { ...baseDoc, source_type: 'TEXT' }, warnings: [] }));

    const trainSpy = vi
      .spyOn(api, 'trainKnowledgeDocument')
      .mockResolvedValue({ document_id: 'doc-1', status: 'QUEUED', dispatched_to: 'celery' });
    vi.spyOn(api, 'getKnowledgeDoc').mockResolvedValue({
      ...baseDoc,
      status: 'INDEXED',
      training_stage: 'INDEXED',
      training_progress: 100,
      chunk_count: 4,
      entity_count: 17,
      relation_count: 23,
    });
    fireEvent.click(await screen.findByRole('button', { name: /Start training/ }));
    await waitFor(() => expect(trainSpy).toHaveBeenCalledWith('doc-1'));
    expect(await screen.findByText('Training knowledge')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('17')).toBeInTheDocument());
    expect(screen.getByText('Graph nodes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
  });

  it('returns to the form with the server error when upload fails', async () => {
    renderModal();
    fireEvent.click(screen.getByRole('tab', { name: /Paste/ }));
    fireEvent.change(screen.getByLabelText('Content'), { target: { value: 'Some duplicate threat research text here.' } });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Dup' } });
    (api.uploadKnowledgeDocument as any).mockRejectedValueOnce(new Error('This content is already in the knowledge base'));
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already in the knowledge base/);
  });
});
