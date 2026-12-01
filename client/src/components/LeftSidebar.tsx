import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Folder,
  FolderOpen,
  FileText,
  File,
  ChevronRight,
  ChevronDown,
  Search,
  Bookmark,
  Hash,
  FilePlus,
  FolderPlus,
  ChevronsDownUp,
  ChevronsUpDown,
  ArrowUpDown,
  X,
  Regex,
  CaseSensitive,
  LayoutDashboard,
} from 'lucide-react';
import { api } from '../api/client';
import type { BookmarkItem, FileNode, SearchResult, TagCount } from '../../../shared/types';

export type LeftTab = 'files' | 'search' | 'bookmarks' | 'tags';

interface LeftSidebarProps {
  width: number;
  activeTab: LeftTab;
  onChangeTab: (tab: LeftTab) => void;
  tree: FileNode[];
  showAllFiles: boolean;
  activePath: string | null;
  bookmarks: BookmarkItem[];
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  onOpenFile: (path: string, line?: number) => void;
  onCreateNote: (folder?: string) => void;
  onCreateFolder: (parent?: string) => void;
  inlineCreate: { kind: 'folder' | 'note'; parent: string; nonce: number } | null;
  onCommitCreate: (kind: 'folder' | 'note', parent: string, name: string) => Promise<void>;
  onCancelCreate: () => void;
  inlineRenamePath: { path: string; nonce: number } | null;
  onStartInlineRename: (path: string) => void;
  onCommitInlineRename: (oldPath: string, newPath: string) => Promise<void>;
  onCancelInlineRename: () => void;
  onMoveFiles: (oldPaths: string[], newFolder: string) => void;
  onBulkDelete: (paths: string[]) => void;
  onRemoveBookmark: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, node: FileNode, selectedPaths: string[]) => void;
}

function collectFolders(nodes: FileNode[], acc: string[] = []): string[] {
  for (const n of nodes) {
    if (n.type === 'folder') {
      acc.push(n.path);
      if (n.children) collectFolders(n.children, acc);
    }
  }
  return acc;
}

const SUPPORTED_EXTS = new Set([
  'md',
  'canvas',
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'html',
  'htm',
  'txt',
]);

function filterReadableNodes(nodes: FileNode[]): FileNode[] {
  const out: FileNode[] = [];
  for (const n of nodes) {
    if (n.name.startsWith('.')) continue;
    if (n.type === 'folder') {
      const rawChildren = n.children || [];
      const kids = filterReadableNodes(rawChildren);
      // Keep empty folders (including newly created ones) and folders with readable items
      if (rawChildren.length === 0 || kids.length > 0) {
        out.push({ ...n, children: kids });
      }
    } else if (n.ext && SUPPORTED_EXTS.has(n.ext.toLowerCase())) {
      out.push(n);
    }
  }
  return out;
}

function findSiblingNames(nodes: FileNode[], parentPath: string): Set<string> {
  if (!parentPath) {
    return new Set(nodes.map((n) => n.name.toLowerCase()));
  }
  const walk = (list: FileNode[]): FileNode[] | null => {
    for (const n of list) {
      if (n.type === 'folder') {
        if (n.path === parentPath) return n.children || [];
        if (n.children) {
          const found = walk(n.children);
          if (found) return found;
        }
      }
    }
    return null;
  };
  const kids = walk(nodes) || [];
  return new Set(kids.map((n) => n.name.toLowerCase()));
}

function nextDefaultName(existingLower: Set<string>, kind: 'folder' | 'note'): string {
  const base = kind === 'folder' ? 'Nowy folder' : 'Bez tytułu';
  const ext = kind === 'note' ? '.md' : '';
  if (!existingLower.has((base + ext).toLowerCase())) return base;
  for (let i = 2; i < 100; i++) {
    const candidate = `${base} ${i}`;
    if (!existingLower.has((candidate + ext).toLowerCase())) return candidate;
  }
  return `${base} ${Date.now()}`;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  width,
  activeTab,
  onChangeTab,
  tree,
  showAllFiles,
  activePath,
  bookmarks,
  searchQuery,
  onSearchQueryChange,
  onOpenFile,
  onCreateNote,
  onCreateFolder,
  inlineCreate,
  onCommitCreate,
  onCancelCreate,
  inlineRenamePath,
  onStartInlineRename,
  onCommitInlineRename,
  onCancelInlineRename,
  onMoveFiles,
  onBulkDelete,
  onRemoveBookmark,
  onContextMenu,
}) => {
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(['Notatki dzienne', 'Informacje o mnie']),
  );
  const [sortDesc, setSortDesc] = useState(false);
  const [dragOverPath, setDragOverPath] = useState<string | null>(null);

  // Multi-select & keyboard focus state (Ctrl+Click, Shift+Click, Ctrl+A, Arrow keys)
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [anchorPath, setAnchorPath] = useState<string | null>(null);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const treeContainerRef = useRef<HTMLDivElement | null>(null);

  // Inline creation (folder/note) & inline rename state
  const [draftCreateName, setDraftCreateName] = useState('');
  const [draftRenameValue, setDraftRenameValue] = useState('');
  const inlineInputRef = useRef<HTMLInputElement | null>(null);
  const inlineCommitGuardRef = useRef(false);

  useEffect(() => {
    if (!inlineCreate) return;
    inlineCommitGuardRef.current = false;
    const parent = inlineCreate.parent;
    if (parent) {
      const parts = parent.split('/');
      setExpanded((prev) => {
        const next = new Set(prev);
        for (let i = 1; i <= parts.length; i++) {
          next.add(parts.slice(0, i).join('/'));
        }
        return next;
      });
    }
    const siblings = findSiblingNames(tree, parent);
    setDraftCreateName(nextDefaultName(siblings, inlineCreate.kind));
    const timer = window.setTimeout(() => {
      const el = inlineInputRef.current;
      if (el) {
        el.focus();
        el.select();
        el.scrollIntoView({ block: 'nearest' });
      }
    }, 20);
    return () => window.clearTimeout(timer);
  }, [inlineCreate, tree]);

  useEffect(() => {
    if (!inlineRenamePath) return;
    inlineCommitGuardRef.current = false;
    const base = inlineRenamePath.path.split('/').pop() || inlineRenamePath.path;
    setDraftRenameValue(base.replace(/\.md$/i, ''));
    const timer = window.setTimeout(() => {
      const el = inlineInputRef.current;
      if (el) {
        el.focus();
        el.select();
        el.scrollIntoView({ block: 'nearest' });
      }
    }, 20);
    return () => window.clearTimeout(timer);
  }, [inlineRenamePath]);

  // Search state
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  // Tags state
  const [tags, setTags] = useState<TagCount[]>([]);
  const [tagFilter, setTagFilter] = useState('');

  useEffect(() => {
    if (activeTab === 'tags') {
      api.getTags().then((r) => setTags(r.tags)).catch(() => {});
    }
  }, [activeTab, tree]);

  useEffect(() => {
    if (activeTab !== 'search') return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    const timer = window.setTimeout(() => {
      api
        .search(q, { caseSensitive, regex: useRegex })
        .then((r) => setSearchResults(r.results))
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [activeTab, searchQuery, caseSensitive, useRegex]);

  // Auto-expand ancestor folders of activePath
  useEffect(() => {
    if (!activePath) return;
    const parts = activePath.split('/');
    if (parts.length <= 1) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      for (let i = 1; i < parts.length; i++) {
        next.add(parts.slice(0, i).join('/'));
      }
      return next;
    });
  }, [activePath]);

  const toggleFolder = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const expandAll = () => setExpanded(new Set(collectFolders(tree)));
  const collapseAll = () => setExpanded(new Set());

  const sortedTree = useMemo(() => {
    const baseTree = showAllFiles ? tree : filterReadableNodes(tree);
    const sortNodes = (nodes: FileNode[]): FileNode[] =>
      [...nodes]
        .sort((a, b) => {
          if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
          const cmp = a.name.localeCompare(b.name, 'pl', { numeric: true, sensitivity: 'base' });
          return sortDesc ? -cmp : cmp;
        })
        .map((n) => (n.children ? { ...n, children: sortNodes(n.children) } : n));
    return sortNodes(baseTree);
  }, [tree, sortDesc, showAllFiles]);

  // Exact flat order of currently visible items (used for Shift+Click range & Ctrl+A)
  const visibleFlat = useMemo(() => {
    const list: FileNode[] = [];
    const walk = (nodes: FileNode[]) => {
      for (const n of nodes) {
        list.push(n);
        if (n.type === 'folder' && expanded.has(n.path) && n.children) {
          walk(n.children);
        }
      }
    };
    walk(sortedTree);
    return list;
  }, [sortedTree, expanded]);

  const clearSelection = useCallback(() => {
    setSelectedPaths(new Set());
  }, []);

  const selectAllVisibleFiles = useCallback(() => {
    const allFiles = visibleFlat.filter((n) => n.type === 'file').map((n) => n.path);
    setSelectedPaths(new Set(allFiles));
    if (allFiles.length > 0) setAnchorPath(allFiles[0]);
  }, [visibleFlat]);

  const handleRowClick = (e: React.MouseEvent, node: FileNode) => {
    const isCtrl = e.ctrlKey || e.metaKey;
    const isShift = e.shiftKey;

    if (isShift) {
      e.preventDefault();
      const paths = visibleFlat.map((n) => n.path);
      const startRef = anchorPath || activePath || node.path;
      const idxA = paths.indexOf(startRef);
      const idxB = paths.indexOf(node.path);
      if (idxA !== -1 && idxB !== -1) {
        const lo = Math.min(idxA, idxB);
        const hi = Math.max(idxA, idxB);
        const range = paths.slice(lo, hi + 1);
        setSelectedPaths((prev) => {
          const next = isCtrl ? new Set(prev) : new Set<string>();
          for (const p of range) next.add(p);
          return next;
        });
        return;
      }
    }

    if (isCtrl) {
      e.preventDefault();
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        if (next.size === 0 && activePath && activePath !== node.path) {
          next.add(activePath);
        }
        if (next.has(node.path)) next.delete(node.path);
        else next.add(node.path);
        return next;
      });
      setAnchorPath(node.path);
      return;
    }

    // Normal click: clear multi-select, set focus & anchor, open/toggle
    if (selectedPaths.size > 0) setSelectedPaths(new Set());
    setAnchorPath(node.path);
    setFocusedPath(node.path);
    treeContainerRef.current?.focus();
    if (node.type === 'folder') toggleFolder(node.path);
    else onOpenFile(node.path);
  };

  const scrollTreePathIntoView = (targetPath: string) => {
    window.requestAnimationFrame(() => {
      const container = treeContainerRef.current;
      if (!container) return;
      const rows = container.querySelectorAll<HTMLElement>('[data-tree-path]');
      for (const row of rows) {
        if (row.dataset.treePath === targetPath) {
          row.scrollIntoView({ block: 'nearest' });
          break;
        }
      }
    });
  };

  const handleTreeKeyDown = (e: React.KeyboardEvent) => {
    if (inlineCreate || inlineRenamePath) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (visibleFlat.length === 0) return;
      e.preventDefault();
      const curPath = focusedPath || anchorPath || activePath;
      const curIdx = curPath ? visibleFlat.findIndex((n) => n.path === curPath) : -1;
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      const nextIdx =
        curIdx === -1
          ? delta > 0
            ? 0
            : visibleFlat.length - 1
          : Math.max(0, Math.min(visibleFlat.length - 1, curIdx + delta));
      const nextNode = visibleFlat[nextIdx];
      if (!nextNode) return;

      setFocusedPath(nextNode.path);
      scrollTreePathIntoView(nextNode.path);

      if (e.shiftKey) {
        const startRef = anchorPath || curPath || nextNode.path;
        const idxA = visibleFlat.findIndex((n) => n.path === startRef);
        if (idxA !== -1) {
          const lo = Math.min(idxA, nextIdx);
          const hi = Math.max(idxA, nextIdx);
          setSelectedPaths(new Set(visibleFlat.slice(lo, hi + 1).map((n) => n.path)));
        }
      } else {
        if (selectedPaths.size > 0) setSelectedPaths(new Set());
        setAnchorPath(nextNode.path);
      }
      return;
    }

    if (e.key === 'ArrowRight') {
      const curPath = focusedPath || anchorPath || activePath;
      const curIdx = curPath ? visibleFlat.findIndex((n) => n.path === curPath) : -1;
      const cur = curIdx !== -1 ? visibleFlat[curIdx] : null;
      if (!cur || cur.type !== 'folder') return;
      e.preventDefault();
      if (!expanded.has(cur.path)) {
        toggleFolder(cur.path);
      } else {
        const child = visibleFlat[curIdx + 1];
        if (child && child.path.startsWith(cur.path + '/')) {
          setFocusedPath(child.path);
          setAnchorPath(child.path);
          if (selectedPaths.size > 0) setSelectedPaths(new Set());
          scrollTreePathIntoView(child.path);
        }
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      const curPath = focusedPath || anchorPath || activePath;
      const cur = curPath ? visibleFlat.find((n) => n.path === curPath) : null;
      if (!cur) return;
      e.preventDefault();
      if (cur.type === 'folder' && expanded.has(cur.path)) {
        toggleFolder(cur.path);
      } else if (cur.path.includes('/')) {
        const parentPath = cur.path.slice(0, cur.path.lastIndexOf('/'));
        setFocusedPath(parentPath);
        setAnchorPath(parentPath);
        if (selectedPaths.size > 0) setSelectedPaths(new Set());
        scrollTreePathIntoView(parentPath);
      }
      return;
    }

    if (e.key === 'Enter') {
      const curPath = focusedPath || anchorPath;
      const cur = curPath ? visibleFlat.find((n) => n.path === curPath) : null;
      if (!cur) return;
      e.preventDefault();
      if (cur.type === 'folder') toggleFolder(cur.path);
      else onOpenFile(cur.path);
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      selectAllVisibleFiles();
    } else if (e.key === 'F2') {
      const target = focusedPath || anchorPath || activePath;
      if (target) {
        e.preventDefault();
        onStartInlineRename(target);
      }
    } else if (e.key === 'Escape' && (selectedPaths.size > 0 || focusedPath)) {
      e.preventDefault();
      clearSelection();
      setFocusedPath(null);
    } else if (e.key === 'Delete') {
      if (selectedPaths.size > 0) {
        e.preventDefault();
        const list = Array.from(selectedPaths);
        clearSelection();
        onBulkDelete(list);
      } else if (focusedPath) {
        e.preventDefault();
        onBulkDelete([focusedPath]);
      }
    }
  };

  const commitInlineCreate = async () => {
    if (!inlineCreate || inlineCommitGuardRef.current) return;
    inlineCommitGuardRef.current = true;
    const clean = draftCreateName.trim().replace(/[\\/]+/g, '');
    if (!clean) {
      onCancelCreate();
      return;
    }
    await onCommitCreate(inlineCreate.kind, inlineCreate.parent, clean);
  };

  const renderInlineCreateRow = (depth: number) => {
    const isFolder = inlineCreate?.kind === 'folder';
    return (
      <div
        key="__inline-create__"
        className="tree-row active inline-edit-row"
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="tree-chevron" />
        {isFolder ? (
          <Folder size={14} style={{ flexShrink: 0, color: 'var(--text-accent)' }} />
        ) : (
          <FileText size={13} style={{ flexShrink: 0, color: 'var(--text-accent)' }} />
        )}
        <input
          ref={inlineInputRef}
          className="tree-inline-input"
          value={draftCreateName}
          onChange={(e) => setDraftCreateName(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              commitInlineCreate();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              inlineCommitGuardRef.current = true;
              onCancelCreate();
            }
          }}
          onBlur={() => {
            commitInlineCreate();
          }}
          aria-label={isFolder ? 'Nazwa nowego folderu' : 'Nazwa nowej notatki'}
        />
      </div>
    );
  };

  const renderNode = (node: FileNode, depth: number) => {
    const isFolder = node.type === 'folder';
    const isOpen = expanded.has(node.path);
    const isActive = activePath === node.path;
    const isSelected = selectedPaths.has(node.path) || focusedPath === node.path;
    const isMd = node.ext === 'md';
    const isCanvas = node.ext === 'canvas';
    const displayName = isMd ? node.name.replace(/\.md$/i, '') : node.name;
    const isRenaming = inlineRenamePath?.path === node.path;

    const commitRename = async () => {
      if (inlineCommitGuardRef.current) return;
      inlineCommitGuardRef.current = true;
      const clean = draftRenameValue.trim().replace(/[\\/]+/g, '');
      if (!clean || clean === displayName) {
        onCancelInlineRename();
        return;
      }
      const parentDir = node.path.includes('/')
        ? node.path.slice(0, node.path.lastIndexOf('/'))
        : '';
      const finalFileName = isMd && !clean.toLowerCase().endsWith('.md') ? `${clean}.md` : clean;
      const nextPath = parentDir ? `${parentDir}/${finalFileName}` : finalFileName;
      await onCommitInlineRename(node.path, nextPath);
    };

    return (
      <React.Fragment key={node.path}>
        <div
          data-tree-path={node.path}
          className={`tree-row ${isActive ? 'active' : ''} ${isSelected ? 'multi-selected' : ''} ${
            isRenaming ? 'inline-edit-row' : ''
          } ${dragOverPath === node.path ? 'drag-over' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          draggable={!isRenaming}
          onDragStart={(e) => {
            const draggedList =
              selectedPaths.has(node.path) && selectedPaths.size > 1
                ? Array.from(selectedPaths)
                : [node.path];
            e.dataTransfer.setData('text/vault-paths', JSON.stringify(draggedList));
            e.dataTransfer.setData('text/vault-path', node.path);
          }}
          onDragOver={(e) => {
            if (isFolder) {
              e.preventDefault();
              setDragOverPath(node.path);
            }
          }}
          onDragLeave={() => {
            if (dragOverPath === node.path) setDragOverPath(null);
          }}
          onDrop={(e) => {
            if (!isFolder) return;
            e.preventDefault();
            e.stopPropagation();
            setDragOverPath(null);
            let sources: string[] = [];
            try {
              const raw = e.dataTransfer.getData('text/vault-paths');
              if (raw) sources = JSON.parse(raw);
            } catch {
              // fallback
            }
            if (sources.length === 0) {
              const single = e.dataTransfer.getData('text/vault-path');
              if (single) sources = [single];
            }
            const valid = sources.filter(
              (src) => src !== node.path && !node.path.startsWith(src + '/'),
            );
            if (valid.length > 0) {
              onMoveFiles(valid, node.path);
              clearSelection();
            }
          }}
          onClick={(e) => handleRowClick(e, node)}
          onContextMenu={(e) => {
            const selectionForMenu =
              selectedPaths.has(node.path) && selectedPaths.size > 1
                ? Array.from(selectedPaths)
                : [node.path];
            onContextMenu(e, node, selectionForMenu);
          }}
          title={node.path}
        >
          <span className="tree-chevron">
            {isFolder ? (isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : null}
          </span>
          {isFolder ? (
            isOpen ? (
              <FolderOpen size={14} style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
            ) : (
              <Folder size={14} style={{ flexShrink: 0, color: 'var(--text-muted)' }} />
            )
          ) : isCanvas ? (
            <LayoutDashboard size={13} style={{ flexShrink: 0, color: 'var(--text-accent)' }} />
          ) : isMd ? (
            <FileText size={13} style={{ flexShrink: 0, opacity: 0.7 }} />
          ) : (
            <File size={13} style={{ flexShrink: 0, opacity: 0.55 }} />
          )}
          {isRenaming ? (
            <input
              ref={inlineInputRef}
              className="tree-inline-input"
              value={draftRenameValue}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setDraftRenameValue(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  inlineCommitGuardRef.current = true;
                  onCancelInlineRename();
                }
              }}
              onBlur={() => {
                commitRename();
              }}
              aria-label="Zmień nazwę"
            />
          ) : (
            <>
              <span className="tree-name">{displayName}</span>
              {!isFolder && !isMd && node.ext && (
                <span className="tree-ext-badge">{node.ext}</span>
              )}
            </>
          )}
        </div>
        {isFolder && isOpen && inlineCreate?.parent === node.path &&
          renderInlineCreateRow(depth + 1)}
        {isFolder && isOpen && node.children?.map((child) => renderNode(child, depth + 1))}
      </React.Fragment>
    );
  };

  return (
    <aside className="sidebar sidebar-left" style={{ width, minWidth: 180 }}>
      <div className="sidebar-tabs">
        <button
          className={`sidebar-tab-btn ${activeTab === 'files' ? 'active' : ''}`}
          onClick={() => onChangeTab('files')}
          title="Pliki"
        >
          <Folder size={15} />
        </button>
        <button
          className={`sidebar-tab-btn ${activeTab === 'search' ? 'active' : ''}`}
          onClick={() => onChangeTab('search')}
          title="Wyszukiwanie"
        >
          <Search size={15} />
        </button>
        <button
          className={`sidebar-tab-btn ${activeTab === 'bookmarks' ? 'active' : ''}`}
          onClick={() => onChangeTab('bookmarks')}
          title="Zakładki"
        >
          <Bookmark size={15} />
        </button>
        <button
          className={`sidebar-tab-btn ${activeTab === 'tags' ? 'active' : ''}`}
          onClick={() => onChangeTab('tags')}
          title="Tagi"
        >
          <Hash size={15} />
        </button>
      </div>

      {activeTab === 'files' && (
        <>
          <div className="sidebar-toolbar">
            <span className="sidebar-toolbar-title">Pliki</span>
            <div className="sidebar-toolbar-actions">
              <button className="icon-btn" onClick={() => onCreateNote('')} title="Nowa notatka">
                <FilePlus size={14} />
              </button>
              <button className="icon-btn" onClick={() => onCreateFolder('')} title="Nowy folder">
                <FolderPlus size={14} />
              </button>
              <button
                className="icon-btn"
                onClick={() => setSortDesc((s) => !s)}
                title="Zmień kolejność sortowania"
              >
                <ArrowUpDown size={14} />
              </button>
              <button className="icon-btn" onClick={expandAll} title="Rozwiń wszystkie foldery">
                <ChevronsUpDown size={14} />
              </button>
              <button className="icon-btn" onClick={collapseAll} title="Zwiń wszystkie foldery">
                <ChevronsDownUp size={14} />
              </button>
            </div>
          </div>

          <div
            ref={treeContainerRef}
            className="sidebar-content"
            tabIndex={0}
            style={{ outline: 'none' }}
            onKeyDown={handleTreeKeyDown}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              if (dragOverPath) return;
              let sources: string[] = [];
              try {
                const raw = e.dataTransfer.getData('text/vault-paths');
                if (raw) sources = JSON.parse(raw);
              } catch {
                // fallback
              }
              if (sources.length === 0) {
                const single = e.dataTransfer.getData('text/vault-path');
                if (single) sources = [single];
              }
              const valid = sources.filter((s) => s.includes('/'));
              if (valid.length > 0) {
                onMoveFiles(valid, '');
                clearSelection();
              }
            }}
          >
            {inlineCreate?.parent === '' && renderInlineCreateRow(0)}
            {sortedTree.map((n) => renderNode(n, 0))}
          </div>
        </>
      )}

      {activeTab === 'search' && (
        <>
          <div className="sidebar-toolbar">
            <span className="sidebar-toolbar-title">Wyszukiwanie</span>
          </div>
          <div className="search-input-box">
            <Search size={14} color="var(--text-faint)" />
            <input
              autoFocus
              placeholder="Szukaj (path: tag:#)..."
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
            />
            {searchQuery && (
              <button
                className="icon-btn"
                style={{ width: 20, height: 20 }}
                onClick={() => onSearchQueryChange('')}
              >
                <X size={12} />
              </button>
            )}
            <button
              className={`icon-btn ${caseSensitive ? 'active' : ''}`}
              style={{ width: 22, height: 22 }}
              onClick={() => setCaseSensitive((v) => !v)}
              title="Uwzględniaj wielkość liter"
            >
              <CaseSensitive size={13} />
            </button>
            <button
              className={`icon-btn ${useRegex ? 'active' : ''}`}
              style={{ width: 22, height: 22 }}
              onClick={() => setUseRegex((v) => !v)}
              title="Wyrażenie regularne (Regex)"
            >
              <Regex size={13} />
            </button>
          </div>
          <div className="sidebar-content">
            {searching ? (
              <div style={{ padding: 12, color: 'var(--text-faint)', fontSize: 12.5 }}>Szukanie...</div>
            ) : !searchQuery.trim() ? (
              <div style={{ padding: 12, color: 'var(--text-faint)', fontSize: 12 }}>
                Wpisz frazę lub użyj operatorów: <code>path:Finanse</code>, <code>tag:#praca</code>.
              </div>
            ) : searchResults.length === 0 ? (
              <div style={{ padding: 12, color: 'var(--text-faint)', fontSize: 12.5 }}>Brak wyników.</div>
            ) : (
              <>
                <div style={{ padding: '2px 10px 6px', fontSize: 11.5, color: 'var(--text-faint)' }}>
                  Znaleziono w {searchResults.length} plikach
                </div>
                {searchResults.map((res) => (
                  <div className="search-result-card" key={res.path}>
                    <div className="search-result-title" onClick={() => onOpenFile(res.path)}>
                      <span>{res.name}</span>
                      <span style={{ fontSize: 11, color: 'var(--text-faint)' }}>
                        {res.matches.length || 1}
                      </span>
                    </div>
                    {res.folder && (
                      <div style={{ fontSize: 11, color: 'var(--text-faint)' }}>{res.folder}</div>
                    )}
                    {res.matches.slice(0, 4).map((m, idx) => (
                      <div
                        className="search-match-line"
                        key={idx}
                        onClick={() => onOpenFile(res.path, m.line)}
                      >
                        <span style={{ color: 'var(--text-faint)', marginRight: 5 }}>:{m.line}</span>
                        {m.text.slice(0, m.start)}
                        <span className="search-highlight">{m.text.slice(m.start, m.end)}</span>
                        {m.text.slice(m.end)}
                      </div>
                    ))}
                  </div>
                ))}
              </>
            )}
          </div>
        </>
      )}

      {activeTab === 'bookmarks' && (
        <>
          <div className="sidebar-toolbar">
            <span className="sidebar-toolbar-title">Zakładki</span>
          </div>
          <div className="sidebar-content">
            {bookmarks.length === 0 ? (
              <div style={{ padding: 12, color: 'var(--text-faint)', fontSize: 12.5 }}>
                Brak zakładek. Kliknij ikonę zakładki w nagłówku notatki, aby dodać ją tutaj.
              </div>
            ) : (
              bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  className={`tree-row ${activePath === bm.path ? 'active' : ''}`}
                  onClick={() => onOpenFile(bm.path)}
                >
                  <Bookmark size={13} color="var(--text-accent)" />
                  <span className="tree-name">{bm.title || bm.path.replace(/\.md$/i, '')}</span>
                  <button
                    className="icon-btn"
                    style={{ width: 20, height: 20 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveBookmark(bm.id);
                    }}
                    title="Usuń zakładkę"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {activeTab === 'tags' && (
        <>
          <div className="sidebar-toolbar">
            <span className="sidebar-toolbar-title">Tagi ({tags.length})</span>
          </div>
          <div className="search-input-box">
            <Hash size={13} color="var(--text-faint)" />
            <input
              placeholder="Filtruj tagi..."
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
            />
          </div>
          <div className="sidebar-content">
            {tags
              .filter((t) => !tagFilter || t.tag.toLowerCase().includes(tagFilter.toLowerCase()))
              .map((t) => (
                <div
                  key={t.tag}
                  className="tree-row"
                  onClick={() => {
                    onSearchQueryChange(`tag:#${t.tag}`);
                    onChangeTab('search');
                  }}
                >
                  <Hash size={13} color="var(--tag-color)" />
                  <span className="tree-name">{t.tag}</span>
                  <span className="tree-ext-badge">{t.count}</span>
                </div>
              ))}
          </div>
        </>
      )}
    </aside>
  );
};
