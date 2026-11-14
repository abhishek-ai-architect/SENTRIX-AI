import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Bot,
  ExternalLink,
  MessageSquare,
  Plus,
  Send,
  Shield,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import { PremiumButton } from '@/components/ui/PremiumButton';
import { api } from '@/services/api/apiClient';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationStore } from '@/stores/notificationStore';
import { ChatMessage, ChatSession } from '@/types';

export const AssistantPage: React.FC = () => {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const navigate = useNavigate();
  const { user } = useAuthStore();
  const { addToast } = useNotificationStore();

  const [activeSessionId, setActiveSessionId] = useState<string | null>(sessionId || null);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Load chat sessions
  const { data: sessions = [], refetch: refetchSessions } = useQuery({
    queryKey: ['chatSessions'],
    queryFn: () => api.getChatSessions(),
  });

  // Select first session if none active
  useEffect(() => {
    if (!activeSessionId && sessions.length > 0) {
      setActiveSessionId(sessions[0].id);
      navigate(`/assistant/${sessions[0].id}`, { replace: true });
    }
  }, [sessions, activeSessionId, navigate]);

  // Load messages for active session
  const { data: messages = [], refetch: refetchMessages } = useQuery({
    queryKey: ['chatMessages', activeSessionId],
    queryFn: () => (activeSessionId ? api.getChatMessages(activeSessionId) : Promise.resolve([])),
    enabled: !!activeSessionId,
    refetchInterval: isSending ? 2000 : false,
  });

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  const handleCreateNewSession = async () => {
    try {
      const newSession = await api.createChatSession('New Investigation');
      await refetchSessions();
      setActiveSessionId(newSession.id);
      navigate(`/assistant/${newSession.id}`);
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Error',
        message: err.message || 'Could not create new session.',
      });
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || !activeSessionId || isSending) return;

    const content = inputText.trim();
    setInputText('');
    setIsSending(true);

    try {
      await api.sendChatMessage(activeSessionId, content);
      await refetchMessages();
      await refetchSessions();
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Query Failed',
        message: err.message || 'Error communicating with SOC AI Assistant.',
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="h-[calc(100vh-8rem)] flex border border-white/[0.08] rounded-2xl overflow-hidden bg-[#12151E] shadow-2xl">
      {/* Left Column: Chat Sessions List */}
      <div className="w-64 border-r border-white/[0.07] bg-[#0E1017] flex flex-col justify-between shrink-0">
        <div>
          <div className="p-4 border-b border-white/[0.06] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-indigo-400" />
              <span className="text-xs font-bold text-white uppercase tracking-wider">
                SOC Assistant
              </span>
            </div>
            <button
              onClick={handleCreateNewSession}
              className="p-1 rounded-md text-neutral-400 hover:text-white hover:bg-white/[0.08] transition-colors"
              title="New Session"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {/* Session list */}
          <div className="p-2 space-y-1 overflow-y-auto max-h-[calc(100vh-16rem)]">
            {sessions.map((sess) => {
              const isActive = sess.id === activeSessionId;
              return (
                <button
                  key={sess.id}
                  onClick={() => {
                    setActiveSessionId(sess.id);
                    navigate(`/assistant/${sess.id}`);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left text-xs transition-colors ${
                    isActive
                      ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                      : 'text-neutral-400 hover:text-neutral-200 hover:bg-white/[0.03]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate flex-1 font-medium">{sess.title}</span>
                </button>
              );
            })}

            {sessions.length === 0 && (
              <div className="p-4 text-center text-xs text-neutral-500">
                No active investigation sessions. Click + to begin.
              </div>
            )}
          </div>
        </div>

        {/* Engine status indicator */}
        <div className="p-3 border-t border-white/[0.05] text-[11px] text-neutral-500 flex items-center justify-between">
          <span>RAG Retrieval</span>
          <span className="text-emerald-400 font-mono">FAISS Enabled</span>
        </div>
      </div>

      {/* Right Column: Chat History & Input */}
      <div className="flex-1 flex flex-col justify-between bg-[#12151E]">
        {/* Messages Scroll Area */}
        <div className="flex-1 p-6 overflow-y-auto space-y-5">
          {messages.length === 0 && (
            <div className="h-full flex flex-col items-center justify-center text-center p-8 max-w-md mx-auto">
              <div className="w-12 h-12 rounded-2xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400 mb-3">
                <Sparkles className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-white">SENTRIX AI SOC Intelligence</h3>
              <p className="text-xs text-neutral-400 mt-1.5 leading-relaxed">
                Ask questions about active incidents, investigate MITRE ATT&CK techniques, or request NIST SP 800-61r2 containment procedures.
              </p>
              <div className="grid grid-cols-1 gap-2 w-full mt-6 text-left">
                {[
                  'What are the immediate containment steps for SSH brute force?',
                  'How do I isolate a compromised host without losing RAM state?',
                  'What YARA rules detect BlackCat ransomware beaconing?',
                ].map((prompt, i) => (
                  <button
                    key={i}
                    onClick={() => setInputText(prompt)}
                    className="p-2.5 rounded-lg bg-black/30 border border-white/[0.06] hover:border-indigo-500/40 text-xs text-neutral-300 transition-colors cursor-pointer"
                  >
                    &ldquo;{prompt}&rdquo;
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex gap-3.5 ${isUser ? 'justify-end' : 'justify-start'}`}
              >
                {!isUser && (
                  <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center text-white shrink-0 shadow-md">
                    <Bot className="w-4 h-4" />
                  </div>
                )}

                <div
                  className={`max-w-2xl rounded-2xl p-4 text-xs leading-relaxed space-y-2 ${
                    isUser
                      ? 'bg-indigo-600 text-white rounded-br-sm'
                      : 'bg-[#181D29] border border-white/[0.08] text-neutral-200 rounded-bl-sm'
                  }`}
                >
                  <div className="whitespace-pre-wrap">{msg.content}</div>

                  {/* Grounded Citations */}
                  {msg.citations && msg.citations.length > 0 && (
                    <div className="pt-2 border-t border-white/[0.08] space-y-1">
                      <div className="text-[10px] uppercase font-mono tracking-wider text-neutral-400 font-semibold">
                        Grounded RAG Sources:
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {msg.citations.map((cite, cIdx) => (
                          <a
                            key={cIdx}
                            href={`/knowledge/${cite.document_id || ''}`}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-black/40 border border-white/[0.08] text-[10px] text-indigo-300 hover:text-white transition-colors"
                          >
                            <span>{cite.title || 'MITRE Playbook'}</span>
                            <ExternalLink className="w-2.5 h-2.5 text-neutral-500" />
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {isUser && (
                  <div className="w-7 h-7 rounded-lg bg-[#22293A] border border-white/[0.1] flex items-center justify-center text-neutral-300 shrink-0">
                    <UserIcon className="w-4 h-4" />
                  </div>
                )}
              </div>
            );
          })}

          {isSending && (
            <div className="flex gap-3.5 items-center text-xs text-neutral-400">
              <div className="w-7 h-7 rounded-lg bg-indigo-600 flex items-center justify-center text-white shrink-0 animate-pulse">
                <Bot className="w-4 h-4" />
              </div>
              <div className="flex items-center gap-2 bg-[#181D29] border border-white/[0.08] rounded-xl px-4 py-2.5">
                <span className="w-2 h-2 rounded-full bg-indigo-400 animate-ping" />
                <span>Searching FAISS vector knowledge & synthesizing response...</span>
              </div>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input Bar */}
        <form
          onSubmit={handleSendMessage}
          className="p-4 border-t border-white/[0.07] bg-[#0E1017] flex items-center gap-3"
        >
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder="Ask SENTRIX AI a cybersecurity or triage question..."
            disabled={!activeSessionId || isSending}
            className="flex-1 bg-[#161A24] border border-white/[0.08] rounded-xl px-4 py-2.5 text-xs text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-indigo-500/50"
          />
          <PremiumButton
            type="submit"
            size="md"
            variant="primary"
            disabled={!inputText.trim() || isSending}
            rightIcon={<Send className="w-3.5 h-3.5" />}
          >
            Send
          </PremiumButton>
        </form>
      </div>
    </div>
  );
};

