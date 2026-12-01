import React, { useEffect, useState } from 'react';
import { FilePlus, FolderPlus, Pencil, LayoutDashboard, X } from 'lucide-react';

export interface InputModalConfig {
  kind: 'note' | 'folder' | 'canvas' | 'rename' | 'move-many';
  title: string;
  placeholder: string;
  initialValue?: string;
  initialFolder?: string;
  folders?: string[];
  confirmLabel?: string;
  onSubmit: (value: string, folder: string) => void;
}

interface InputModalProps {
  config: InputModalConfig;
  onClose: () => void;
}

export const InputModal: React.FC<InputModalProps> = ({ config, onClose }) => {
  const [value, setValue] = useState(config.initialValue || '');
  const [folder, setFolder] = useState(config.initialFolder || '');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const icon =
    config.kind === 'note' ? (
      <FilePlus size={18} color="var(--text-accent)" />
    ) : config.kind === 'folder' ? (
      <FolderPlus size={18} color="var(--text-accent)" />
    ) : config.kind === 'canvas' ? (
      <LayoutDashboard size={18} color="var(--text-accent)" />
    ) : (
      <Pencil size={18} color="var(--text-accent)" />
    );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (config.kind !== 'move-many' && !value.trim()) return;
    onClose();
    config.onSubmit(value.trim(), folder);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form
        className="modal-prompt"
        style={{ maxWidth: 460 }}
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 16px 10px',
            borderBottom: '1px solid var(--background-modifier-border)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, fontWeight: 600, fontSize: 15 }}>
            {icon}
            <span>{config.title}</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {config.kind !== 'move-many' && (
            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                Nazwa
              </label>
              <input
                autoFocus
                className="property-input"
                style={{ padding: '10px 12px', fontSize: 14.5 }}
                placeholder={config.placeholder}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </div>
          )}

          {config.folders && (config.kind === 'note' || config.kind === 'folder' || config.kind === 'move-many') && (
            <div>
              <label style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                Folder docelowy
              </label>
              <select
                autoFocus={config.kind === 'move-many'}
                className="property-input"
                style={{ padding: '9px 10px', fontSize: 13.5 }}
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
              >
                <option value="">/ (katalog główny sejfu)</option>
                {config.folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn" onClick={onClose}>
              Anuluj
            </button>
            <button
              type="submit"
              className="btn btn-accent"
              disabled={config.kind !== 'move-many' && !value.trim()}
            >
              {config.confirmLabel || 'Utwórz'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
