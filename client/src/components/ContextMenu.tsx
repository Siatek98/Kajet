import React, { useEffect } from 'react';
import {
  FilePlus,
  FolderPlus,
  Pencil,
  Copy,
  Trash2,
  Columns,
  Bookmark,
  ExternalLink,
  FolderInput,
} from 'lucide-react';
import type { FileNode } from '../../../shared/types';

interface ContextMenuProps {
  x: number;
  y: number;
  node: FileNode;
  selectedPaths: string[];
  onClose: () => void;
  onOpenNewTab: (path: string) => void;
  onOpenSplit: (path: string) => void;
  onNewNoteIn: (folder: string) => void;
  onNewFolderIn: (folder: string) => void;
  onRename: (node: FileNode) => void;
  onDuplicate: (path: string) => void;
  onBookmark: (node: FileNode) => void;
  onDelete: (node: FileNode) => void;
  onBulkMove: (paths: string[]) => void;
  onBulkDelete: (paths: string[]) => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  x,
  y,
  node,
  selectedPaths,
  onClose,
  onOpenNewTab,
  onOpenSplit,
  onNewNoteIn,
  onNewFolderIn,
  onRename,
  onDuplicate,
  onBookmark,
  onDelete,
  onBulkMove,
  onBulkDelete,
}) => {
  useEffect(() => {
    const close = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const cssZoom = parseFloat(document.documentElement.style.zoom || '1') || 1;
  const maxW = window.innerWidth / cssZoom;
  const maxH = window.innerHeight / cssZoom;
  const left = Math.max(8, Math.min(maxW - 230, x / cssZoom));
  const top = Math.max(8, Math.min(maxH - 270, y / cssZoom));
  const parentFolder =
    node.type === 'folder'
      ? node.path
      : node.path.includes('/')
        ? node.path.slice(0, node.path.lastIndexOf('/'))
        : '';

  if (selectedPaths.length > 1) {
    return (
      <div className="context-menu" style={{ left, top }} onClick={(e) => e.stopPropagation()}>
        <div style={{ padding: '5px 10px', fontSize: 11.5, color: 'var(--text-faint)', fontWeight: 600 }}>
          Zaznaczono {selectedPaths.length} elementów
        </div>
        <button
          className="context-menu-item"
          onClick={() => {
            onBulkMove(selectedPaths);
            onClose();
          }}
        >
          <FolderInput size={14} /> Przenieś zaznaczone do folderu...
        </button>
        <button
          className="context-menu-item danger"
          onClick={() => {
            onBulkDelete(selectedPaths);
            onClose();
          }}
        >
          <Trash2 size={14} /> Przenieś zaznaczone do kosza ({selectedPaths.length})
        </button>
      </div>
    );
  }

  return (
    <div
      className="context-menu"
      style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
    >
      {node.type === 'file' ? (
        <>
          <button
            className="context-menu-item"
            onClick={() => {
              onOpenNewTab(node.path);
              onClose();
            }}
          >
            <ExternalLink size={14} /> Otwórz w nowej karcie
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              onOpenSplit(node.path);
              onClose();
            }}
          >
            <Columns size={14} /> Otwórz obok (Split)
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              onBookmark(node);
              onClose();
            }}
          >
            <Bookmark size={14} /> Dodaj do zakładek
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              onDuplicate(node.path);
              onClose();
            }}
          >
            <Copy size={14} /> Duplikuj
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              onNewNoteIn(parentFolder);
              onClose();
            }}
          >
            <FilePlus size={14} /> Nowa notatka tutaj
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              onNewFolderIn(parentFolder);
              onClose();
            }}
          >
            <FolderPlus size={14} /> Nowy folder tutaj
          </button>
        </>
      ) : (
        <>
          <button
            className="context-menu-item"
            onClick={() => {
              onNewNoteIn(node.path);
              onClose();
            }}
          >
            <FilePlus size={14} /> Nowa notatka tutaj
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              onNewFolderIn(node.path);
              onClose();
            }}
          >
            <FolderPlus size={14} /> Nowy podfolder
          </button>
        </>
      )}

      <button
        className="context-menu-item"
        onClick={() => {
          onRename(node);
          onClose();
        }}
      >
        <Pencil size={14} /> Zmień nazwę
      </button>

      <button
        className="context-menu-item danger"
        onClick={() => {
          onDelete(node);
          onClose();
        }}
      >
        <Trash2 size={14} /> Przenieś do kosza (.trash)
      </button>
    </div>
  );
};
