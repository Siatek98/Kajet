import React, { useEffect, useState } from 'react';
import {
  Link2,
  ArrowUpRight,
  ListTree,
  Network,
  History,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { GraphView } from './GraphView';
import { AiAssistantPanel } from './AiAssistantPanel';
import type { HistorySnapshot, NoteLinksResponse, NoteMeta } from '../../../shared/types';

export type RightTab = 'ai' | 'backlinks' | 'outgoing' | 'outline' | 'local-graph' | 'history';

interface RightSidebarProps {
  width: number;
  activeTab: RightTab;
  onChangeTab: (tab: RightTab) => void;
  activePath: string | null;
  activeMeta: NoteMeta | null;
  theme: 'dark' | 'light';
  refreshKey: number;
  onOpenFile: (path: string, line?: number) => void;
  onOpenWikilink: (target: string, fromPath: string) => void;
  onJumpToLine: (line: number) => void;
  onRestoredContent: (path: string, content: string) => void;
  onAppendToActive: (text: string) => void;
  onCreateNoteFromAi: (title: string, content: string) => void;
  onClose: () => void;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  width,
  activeTab,
  onChangeTab,
  activePath,
  activeMeta,
  theme,
  refreshKey,
  onOpenFile,
  onOpenWikilink,
  onJumpToLine,
  onRestoredContent,
  onAppendToActive,
  onCreateNoteFromAi,
  onClose,
}) => {
  const [linksData, setLinksData] = useState<NoteLinksResponse | null>(null);
  const [snapshots, setSnapshots] = useState<HistorySnapshot[]>([]);
  const [selectedDiff, setSelectedDiff] = useState<{ id: string; patch: string } | null>(null);

  useEffect(() => {
    if (!activePath || !activePath.endsWith('.md')) {
      setLinksData(null);
      return;
    }
    api.getLinks(activePath).then(setLinksData).catch(() => setLinksData(null));
  }, [activePath, refreshKey]);

  useEffect(() => {
    if (activeTab !== 'history' || !activePath) {
      setSnapshots([]);
      setSelectedDiff(null);
      return;
    }
    api
      .getHistory(activePath)
      .then((r) => setSnapshots(r.snapshots))
      .catch(() => setSnapshots([]));
  }, [activeTab, activePath, refreshKey]);

  const viewDiff = async (id: string) => {
    if (!activePath) return;
    const res = await api.getHistoryDiff(activePath, id);
    setSelectedDiff({ id, patch: res.patch });
  };

  const restoreSnapshot = async (id: string) => {
    if (!activePath) return;
    if (!window.confirm('Przywrócić tę wersję notatki? Obecna treść zostanie zapisana w historii.')) {
      return;
    }
    const res = await api.restoreHistory(activePath, id);
    onRestoredContent(activePath, res.content);
    setSelectedDiff(null);
  };

  return (
    <aside className="sidebar sidebar-right" style={{ width, minWidth: 200 }}>
      <div className="sidebar-tabs">
        <button
          className={`sidebar-tab-btn ${activeTab === 'ai' ? 'active' : ''}`}
          onClick={() => onChangeTab('ai')}
          title="Asystent AI (Codex / ChatGPT)"
        >
          <Sparkles size={15} />
        </button>
        <button
          className={`sidebar-tab-btn ${activeTab === 'backlinks' ? 'active' : ''}`}
          onClick={() => onChangeTab('backlinks')}
          title="Linki zwrotne (Backlinks)"
        >
          <Link2 size={15} />
        </button>
        <button
          className={`sidebar-tab-btn ${activeTab === 'outgoing' ? 'active' : ''}`}
          onClick={() => onChangeTab('outgoing')}
          title="Linki wychodzące"
        >
          <ArrowUpRight size={15} />
        </button>
        <button
          className={`sidebar-tab-btn ${activeTab === 'outline' ? 'active' : ''}`}
          onClick={() => onChangeTab('outline')}
          title="Spis treści (Outline)"
        >
          <ListTree size={15} />
        </button>
        <button
          className={`sidebar-tab-btn ${activeTab === 'local-graph' ? 'active' : ''}`}
          onClick={() => onChangeTab('local-graph')}
          title="Graf lokalny"
        >
          <Network size={15} />
        </button>
        <button
          className={`sidebar-tab-btn ${activeTab === 'history' ? 'active' : ''}`}
          onClick={() => onChangeTab('history')}
          title="Historia wersji (File Recovery)"
        >
          <History size={15} />
        </button>
        <div style={{ flex: 1 }} />
        <button
          className="sidebar-tab-btn"
          onClick={onClose}
          title="Zamknij prawy panel"
          aria-label="Zamknij prawy panel"
        >
          <X size={16} />
        </button>
      </div>

      {activeTab === 'ai' && (
        <AiAssistantPanel
          activePath={activePath}
          onOpenWikilink={(target) => onOpenWikilink(target, activePath || '')}
          onAppendToActive={onAppendToActive}
          onCreateNoteFromAi={onCreateNoteFromAi}
        />
      )}

      {activeTab === 'backlinks' && (
        <>
          <div className="sidebar-toolbar">
            <span className="sidebar-toolbar-title">
              Backlinki ({linksData?.backlinks.length || 0})
            </span>
          </div>
          <div className="sidebar-content">
            {!activePath ? (
              <div style={{ padding: 12, color: 'var(--text-faint)', fontSize: 12.5 }}>
                Otwórz notatkę, aby zobaczyć linki zwrotne.
              </div>
            ) : (
              <>
                <div style={{ padding: '4px 8px', fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)' }}>
                  Wzmianki podlinkowane ({linksData?.backlinks.length || 0})
                </div>
                {linksData?.backlinks.length ? (
                  linksData.backlinks.map((bl) => (
                    <div className="search-result-card" key={bl.sourcePath}>
                      <div
                        className="search-result-title"
                        onClick={() => onOpenFile(bl.sourcePath)}
                      >
                        {bl.sourceName}
                      </div>
                      {bl.matches.map((m, idx) => (
                        <div
                          className="search-match-line"
                          key={idx}
                          onClick={() => onOpenFile(bl.sourcePath, m.line)}
                        >
                          {m.text}
                        </div>
                      ))}
                    </div>
                  ))
                ) : (
                  <div style={{ padding: '4px 10px 10px', fontSize: 12, color: 'var(--text-faint)' }}>
                    Brak linków zwrotnych.
                  </div>
                )}

                <div style={{ padding: '10px 8px 4px', fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)' }}>
                  Wzmianki niepodlinkowane ({linksData?.unlinkedMentions.length || 0})
                </div>
                {linksData?.unlinkedMentions.length ? (
                  linksData.unlinkedMentions.map((um) => (
                    <div className="search-result-card" key={um.sourcePath}>
                      <div
                        className="search-result-title"
                        onClick={() => onOpenFile(um.sourcePath)}
                      >
                        {um.sourceName}
                      </div>
                      {um.matches.map((m, idx) => (
                        <div
                          className="search-match-line"
                          key={idx}
                          onClick={() => onOpenFile(um.sourcePath, m.line)}
                        >
                          {m.text}
                        </div>
                      ))}
                    </div>
                  ))
                ) : (
                  <div style={{ padding: '4px 10px', fontSize: 12, color: 'var(--text-faint)' }}>
                    Brak niepodlinkowanych wzmianek.
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}

      {activeTab === 'outgoing' && (
        <>
          <div className="sidebar-toolbar">
            <span className="sidebar-toolbar-title">
              Linki wychodzące ({linksData?.outgoingLinks.length || 0})
            </span>
          </div>
          <div className="sidebar-content">
            {linksData?.outgoingLinks.length ? (
              linksData.outgoingLinks.map((l, idx) => (
                <div
                  key={`${l.target}-${idx}`}
                  className="tree-row"
                  onClick={() =>
                    l.resolvedPath
                      ? onOpenFile(l.resolvedPath)
                      : activePath && onOpenWikilink(l.target, activePath)
                  }
                >
                  <ArrowUpRight
                    size={13}
                    color={l.resolvedPath ? 'var(--text-accent)' : 'var(--text-faint)'}
                  />
                  <span
                    className="tree-name"
                    style={{ opacity: l.resolvedPath ? 1 : 0.65 }}
                  >
                    {l.alias || l.target}
                  </span>
                  {!l.resolvedPath && <span className="tree-ext-badge">brak</span>}
                </div>
              ))
            ) : (
              <div style={{ padding: 12, color: 'var(--text-faint)', fontSize: 12.5 }}>
                Brak linków wychodzących.
              </div>
            )}
          </div>
        </>
      )}

      {activeTab === 'outline' && (
        <>
          <div className="sidebar-toolbar">
            <span className="sidebar-toolbar-title">Spis treści</span>
          </div>
          <div className="sidebar-content">
            {activeMeta?.headings.length ? (
              activeMeta.headings.map((h, idx) => (
                <div
                  key={`${h.slug}-${idx}`}
                  className="tree-row"
                  style={{ paddingLeft: 8 + (h.level - 1) * 12 }}
                  onClick={() => onJumpToLine(h.line)}
                >
                  <span className="tree-name">{h.text}</span>
                </div>
              ))
            ) : (
              <div style={{ padding: 12, color: 'var(--text-faint)', fontSize: 12.5 }}>
                Brak nagłówków w tej notatce.
              </div>
            )}
          </div>
        </>
      )}

      {activeTab === 'local-graph' && (
        <>
          <div className="sidebar-toolbar">
            <span className="sidebar-toolbar-title">Graf lokalny</span>
          </div>
          <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
            {activePath ? (
              <GraphView
                localPath={activePath}
                compact
                theme={theme}
                refreshKey={refreshKey}
                onOpenFile={onOpenFile}
              />
            ) : (
              <div style={{ padding: 12, color: 'var(--text-faint)', fontSize: 12.5 }}>
                Otwórz notatkę, aby wyświetlić graf lokalny.
              </div>
            )}
          </div>
        </>
      )}

      {activeTab === 'history' && (
        <>
          <div className="sidebar-toolbar">
            <span className="sidebar-toolbar-title">Historia wersji</span>
          </div>
          <div className="sidebar-content">
            {snapshots.length === 0 ? (
              <div style={{ padding: 12, color: 'var(--text-faint)', fontSize: 12.5 }}>
                Brak zapisanych migawek dla tego pliku. Migawki tworzą się automatycznie przy edycji.
              </div>
            ) : (
              snapshots.map((snap) => (
                <div className="search-result-card" key={snap.id}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 12,
                    }}
                  >
                    <span>{new Date(snap.timestamp).toLocaleString('pl-PL')}</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        className="btn"
                        style={{ padding: '2px 6px', fontSize: 11 }}
                        onClick={() => viewDiff(snap.id)}
                      >
                        Diff
                      </button>
                      <button
                        className="btn"
                        style={{ padding: '2px 6px', fontSize: 11 }}
                        onClick={() => restoreSnapshot(snap.id)}
                        title="Przywróć tę wersję"
                      >
                        <RotateCcw size={11} />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}

            {selectedDiff && (
              <div style={{ margin: '10px 6px' }}>
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                  Różnice względem obecnej wersji:
                </div>
                <pre
                  style={{
                    fontSize: 11,
                    fontFamily: 'var(--font-monospace)',
                    background: 'var(--background-primary)',
                    border: '1px solid var(--background-modifier-border)',
                    borderRadius: 6,
                    padding: 8,
                    overflowX: 'auto',
                    maxHeight: 280,
                  }}
                >
                  {selectedDiff.patch}
                </pre>
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
};
