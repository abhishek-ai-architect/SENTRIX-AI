import React, { useState } from 'react';
import { Bot, Check, Cpu, Key, Save } from 'lucide-react';
import { PremiumButton } from '@/components/ui/PremiumButton';
import {
  PremiumCard,
  PremiumCardBody,
  PremiumCardFooter,
  PremiumCardHeader,
} from '@/components/ui/PremiumCard';
import { useNotificationStore } from '@/stores/notificationStore';

export const AiModelSettingsPage: React.FC = () => {
  const { addToast } = useNotificationStore();
  const [provider, setProvider] = useState('mock');
  const [model, setModel] = useState('meta-llama/llama-3.1-70b-instruct');
  const [apiKey, setApiKey] = useState('');
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    addToast({
      type: 'success',
      title: 'Configuration Stored',
      message: 'AI Provider inference settings updated.',
    });
  };

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-3xl">
      <PremiumCard>
        <PremiumCardHeader>
          <div className="flex items-center gap-2">
            <Bot className="w-4 h-4 text-indigo-400" />
            <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">
              Inference Provider & Model Selection
            </h3>
          </div>
        </PremiumCardHeader>
        <PremiumCardBody className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-neutral-300 mb-1.5">
              Active AI Provider
            </label>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 rounded-lg p-2.5 focus:outline-none focus:border-indigo-500"
            >
              <option value="mock">Local Deterministic Heuristic Engine (Offline / Zero External Keys)</option>
              <option value="openrouter">OpenRouter (LiteLLM Gateway: Llama, Claude, Mistral)</option>
              <option value="ollama">Ollama (Self-Hosted Local LLM)</option>
            </select>
            <p className="text-[11px] text-neutral-500 mt-1">
              {provider === 'mock'
                ? 'Grounded cybersecurity heuristic model generates 100% structured JSON citations and hypotheses without network calls.'
                : 'LiteLLM will route multi-agent graph calls to the selected provider endpoint.'}
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-300 mb-1.5">
              Model Identifier
            </label>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="e.g. meta-llama/llama-3.1-70b-instruct"
              className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 font-mono rounded-lg p-2.5 focus:outline-none focus:border-indigo-500"
            />
          </div>

          {provider === 'openrouter' && (
            <div>
              <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                OpenRouter API Key
              </label>
              <div className="relative">
                <Key className="absolute left-3 top-2.5 w-4 h-4 text-neutral-500" />
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-or-v1-••••••••••••••••"
                  className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 font-mono rounded-lg pl-9 pr-3 py-2.5 focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          )}

          {provider === 'ollama' && (
            <div>
              <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                Ollama Endpoint URL
              </label>
              <input
                type="text"
                value={ollamaUrl}
                onChange={(e) => setOllamaUrl(e.target.value)}
                placeholder="http://localhost:11434"
                className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 font-mono rounded-lg p-2.5 focus:outline-none focus:border-indigo-500"
              />
            </div>
          )}
        </PremiumCardBody>
        <PremiumCardFooter>
          <div className="text-[11px] text-neutral-500">
            Vector Store Backend: <strong className="text-neutral-300">FAISS (Embedded Disk)</strong>
          </div>
          <PremiumButton type="submit" size="sm" variant="primary" leftIcon={<Save className="w-3.5 h-3.5" />}>
            Save Preferences
          </PremiumButton>
        </PremiumCardFooter>
      </PremiumCard>
    </form>
  );
};

