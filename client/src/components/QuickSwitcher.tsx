import React, { useEffect, useState } from 'react';
import { Search, FileText, Plus } from 'lucide-react';
import { api } from '../api/client';

interface QuickSwitcherProps {
  onClose: () => void;
  onOpenFile: (path: string) => void;
  onCreateNoteByName: (name: string) => void;
}

export const QuickSwitcher: React.FC<QuickSwitcherProps> = ({
  onClose,
  onOpenFile,
  onCreateNoteByName,
}) => {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<
    { path: string; name: string; basename: string; folder: string; ext: string }[]
  >([]);
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    let active = true;
    api
      .quickSwitch(query)
      .then((res) => {
        if (active) {
          setItems(res.items);
          setSelectedIdx(0);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey && query.trim()) {
        onCreateNoteByName(query.trim());
        onClose();
      } else if (items[selectedIdx]) {
        onOpenFile(items[selectedIdx].path);
        onClose();
      } else if (query.trim()) {
        onCreateNoteByName(query.trim());
        onClose();
      }
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-prompt" onClick={(e) => e.stopPropagation()}>
        <div className="modal-prompt-input-wrap">
          <Search size={16} color="var(--text-muted)" />
          <input
            autoFocus
            className="modal-prompt-input"
            placeholder="Znajdź lub utwórz notatkę..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </div>
        <div className="modal-prompt-list">
          {items.map((item, idx) => (
            <div
              key={item.path}
              className={`modal-prompt-item ${idx === selectedIdx ? 'selected' : ''}`}
              onMouseEnter={() => setSelectedIdx(idx)}
              onClick={() => {
                onOpenFile(item.path);
                onClose();
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                <FileText size={14} color="var(--text-muted)" />
                <div className="modal-prompt-item-main">
                  <span className="modal-prompt-item-title">{item.basename}</span>
                  {item.folder && <span className="modal-prompt-item-sub">{item.folder}</span>}
                </div>
              </div>
              {item.ext !== 'md' && <span className="tree-ext-badge">{item.ext}</span>}
            </div>
          ))}

          {query.trim() && (
            <div
              className={`modal-prompt-item ${items.length === 0 ? 'selected' : ''}`}
              onClick={() => {
                onCreateNoteByName(query.trim());
                onClose();
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <Plus size={14} color="var(--text-accent)" />
                <span className="modal-prompt-item-title">
                  Utwórz nową notatkę: <strong>{query.trim()}.md</strong>
                </span>
              </div>
              <span className="modal-prompt-item-sub">Shift+Enter</span>
            </div>
          )}
        </div>
        <div className="modal-prompt-footer">
          <span>↑↓ Nawigacja</span>
          <span>↵ Otwórz</span>
          <span>Shift+↵ Utwórz</span>
          <span>Esc Zamknij</span>
        </div>
      </div>
    </div>
  );
};
