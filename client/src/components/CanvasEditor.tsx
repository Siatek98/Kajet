import React, { useEffect, useState, useRef } from 'react';
import { Plus, FileText, Link2, Trash2, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import type { CanvasData, CanvasNode } from '../../../shared/types';

interface CanvasEditorProps {
  content: string;
  onChange: (serialized: string) => void;
  onOpenFile: (path: string) => void;
}

const CANVAS_COLORS: Record<string, string> = {
  '': 'var(--background-modifier-border)',
  '1': '#e93147',
  '2': '#ec7500',
  '3': '#e0ac00',
  '4': '#08b94e',
  '5': '#00bfbc',
  '6': '#7f6df2',
};

function parseCanvas(raw: string): CanvasData {
  try {
    const parsed = JSON.parse(raw);
    return {
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
      edges: Array.isArray(parsed.edges) ? parsed.edges : [],
    };
  } catch {
    return { nodes: [], edges: [] };
  }
}

export const CanvasEditor: React.FC<CanvasEditorProps> = ({ content, onChange, onOpenFile }) => {
  const [canvas, setCanvas] = useState<CanvasData>(() => parseCanvas(content));
  const [cam, setCam] = useState({ x: 80, y: 80, zoom: 1 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const dragState = useRef<{
    type: 'none' | 'pan' | 'node';
    nodeId?: string;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ type: 'none', startX: 0, startY: 0, origX: 0, origY: 0 });

  useEffect(() => {
    setCanvas(parseCanvas(content));
  }, [content]);

  const commit = (next: CanvasData) => {
    setCanvas(next);
    onChange(JSON.stringify(next, null, 2));
  };

  const addTextNode = () => {
    const id = Math.random().toString(36).slice(2, 12);
    const node: CanvasNode = {
      id,
      type: 'text',
      x: Math.round((-cam.x + 220) / cam.zoom),
      y: Math.round((-cam.y + 140) / cam.zoom),
      width: 260,
      height: 150,
      text: 'Nowa karta...',
    };
    commit({ ...canvas, nodes: [...canvas.nodes, node] });
    setSelectedId(id);
  };

  const addFileNode = () => {
    const file = window.prompt('Ścieżka notatki w sejfie (np. Home.md):');
    if (!file?.trim()) return;
    const id = Math.random().toString(36).slice(2, 12);
    const node: CanvasNode = {
      id,
      type: 'file',
      x: Math.round((-cam.x + 260) / cam.zoom),
      y: Math.round((-cam.y + 180) / cam.zoom),
      width: 280,
      height: 120,
      file: file.trim(),
    };
    commit({ ...canvas, nodes: [...canvas.nodes, node] });
    setSelectedId(id);
  };

  const deleteSelected = () => {
    if (!selectedId) return;
    commit({
      nodes: canvas.nodes.filter((n) => n.id !== selectedId),
      edges: canvas.edges.filter((e) => e.fromNode !== selectedId && e.toNode !== selectedId),
    });
    setSelectedId(null);
  };

  const handleNodeClick = (node: CanvasNode, e: React.MouseEvent) => {
    e.stopPropagation();
    if (connectFrom && connectFrom !== node.id) {
      const edgeId = Math.random().toString(36).slice(2, 12);
      commit({
        ...canvas,
        edges: [
          ...canvas.edges,
          { id: edgeId, fromNode: connectFrom, toNode: node.id, toEnd: 'arrow' },
        ],
      });
      setConnectFrom(null);
      return;
    }
    setSelectedId(node.id);
  };

  const handleViewportMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('.canvas-node')) return;
    setSelectedId(null);
    setConnectFrom(null);
    dragState.current = {
      type: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origX: cam.x,
      origY: cam.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const d = dragState.current;
    if (d.type === 'pan') {
      setCam((c) => ({
        ...c,
        x: d.origX + (e.clientX - d.startX),
        y: d.origY + (e.clientY - d.startY),
      }));
    } else if (d.type === 'node' && d.nodeId) {
      const dx = (e.clientX - d.startX) / cam.zoom;
      const dy = (e.clientY - d.startY) / cam.zoom;
      setCanvas((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          n.id === d.nodeId
            ? { ...n, x: Math.round(d.origX + dx), y: Math.round(d.origY + dy) }
            : n,
        ),
      }));
    }
  };

  const handleMouseUp = () => {
    if (dragState.current.type === 'node') {
      onChange(JSON.stringify(canvas, null, 2));
    }
    dragState.current.type = 'none';
  };

  const nodeMap = new Map(canvas.nodes.map((n) => [n.id, n]));

  return (
    <div
      className="canvas-viewport"
      onMouseDown={handleViewportMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onWheel={(e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.1 : 0.9;
          setCam((c) => ({ ...c, zoom: Math.max(0.25, Math.min(2.5, c.zoom * factor)) }));
        }
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: 0,
          transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})`,
          transformOrigin: '0 0',
        }}
      >
        {/* Edges SVG */}
        <svg
          style={{
            position: 'absolute',
            left: -5000,
            top: -5000,
            width: 10000,
            height: 10000,
            pointerEvents: 'none',
          }}
        >
          <defs>
            <marker
              id="canvas-arrow"
              markerWidth="10"
              markerHeight="7"
              refX="9"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 10 3.5, 0 7" fill="var(--text-muted)" />
            </marker>
          </defs>
          {canvas.edges.map((edge) => {
            const a = nodeMap.get(edge.fromNode);
            const b = nodeMap.get(edge.toNode);
            if (!a || !b) return null;
            const x1 = a.x + a.width / 2 + 5000;
            const y1 = a.y + a.height / 2 + 5000;
            const x2 = b.x + b.width / 2 + 5000;
            const y2 = b.y + b.height / 2 + 5000;
            return (
              <line
                key={edge.id}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={CANVAS_COLORS[edge.color || ''] || 'var(--text-muted)'}
                strokeWidth={2}
                markerEnd="url(#canvas-arrow)"
              />
            );
          })}
        </svg>

        {/* Nodes */}
        {canvas.nodes.map((node) => (
          <div
            key={node.id}
            className={`canvas-node ${selectedId === node.id ? 'selected' : ''}`}
            style={{
              left: node.x,
              top: node.y,
              width: node.width,
              height: node.height,
              borderColor:
                selectedId === node.id
                  ? 'var(--interactive-accent)'
                  : CANVAS_COLORS[node.color || ''] || 'var(--background-modifier-border)',
            }}
            onClick={(e) => handleNodeClick(node, e)}
          >
            <div
              style={{
                height: 22,
                background: 'var(--background-secondary-alt)',
                cursor: 'move',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '0 8px',
                fontSize: 11,
                color: 'var(--text-faint)',
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
                setSelectedId(node.id);
                dragState.current = {
                  type: 'node',
                  nodeId: node.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: node.x,
                  origY: node.y,
                };
              }}
            >
              <span>{node.type === 'file' ? node.file : 'Karta'}</span>
              <div style={{ display: 'flex', gap: 3 }}>
                {['1', '3', '4', '6'].map((col) => (
                  <span
                    key={col}
                    onClick={(e) => {
                      e.stopPropagation();
                      commit({
                        ...canvas,
                        nodes: canvas.nodes.map((n) =>
                          n.id === node.id ? { ...n, color: col } : n,
                        ),
                      });
                    }}
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: CANVAS_COLORS[col],
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
            </div>

            {node.type === 'file' && node.file ? (
              <div
                style={{
                  flex: 1,
                  padding: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <FileText size={22} color="var(--text-accent)" />
                <a
                  href="#"
                  style={{ color: 'var(--text-accent)', fontSize: 13, textAlign: 'center' }}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenFile(node.file!);
                  }}
                >
                  {node.file}
                </a>
              </div>
            ) : (
              <textarea
                value={node.text || ''}
                onChange={(e) => {
                  const val = e.target.value;
                  commit({
                    ...canvas,
                    nodes: canvas.nodes.map((n) => (n.id === node.id ? { ...n, text: val } : n)),
                  });
                }}
                onMouseDown={(e) => e.stopPropagation()}
                style={{
                  flex: 1,
                  width: '100%',
                  resize: 'none',
                  border: 'none',
                  outline: 'none',
                  background: 'transparent',
                  color: 'var(--text-normal)',
                  padding: 10,
                  fontSize: 13.5,
                  fontFamily: 'var(--font-text)',
                }}
              />
            )}
          </div>
        ))}
      </div>

      {/* Bottom Canvas Toolbar */}
      <div className="canvas-toolbar">
        <button className="btn" onClick={addTextNode} title="Dodaj kartę tekstową">
          <Plus size={14} /> Karta
        </button>
        <button className="btn" onClick={addFileNode} title="Dodaj plik z sejfu">
          <FileText size={14} /> Plik
        </button>
        <button
          className={`btn ${connectFrom ? 'btn-accent' : ''}`}
          disabled={!selectedId}
          onClick={() => setConnectFrom(selectedId)}
          title="Połącz wybraną kartę z inną (kliknij cel)"
        >
          <Link2 size={14} /> {connectFrom ? 'Kliknij cel...' : 'Połącz'}
        </button>
        {selectedId && (
          <button className="btn btn-danger" onClick={deleteSelected} title="Usuń kartę">
            <Trash2 size={14} />
          </button>
        )}
        <button className="icon-btn" onClick={() => setCam((c) => ({ ...c, zoom: Math.min(2.5, c.zoom + 0.15) }))}>
          <ZoomIn size={14} />
        </button>
        <button className="icon-btn" onClick={() => setCam((c) => ({ ...c, zoom: Math.max(0.3, c.zoom - 0.15) }))}>
          <ZoomOut size={14} />
        </button>
        <button className="icon-btn" onClick={() => setCam({ x: 80, y: 80, zoom: 1 })}>
          <RotateCcw size={14} />
        </button>
      </div>
    </div>
  );
};
