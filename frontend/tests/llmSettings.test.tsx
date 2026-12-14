import React, { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ApiKeyInput } from '../src/features/settings/llm/ApiKeyInput';
import { ModelBrowser } from '../src/features/settings/llm/ModelBrowser';
import {
  estimateInvestigationCost,
  formatContext,
  formatCost,
} from '../src/features/settings/llm/llmFormat';
import type { LlmModel } from '../src/types';

const model = (over: Partial<LlmModel>): LlmModel => ({
  id: 'x/model',
  name: 'Model',
  context_window: 131072,
  input_cost_per_m: 0.1,
  output_cost_per_m: 0.5,
  tier: 'budget',
  capabilities: ['json_mode'],
  recommended: false,
  description: '',
  source: 'catalog',
  ...over,
});

const MODELS: LlmModel[] = [
  model({ id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B (free)', tier: 'free', input_cost_per_m: 0, output_cost_per_m: 0, capabilities: ['json_mode', 'tools'], recommended: true }),
  model({ id: 'nvidia/nemotron-ultra:free', name: 'Nemotron Ultra (free)', tier: 'free', input_cost_per_m: 0, output_cost_per_m: 0, capabilities: ['reasoning'] }),
  model({ id: 'openai/gpt-6-luna', name: 'GPT-6 Luna', tier: 'budget', capabilities: ['json_mode', 'vision'] }),
  model({ id: 'openai/gpt-6.2-sol', name: 'GPT-6.2 Sol', tier: 'premium', input_cost_per_m: 2, output_cost_per_m: 10 }),
];

describe('llmFormat helpers', () => {
  it('formats cost, free and unknown pricing', () => {
    expect(formatCost(MODELS[0])).toBe('Free');
    expect(formatCost(MODELS[2])).toBe('$0.10 in / $0.50 out');
    expect(formatCost(model({ input_cost_per_m: null, output_cost_per_m: null }))).toBe('Pricing n/a');
  });

  it('formats context windows', () => {
    expect(formatContext(1_000_000)).toBe('1M ctx');
    expect(formatContext(262144)).toBe('262K ctx');
    expect(formatContext(null)).toBeNull();
  });

  it('estimates per-investigation cost', () => {
    expect(estimateInvestigationCost(MODELS[0])).toBe('$0 per investigation');
    // 3 * (2500*0.1 + 700*0.5) / 1e6 = 0.0018
    expect(estimateInvestigationCost(MODELS[2])).toBe('~$0.0018 per investigation');
  });
});

describe('ApiKeyInput', () => {
  it('masks the key by default and toggles visibility', () => {
    const Harness = () => {
      const [v, setV] = useState('sk-or-v1-secret');
      return <ApiKeyInput label="OpenRouter API key" value={v} onChange={setV} />;
    };
    render(<Harness />);
    const input = screen.getByLabelText('OpenRouter API key') as HTMLInputElement;
    expect(input.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: /show api key/i }));
    expect(input.type).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: /hide api key/i }));
    expect(input.type).toBe('password');
  });
});

describe('ModelBrowser', () => {
  const renderBrowser = () => {
    let selected = '';
    const Harness = () => {
      const [sel, setSel] = useState('');
      selected = sel;
      return <ModelBrowser models={MODELS} selectedId={sel} onSelect={setSel} />;
    };
    render(<Harness />);
    return () => selected;
  };

  it('filters by cost tier', () => {
    renderBrowser();
    const list = screen.getByRole('radiogroup', { name: /available models/i });
    expect(within(list).getAllByRole('radio')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: /^free/i }));
    const radios = within(list).getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(within(list).queryByText('GPT-6 Luna')).toBeNull();
  });

  it('filters by capability and search, and selects a model', () => {
    const getSelected = renderBrowser();
    fireEvent.click(screen.getByRole('button', { name: 'JSON' }));
    const list = screen.getByRole('radiogroup', { name: /available models/i });
    // Gemma, Luna and Sol (default fixture) support JSON; Nemotron does not.
    expect(within(list).getAllByRole('radio')).toHaveLength(3);
    expect(within(list).queryByText('Nemotron Ultra (free)')).toBeNull();
    fireEvent.change(screen.getByLabelText(/search models/i), { target: { value: 'luna' } });
    const radios = within(list).getAllByRole('radio');
    expect(radios).toHaveLength(1);
    fireEvent.click(radios[0]);
    expect(getSelected()).toBe('openai/gpt-6-luna');
    expect(radios[0]).toHaveAttribute('aria-checked', 'true');
  });

  it('shows recommended badge and pricing', () => {
    renderBrowser();
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(screen.getByText('$2.00 in / $10.00 out')).toBeInTheDocument();
  });
});
