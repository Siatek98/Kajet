import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bookmark,
  CalendarDays,
  Code2,
  Columns,
  Edit3,
  FileText,
  Folder,
  Home,
  Kanban,
  LayoutDashboard,
  Lock,
  Network,
  Pin,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api, connectVaultWs, setAuthToken } from './api/client';
import { offlineStore, type OfflineStatus } from './offline/offlineStore';
import { Ribbon } from './components/Ribbon';
import { LeftSidebar, type LeftTab } from './components/LeftSidebar';
import { RightSidebar, type RightTab } from './components/RightSidebar';
import { HomeDashboard } from './components/HomeDashboard';
import { KanbanView } from './components/KanbanView';
import { CalendarView } from './components/CalendarView';
import { BackupsModal } from './components/BackupsModal';
import { MarkdownEditor } from './components/MarkdownEditor';
import { MarkdownPreview } from './components/MarkdownPreview';
import { PropertiesEditor } from './components/PropertiesEditor';
import { GraphView } from './components/GraphView';
import { CanvasEditor } from './components/CanvasEditor';
import { FileViewer } from './components/FileViewer';
import { HoverPreview } from './components/HoverPreview';
import { QuickSwitcher } from './components/QuickSwitcher';
import { CommandPalette, type CommandItem } from './components/CommandPalette';
import { SettingsModal } from './components/SettingsModal';
import { StatusBar } from './components/StatusBar';
import { ContextMenu } from './components/ContextMenu';
import { InputModal, type InputModalConfig } from './components/InputModal';
import { THEMES, getThemeById } from './themes';
import type { FileNode, NoteMeta, VaultConfig, WsEvent } from '../../shared/types';

type EditorMode = 'reading' | 'live' | 'source';
type TabKind = 'home' | 'kanban' | 'calendar' | 'graph' | 'file';

interface TabItem {
  id: string;
  kind: TabKind;
  path?: string;
  title: string;
  mode: EditorMode;
  pinned?: boolean;
  history: string[];
  historyIdx: number;
}

interface PaneState {
  id: string;
  tabs: TabItem[];
  activeTabId: string | null;
}

interface OpenDoc {
  content: string;
  savedContent: string;
  mtime: number;
  meta: NoteMeta | null;
  saving: boolean;
}

function makeId() {
  return Math.random().toString(36).slice(2, 10);
}

function flattenFiles(nodes: FileNode[], acc: FileNode[] = []): FileNode[] {
  for (const n of nodes) {
    if (n.type === 'file') acc.push(n);
    else if (n.children) flattenFiles(n.children, acc);
  }
  return acc;
}

function flattenFolders(nodes: FileNode[], acc: string[] = []): string[] {
  for (const n of nodes) {
    if (n.type === 'folder' && !n.name.startsWith('.')) {
      acc.push(n.path);
      if (n.children) flattenFolders(n.children, acc);
    }
  }
  return acc;
}

export const App: React.FC = () => {
  // Auth & boot error state
  const [authNeeded, setAuthNeeded] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [bootError, setBootError] = useState<string | null>(null);

  // Vault state
  const [config, setConfig] = useState<VaultConfig | null>(null);
  const [tree, setTree] = useState<FileNode[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [docs, setDocs] = useState<Record<string, OpenDoc>>({});
  const [refreshKey, setRefreshKey] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [connectedClients, setConnectedClients] = useState(1);
  const [offlineStatus, setOfflineStatus] = useState<OfflineStatus>({
    cachedFilesCount: 0,
    lastSyncedAt: null,
    pendingCount: 0,
    conflictsCount: 0,
  });

  // Layout state (Right Sidebar CLOSED by default on all devices!)
  const [leftOpen, setLeftOpen] = useState(() => window.innerWidth > 900);
  const [rightOpen, setRightOpen] = useState(false);
  const [leftWidth, setLeftWidth] = useState(268);
  const [rightWidth, setRightWidth] = useState(310);
  const [leftTab, setLeftTab] = useState<LeftTab>('files');
  const [rightTab, setRightTab] = useState<RightTab>('ai');
  const [searchQuery, setSearchQuery] = useState('');

  // Panes & Tabs (default landing tab = Interactive Home Dashboard!)
  const [panes, setPanes] = useState<PaneState[]>(() => {
    const startTab: TabItem = {
      id: 'home-tab',
      kind: 'home',
      title: 'Kokpit',
      mode: 'reading',
      history: [],
      historyIdx: -1,
    };
    return [{ id: 'main', tabs: [startTab], activeTabId: startTab.id }];
  });
  const [focusedPaneId, setFocusedPaneId] = useState('main');
  const [scrollRequest, setScrollRequest] = useState<{ path: string; line: number; nonce: number } | null>(null);

  // Overlays & Modals
  const [showQuickSwitcher, setShowQuickSwitcher] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [settingsTab, setSettingsTab] = useState<string | null>(null);
  const [showBackupsModal, setShowBackupsModal] = useState(false);
  const [inputModal, setInputModal] = useState<InputModalConfig | null>(null);
  const [inlineCreate, setInlineCreate] = useState<{ kind: 'folder' | 'note'; parent: string; nonce: number } | null>(null);
  const [inlineRenamePath, setInlineRenamePath] = useState<{ path: string; nonce: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    node: FileNode;
    selectedPaths: string[];
  } | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ target: string; fromPath: string; rect: DOMRect } | null>(null);
  const [zoomHud, setZoomHud] = useState<number | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const zoomHudTimerRef = useRef<number | null>(null);
  const uiZoomRef = useRef<number>(1);
  const saveTimersRef = useRef<Record<string, number>>({});

  // Derived active tab/file
  const focusedPane = panes.find((p) => p.id === focusedPaneId) || panes[0];
  const activeTab = focusedPane?.tabs.find((t) => t.id === focusedPane.activeTabId) || null;
  const activePath = activeTab?.kind === 'file' ? activeTab.path || null : null;
  const activeDoc = activePath ? docs[activePath] : undefined;

  const flatFiles = useMemo(() => flattenFiles(tree), [tree]);
  const allFolders = useMemo(() => flattenFolders(tree), [tree]);
  const allFilePaths = useMemo(() => new Set(flatFiles.map((f) => f.path)), [flatFiles]);
  const allNoteNames = useMemo(
    () =>
      flatFiles
        .filter((f) => f.ext === 'md')
        .map((f) => ({ basename: f.name.replace(/\.md$/i, ''), path: f.path })),
    [flatFiles],
  );

  // Apply theme, accent, font size & snippets CSS dynamically
  const theme = config?.appearance.theme || 'dark';
  useEffect(() => {
    if (!config) return;
    const html = document.documentElement;
    const activeTheme = getThemeById(config.appearance.themeId);
    Array.from(html.classList)
      .filter((c) => c.startsWith('theme-'))
      .forEach((c) => html.classList.remove(c));
    html.classList.add(activeTheme.base === 'dark' ? 'theme-dark' : 'theme-light');
    html.classList.add(`theme-${activeTheme.id}`);
    html.style.setProperty('--font-text-size', `${config.appearance.baseFontSize}px`);
    html.style.setProperty('--interactive-accent', config.appearance.accentColor);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', activeTheme.swatches[0]);
    document.title = `Kajet — ${config.vaultName}`;

    let link = document.getElementById('obsidian-snippets-css') as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.id = 'obsidian-snippets-css';
      link.rel = 'stylesheet';
      document.head.appendChild(link);
    }
    link.href = `/api/snippets.css?v=${Date.now()}`;
  }, [config]);

  const refreshOfflineStatus = useCallback(async () => {
    setOfflineStatus(await offlineStore.getStatus());
  }, []);

  const syncOfflineMirror = useCallback(async () => {
    try {
      const flushed = await api.flushOfflineOutbox();
      await api.syncBundle();
      await refreshOfflineStatus();
      if (flushed.conflicts > 0) {
        setShowBackupsModal(true);
      }
      if (flushed.synced > 0) {
        setRefreshKey((k) => k + 1);
      }
    } catch {
      await refreshOfflineStatus();
    }
  }, [refreshOfflineStatus]);

  const loadDocument = useCallback(async (relPath: string, force = false) => {
    const ext = relPath.split('.').pop()?.toLowerCase() || '';
    if (ext !== 'md' && ext !== 'canvas') return;
    if (!force && docs[relPath]) return;
    try {
      const res = await api.readFile(relPath);
      setDocs((prev) => ({
        ...prev,
        [relPath]: {
          content: res.content,
          savedContent: res.content,
          mtime: res.mtime,
          meta: res.meta,
          saving: false,
        },
      }));
    } catch {
      // ignore
    }
  }, [docs]);

  const openSpecialTab = useCallback(
    (kind: Exclude<TabKind, 'file'>, title: string) => {
      setPanes((prev) =>
        prev.map((pane) => {
          if (pane.id !== focusedPaneId) return pane;
          const existing = pane.tabs.find((t) => t.kind === kind);
          if (existing) return { ...pane, activeTabId: existing.id };
          const tab: TabItem = {
            id: makeId(),
            kind,
            title,
            mode: 'reading',
            history: [],
            historyIdx: -1,
          };
          return { ...pane, tabs: [...pane.tabs, tab], activeTabId: tab.id };
        }),
      );
      if (window.innerWidth <= 820) setLeftOpen(false);
    },
    [focusedPaneId],
  );

  const openFile = useCallback(
    (
      relPath: string,
      opts: { newTab?: boolean; split?: boolean; line?: number; mode?: EditorMode } = {},
    ) => {
      const title = relPath.split('/').pop()?.replace(/\.md$/i, '') || relPath;
      const isMd = relPath.toLowerCase().endsWith('.md');
      const defaultMode: EditorMode = opts.mode || (isMd ? 'live' : 'reading');

      loadDocument(relPath, true);

      if (opts.split) {
        const newTab: TabItem = {
          id: makeId(),
          kind: 'file',
          path: relPath,
          title,
          mode: defaultMode,
          history: [relPath],
          historyIdx: 0,
        };
        const newPaneId = makeId();
        setPanes((prev) => [...prev, { id: newPaneId, tabs: [newTab], activeTabId: newTab.id }]);
        setFocusedPaneId(newPaneId);
      } else {
        setPanes((prev) =>
          prev.map((pane) => {
            if (pane.id !== focusedPaneId) return pane;
            const existing = pane.tabs.find((t) => t.kind === 'file' && t.path === relPath);
            if (existing && !opts.newTab) {
              return { ...pane, activeTabId: existing.id };
            }
            const curTab = pane.tabs.find((t) => t.id === pane.activeTabId);
            if (!opts.newTab && curTab && !curTab.pinned && curTab.kind === 'file') {
              const nextHistory = curTab.history.slice(0, curTab.historyIdx + 1);
              if (nextHistory[nextHistory.length - 1] !== relPath) nextHistory.push(relPath);
              return {
                ...pane,
                tabs: pane.tabs.map((t) =>
                  t.id === curTab.id
                    ? {
                        ...t,
                        path: relPath,
                        title,
                        history: nextHistory,
                        historyIdx: nextHistory.length - 1,
                      }
                    : t,
                ),
              };
            }
            const tab: TabItem = {
              id: makeId(),
              kind: 'file',
              path: relPath,
              title,
              mode: defaultMode,
              history: [relPath],
              historyIdx: 0,
            };
            return { ...pane, tabs: [...pane.tabs, tab], activeTabId: tab.id };
          }),
        );
      }

      if (opts.line) {
        setScrollRequest({ path: relPath, line: opts.line, nonce: Date.now() });
      }
      if (window.innerWidth <= 820) setLeftOpen(false);
    },
    [focusedPaneId, loadDocument],
  );

  const openHomeTab = useCallback(() => openSpecialTab('home', 'Kokpit'), [openSpecialTab]);
  const openKanbanTab = useCallback(() => openSpecialTab('kanban', 'Kanban'), [openSpecialTab]);
  const openCalendarTab = useCallback(() => openSpecialTab('calendar', 'Kalendarz'), [openSpecialTab]);
  const openGraphTab = useCallback(() => openSpecialTab('graph', 'Widok grafu'), [openSpecialTab]);

  const toggleAiPanel = useCallback(() => {
    setRightOpen((isOpen) => {
      if (isOpen && rightTab === 'ai') return false;
      setRightTab('ai');
      if (window.innerWidth <= 820) setLeftOpen(false);
      return true;
    });
  }, [rightTab]);

  const bootstrap = useCallback(async () => {
    try {
      const [cfg, treeRes] = await Promise.all([api.getConfig(), api.getTree()]);
      setConfig(cfg);
      setConnectedClients(cfg.network.connectedClients);
      setTree(treeRes.tree);
      setAuthNeeded(false);
      setBootError(null);

      api.getTags().then((t) => setAllTags(t.tags.map((x) => x.tag))).catch(() => {});
      // Background sync full vault mirror to IndexedDB for true offline mode!
      syncOfflineMirror();
    } catch (err) {
      if (err instanceof Error && err.message === 'UNAUTHORIZED') {
        setAuthNeeded(true);
      } else {
        setBootError(
          'Nie udało się połączyć z serwerem Kajet i brak lokalnej kopii offline na tym urządzeniu.',
        );
      }
    }
  }, [syncOfflineMirror]);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  // WebSocket Live Sync + automatic outbox flush on reconnect
  useEffect(() => {
    if (authNeeded) return;
    return connectVaultWs(
      (ev: WsEvent) => {
        if (ev.type === 'clients:count') {
          setConnectedClients(ev.count);
        } else if (ev.type === 'vault:tree') {
          api.getTree().then((r) => setTree(r.tree)).catch(() => {});
          api.getTags().then((r) => setAllTags(r.tags.map((t) => t.tag))).catch(() => {});
          setRefreshKey((k) => k + 1);
        } else if (ev.type === 'config:changed') {
          api.getConfig().then(setConfig).catch(() => {});
        } else if (ev.type === 'file:changed') {
          setRefreshKey((k) => k + 1);
          setDocs((prev) => {
            const existing = prev[ev.path];
            if (!existing) return prev;
            if (existing.content === existing.savedContent) {
              api.readFile(ev.path).then((fresh) => {
                setDocs((cur) => ({
                  ...cur,
                  [ev.path]: {
                    content: fresh.content,
                    savedContent: fresh.content,
                    mtime: fresh.mtime,
                    meta: fresh.meta,
                    saving: false,
                  },
                }));
              });
            }
            return prev;
          });
        }
      },
      (connected) => {
        setWsConnected(connected);
        if (connected) {
          syncOfflineMirror();
        }
      },
    );
  }, [authNeeded, syncOfflineMirror]);

  const persistFile = useCallback(
    async (relPath: string, content: string, baseMtime = 0) => {
      setDocs((prev) =>
        prev[relPath] ? { ...prev, [relPath]: { ...prev[relPath], saving: true } } : prev,
      );
      try {
        const res = await api.saveFile(relPath, content, baseMtime);
        setDocs((prev) => {
          const cur = prev[relPath];
          if (!cur) return prev;
          return {
            ...prev,
            [relPath]: {
              ...cur,
              savedContent: content,
              mtime: res.mtime,
              meta: res.meta ?? cur.meta,
              saving: false,
            },
          };
        });
        if (res.offlineQueued) {
          refreshOfflineStatus();
        }
        setRefreshKey((k) => k + 1);
      } catch {
        setDocs((prev) =>
          prev[relPath] ? { ...prev, [relPath]: { ...prev[relPath], saving: false } } : prev,
        );
      }
    },
    [refreshOfflineStatus],
  );

  const handleDocChange = useCallback(
    (relPath: string, nextContent: string) => {
      let baseMtime = 0;
      setDocs((prev) => {
        const cur = prev[relPath];
        if (!cur) return prev;
        baseMtime = cur.mtime;
        return { ...prev, [relPath]: { ...cur, content: nextContent } };
      });
      if (saveTimersRef.current[relPath]) {
        window.clearTimeout(saveTimersRef.current[relPath]);
      }
      saveTimersRef.current[relPath] = window.setTimeout(() => {
        persistFile(relPath, nextContent, baseMtime);
      }, 450);
    },
    [persistFile],
  );

  const handleOpenWikilink = useCallback(
    async (rawHref: string, fromPath?: string) => {
      const [targetPart] = rawHref.split('#');
      const target = targetPart.trim();
      if (!target) return;
      try {
        const res = await api.resolveLink(target, fromPath);
        if (res.resolved) {
          openFile(res.resolved);
        } else {
          const newPath = target.endsWith('.md') ? target : `${target}.md`;
          await api.createFile(newPath, `# ${target.split('/').pop()}\n\n`);
          const treeRes = await api.getTree();
          setTree(treeRes.tree);
          openFile(newPath, { mode: 'live' });
        }
      } catch {
        // Offline fallback resolution by basename
        const match = flatFiles.find(
          (f) =>
            f.path.toLowerCase() === target.toLowerCase() ||
            f.path.toLowerCase() === `${target}.md`.toLowerCase() ||
            f.name.replace(/\.md$/i, '').toLowerCase() === target.toLowerCase(),
        );
        if (match) openFile(match.path);
      }
    },
    [openFile, flatFiles],
  );

  const handleCreateNote = useCallback((folder = '') => {
    setLeftOpen(true);
    setLeftTab('files');
    setInlineRenamePath(null);
    setInlineCreate({ kind: 'note', parent: folder, nonce: Date.now() });
  }, []);

  const handleCreateNoteByName = useCallback(
    async (rawName: string, initialBody?: string) => {
      const clean = rawName.trim().replace(/\.md$/i, '');
      const relPath = `${clean}.md`;
      try {
        await api.createFile(relPath, initialBody ?? `# ${clean.split('/').pop()}\n\n`);
        const treeRes = await api.getTree();
        setTree(treeRes.tree);
        openFile(relPath, { mode: 'live' });
      } catch (e) {
        window.alert(e instanceof Error ? e.message : 'Nie udało się utworzyć notatki');
      }
    },
    [openFile],
  );

  const handleCreateFolder = useCallback((parent = '') => {
    setLeftOpen(true);
    setLeftTab('files');
    setInlineRenamePath(null);
    setInlineCreate({ kind: 'folder', parent, nonce: Date.now() });
  }, []);

  const handleCommitInlineCreate = useCallback(
    async (kind: 'folder' | 'note', parent: string, name: string) => {
      setInlineCreate(null);
      try {
        if (kind === 'folder') {
          const relPath = parent ? `${parent}/${name}` : name;
          await api.createFolder(relPath);
          const treeRes = await api.getTree();
          setTree(treeRes.tree);
        } else {
          const clean = name.replace(/\.md$/i, '');
          const relPath = parent ? `${parent}/${clean}.md` : `${clean}.md`;
          await api.createFile(relPath, `# ${clean}\n\n`);
          const treeRes = await api.getTree();
          setTree(treeRes.tree);
          openFile(relPath, { mode: 'live', newTab: true });
        }
      } catch (e) {
        window.alert(
          e instanceof Error
            ? e.message
            : kind === 'folder'
              ? 'Nie udało się utworzyć folderu'
              : 'Nie udało się utworzyć notatki',
        );
      }
    },
    [openFile],
  );

  const handleNewCanvas = useCallback(() => {
    setInputModal({
      kind: 'canvas',
      title: 'Nowa tablica Canvas',
      placeholder: 'Nazwa tablicy...',
      confirmLabel: 'Utwórz Canvas',
      onSubmit: async (name) => {
        const clean = name.replace(/\.canvas$/i, '');
        const relPath = `${clean}.canvas`;
        await api.createFile(relPath, JSON.stringify({ nodes: [], edges: [] }, null, 2));
        const treeRes = await api.getTree();
        setTree(treeRes.tree);
        openFile(relPath, { newTab: true });
      },
    });
  }, [openFile]);

  const handleRenamePath = useCallback(async (oldPath: string, newPath: string) => {
    if (!newPath.trim() || oldPath === newPath) return;
    try {
      const res = await api.rename(oldPath, newPath.trim());
      const treeRes = await api.getTree();
      setTree(treeRes.tree);
      setDocs((prev) => {
        if (!prev[oldPath]) return prev;
        const copy = { ...prev };
        copy[res.newPath] = copy[oldPath];
        delete copy[oldPath];
        return copy;
      });
      setPanes((prev) =>
        prev.map((p) => ({
          ...p,
          tabs: p.tabs.map((t) =>
            t.path === oldPath
              ? {
                  ...t,
                  path: res.newPath,
                  title: res.newPath.split('/').pop()?.replace(/\.md$/i, '') || res.newPath,
                }
              : t,
          ),
        })),
      );
    } catch (e) {
      window.alert(e instanceof Error ? e.message : 'Błąd zmiany nazwy');
    }
  }, []);

  const handleMoveMany = useCallback(
    async (oldPaths: string[], targetFolder: string) => {
      for (const oldPath of oldPaths) {
        const base = oldPath.split('/').pop()!;
        const nextPath = targetFolder ? `${targetFolder}/${base}` : base;
        if (oldPath !== nextPath) {
          await handleRenamePath(oldPath, nextPath);
        }
      }
    },
    [handleRenamePath],
  );

  const handleBulkMovePrompt = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      setInputModal({
        kind: 'move-many',
        title: `Przenieś zaznaczone (${paths.length})`,
        placeholder: '',
        folders: allFolders,
        confirmLabel: `Przenieś (${paths.length})`,
        onSubmit: (_val, targetFolder) => handleMoveMany(paths, targetFolder),
      });
    },
    [allFolders, handleMoveMany],
  );

  const handleBulkDelete = useCallback(async (paths: string[]) => {
    if (paths.length === 0) return;
    if (!window.confirm(`Przenieść ${paths.length} zaznaczonych elementów do kosza (.trash)?`)) {
      return;
    }
    const deletedSet = new Set(paths);
    for (const p of paths) {
      await api.deleteFile(p).catch(() => {});
    }
    const treeRes = await api.getTree();
    setTree(treeRes.tree);
    setPanes((prev) =>
      prev.map((pane) => {
        const remaining = pane.tabs.filter((t) => !t.path || !deletedSet.has(t.path));
        const activeTabId =
          pane.activeTabId && remaining.some((t) => t.id === pane.activeTabId)
            ? pane.activeTabId
            : remaining[remaining.length - 1]?.id || null;
        return { ...pane, tabs: remaining, activeTabId };
      }),
    );
  }, []);

  const handleDeleteNode = useCallback(async (node: FileNode) => {
    if (!window.confirm(`Przenieść "${node.name}" do kosza (.trash)?`)) return;
    await api.deleteFile(node.path);
    const treeRes = await api.getTree();
    setTree(treeRes.tree);
    setPanes((prev) =>
      prev.map((p) => {
        const remaining = p.tabs.filter((t) => t.path !== node.path);
        const activeTabId =
          p.activeTabId && remaining.some((t) => t.id === p.activeTabId)
            ? p.activeTabId
            : remaining[remaining.length - 1]?.id || null;
        return { ...p, tabs: remaining, activeTabId };
      }),
    );
  }, []);

  const handleOpenDailyNote = useCallback(async () => {
    const res = await api.openDailyNote();
    if (res.created) {
      const treeRes = await api.getTree();
      setTree(treeRes.tree);
    }
    openFile(res.path);
  }, [openFile]);

  const updateAppearance = useCallback(async (patch: Partial<VaultConfig['appearance']>) => {
    setConfig((prev) => (prev ? { ...prev, appearance: { ...prev.appearance, ...patch } } : prev));
    await api.patchConfig(patch).catch(() => {});
  }, []);

  const toggleBookmarkForPath = useCallback(
    async (relPath: string) => {
      if (!config) return;
      const existing = config.bookmarks.find((b) => b.path === relPath);
      const next = existing
        ? config.bookmarks.filter((b) => b.path !== relPath)
        : [
            ...config.bookmarks,
            {
              id: makeId(),
              type: 'file' as const,
              path: relPath,
              title: relPath.split('/').pop()?.replace(/\.md$/i, ''),
            },
          ];
      setConfig({ ...config, bookmarks: next });
      await api.patchConfig({ bookmarks: next }).catch(() => {});
    },
    [config],
  );

  const cycleTabMode = useCallback((paneId: string, tabId: string, explicit?: EditorMode) => {
    setPanes((prev) =>
      prev.map((p) => {
        if (p.id !== paneId) return p;
        return {
          ...p,
          tabs: p.tabs.map((t) => {
            if (t.id !== tabId) return t;
            const order: EditorMode[] = ['live', 'reading', 'source'];
            const next = explicit || order[(order.indexOf(t.mode) + 1) % order.length];
            return { ...t, mode: next };
          }),
        };
      }),
    );
  }, []);

  const closeTab = useCallback((paneId: string, tabId: string) => {
    setPanes((prev) =>
      prev
        .map((p) => {
          if (p.id !== paneId) return p;
          const remaining = p.tabs.filter((t) => t.id !== tabId);
          const nextActive =
            p.activeTabId === tabId
              ? remaining[remaining.length - 1]?.id || null
              : p.activeTabId;
          return { ...p, tabs: remaining, activeTabId: nextActive };
        })
        .filter((p, _idx, arr) => arr.length === 1 || p.tabs.length > 0),
    );
  }, []);

  const navigateHistory = useCallback(
    (paneId: string, tabId: string, delta: -1 | 1) => {
      setPanes((prev) =>
        prev.map((p) => {
          if (p.id !== paneId) return p;
          return {
            ...p,
            tabs: p.tabs.map((t) => {
              if (t.id !== tabId) return t;
              const nextIdx = t.historyIdx + delta;
              if (nextIdx < 0 || nextIdx >= t.history.length) return t;
              const nextPath = t.history[nextIdx];
              loadDocument(nextPath, true);
              return {
                ...t,
                path: nextPath,
                title: nextPath.split('/').pop()?.replace(/\.md$/i, '') || nextPath,
                historyIdx: nextIdx,
              };
            }),
          };
        }),
      );
    },
    [loadDocument],
  );

  const isElectronApp = useMemo(() => /Electron/i.test(navigator.userAgent), []);

  // Initialize whole-app UI zoom (native Electron webFrame zoom, or CSS zoom fallback until Electron restarts)
  useEffect(() => {
    const desktopBridge = (
      window as unknown as { kajetDesktop?: { getZoom: () => number; setZoom: (z: number) => number } }
    ).kajetDesktop;
    if (desktopBridge) {
      document.documentElement.style.zoom = '';
      document.documentElement.style.removeProperty('--ui-zoom');
      uiZoomRef.current = desktopBridge.getZoom() || 1;
    } else if (isElectronApp) {
      const saved = Number(localStorage.getItem('kajet-ui-zoom') || '1');
      const clamped = Number.isFinite(saved) && saved >= 0.6 && saved <= 2.0 ? saved : 1;
      uiZoomRef.current = clamped;
      document.documentElement.style.zoom = clamped === 1 ? '' : String(clamped);
      document.documentElement.style.setProperty('--ui-zoom', String(clamped));
    }
  }, [isElectronApp]);

  const adjustUiZoom = useCallback(
    (deltaOrExact: number, exact = false) => {
      const desktopBridge = (
        window as unknown as {
          kajetDesktop?: { getZoom: () => number; setZoom: (z: number) => number };
        }
      ).kajetDesktop;
      const cur = desktopBridge ? desktopBridge.getZoom() : uiZoomRef.current;
      const rawNext = exact ? deltaOrExact : cur + deltaOrExact;
      const next = Math.round(Math.max(0.6, Math.min(2.0, rawNext)) * 100) / 100;
      if (next === cur) return;

      uiZoomRef.current = next;
      if (desktopBridge) {
        desktopBridge.setZoom(next);
      } else {
        document.documentElement.style.zoom = next === 1 ? '' : String(next);
        document.documentElement.style.setProperty('--ui-zoom', String(next));
        try {
          localStorage.setItem('kajet-ui-zoom', String(next));
        } catch {
          // ignore
        }
      }

      setZoomHud(Math.round(next * 100));
      if (zoomHudTimerRef.current) window.clearTimeout(zoomHudTimerRef.current);
      zoomHudTimerRef.current = window.setTimeout(() => setZoomHud(null), 1200);
    },
    [],
  );

  // Full-app Ctrl + Scroll zoom (in Electron handled here; in regular browsers native browser zoom handles it)
  useEffect(() => {
    if (!isElectronApp) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('.graph-container, .canvas-viewport')) return;
      e.preventDefault();
      adjustUiZoom(e.deltaY < 0 ? 0.1 : -0.1);
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [isElectronApp, adjustUiZoom]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (isElectronApp && mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        adjustUiZoom(0.1);
      } else if (isElectronApp && mod && e.key === '-') {
        e.preventDefault();
        adjustUiZoom(-0.1);
      } else if (isElectronApp && mod && e.key === '0') {
        e.preventDefault();
        adjustUiZoom(1, true);
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setShowQuickSwitcher((v) => !v);
      } else if (mod && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setLeftOpen(true);
        setLeftTab('search');
      } else if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        if (focusedPane && activeTab) cycleTabMode(focusedPane.id, activeTab.id);
      } else if (mod && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        openGraphTab();
      } else if (
        mod &&
        (e.key === '\\' ||
          (e.key.toLowerCase() === 'b' && !(e.target as HTMLElement)?.closest('.cm-editor')))
      ) {
        e.preventDefault();
        setLeftOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleCreateNote('');
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (activePath && activeDoc) persistFile(activePath, activeDoc.content, activeDoc.mtime);
      } else if (mod && e.key === ',') {
        e.preventDefault();
        setSettingsTab('appearance');
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        if (focusedPane && activeTab) navigateHistory(focusedPane.id, activeTab.id, -1);
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        if (focusedPane && activeTab) navigateHistory(focusedPane.id, activeTab.id, 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    focusedPane,
    activeTab,
    activePath,
    activeDoc,
    cycleTabMode,
    openGraphTab,
    handleCreateNote,
    persistFile,
    navigateHistory,
    isElectronApp,
    adjustUiZoom,
  ]);

  const startResize = (side: 'left' | 'right', startX: number) => {
    const startW = side === 'left' ? leftWidth : rightWidth;
    const cssZoom = parseFloat(document.documentElement.style.zoom || '1') || 1;
    const onMove = (ev: MouseEvent) => {
      const delta = (ev.clientX - startX) / cssZoom;
      if (side === 'left') setLeftWidth(Math.max(190, Math.min(480, startW + delta)));
      else setRightWidth(Math.max(220, Math.min(540, startW - delta)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const commands: CommandItem[] = useMemo(
    () => [
      { id: 'open-kokpit', category: 'Nawigacja', label: 'Otwórz interaktywny Kokpit', run: openHomeTab },
      { id: 'open-kanban', category: 'Zadania', label: 'Otwórz tablicę Kanban (3 kolumny)', run: openKanbanTab },
      { id: 'open-calendar', category: 'Kalendarz', label: 'Otwórz Kalendarz przeglądów i zadań', run: openCalendarTab },
      { id: 'open-ai', category: 'AI', label: 'Przełącz asystenta AI (Codex / ChatGPT)', run: toggleAiPanel },
      { id: 'open-backups', category: 'Kopie', label: 'Kopie zapasowe ZIP, Tryb Offline i Kosz', run: () => setShowBackupsModal(true) },
      { id: 'daily-note', category: 'Notatki dzienne', label: 'Otwórz dzisiejszą notatkę dnia', run: handleOpenDailyNote },
      { id: 'open-home-md', category: 'Nawigacja', label: 'Otwórz plik Home.md', run: () => config && openFile(config.homepage) },
      { id: 'quick-switch', category: 'Nawigacja', label: 'Szybkie przełączanie plików', shortcut: 'Ctrl+O', run: () => setShowQuickSwitcher(true) },
      { id: 'global-search', category: 'Szukaj', label: 'Szukaj w całym sejfie', shortcut: 'Ctrl+Shift+F', run: () => { setLeftOpen(true); setLeftTab('search'); } },
      { id: 'new-note', category: 'Pliki', label: 'Utwórz nową notatkę', shortcut: 'Ctrl+N', run: () => handleCreateNote('') },
      { id: 'new-canvas', category: 'Canvas', label: 'Utwórz nową tablicę Canvas', run: handleNewCanvas },
      { id: 'open-graph', category: 'Graf', label: 'Otwórz widok grafu wiedzy', shortcut: 'Ctrl+G', run: openGraphTab },
      { id: 'split-right', category: 'Okno', label: 'Podziel widok obok (Split Right)', run: () => activePath && openFile(activePath, { split: true, mode: 'reading' }) },
      { id: 'toggle-mode', category: 'Edytor', label: 'Przełącz tryb Live Preview / Podgląd / Źródło', shortcut: 'Ctrl+E', run: () => focusedPane && activeTab && cycleTabMode(focusedPane.id, activeTab.id) },
      ...THEMES.map((t) => ({
        id: `theme-${t.id}`,
        category: 'Motyw',
        label: `Przełącz motyw: ${t.name}`,
        run: () => updateAppearance({ themeId: t.id, theme: t.base, accentColor: t.defaultAccent }),
      })),
      { id: 'wireguard-qr', category: 'Sieć', label: 'Pokaż adres WireGuard i kod QR', run: () => setSettingsTab('network') },
      { id: 'settings', category: 'System', label: 'Otwórz ustawienia', shortcut: 'Ctrl+,', run: () => setSettingsTab('appearance') },
    ],
    [
      openHomeTab,
      openKanbanTab,
      openCalendarTab,
      toggleAiPanel,
      handleOpenDailyNote,
      config,
      openFile,
      handleCreateNote,
      handleNewCanvas,
      openGraphTab,
      activePath,
      focusedPane,
      activeTab,
      cycleTabMode,
      updateAppearance,
    ],
  );

  // Boot Error Screen (never black empty screen!)
  if (bootError && !config) {
    return (
      <div
        style={{
          height: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 14,
          padding: 28,
          textAlign: 'center',
          background: 'var(--background-primary)',
          color: 'var(--text-normal)',
        }}
      >
        <h2 style={{ margin: 0 }}>Kajet — brak połączenia</h2>
        <p style={{ color: 'var(--text-muted)', maxWidth: 420, margin: 0 }}>{bootError}</p>
        <button className="btn btn-accent" onClick={bootstrap}>
          Spróbuj ponownie
        </button>
      </div>
    );
  }

  if (authNeeded) {
    return (
      <div
        style={{
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'var(--background-primary)',
        }}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.login(passwordInput);
              setAuthToken(passwordInput);
              setAuthError('');
              bootstrap();
            } catch {
              setAuthError('Nieprawidłowe hasło');
            }
          }}
          style={{
            width: 340,
            padding: 28,
            borderRadius: 12,
            background: 'var(--background-secondary)',
            border: '1px solid var(--background-modifier-border)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Lock size={20} color="var(--text-accent)" />
            <h3 style={{ margin: 0 }}>Kajet</h3>
          </div>
          <input
            type="password"
            autoFocus
            className="property-input"
            style={{ padding: '9px 11px', fontSize: 14 }}
            placeholder="Hasło dostępu..."
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
          />
          {authError && <div style={{ color: 'var(--text-error)', fontSize: 12.5 }}>{authError}</div>}
          <button type="submit" className="btn btn-accent" style={{ justifyContent: 'center', padding: 9 }}>
            Odblokuj sejf
          </button>
        </form>
      </div>
    );
  }

  const savingState: 'saved' | 'saving' | 'dirty' = !activeDoc
    ? 'saved'
    : activeDoc.saving
      ? 'saving'
      : activeDoc.content !== activeDoc.savedContent
        ? 'dirty'
        : 'saved';

  const tabIcon = (t: TabItem) => {
    if (t.kind === 'home') return <Home size={13} color="var(--text-accent)" />;
    if (t.kind === 'kanban') return <Kanban size={13} color="var(--text-accent)" />;
    if (t.kind === 'calendar') return <CalendarDays size={13} color="#38bdf8" />;
    if (t.kind === 'graph') return <Network size={13} color="var(--text-accent)" />;
    if (t.path?.endsWith('.canvas')) return <LayoutDashboard size={13} color="var(--text-accent)" />;
    return <FileText size={13} style={{ opacity: 0.65 }} />;
  };

  return (
    <div className="app-shell">
      <div className="app-body">
        <Ribbon
          leftOpen={leftOpen}
          theme={theme}
          onToggleLeft={() => setLeftOpen((v) => !v)}
          onQuickSwitcher={() => setShowQuickSwitcher(true)}
          onOpenSearch={() => {
            setLeftOpen(true);
            setLeftTab('search');
          }}
          onOpenGraph={openGraphTab}
          onOpenKanban={openKanbanTab}
          onOpenCalendar={openCalendarTab}
          onOpenAi={toggleAiPanel}
          onOpenBackups={() => setShowBackupsModal(true)}
          onOpenHomepage={openHomeTab}
          onNewNote={() => handleCreateNote('')}
          onNewCanvas={handleNewCanvas}
          onCommandPalette={() => setShowCommandPalette(true)}
          onToggleTheme={() => {
            const nextTheme =
              theme === 'dark' ? getThemeById('obsidian-light') : getThemeById('obsidian-dark');
            updateAppearance({
              themeId: nextTheme.id,
              theme: nextTheme.base,
              accentColor: nextTheme.defaultAccent,
            });
          }}
          onOpenSettings={(t) => setSettingsTab(t || 'appearance')}
        />

        {(leftOpen || rightOpen) && (
          <div
            className="mobile-backdrop"
            onClick={() => {
              setLeftOpen(false);
              setRightOpen(false);
            }}
          />
        )}

        {leftOpen && (
          <>
            <LeftSidebar
              width={leftWidth}
              activeTab={leftTab}
              onChangeTab={setLeftTab}
              tree={tree}
              showAllFiles={Boolean(config?.appearance.showAllFiles)}
              activePath={activePath}
              bookmarks={config?.bookmarks || []}
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
              onOpenFile={(p, line) => openFile(p, { line })}
              onCreateNote={handleCreateNote}
              onCreateFolder={handleCreateFolder}
              inlineCreate={inlineCreate}
              onCommitCreate={handleCommitInlineCreate}
              onCancelCreate={() => setInlineCreate(null)}
              inlineRenamePath={inlineRenamePath}
              onStartInlineRename={(path) => {
                setInlineCreate(null);
                setInlineRenamePath({ path, nonce: Date.now() });
              }}
              onCommitInlineRename={async (oldPath, newPath) => {
                setInlineRenamePath(null);
                await handleRenamePath(oldPath, newPath);
              }}
              onCancelInlineRename={() => setInlineRenamePath(null)}
              onMoveFiles={handleMoveMany}
              onBulkDelete={handleBulkDelete}
              onRemoveBookmark={async (id) => {
                if (!config) return;
                const next = config.bookmarks.filter((b) => b.id !== id);
                setConfig({ ...config, bookmarks: next });
                await api.patchConfig({ bookmarks: next });
              }}
              onContextMenu={(e, node, sel) => {
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY, node, selectedPaths: sel });
              }}
            />
            <div className="resize-handle" onMouseDown={(e) => startResize('left', e.clientX)} />
          </>
        )}

        {/* Main Multi-Pane Workspace */}
        <main className="workspace-root">
          {panes.map((pane) => {
            const tab = pane.tabs.find((t) => t.id === pane.activeTabId) || null;
            const tabPath = tab?.kind === 'file' ? tab.path || null : null;
            const doc = tabPath ? docs[tabPath] : undefined;
            const ext = tabPath?.split('.').pop()?.toLowerCase() || '';
            const isMd = ext === 'md';
            const isCanvas = ext === 'canvas';
            const isBookmarked = Boolean(
              tabPath && config?.bookmarks.some((b) => b.path === tabPath),
            );
            const cssClasses = doc?.meta?.cssclasses?.join(' ') || '';

            return (
              <section
                key={pane.id}
                className={`workspace-pane ${pane.id === focusedPaneId ? 'focused' : ''}`}
                onMouseDown={() => setFocusedPaneId(pane.id)}
              >
                {/* Tab Bar */}
                <div className="pane-tab-bar">
                  {pane.tabs.map((t) => {
                    const isDirty = Boolean(
                      t.path && docs[t.path] && docs[t.path].content !== docs[t.path].savedContent,
                    );
                    return (
                      <div
                        key={t.id}
                        className={`pane-tab ${t.id === pane.activeTabId ? 'active' : ''}`}
                        onClick={() =>
                          setPanes((prev) =>
                            prev.map((p) => (p.id === pane.id ? { ...p, activeTabId: t.id } : p)),
                          )
                        }
                        title={t.path || t.title}
                      >
                        {tabIcon(t)}
                        <span className="pane-tab-title">{t.title}</span>
                        {t.pinned && <Pin size={11} color="var(--text-accent)" />}
                        {isDirty && <span className="pane-tab-dirty" />}
                        <button
                          className="pane-tab-close"
                          onClick={(e) => {
                            e.stopPropagation();
                            closeTab(pane.id, t.id);
                          }}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    );
                  })}
                  <button
                    className="icon-btn"
                    style={{ marginBottom: 4 }}
                    onClick={() => setShowQuickSwitcher(true)}
                    title="Nowa karta (Ctrl+O)"
                  >
                    <Plus size={14} />
                  </button>
                </div>

                {/* View Header (shown for files & graph) */}
                {tab && tab.kind !== 'home' && tab.kind !== 'kanban' && tab.kind !== 'calendar' && (
                  <div className="view-header">
                    <div className="view-header-nav">
                      <button
                        className="icon-btn"
                        disabled={tab.historyIdx <= 0}
                        onClick={() => navigateHistory(pane.id, tab.id, -1)}
                        title="Wstecz (Alt+←)"
                      >
                        <ArrowLeft size={14} />
                      </button>
                      <button
                        className="icon-btn"
                        disabled={tab.historyIdx >= tab.history.length - 1}
                        onClick={() => navigateHistory(pane.id, tab.id, 1)}
                        title="Dalej (Alt+→)"
                      >
                        <ArrowRight size={14} />
                      </button>

                      <div className="breadcrumbs">
                        {tab.kind === 'graph' ? (
                          <span className="breadcrumb-current">Widok grafu wiedzy</span>
                        ) : (
                          (tabPath || '').split('/').map((part, idx, arr) => (
                            <React.Fragment key={idx}>
                              {idx > 0 && <span className="breadcrumb-sep">/</span>}
                              <span
                                className={idx === arr.length - 1 ? 'breadcrumb-current' : ''}
                              >
                                {idx === arr.length - 1 ? part.replace(/\.md$/i, '') : part}
                              </span>
                            </React.Fragment>
                          ))
                        )}
                      </div>
                    </div>

                    <div className="view-header-actions">
                      {isMd && (
                        <>
                          <button
                            className={`mode-pill ${tab.mode === 'reading' ? 'active' : ''}`}
                            onClick={() => cycleTabMode(pane.id, tab.id, 'reading')}
                            title="Tryb czytania (Reading View)"
                          >
                            <BookOpen size={12} /> Podgląd
                          </button>
                          <button
                            className={`mode-pill ${tab.mode === 'live' ? 'active' : ''}`}
                            onClick={() => cycleTabMode(pane.id, tab.id, 'live')}
                            title="Edycja na żywo (Live Preview)"
                          >
                            <Edit3 size={12} /> Edycja
                          </button>
                          <button
                            className={`mode-pill ${tab.mode === 'source' ? 'active' : ''}`}
                            onClick={() => cycleTabMode(pane.id, tab.id, 'source')}
                            title="Czysty Markdown (Source Mode)"
                          >
                            <Code2 size={12} /> Źródło
                          </button>
                        </>
                      )}

                      {tabPath && (
                        <>
                          <button
                            className={`icon-btn ${isBookmarked ? 'active' : ''}`}
                            onClick={() => toggleBookmarkForPath(tabPath)}
                            title={isBookmarked ? 'Usuń z zakładek' : 'Dodaj do zakładek'}
                          >
                            <Bookmark size={14} />
                          </button>
                          <button
                            className="icon-btn"
                            onClick={() =>
                              openFile(tabPath, {
                                split: true,
                                mode: tab.mode === 'reading' ? 'live' : 'reading',
                              })
                            }
                            title="Otwórz obok (Split Right)"
                          >
                            <Columns size={14} />
                          </button>
                        </>
                      )}

                      {panes.length > 1 && (
                        <button
                          className="icon-btn"
                          onClick={() => setPanes((prev) => prev.filter((p) => p.id !== pane.id))}
                          title="Zamknij panel"
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Pane Body */}
                <div className="pane-content">
                  {!tab || tab.kind === 'home' ? (
                    <HomeDashboard
                      refreshKey={refreshKey}
                      wsConnected={wsConnected}
                      offlineStatus={offlineStatus}
                      onOpenFile={(p, line) => openFile(p, { line })}
                      onOpenKanban={openKanbanTab}
                      onOpenCalendar={openCalendarTab}
                      onOpenGraph={openGraphTab}
                      onOpenAi={toggleAiPanel}
                      onOpenBackups={() => setShowBackupsModal(true)}
                      onOpenDailyNote={handleOpenDailyNote}
                      onQuickSwitcher={() => setShowQuickSwitcher(true)}
                      onNewNote={() => handleCreateNote('')}
                    />
                  ) : tab.kind === 'kanban' ? (
                    <KanbanView
                      refreshKey={refreshKey}
                      onOpenFile={(p, line) => openFile(p, { line })}
                    />
                  ) : tab.kind === 'calendar' ? (
                    <CalendarView
                      refreshKey={refreshKey}
                      onOpenFile={(p, line) => openFile(p, { line })}
                    />
                  ) : tab.kind === 'graph' ? (
                    <GraphView
                      theme={theme}
                      refreshKey={refreshKey}
                      onOpenFile={(p) => openFile(p)}
                    />
                  ) : isCanvas && tabPath ? (
                    <CanvasEditor
                      content={doc?.content || '{"nodes":[],"edges":[]}'}
                      onChange={(serialized) => handleDocChange(tabPath, serialized)}
                      onOpenFile={(p) => openFile(p)}
                    />
                  ) : isMd && tabPath ? (
                    <div
                      className={`note-container ${cssClasses} ${
                        config?.appearance.readableLineLength ? 'readable-line-length' : ''
                      }`}
                    >
                      {doc ? (
                        <>
                          <PropertiesEditor
                            content={doc.content}
                            onChange={(next) => handleDocChange(tabPath, next)}
                          />
                          {tab.mode === 'reading' ? (
                            <MarkdownPreview
                              path={tabPath}
                              content={doc.content}
                              meta={doc.meta}
                              theme={theme}
                              refreshKey={refreshKey}
                              allFilePaths={allFilePaths}
                              onOpenWikilink={(target, from) => handleOpenWikilink(target, from)}
                              onOpenFile={(p, line) => openFile(p, { line })}
                              onSearchTag={(tg) => {
                                setLeftOpen(true);
                                setLeftTab('search');
                                setSearchQuery(`tag:#${tg}`);
                              }}
                              onHoverLink={(target, fromPath, rect) => {
                                if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
                                hoverTimerRef.current = window.setTimeout(() => {
                                  setHoverInfo({ target, fromPath, rect });
                                }, 320);
                              }}
                              onLeaveLink={() => {
                                if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
                                hoverTimerRef.current = window.setTimeout(() => {
                                  setHoverInfo(null);
                                }, 260);
                              }}
                              onToggleCheckboxLine={async (line) => {
                                await api.toggleTask(tabPath, line, false);
                                const fresh = await api.readFile(tabPath);
                                setDocs((prev) => ({
                                  ...prev,
                                  [tabPath]: {
                                    content: fresh.content,
                                    savedContent: fresh.content,
                                    mtime: fresh.mtime,
                                    meta: fresh.meta,
                                    saving: false,
                                  },
                                }));
                                setRefreshKey((k) => k + 1);
                              }}
                            />
                          ) : (
                            <MarkdownEditor
                              path={tabPath}
                              value={doc.content}
                              mode={tab.mode}
                              theme={theme}
                              meta={doc.meta}
                              refreshKey={refreshKey}
                              allNoteNames={allNoteNames}
                              allTags={allTags}
                              scrollToLine={
                                scrollRequest && scrollRequest.path === tabPath
                                  ? scrollRequest.line
                                  : null
                              }
                              onChange={(next) => handleDocChange(tabPath, next)}
                              onOpenWikilink={(target) => handleOpenWikilink(target, tabPath)}
                              onOpenFile={(p, line) => openFile(p, { line })}
                              onHoverLink={(target, rect) => {
                                if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
                                hoverTimerRef.current = window.setTimeout(() => {
                                  setHoverInfo({ target, fromPath: tabPath, rect });
                                }, 320);
                              }}
                              onLeaveLink={() => {
                                if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
                                hoverTimerRef.current = window.setTimeout(() => {
                                  setHoverInfo(null);
                                }, 260);
                              }}
                              onSearchTag={(tg) => {
                                setLeftOpen(true);
                                setLeftTab('search');
                                setSearchQuery(`tag:#${tg}`);
                              }}
                            />
                          )}
                        </>
                      ) : (
                        <div style={{ color: 'var(--text-faint)' }}>Ładowanie notatki...</div>
                      )}
                    </div>
                  ) : tabPath ? (
                    <FileViewer path={tabPath} />
                  ) : null}
                </div>
              </section>
            );
          })}
        </main>

        {rightOpen && (
          <>
            <div className="resize-handle" onMouseDown={(e) => startResize('right', e.clientX)} />
            <RightSidebar
              width={rightWidth}
              activeTab={rightTab}
              onChangeTab={setRightTab}
              activePath={activePath}
              activeMeta={activeDoc?.meta || null}
              theme={theme}
              refreshKey={refreshKey}
              onOpenFile={(p, line) => openFile(p, { line })}
              onOpenWikilink={(target, from) => handleOpenWikilink(target, from)}
              onJumpToLine={(line) => {
                if (!activePath || !focusedPane || !activeTab) return;
                if (activeTab.mode === 'reading') {
                  const heading = activeDoc?.meta?.headings.find((h) => h.line === line);
                  if (heading) {
                    const el = document.getElementById(heading.slug);
                    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }
                } else {
                  setScrollRequest({ path: activePath, line, nonce: Date.now() });
                }
              }}
              onRestoredContent={(path, content) => {
                setDocs((prev) => ({
                  ...prev,
                  [path]: {
                    ...(prev[path] || { meta: null, mtime: Date.now() }),
                    content,
                    savedContent: content,
                    saving: false,
                  },
                }));
              }}
              onAppendToActive={(text) => {
                if (!activePath || !activeDoc) return;
                handleDocChange(activePath, activeDoc.content + text);
              }}
              onCreateNoteFromAi={(title, content) => {
                handleCreateNoteByName(title, `# ${title}\n\n${content}\n`);
              }}
              onClose={() => setRightOpen(false)}
            />
          </>
        )}
      </div>

      {/* Mobile & Tablet Ergonomic Bottom Nav Bar */}
      <nav className="mobile-bottom-nav" aria-label="Nawigacja mobilna">
        <button className={activeTab?.kind === 'home' ? 'active' : ''} onClick={openHomeTab}>
          <Home size={19} />
          <span>Kokpit</span>
        </button>
        <button
          className={leftOpen && leftTab === 'files' ? 'active' : ''}
          onClick={() => {
            setRightOpen(false);
            setLeftTab('files');
            setLeftOpen((v) => !(v && leftTab === 'files'));
          }}
        >
          <Folder size={19} />
          <span>Pliki</span>
        </button>
        <button className={activeTab?.kind === 'kanban' ? 'active' : ''} onClick={openKanbanTab}>
          <Kanban size={19} />
          <span>Kanban</span>
        </button>
        <button className={activeTab?.kind === 'calendar' ? 'active' : ''} onClick={openCalendarTab}>
          <CalendarDays size={19} />
          <span>Kalendarz</span>
        </button>
        <button
          className={rightOpen && rightTab === 'ai' ? 'active' : ''}
          onClick={() => {
            setLeftOpen(false);
            setRightTab('ai');
            setRightOpen((v) => !(v && rightTab === 'ai'));
          }}
        >
          <Sparkles size={19} />
          <span>AI</span>
        </button>
        <button onClick={() => setShowQuickSwitcher(true)}>
          <Search size={19} />
          <span>Szukaj</span>
        </button>
      </nav>

      <StatusBar
        wsConnected={wsConnected}
        connectedClients={connectedClients}
        offlinePending={offlineStatus.pendingCount}
        offlineConflicts={offlineStatus.conflictsCount}
        backlinksCount={activeDoc?.meta?.links.length || 0}
        wordCount={activeDoc?.meta?.wordCount || 0}
        charCount={activeDoc?.meta?.charCount || 0}
        editorMode={activeTab?.mode || 'live'}
        savingState={savingState}
        rightOpen={rightOpen}
        onCycleMode={() => focusedPane && activeTab && cycleTabMode(focusedPane.id, activeTab.id)}
        onToggleRight={() => setRightOpen((v) => !v)}
        onOpenNetworkSettings={() => setSettingsTab('network')}
        onOpenBackups={() => setShowBackupsModal(true)}
      />

      {hoverInfo && (
        <HoverPreview
          target={hoverInfo.target}
          fromPath={hoverInfo.fromPath}
          rect={hoverInfo.rect}
          onMouseEnter={() => {
            if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
          }}
          onMouseLeave={() => setHoverInfo(null)}
          onOpen={(p) => {
            setHoverInfo(null);
            openFile(p);
          }}
        />
      )}

      {showQuickSwitcher && (
        <QuickSwitcher
          onClose={() => setShowQuickSwitcher(false)}
          onOpenFile={(p) => openFile(p)}
          onCreateNoteByName={handleCreateNoteByName}
        />
      )}

      {showCommandPalette && (
        <CommandPalette commands={commands} onClose={() => setShowCommandPalette(false)} />
      )}

      {settingsTab && config && (
        <SettingsModal
          config={config}
          initialTab={settingsTab}
          onClose={() => setSettingsTab(null)}
          onUpdateAppearance={updateAppearance}
        />
      )}

      {showBackupsModal && (
        <BackupsModal
          onClose={() => setShowBackupsModal(false)}
          onSyncNow={syncOfflineMirror}
          onRestoredFromTrash={(p) => {
            api.getTree().then((r) => setTree(r.tree)).catch(() => {});
            openFile(p);
          }}
        />
      )}

      {inputModal && <InputModal config={inputModal} onClose={() => setInputModal(null)} />}

      {zoomHud !== null && <div className="font-zoom-toast">Widok: {zoomHud}%</div>}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          node={contextMenu.node}
          selectedPaths={contextMenu.selectedPaths}
          onClose={() => setContextMenu(null)}
          onOpenNewTab={(p) => openFile(p, { newTab: true })}
          onOpenSplit={(p) => openFile(p, { split: true })}
          onNewNoteIn={(folder) => handleCreateNote(folder)}
          onNewFolderIn={(folder) => handleCreateFolder(folder)}
          onRename={(node) => {
            setInlineCreate(null);
            setInlineRenamePath({ path: node.path, nonce: Date.now() });
          }}
          onDuplicate={async (p) => {
            const res = await api.duplicateFile(p);
            const treeRes = await api.getTree();
            setTree(treeRes.tree);
            openFile(res.path);
          }}
          onBookmark={(node) => toggleBookmarkForPath(node.path)}
          onDelete={handleDeleteNode}
          onBulkMove={handleBulkMovePrompt}
          onBulkDelete={handleBulkDelete}
        />
      )}
    </div>
  );
};
