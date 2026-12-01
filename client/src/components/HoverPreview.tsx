import React, { useEffect, useState } from 'react';
import { api } from '../api/client';

interface HoverPreviewProps {
  target: string;
  fromPath: string;
  rect: DOMRect;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpen: (resolvedPath: string) => void;
}

export const HoverPreview: React.FC<HoverPreviewProps> = ({
  target,
  fromPath,
  rect,
  onMouseEnter,
  onMouseLeave,
  onOpen,
}) => {
  const [resolved, setResolved] = useState<string | null>(null);
  const [content, setContent] = useState<string>('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const cleanTarget = target.split('#')[0].trim();
    api
      .resolveLink(cleanTarget, fromPath)
      .then(async (res) => {
        if (!active) return;
        setResolved(res.resolved);
        if (res.resolved && res.resolved.toLowerCase().endsWith('.md')) {
          const file = await api.readFile(res.resolved);
          if (active) {
            setContent(file.content.replace(/^---[\s\S]*?---\r?\n?/, '').slice(0, 1400));
          }
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [target, fromPath]);

  const cssZoom = parseFloat(document.documentElement.style.zoom || '1') || 1;
  const maxW = window.innerWidth / cssZoom;
  const maxH = window.innerHeight / cssZoom;
  const left = Math.min(maxW - 440, Math.max(12, rect.left / cssZoom));
  const top =
    rect.bottom / cssZoom + 360 < maxH
      ? rect.bottom / cssZoom + 8
      : Math.max(12, rect.top / cssZoom - 320);

  return (
    <div
      className="hover-preview-popover"
      style={{ left, top }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 8,
          paddingBottom: 6,
          borderBottom: '1px solid var(--background-modifier-border)',
        }}
      >
        <strong style={{ fontSize: 13 }}>{resolved ? resolved.replace(/\.md$/i, '') : target}</strong>
        {resolved && (
          <button
            className="btn"
            style={{ padding: '2px 7px', fontSize: 11 }}
            onClick={() => onOpen(resolved)}
          >
            Otwórz
          </button>
        )}
      </div>
      {loading ? (
        <div style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>Ładowanie podglądu...</div>
      ) : !resolved ? (
        <div style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>
          Notatka jeszcze nie istnieje. Kliknij link, aby ją utworzyć.
        </div>
      ) : (
        <div
          style={{
            fontSize: 12.5,
            lineHeight: 1.55,
            color: 'var(--text-muted)',
            whiteSpace: 'pre-wrap',
          }}
        >
          {content || '(Pusta notatka)'}
        </div>
      )}
    </div>
  );
};
