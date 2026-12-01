import React, { useEffect, useState, useRef } from 'react';
import { Sparkles, Send, FilePlus, Plus, Trash2, Loader2 } from 'lucide-react';
import { api } from '../api/client';

interface AiAssistantPanelProps {
  activePath: string | null;
  onOpenWikilink: (target: string) => void;
  onAppendToActive: (text: string) => void;
  onCreateNoteFromAi: (title: string, content: string) => void;
}

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: string[];
  provider?: string;
}

const QUICK_PROMPTS = [
  'Podsumuj tę notatkę w 5 punktach',
  'Wyciągnij z tego konkretne zadania - [ ]',
  'Popraw styl i czytelność tekstu',
  'Jakie powiązania z innymi moimi notatkami tu widzisz?',
];

export const AiAssistantPanel: React.FC<AiAssistantPanelProps> = ({
  activePath,
  onOpenWikilink,
  onAppendToActive,
  onCreateNoteFromAi,
}) => {
  const [status, setStatus] = useState<{ available: boolean; provider: string } | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [includeActive, setIncludeActive] = useState(true);
  const [includeVault, setIncludeVault] = useState(true);
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    api.getAiStatus().then(setStatus).catch(() => setStatus({ available: false, provider: 'offline' }));
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const sendPrompt = async (text: string) => {
    const prompt = text.trim();
    if (!prompt || loading) return;

    const userMsg: ChatMsg = { id: String(Date.now()), role: 'user', content: prompt };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);

    try {
      const res = await api.aiChat({
        prompt,
        activePath: activePath || undefined,
        includeActiveNote: includeActive,
        includeVaultContext: includeVault,
        history: messages.slice(-6).map((m) => ({ role: m.role, content: m.content })),
      });
      setMessages((prev) => [
        ...prev,
        {
          id: String(Date.now() + 1),
          role: 'assistant',
          content: res.reply,
          sources: res.sources,
          provider: res.provider,
        },
      ]);
    } catch (e) {
      setMessages((prev) => [
        ...prev,
        {
          id: String(Date.now() + 1),
          role: 'assistant',
          content: `Błąd połączenia z AI: ${e instanceof Error ? e.message : 'nieznany błąd'}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const renderMessageContent = (txt: string) => {
    const parts = txt.split(/(\[\[[^\]]+\]\])/g);
    return parts.map((p, i) => {
      const m = p.match(/^\[\[([^\]]+)\]\]$/);
      if (m) {
        const [target, alias] = m[1].split('|');
        return (
          <a
            key={i}
            href="#"
            style={{ color: 'var(--text-accent)', textDecoration: 'underline' }}
            onClick={(e) => {
              e.preventDefault();
              onOpenWikilink(target.trim());
            }}
          >
            {(alias || target).trim()}
          </a>
        );
      }
      return <React.Fragment key={i}>{p}</React.Fragment>;
    });
  };

  return (
    <div className="ai-panel">
      <div className="sidebar-toolbar">
        <span className="sidebar-toolbar-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Sparkles size={13} color="var(--text-accent)" />
          AI Codex {status?.provider ? `(${status.provider})` : ''}
        </span>
        {messages.length > 0 && (
          <button className="icon-btn" onClick={() => setMessages([])} title="Wyczyść rozmowę">
            <Trash2 size={13} />
          </button>
        )}
      </div>

      <div className="ai-context-bar">
        <label>
          <input
            type="checkbox"
            checked={includeActive}
            onChange={(e) => setIncludeActive(e.target.checked)}
          />{' '}
          Bieżąca notatka
        </label>
        <label>
          <input
            type="checkbox"
            checked={includeVault}
            onChange={(e) => setIncludeVault(e.target.checked)}
          />{' '}
          Kontekst z sejfu
        </label>
      </div>

      <div className="ai-messages">
        {messages.length === 0 ? (
          <div style={{ padding: '8px 4px' }}>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 10 }}>
              Zapytaj Codex / ChatGPT o swoje notatki, zadania lub poproś o opracowanie tekstu.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  className="btn"
                  style={{ textAlign: 'left', fontSize: 12, padding: '7px 10px', justifyContent: 'flex-start' }}
                  onClick={() => sendPrompt(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`ai-bubble ${m.role}`}>
              <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5, fontSize: 13 }}>
                {renderMessageContent(m.content)}
              </div>

              {m.role === 'assistant' && (
                <div className="ai-bubble-actions">
                  {activePath && activePath.endsWith('.md') && (
                    <button
                      className="kanban-chip"
                      onClick={() => onAppendToActive(`\n\n${m.content}\n`)}
                      title="Dopisz tę odpowiedź na końcu aktywnej notatki"
                    >
                      <Plus size={11} /> Dopisz do notatki
                    </button>
                  )}
                  <button
                    className="kanban-chip"
                    onClick={() => {
                      const title = window.prompt('Nazwa nowej notatki:', 'Notatka AI');
                      if (title?.trim()) onCreateNoteFromAi(title.trim(), m.content);
                    }}
                  >
                    <FilePlus size={11} /> Nowa notatka
                  </button>
                </div>
              )}

              {m.sources && m.sources.length > 0 && (
                <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-faint)' }}>
                  Źródła:{' '}
                  {m.sources.map((s, idx) => (
                    <React.Fragment key={s}>
                      {idx > 0 && ', '}
                      <a
                        href="#"
                        style={{ color: 'var(--text-accent)' }}
                        onClick={(e) => {
                          e.preventDefault();
                          onOpenWikilink(s.replace(/\.md$/i, ''));
                        }}
                      >
                        {s.split('/').pop()?.replace(/\.md$/i, '')}
                      </a>
                    </React.Fragment>
                  ))}
                </div>
              )}
            </div>
          ))
        )}

        {loading && (
          <div className="ai-bubble assistant" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Loader2 size={14} className="spin-icon" /> Codex myśli i analizuje notatki...
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      <form
        className="ai-input-bar"
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(input);
        }}
      >
        <textarea
          rows={2}
          className="property-input"
          style={{ flex: 1, resize: 'none', padding: '7px 9px', fontSize: 13 }}
          placeholder="Napisz do Codex / ChatGPT..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              sendPrompt(input);
            }
          }}
        />
        <button className="btn btn-accent" type="submit" disabled={loading || !input.trim()}>
          <Send size={14} />
        </button>
      </form>
    </div>
  );
};
