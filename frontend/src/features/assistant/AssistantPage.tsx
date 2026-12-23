import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { clsx } from 'clsx';
import {
  BookOpen,
  Bot,
  CalendarRange,
  CheckCircle2,
  Cpu,
  ExternalLink,
  MessageSquare,
  Plus,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  User as UserIcon,
  Zap,
} from 'lucide-react';
import { Markdown } from '@/components/ui/Markdown';
import { api } from '@/services/api/apiClient';
import { useNotificationStore } from '@/stores/notificationStore';
import type { AssistantBlock, ChatMessage, ChatStreamEvent } from '@/types';
import { AssistantBlocks, type BlockHandlers } from './AssistantBlocks';

const SUGGESTIONS = [
  { icon: ShieldAlert, text: 'What were the latest detected incidents?' },
  { icon: BookOpen, text: 'Which attacks has SENTRIX learned, and when do they usually occur?' },
  { icon: CalendarRange, text: 'Show incidents by threat for a date range' },
  { icon: Sparkles, text: 'How do I contain the latest incident?' },
];

/** Shown until the first words of the answer arrive: what the server is doing right now. */
const Thinking: React.FC<{ status: string }> = ({ status }) => (
  <div className="flex gap-3 items-start" role="status" aria-live="polite">
    <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center text-on-accent shrink-0 animate-pulse"><Bot className="w-4 h-4" /></div>
    <div className="rounded-2xl rounded-tl-sm border border-white/[0.08] bg-raised px-4 py-2.5 text-[12px] text-neutral-300 flex items-center gap-2.5">
      <span className="flex gap-1">{[0, 1, 2].map((i) => <span key={i} className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-bounce" style={{ animationDelay: `${i * 120}ms` }} />)}</span>
      {status}…
    </div>
  </div>
);

interface Pending {
  content: string;
  answer: boolean;
  status: string;
  text: string;
  blocks: AssistantBlock[];
}

const minutesAgo = (epochSeconds?: number) => {
  if (!epochSeconds) return '';
  const m = Math.max(0, Math.round((Date.now() / 1000 - epochSeconds) / 60));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

export const AssistantPage: React.FC = () => {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { addToast } = useNotificationStore();
  const [activeSessionId, setActiveSessionId] = useState<string | null>(sessionId || null);
  const [inputText, setInputText] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (sessionId && sessionId !== activeSessionId) setActiveSessionId(sessionId);
  }, [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: sessions = [] } = useQuery({ queryKey: ['chatSessions'], queryFn: () => api.getChatSessions() });
  useEffect(() => {
    if (!activeSessionId && sessions.length > 0) {
      setActiveSessionId(sessions[0].id);
      navigate(`/assistant/${sessions[0].id}`, { replace: true });
    }
  }, [sessions, activeSessionId, navigate]);

  const { data: messages = [] } = useQuery({
    queryKey: ['chatMessages', activeSessionId],
    queryFn: () => (activeSessionId ? api.getChatMessages(activeSessionId) : Promise.resolve([] as ChatMessage[])),
    enabled: !!activeSessionId,
  });

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
  }, [messages.length, !!pending]);
  // follow the answer while it is being written
  useEffect(() => {
    if (pending) endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [pending?.text.length, pending?.blocks.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // answers given to question blocks, by assistant message id
  const answers = useMemo(() => {
    const out: Record<string, Record<string, string>> = {};
    for (const m of messages) {
      const to = m.meta?.reply_to;
      if (m.role === 'user' && to && m.meta?.answers) {
        out[to] = { ...(out[to] ?? {}) };
        for (const k of Object.keys(m.meta.answers)) out[to][k] = m.content;
      }
    }
    return out;
  }, [messages]);
  const lastAssistantId = [...messages].reverse().find((m) => m.role === 'assistant')?.id;
  const activeTitle = sessions.find((s) => s.id === activeSessionId)?.title;
  const lastModel = [...messages].reverse().find((m) => m.role === 'assistant' && m.model)?.model;

  const ensureSession = async () => {
    if (activeSessionId) return activeSessionId;
    const s = await api.createChatSession('New SOC Investigation');
    setActiveSessionId(s.id);
    navigate(`/assistant/${s.id}`, { replace: true });
    return s.id;
  };

  const send = useCallback(
    async (content: string, answer?: { answers: Record<string, unknown>; reply_to: string }) => {
      const text = content.trim();
      if (!text || pending) return;
      setPending({ content: text, answer: !!answer, status: 'Reading the live SOC data', text: '', blocks: [] });
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let sid: string | null = null;
      const got: { user: ChatMessage | null; done: ChatMessage | null; failure: string | null } = { user: null, done: null, failure: null };
      const onEvent = (ev: ChatStreamEvent) => {
        if (ev.type === 'start') got.user = ev.user_message;
        else if (ev.type === 'status') setPending((p) => p && { ...p, status: ev.text });
        else if (ev.type === 'delta') setPending((p) => p && { ...p, text: p.text + ev.text });
        else if (ev.type === 'blocks') setPending((p) => p && { ...p, blocks: ev.blocks });
        else if (ev.type === 'done') got.done = ev.message;
        else if (ev.type === 'error') got.failure = ev.message;
      };
      try {
        sid = await ensureSession();
        await api.streamChatMessage(sid, text, onEvent, { answer, signal: ctrl.signal });
        if (got.done) {
          const saved = [got.user, got.done].filter((m): m is ChatMessage => !!m);
          qc.setQueryData<ChatMessage[]>(['chatMessages', sid], (old) => [...(old ?? []), ...saved]);
        } else {
          throw new Error(got.failure || 'The answer was cut off. Try again.');
        }
      } catch (err) {
        if (ctrl.signal.aborted) {
          addToast({ type: 'info', title: 'Stopped', message: 'The answer was not saved.' });
        } else {
          addToast({ type: 'error', title: 'The assistant could not answer', message: (err as Error).message || 'Try again.' });
        }
        if (!answer) setInputText((t) => t || text);
      } finally {
        abortRef.current = null;
        setPending(null);
        if (sid) {
          qc.invalidateQueries({ queryKey: ['chatMessages', sid] });
          qc.invalidateQueries({ queryKey: ['chatSessions'] });
        }
        inputRef.current?.focus();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pending, activeSessionId],
  );
  const stop = () => abortRef.current?.abort();

  const handlers: BlockHandlers = {
    busy: !!pending,
    onPrompt: (t) => send(t),
    onAnswer: (messageId, questionId, value, label) => send(label, { answers: { [questionId]: value }, reply_to: messageId }),
  };

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const t = inputText;
    setInputText('');
    send(t);
  };

  const newSession = async () => {
    try {
      const s = await api.createChatSession('New SOC Investigation');
      await qc.invalidateQueries({ queryKey: ['chatSessions'] });
      setActiveSessionId(s.id);
      navigate(`/assistant/${s.id}`);
    } catch (err) {
      addToast({ type: 'error', title: 'Could not start a conversation', message: (err as Error).message });
    }
  };

  return (
    <div className="h-[calc(100vh-8rem)] flex border border-white/[0.08] rounded-2xl overflow-hidden bg-panel shadow-2xl">
      <aside className="w-64 border-r border-white/[0.07] bg-panel-2 flex flex-col shrink-0" aria-label="Conversations">
        <div className="p-3 border-b border-white/[0.06]">
          <button type="button" onClick={newSession} className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-2 text-[12px] font-semibold text-on-accent">
            <Plus className="w-4 h-4" /> New conversation
          </button>
        </div>
        <div className="flex-1 p-2 space-y-0.5 overflow-y-auto">
          {sessions.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => { setActiveSessionId(s.id); navigate(`/assistant/${s.id}`); }}
              className={clsx('w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-[12px] transition-colors',
                s.id === activeSessionId ? 'bg-indigo-600/20 text-indigo-200 border border-indigo-500/30' : 'text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.03] border border-transparent')}
              aria-current={s.id === activeSessionId}
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate flex-1">{s.title}</span>
            </button>
          ))}
          {sessions.length === 0 && <p className="p-4 text-center text-[11.5px] text-neutral-500">No conversations yet.</p>}
        </div>
        <div className="p-3 border-t border-white/[0.05] text-[10.5px] text-neutral-500 space-y-1">
          <div className="flex items-center justify-between"><span>Live SOC data</span><span className="text-emerald-400">connected</span></div>
          <div className="flex items-center justify-between"><span>Knowledge graph</span><span className="text-emerald-400">Graph RAG</span></div>
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="px-5 py-3 border-b border-white/[0.06] flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center"><Bot className="w-4 h-4 text-indigo-300" /></div>
          <div className="min-w-0">
            <h2 className="text-[13px] font-semibold text-white truncate">{activeTitle || 'SOC Assistant'}</h2>
            <p className="text-[10.5px] text-neutral-500">Knows your live incidents, the attacks SENTRIX learned and your knowledge base</p>
          </div>
          {lastModel && <span className="ml-auto inline-flex items-center gap-1 rounded-md border border-white/[0.08] px-2 py-0.5 text-[10px] font-mono text-neutral-400" title="Model that wrote the last answer"><Cpu className="w-3 h-3" />{lastModel}</span>}
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5" aria-live="polite">
          {messages.length === 0 && !pending && (
            <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto">
              <div className="w-12 h-12 rounded-2xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-300 mb-3"><Sparkles className="w-6 h-6" /></div>
              <h3 className="text-[15px] font-semibold text-white">What do you want to know?</h3>
              <p className="text-[12px] text-neutral-400 mt-1.5 leading-relaxed">Answers come with live charts, incident tables and attack cards. When your question is open, the assistant asks you to choose (dates, incidents, options) instead of guessing.</p>
              <div className="grid sm:grid-cols-2 gap-2 w-full mt-6 text-left">
                {SUGGESTIONS.map(({ icon: Icon, text }) => (
                  <button key={text} type="button" onClick={() => send(text)} className="group p-3 rounded-xl bg-black/25 border border-white/[0.07] hover:border-indigo-500/40 text-[12px] text-neutral-300 hover:text-white transition-colors flex gap-2.5">
                    <Icon className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" /> {text}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => {
            if (m.role === 'user') {
              const isAnswer = !!m.meta?.reply_to;
              return (
                <div key={m.id} className="flex gap-3 justify-end">
                  <div className={clsx('max-w-[70%] rounded-2xl rounded-tr-sm px-4 py-2.5 text-[12.5px] leading-relaxed', isAnswer ? 'bg-emerald-600/20 border border-emerald-500/30 text-emerald-50' : 'bg-indigo-600 text-on-accent')}>
                    {isAnswer && <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wide text-emerald-300 mr-1.5"><CheckCircle2 className="w-3 h-3" />Answer</span>}
                    <span className="whitespace-pre-wrap">{m.content}</span>
                  </div>
                  <div className="w-7 h-7 rounded-lg bg-raised border border-white/[0.1] flex items-center justify-center text-neutral-300 shrink-0"><UserIcon className="w-4 h-4" /></div>
                </div>
              );
            }
            return (
              <div key={m.id} className="flex gap-3">
                <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center text-on-accent shrink-0 shadow-md"><Bot className="w-4 h-4" /></div>
                <article className="flex-1 min-w-0 max-w-4xl" aria-label="Assistant answer">
                  {m.blocks?.length ? (
                    <AssistantBlocks blocks={m.blocks} messageId={m.id} answers={answers[m.id] ?? {}} handlers={handlers} isLatest={m.id === lastAssistantId} />
                  ) : (
                    <div className="rounded-2xl rounded-tl-sm border border-white/[0.08] bg-raised p-4"><Markdown text={m.content} /></div>
                  )}
                  {m.meta?.cached && (
                    <p className="mt-2 inline-flex items-center gap-1.5 text-[10.5px] text-neutral-500" title={m.meta.cached_question ? `Same meaning as: “${m.meta.cached_question}”` : undefined}>
                      <Zap className="w-3 h-3 text-amber-300" />
                      Saved answer to the same question{m.meta.cached_at ? ` (${minutesAgo(m.meta.cached_at)})` : ''}; tables and evidence are live.
                    </p>
                  )}
                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] uppercase tracking-wide text-neutral-500">Sources</span>
                      {m.citations.map((c, i) => (
                        <a key={i} href={`/knowledge/${c.document_id || ''}`} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/30 border border-white/[0.08] text-[10.5px] text-indigo-300 hover:text-white">
                          {c.title || 'Knowledge document'} <ExternalLink className="w-2.5 h-2.5 text-neutral-500" />
                        </a>
                      ))}
                    </div>
                  )}
                </article>
              </div>
            );
          })}

          {pending && (
            <>
              <div className="flex gap-3 justify-end">
                <div className={clsx('max-w-[70%] rounded-2xl rounded-tr-sm px-4 py-2.5 text-[12.5px]', pending.answer ? 'bg-emerald-600/20 border border-emerald-500/30 text-emerald-50' : 'bg-indigo-600 text-on-accent')}>{pending.content}</div>
                <div className="w-7 h-7 rounded-lg bg-raised border border-white/[0.1] flex items-center justify-center text-neutral-300 shrink-0"><UserIcon className="w-4 h-4" /></div>
              </div>
              {pending.text || pending.blocks.length ? (
                <div className="flex gap-3">
                  <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center text-on-accent shrink-0 shadow-md"><Bot className="w-4 h-4" /></div>
                  <article className="flex-1 min-w-0 max-w-4xl space-y-2.5" aria-label="Assistant answer (being written)" aria-busy="true">
                    {pending.text && <Markdown text={`${pending.text.trimEnd()}${pending.blocks.length ? '' : ' ▍'}`} />}
                    {pending.blocks.length > 0 && (
                      <AssistantBlocks blocks={pending.blocks} messageId="pending" answers={{}} handlers={{ ...handlers, busy: true }} isLatest />
                    )}
                  </article>
                </div>
              ) : (
                <Thinking status={pending.status} />
              )}
            </>
          )}
          <div ref={endRef} />
        </div>

        <form onSubmit={submit} className="p-3 border-t border-white/[0.07] bg-panel-2">
          <div className="flex items-end gap-2 rounded-xl border border-white/[0.1] bg-panel px-3 py-2 focus-within:border-indigo-500/50">
            <textarea
              ref={inputRef}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={Math.min(5, Math.max(1, inputText.split('\n').length))}
              placeholder="Ask about incidents, learned attacks, or how to respond… (Shift+Enter for a new line)"
              aria-label="Message the SOC Assistant"
              disabled={!!pending}
              className="flex-1 resize-none bg-transparent text-[12.5px] text-neutral-100 placeholder-neutral-500 focus:outline-none py-1"
            />
            {pending ? (
              <button type="button" onClick={stop} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.15] bg-white/[0.06] hover:bg-white/[0.1] px-3 py-1.5 text-[12px] font-semibold text-white" aria-label="Stop the answer">
                <Square className="w-3 h-3 fill-current" /> Stop
              </button>
            ) : (
              <button type="submit" disabled={!inputText.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-[12px] font-semibold text-on-accent disabled:opacity-40" aria-label="Send">
                <Send className="w-3.5 h-3.5" /> Send
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
