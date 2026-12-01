import React, { useEffect, useState, useCallback } from 'react';
import {
  HardDrive,
  Download,
  Trash2,
  RotateCcw,
  RefreshCw,
  AlertTriangle,
  X,
  Plus,
  CloudOff,
} from 'lucide-react';
import { api, type BackupListPayload } from '../api/client';
import {
  offlineStore,
  type ConflictEntry,
  type OfflineStatus,
  type OutboxEntry,
} from '../offline/offlineStore';

interface BackupsModalProps {
  onClose: () => void;
  onSyncNow: () => Promise<void>;
  onRestoredFromTrash: (path: string) => void;
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const BackupsModal: React.FC<BackupsModalProps> = ({
  onClose,
  onSyncNow,
  onRestoredFromTrash,
}) => {
  const [tab, setTab] = useState<'backups' | 'offline' | 'trash'>('backups');
  const [data, setData] = useState<BackupListPayload | null>(null);
  const [offlineStatus, setOfflineStatus] = useState<OfflineStatus | null>(null);
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  const [conflicts, setConflicts] = useState<ConflictEntry[]>([]);
  const [creating, setCreating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const [st, ob, cf] = await Promise.all([
      offlineStore.getStatus(),
      offlineStore.getOutbox(),
      offlineStore.getConflicts(),
    ]);
    setOfflineStatus(st);
    setOutbox(ob);
    setConflicts(cf);
    try {
      setData(await api.getBackups());
    } catch {
      // offline
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleCreateBackup = async () => {
    setCreating(true);
    setMsg(null);
    try {
      const res = await api.createBackup('manual');
      setMsg(`Utworzono kopię: ${res.backup.name} (${fmtSize(res.backup.size)})`);
      await loadAll();
    } catch (e) {
      setMsg(`Błąd: ${e instanceof Error ? e.message : 'nie udało się'}`);
    } finally {
      setCreating(false);
    }
  };

  const handleSyncClick = async () => {
    setSyncing(true);
    setMsg(null);
    try {
      await onSyncNow();
      await loadAll();
      setMsg('Zsynchronizowano lokalny cache offline i kolejkę zmian.');
    } catch {
      setMsg('Brak połączenia z serwerem — pracujesz w trybie offline.');
    } finally {
      setSyncing(false);
    }
  };

  const resolveConflict = async (c: ConflictEntry, choice: 'local' | 'server' | 'both') => {
    if (choice === 'local') {
      await api.forcePushFile(c.path, c.localContent);
    } else if (choice === 'both') {
      const copyPath = c.path.replace(/\.md$/i, ` (kopia offline ${new Date().toISOString().slice(0, 10)}).md`);
      await api.createFile(copyPath, c.localContent);
    }
    await offlineStore.removeConflict(c.path);
    await onSyncNow();
    await loadAll();
    setMsg(`Rozwiązano konflikt dla ${c.path}`);
  };

  return (
    <div className="modal-backdrop" onClick={onClose} style={{ paddingTop: '5vh' }}>
      <div className="settings-modal" onClick={(e) => e.stopPropagation()}>
        <nav className="settings-nav">
          <div className="settings-nav-section">Bezpieczeństwo</div>
          <button
            className={`settings-nav-btn ${tab === 'backups' ? 'active' : ''}`}
            onClick={() => setTab('backups')}
          >
            <HardDrive size={15} /> Kopie ZIP ({data?.backups.length || 0})
          </button>
          <button
            className={`settings-nav-btn ${tab === 'offline' ? 'active' : ''}`}
            onClick={() => setTab('offline')}
          >
            <CloudOff size={15} /> Tryb Offline{' '}
            {(offlineStatus?.pendingCount || 0) + (offlineStatus?.conflictsCount || 0) > 0 &&
              `(${(offlineStatus?.pendingCount || 0) + (offlineStatus?.conflictsCount || 0)})`}
          </button>
          <button
            className={`settings-nav-btn ${tab === 'trash' ? 'active' : ''}`}
            onClick={() => setTab('trash')}
          >
            <Trash2 size={15} /> Kosz ({data?.trash.length || 0})
          </button>
        </nav>

        <div className="settings-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
            <h2 style={{ margin: 0, fontSize: 19 }}>
              {tab === 'backups' && 'Pełne kopie zapasowe sejfu (ZIP)'}
              {tab === 'offline' && 'Tryb Offline i Synchronizacja'}
              {tab === 'trash' && 'Kosz sejfu (.trash)'}
            </h2>
            <button className="icon-btn" onClick={onClose}><X size={18} /></button>
          </div>

          {msg && (
            <div
              style={{
                padding: '9px 12px',
                marginBottom: 14,
                borderRadius: 8,
                background: 'var(--background-secondary)',
                border: '1px solid var(--interactive-accent)',
                fontSize: 13,
              }}
            >
              {msg}
            </div>
          )}

          {tab === 'backups' && (
            <>
              <div className="setting-item">
                <div className="setting-item-info">
                  <h4>Utwórz pełną kopię zapasową</h4>
                  <p>
                    Kajet automatycznie robi codzienną kopię ZIP poza folderem sejfu (przechowuje ostatnie 14 kopii).
                  </p>
                </div>
                <button className="btn btn-accent" onClick={handleCreateBackup} disabled={creating}>
                  <Plus size={14} /> {creating ? 'Tworzenie...' : 'Utwórz kopię teraz'}
                </button>
              </div>

              <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {!data ? (
                  <div style={{ color: 'var(--text-faint)', fontSize: 13 }}>
                    Lista kopii ZIP dostępna po połączeniu z serwerem.
                  </div>
                ) : data.backups.length === 0 ? (
                  <div style={{ color: 'var(--text-faint)', fontSize: 13 }}>Brak jeszcze kopii ZIP.</div>
                ) : (
                  data.backups.map((b) => (
                    <div
                      key={b.name}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'var(--background-secondary)',
                        border: '1px solid var(--background-modifier-border)',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, wordBreak: 'break-all' }}>{b.name}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>
                          {new Date(b.mtime).toLocaleString('pl-PL')} · {fmtSize(b.size)}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                        <a
                          className="btn"
                          href={api.backupDownloadUrl(b.name)}
                          download
                          style={{ textDecoration: 'none', padding: '5px 9px', fontSize: 12 }}
                        >
                          <Download size={13} /> Pobierz
                        </a>
                        <button
                          className="btn btn-danger"
                          style={{ padding: '5px 8px' }}
                          onClick={async () => {
                            if (!window.confirm(`Usunąć kopię ${b.name}?`)) return;
                            await api.deleteBackup(b.name);
                            loadAll();
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {tab === 'offline' && (
            <>
              <div className="setting-item">
                <div className="setting-item-info">
                  <h4>Lustro Offline na tym urządzeniu (IndexedDB)</h4>
                  <p>
                    Zbuforowane notatki: <strong>{offlineStatus?.cachedFilesCount || 0}</strong> ·
                    Ostatnia synchronizacja:{' '}
                    <strong>
                      {offlineStatus?.lastSyncedAt
                        ? new Date(offlineStatus.lastSyncedAt).toLocaleString('pl-PL')
                        : 'brak'}
                    </strong>
                  </p>
                </div>
                <button className="btn btn-accent" onClick={handleSyncClick} disabled={syncing}>
                  <RefreshCw size={14} /> {syncing ? 'Synchronizuję...' : 'Synchronizuj teraz'}
                </button>
              </div>

              <div style={{ marginTop: 14 }}>
                <h4 style={{ margin: '0 0 8px', fontSize: 14 }}>
                  Zmiany oczekujące na wysłanie ({outbox.length})
                </h4>
                {outbox.length === 0 ? (
                  <div style={{ fontSize: 12.5, color: 'var(--text-faint)' }}>
                    Wszystkie lokalne edycje są zsynchronizowane z serwerem.
                  </div>
                ) : (
                  outbox.map((item) => (
                    <div className="search-result-card" key={item.path}>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{item.path}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>
                        Zapisano offline: {new Date(item.updatedAt).toLocaleString('pl-PL')}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {conflicts.length > 0 && (
                <div style={{ marginTop: 18 }}>
                  <h4 style={{ margin: '0 0 8px', fontSize: 14, color: 'var(--text-warning)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <AlertTriangle size={15} /> Konflikty synchronizacji ({conflicts.length})
                  </h4>
                  {conflicts.map((c) => (
                    <div className="search-result-card" key={c.path} style={{ padding: 12 }}>
                      <div style={{ fontWeight: 600, marginBottom: 6 }}>{c.path}</div>
                      <pre
                        style={{
                          fontSize: 11,
                          maxHeight: 180,
                          overflow: 'auto',
                          background: 'var(--background-primary)',
                          padding: 8,
                          borderRadius: 6,
                        }}
                      >
                        {c.patch}
                      </pre>
                      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                        <button className="btn btn-accent" onClick={() => resolveConflict(c, 'local')}>
                          Zachowaj moją wersję offline
                        </button>
                        <button className="btn" onClick={() => resolveConflict(c, 'server')}>
                          Zachowaj wersję z serwera
                        </button>
                        <button className="btn" onClick={() => resolveConflict(c, 'both')}>
                          Zachowaj obie (jako kopię)
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'trash' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {!data || data.trash.length === 0 ? (
                <div style={{ color: 'var(--text-faint)', fontSize: 13 }}>Kosz jest pusty.</div>
              ) : (
                data.trash.map((item) => (
                  <div
                    key={item.name}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      padding: '8px 12px',
                      borderRadius: 8,
                      background: 'var(--background-secondary)',
                      border: '1px solid var(--background-modifier-border)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 500 }}>{item.name}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-faint)' }}>
                        {item.type === 'folder' ? 'Folder' : fmtSize(item.size)} ·{' '}
                        {new Date(item.mtime).toLocaleDateString('pl-PL')}
                      </div>
                    </div>
                    <button
                      className="btn"
                      style={{ padding: '5px 10px', fontSize: 12 }}
                      onClick={async () => {
                        const res = await api.restoreTrash(item.name);
                        setMsg(`Przywrócono z kosza: ${res.path}`);
                        onRestoredFromTrash(res.path);
                        loadAll();
                      }}
                    >
                      <RotateCcw size={13} /> Przywróć
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
