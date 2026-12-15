import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Info,
  Lock,
  Server,
  ShieldCheck,
  Trash2,
  XCircle,
  Sparkles,
  Zap,
} from 'lucide-react';
import { clsx } from 'clsx';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { PremiumCard, PremiumCardBody, PremiumCardFooter, PremiumCardHeader } from '@/components/ui/PremiumCard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';
import type { LlmModel, LlmProvider, LlmSaveTestResult } from '@/types';
import { ApiKeyInput } from './llm/ApiKeyInput';
import { ModelBrowser } from './llm/ModelBrowser';

const PROVIDERS_QUERY_KEY = ['llm', 'providers'] as const;

const SOURCE_LABELS: Record<string, string> = {
  database: 'Settings',
  environment: 'Environment (.env)',
  default: 'Built-in default',
};

function defaultModelFor(provider: LlmProvider): string {
  return provider.config.model ?? provider.models.find((m) => m.recommended)?.id ?? provider.models[0]?.id ?? '';
}

const ProviderStatusBadge: React.FC<{ provider: LlmProvider }> = ({ provider }) => {
  const { config } = provider;
  if (config.is_active) {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-1.5 py-px rounded">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> ACTIVE
      </span>
    );
  }
  if (config.status === 'CONFIGURED') {
    return (
      <span className="text-[10px] font-mono text-indigo-300 bg-indigo-500/10 border border-indigo-500/30 px-1.5 py-px rounded">
        CONFIGURED
      </span>
    );
  }
  if (config.status === 'FAILED') {
    return (
      <span className="text-[10px] font-mono text-red-300 bg-red-500/10 border border-red-500/30 px-1.5 py-px rounded">
        FAILED
      </span>
    );
  }
  return (
    <span className="text-[10px] font-mono text-neutral-500 bg-white/[0.03] border border-white/[0.08] px-1.5 py-px rounded">
      NOT SET
    </span>
  );
};

const providerIcon = (id: string) => {
  if (id === 'mock') return Cpu;
  if (id === 'ollama') return Server;
  if (id === 'groq') return Zap;
  if (id === 'deepseek') return Sparkles;
  return Bot;
};

export const AiModelSettingsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { addToast } = useNotificationStore();
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin');

  const providersQuery = useQuery({ queryKey: PROVIDERS_QUERY_KEY, queryFn: () => api.getLlmProviders() });
  const data = providersQuery.data;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [activate, setActivate] = useState(true);
  const [results, setResults] = useState<Record<string, LlmSaveTestResult>>({});
  const [liveModels, setLiveModels] = useState<Record<string, LlmModel[]>>({});
  const [showLive, setShowLive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Select the active provider on first load.
  useEffect(() => {
    if (data && selectedId === null) setSelectedId(data.active.provider);
  }, [data, selectedId]);

  const provider = useMemo(
    () => data?.providers.find((p) => p.id === selectedId) ?? null,
    [data, selectedId]
  );

  // Reset the form when switching providers.
  useEffect(() => {
    if (!provider) return;
    setModel(defaultModelFor(provider));
    setApiKey('');
    setBaseUrl(provider.config.base_url ?? provider.default_base_url ?? '');
    setShowLive(Boolean(liveModels[provider.id]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider?.id]);

  const saveTest = useMutation({
    mutationFn: (p: LlmProvider) =>
      api.saveAndTestLlmProvider(p.id, {
        model: model.trim(),
        api_key: apiKey.trim() || undefined,
        base_url: p.base_url_configurable ? baseUrl.trim() || undefined : undefined,
        activate,
      }),
    onSuccess: (result) => {
      setResults((prev) => ({ ...prev, [result.provider]: result }));
      queryClient.invalidateQueries({ queryKey: PROVIDERS_QUERY_KEY });
      if (result.success) {
        setApiKey('');
        addToast({ type: 'success', title: 'Provider configured', message: result.message });
      } else {
        addToast({ type: 'error', title: 'Connection test failed', message: result.message, duration: 7000 });
      }
    },
    onError: (err: Error) => addToast({ type: 'error', title: 'Save & test failed', message: err.message }),
  });

  const removeConfig = useMutation({
    mutationFn: (id: string) => api.deleteLlmProviderConfig(id),
    onSuccess: (_void, id) => {
      setResults((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setConfirmDelete(false);
      queryClient.invalidateQueries({ queryKey: PROVIDERS_QUERY_KEY });
      addToast({ type: 'success', title: 'Configuration removed', message: 'Stored model and encrypted API key deleted.' });
    },
    onError: (err: Error) => addToast({ type: 'error', title: 'Remove failed', message: err.message }),
  });

  const loadLive = useMutation({
    mutationFn: (p: LlmProvider) =>
      api.getLiveLlmModels(p.id, {
        api_key: apiKey.trim() || undefined,
        base_url: p.base_url_configurable ? baseUrl.trim() || undefined : undefined,
      }),
    onSuccess: (res) => {
      setLiveModels((prev) => ({ ...prev, [res.provider]: res.models }));
      setShowLive(true);
      addToast({ type: 'info', title: 'Live catalog loaded', message: `${res.count} models available from the provider.` });
    },
    onError: (err: Error) => addToast({ type: 'error', title: 'Live catalog unavailable', message: err.message }),
  });

  if (providersQuery.isError) {
    return (
      <ErrorState
        title="Unable to load AI provider settings"
        message={(providersQuery.error as Error).message}
        onRetry={() => providersQuery.refetch()}
      />
    );
  }

  if (!data || !provider) {
    return (
      <div className="space-y-4 max-w-5xl" aria-busy="true">
        <div className="h-20 rounded-xl bg-white/[0.03] animate-pulse" />
        <div className="h-28 rounded-xl bg-white/[0.03] animate-pulse" />
        <div className="h-96 rounded-xl bg-white/[0.03] animate-pulse" />
      </div>
    );
  }

  const { active } = data;
  const result = results[provider.id];
  const live = liveModels[provider.id];
  const browserModels = showLive && live ? live : provider.models;
  const storedKey = provider.config.api_key_masked;
  const needsKey = provider.requires_api_key && !provider.config.has_api_key && !provider.env_key_detected && !apiKey.trim();
  const canSubmit = isAdmin && model.trim().length > 0 && !needsKey && !saveTest.isPending;
  const isMock = provider.id === 'mock';

  return (
    <form
      className="space-y-6 max-w-5xl"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit) saveTest.mutate(provider);
      }}
    >
      {/* Active runtime summary */}
      <PremiumCard>
        <PremiumCardBody className="flex flex-wrap items-center justify-between gap-4 py-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-neutral-500 font-semibold">Active inference runtime</div>
              <div className="text-sm font-semibold text-white">
                {active.provider_name}
                <span className="ml-2 font-mono text-xs text-neutral-400">{active.model}</span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-neutral-400 bg-white/[0.04] border border-white/[0.08] px-2 py-0.5 rounded">
              Source: <strong className="text-neutral-200">{SOURCE_LABELS[active.source] ?? active.source}</strong>
            </span>
            {active.api_key_masked && (
              <span className="font-mono text-neutral-300 bg-white/[0.04] border border-white/[0.08] px-2 py-0.5 rounded">
                {active.api_key_masked}
              </span>
            )}
            <span className="text-neutral-400 bg-white/[0.04] border border-white/[0.08] px-2 py-0.5 rounded">
              Gateway: <strong className="text-neutral-200">LiteLLM</strong>
            </span>
          </div>
        </PremiumCardBody>
      </PremiumCard>

      {!isAdmin && (
        <div className="flex items-start gap-2 p-3 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] text-xs text-amber-200">
          <Lock className="w-4 h-4 shrink-0 mt-px" />
          Read-only view. Only administrators can change AI providers or API keys.
        </div>
      )}

      {/* Provider selection */}
      <div>
        <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-400 mb-2">Inference provider</h3>
        <div role="radiogroup" aria-label="Inference provider" className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
          {data.providers.map((p) => {
            const Icon = providerIcon(p.id);
            const selected = p.id === provider.id;
            return (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => setSelectedId(p.id)}
                className={clsx(
                  'text-left p-3 rounded-xl border transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/70',
                  selected
                    ? 'border-indigo-500/50 bg-indigo-600/[0.1]'
                    : 'border-white/[0.07] bg-[#12151E] hover:border-white/[0.15]'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 min-w-0">
                    <Icon className={clsx('w-4 h-4 shrink-0', selected ? 'text-indigo-300' : 'text-neutral-500')} />
                    <span className="text-xs font-semibold text-white truncate">{p.name}</span>
                  </span>
                  <ProviderStatusBadge provider={p} />
                </div>
                <div className="text-[11px] text-neutral-500 mt-1.5 line-clamp-2">
                  {p.config.model ? <span className="font-mono">{p.config.model}</span> : p.free_tier_note}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Provider configuration */}
      <PremiumCard>
        <PremiumCardHeader>
          <div>
            <h3 className="text-xs font-semibold tracking-wider uppercase text-neutral-200">Configure {provider.name}</h3>
            <p className="text-[11px] text-neutral-500 mt-0.5 normal-case tracking-normal">{provider.description}</p>
          </div>
          {provider.api_key_url && (
            <a
              href={provider.api_key_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200 shrink-0"
            >
              Get API key <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </PremiumCardHeader>

        <PremiumCardBody className="space-y-5">
          {provider.free_tier_note && (
            <div className="flex items-start gap-2 text-[11px] text-neutral-300 p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.06]">
              <Info className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-px" />
              {provider.free_tier_note}
            </div>
          )}

          {!isMock && (
            <ModelBrowser
              models={browserModels}
              selectedId={model}
              onSelect={setModel}
              disabled={!isAdmin}
              liveCatalog={
                provider.supports_live_catalog && isAdmin
                  ? {
                      loading: loadLive.isPending,
                      loaded: Boolean(live),
                      count: live?.length ?? 0,
                      onLoad: () => loadLive.mutate(provider),
                      showingLive: showLive && Boolean(live),
                      onToggle: setShowLive,
                    }
                  : undefined
              }
            />
          )}

          {!isMock && (
            <div>
              <label htmlFor="llm-model-id" className="block text-xs font-medium text-neutral-300 mb-1.5">
                Model identifier
              </label>
              <input
                id="llm-model-id"
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                disabled={!isAdmin}
                spellCheck={false}
                placeholder="Select above or type any model ID supported by the provider"
                className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 font-mono rounded-lg p-2.5 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
              />
            </div>
          )}

          {isMock && (
            <p className="text-xs text-neutral-400">
              Generates schema-valid triage, investigation and response JSON grounded in the FAISS knowledge base, with no
              network calls. It also serves as the automatic fallback whenever a cloud provider call fails.
            </p>
          )}

          {provider.requires_api_key && (
            <ApiKeyInput
              label={`${provider.name} API key`}
              value={apiKey}
              onChange={setApiKey}
              disabled={!isAdmin}
              placeholder={storedKey ? `${storedKey}  (stored, leave blank to keep)` : provider.api_key_placeholder}
              hint={
                storedKey ? (
                  <>Stored encrypted (Fernet). Enter a new key only to replace it.</>
                ) : provider.env_key_detected ? (
                  <>A key was found in the server environment. Leave blank to use it, or enter one to store it here.</>
                ) : (
                  <>Encrypted at rest and never shown again in full after saving.</>
                )
              }
            />
          )}

          {provider.base_url_configurable && (
            <div>
              <label htmlFor="llm-base-url" className="block text-xs font-medium text-neutral-300 mb-1.5">
                Endpoint URL
              </label>
              <input
                id="llm-base-url"
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                disabled={!isAdmin}
                placeholder={provider.default_base_url ?? 'http://localhost:11434'}
                className="w-full bg-[#181D29] border border-white/[0.08] text-xs text-neutral-200 font-mono rounded-lg p-2.5 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
              />
              <p className="text-[11px] text-neutral-500 mt-1">
                {provider.id === 'deepseek' ? (
                  <>
                    Official API: <code className="font-mono">https://api.deepseek.com</code>. For another OpenAI-compatible host, enter its base URL, the part before{' '}
                    <code className="font-mono">/chat/completions</code> (for example <code className="font-mono">https://host.example/api/v1</code>).
                  </>
                ) : (
                  <>From inside Docker, use <code className="font-mono">host.docker.internal</code> to reach Ollama on the host.</>
                )}
              </p>
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer select-none w-fit">
            <input
              type="checkbox"
              checked={activate}
              onChange={(e) => setActivate(e.target.checked)}
              disabled={!isAdmin}
              className="accent-indigo-500 w-3.5 h-3.5"
            />
            Make this the active provider after a successful test
          </label>

          {/* Result panel */}
          {result && (
            <div
              role="status"
              aria-live="polite"
              className={clsx(
                'p-3.5 rounded-xl border text-xs',
                result.success ? 'border-emerald-500/30 bg-emerald-500/[0.06]' : 'border-red-500/30 bg-red-500/[0.06]'
              )}
            >
              <div className="flex items-start gap-2">
                {result.success ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-px" />
                ) : (
                  <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-px" />
                )}
                <div className="space-y-1.5 min-w-0">
                  <div className={clsx('font-semibold', result.success ? 'text-emerald-200' : 'text-red-200')}>
                    {result.success ? 'Configured successfully' : 'Connection test failed'}
                    {result.error_kind && <span className="ml-2 font-mono text-[10px] opacity-80">{result.error_kind}</span>}
                  </div>
                  <div className="text-neutral-300 break-words">{result.message}</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-neutral-400">
                    <span>
                      Model: <span className="font-mono text-neutral-200">{result.model}</span>
                    </span>
                    {result.api_key_masked && (
                      <span>
                        Key: <span className="font-mono text-neutral-200">{result.api_key_masked}</span>
                      </span>
                    )}
                    {result.latency_ms !== null && (
                      <span>
                        Latency: <span className="font-mono text-neutral-200">{result.latency_ms} ms</span>
                      </span>
                    )}
                    {result.success && <span>{result.is_active ? 'Active provider' : 'Saved, not active'}</span>}
                  </div>
                  {result.success && result.response_preview && (
                    <div className="text-[11px] text-neutral-400">
                      Model reply: <span className="font-mono text-neutral-200">{result.response_preview}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {!result && provider.config.last_error && provider.config.status === 'FAILED' && (
            <div className="flex items-start gap-2 p-3 rounded-lg border border-red-500/20 bg-red-500/[0.04] text-[11px] text-red-200">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
              Last test failed: {provider.config.last_error}
            </div>
          )}
        </PremiumCardBody>

        <PremiumCardFooter className="flex-wrap gap-3">
          <div className="text-[11px] text-neutral-500">
            {provider.config.last_tested_at ? (
              <>
                Last tested {new Date(provider.config.last_tested_at).toLocaleString()}
                {provider.config.last_test_latency_ms !== null && ` (${provider.config.last_test_latency_ms} ms)`}
              </>
            ) : (
              <>
                Vector store: <strong className="text-neutral-300">FAISS (embedded disk)</strong>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && provider.config.status !== 'NOT_CONFIGURED' && (
              <PremiumButton
                type="button"
                size="sm"
                variant="ghost"
                leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={() => setConfirmDelete(true)}
              >
                Remove
              </PremiumButton>
            )}
            <PremiumButton
              type="submit"
              size="sm"
              variant="primary"
              disabled={!canSubmit}
              isLoading={saveTest.isPending}
              leftIcon={<Zap className="w-3.5 h-3.5" />}
            >
              {saveTest.isPending ? 'Testing connection...' : isMock ? 'Activate offline engine' : 'Save & Test'}
            </PremiumButton>
          </div>
        </PremiumCardFooter>
      </PremiumCard>

      <ConfirmDialog
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => removeConfig.mutate(provider.id)}
        isLoading={removeConfig.isPending}
        isDestructive
        title={`Remove ${provider.name} configuration?`}
        description={
          provider.config.is_active
            ? 'This provider is currently active. Removing it deletes the encrypted API key, and inference falls back to the environment configuration or the offline heuristic engine.'
            : 'The stored model and encrypted API key for this provider will be deleted.'
        }
        confirmLabel="Remove configuration"
      />
    </form>
  );
};
