import React from 'react';
import { PanelRight } from 'lucide-react';

interface StatusBarProps {
  wsConnected: boolean;
  connectedClients: number;
  offlinePending: number;
  offlineConflicts: number;
  backlinksCount: number;
  wordCount: number;
  charCount: number;
  editorMode: 'reading' | 'live' | 'source';
  savingState: 'saved' | 'saving' | 'dirty';
  rightOpen: boolean;
  onCycleMode: () => void;
  onToggleRight: () => void;
  onOpenNetworkSettings: () => void;
  onOpenBackups: () => void;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  wsConnected,
  connectedClients,
  offlinePending,
  offlineConflicts,
  backlinksCount,
  wordCount,
  charCount,
  editorMode,
  savingState,
  rightOpen,
  onCycleMode,
  onToggleRight,
  onOpenNetworkSettings,
  onOpenBackups,
}) => {
  const modeLabel =
    editorMode === 'reading'
      ? 'Podgląd (Reading)'
      : editorMode === 'live'
        ? 'Live Preview'
        : 'Źródło (Source)';

  return (
    <footer className="status-bar">
      <div className="status-bar-group">
        <span
          style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
          onClick={onOpenNetworkSettings}
          title="Status synchronizacji na żywo przez WebSocket (WireGuard)"
        >
          <span className={`status-dot ${wsConnected ? 'online' : 'offline'}`} />
          {wsConnected ? `Live (${connectedClients})` : 'Tryb Offline'}
        </span>
        {(offlinePending > 0 || offlineConflicts > 0) && (
          <span
            style={{ cursor: 'pointer', color: 'var(--text-warning)', fontWeight: 600 }}
            onClick={onOpenBackups}
          >
            {offlineConflicts > 0
              ? `⚠ ${offlineConflicts} konflikt`
              : `⏳ ${offlinePending} do wysłania`}
          </span>
        )}
        {savingState === 'saving' && <span>Zapisywanie...</span>}
        {savingState === 'dirty' && <span style={{ color: 'var(--text-warning)' }}>Niezapisane</span>}
      </div>

      <div className="status-bar-group">
        <span>{backlinksCount} linków</span>
        <span>{wordCount} słów</span>
        <span>{charCount} znaków</span>
        <span
          style={{ cursor: 'pointer', color: 'var(--text-accent)' }}
          onClick={onCycleMode}
          title="Kliknij lub wciśnij Ctrl+E aby zmienić tryb"
        >
          {modeLabel}
        </span>
        <button
          className={`icon-btn ${rightOpen ? 'active' : ''}`}
          style={{ width: 22, height: 22 }}
          onClick={onToggleRight}
          title="Przełącz prawy panel boczny"
        >
          <PanelRight size={14} />
        </button>
      </div>
    </footer>
  );
};
