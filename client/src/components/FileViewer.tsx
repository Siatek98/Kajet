import React, { useEffect, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Code, Eye, Download } from 'lucide-react';
import { api, rawFileUrl } from '../api/client';

interface FileViewerProps {
  path: string;
}

export const FileViewer: React.FC<FileViewerProps> = ({ path }) => {
  const ext = path.split('.').pop()?.toLowerCase() || '';
  const [zoom, setZoom] = useState(1);
  const [htmlMode, setHtmlMode] = useState<'preview' | 'source'>('preview');
  const [textContent, setTextContent] = useState<string | null>(null);

  const isPdf = ext === 'pdf';
  const isImage = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(ext);
  const isHtml = ext === 'html' || ext === 'htm';
  const isTextLike = ['txt', 'json', 'css', 'js', 'ts', 'py', 'sh', 'yaml', 'yml', 'conf', 'base', 'log'].includes(ext);

  useEffect(() => {
    setZoom(1);
    setTextContent(null);
    if (isHtml || isTextLike) {
      api
        .readFile(path)
        .then((r) => setTextContent(r.content))
        .catch(() => setTextContent('Nie udało się odczytać pliku tekstowego.'));
    }
  }, [path, isHtml, isTextLike]);

  if (isPdf) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
        <iframe
          src={rawFileUrl(path)}
          title={path}
          style={{ flex: 1, width: '100%', border: 'none', background: '#2b2b2b' }}
        />
      </div>
    );
  }

  if (isImage) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
        <div
          style={{
            display: 'flex',
            gap: 6,
            padding: '8px 14px',
            borderBottom: '1px solid var(--background-modifier-border)',
            alignItems: 'center',
          }}
        >
          <button className="btn" onClick={() => setZoom((z) => Math.max(0.25, z - 0.25))}>
            <ZoomOut size={14} />
          </button>
          <span style={{ fontSize: 12.5, minWidth: 48, textAlign: 'center' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button className="btn" onClick={() => setZoom((z) => Math.min(4, z + 0.25))}>
            <ZoomIn size={14} />
          </button>
          <button className="btn" onClick={() => setZoom(1)}>
            <RotateCcw size={14} /> Reset
          </button>
        </div>
        <div
          style={{
            flex: 1,
            overflow: 'auto',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
          }}
        >
          <img
            src={rawFileUrl(path)}
            alt={path}
            style={{
              transform: `scale(${zoom})`,
              transformOrigin: 'center',
              maxWidth: zoom === 1 ? '100%' : 'none',
              borderRadius: 6,
              transition: 'transform 120ms ease',
            }}
          />
        </div>
      </div>
    );
  }

  if (isHtml) {
    return (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
        <div
          style={{
            display: 'flex',
            gap: 6,
            padding: '8px 14px',
            borderBottom: '1px solid var(--background-modifier-border)',
          }}
        >
          <button
            className={`btn ${htmlMode === 'preview' ? 'btn-accent' : ''}`}
            onClick={() => setHtmlMode('preview')}
          >
            <Eye size={14} /> Podgląd HTML
          </button>
          <button
            className={`btn ${htmlMode === 'source' ? 'btn-accent' : ''}`}
            onClick={() => setHtmlMode('source')}
          >
            <Code size={14} /> Kod źródłowy
          </button>
        </div>
        {htmlMode === 'preview' ? (
          <iframe
            src={rawFileUrl(path)}
            sandbox="allow-scripts allow-same-origin"
            title={path}
            style={{ flex: 1, width: '100%', border: 'none', background: '#ffffff' }}
          />
        ) : (
          <pre
            style={{
              flex: 1,
              margin: 0,
              padding: 18,
              overflow: 'auto',
              fontFamily: 'var(--font-monospace)',
              fontSize: 13,
            }}
          >
            {textContent ?? 'Ładowanie...'}
          </pre>
        )}
      </div>
    );
  }

  if (isTextLike) {
    return (
      <pre
        style={{
          margin: 0,
          padding: 24,
          overflow: 'auto',
          height: '100%',
          fontFamily: 'var(--font-monospace)',
          fontSize: 13,
          lineHeight: 1.6,
        }}
      >
        {textContent ?? 'Ładowanie...'}
      </pre>
    );
  }

  return (
    <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
      <p>Podgląd formatu <code>.{ext || 'bin'}</code> nie jest wspierany bezpośrednio.</p>
      <a className="btn btn-accent" href={rawFileUrl(path)} download style={{ textDecoration: 'none' }}>
        <Download size={14} /> Pobierz plik
      </a>
    </div>
  );
};
