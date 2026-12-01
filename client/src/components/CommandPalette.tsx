import React, { useMemo, useState } from 'react';
import { Terminal } from 'lucide-react';

export interface CommandItem {
  id: string;
  label: string;
  shortcut?: string;
  category?: string;
  run: () => void;
}

interface CommandPaletteProps {
  commands: CommandItem[];
  onClose: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ commands, onClose }) => {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        (c.category && c.category.toLowerCase().includes(q)),
    );
  }, [commands, query]);

  const execute = (cmd?: CommandItem) => {
    if (!cmd) return;
    onClose();
    cmd.run();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-prompt" onClick={(e) => e.stopPropagation()}>
        <div className="modal-prompt-input-wrap">
          <Terminal size={16} color="var(--text-muted)" />
          <input
            autoFocus
            className="modal-prompt-input"
            placeholder="Wpisz polecenie..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[selectedIdx]);
              }
            }}
          />
        </div>
        <div className="modal-prompt-list">
          {filtered.map((cmd, idx) => (
            <div
              key={cmd.id}
              className={`modal-prompt-item ${idx === selectedIdx ? 'selected' : ''}`}
              onMouseEnter={() => setSelectedIdx(idx)}
              onClick={() => execute(cmd)}
            >
              <span className="modal-prompt-item-title">
                {cmd.category && (
                  <span style={{ color: 'var(--text-faint)', marginRight: 6 }}>{cmd.category}:</span>
                )}
                {cmd.label}
              </span>
              {cmd.shortcut && (
                <kbd
                  style={{
                    fontSize: 11,
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: 'var(--background-secondary)',
                    border: '1px solid var(--background-modifier-border)',
                    color: 'var(--text-muted)',
                  }}
                >
                  {cmd.shortcut}
                </kbd>
              )}
            </div>
          ))}
        </div>
        <div className="modal-prompt-footer">
          <span>↑↓ Nawigacja</span>
          <span>↵ Wykonaj</span>
          <span>Esc Zamknij</span>
        </div>
      </div>
    </div>
  );
};
