import type {
  FileNode,
  GraphData,
  GraphSettings,
  HistorySnapshot,
  NoteLinksResponse,
  NoteMeta,
  SearchResult,
  TagCount,
  TaskColumnStatus,
  TaskItem,
  TaskPriority,
  VaultConfig,
  WsEvent,
} from '../../../shared/types';
import { offlineStore } from '../offline/offlineStore';

let authToken = localStorage.getItem('obsidian_auth_token') || '';

export function setAuthToken(token: string) {
  authToken = token;
  if (token) localStorage.setItem('obsidian_auth_token', token);
  else localStorage.removeItem('obsidian_auth_token');
}

export function getAuthToken(): string {
  return authToken;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (authToken) {
    headers['x-vault-token'] = authToken;
  }
  const res = await fetch(url, { ...options, headers });
  if (res.status === 401) {
    throw new Error('UNAUTHORIZED');
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export function rawFileUrl(relPath: string): string {
  const params = new URLSearchParams({ path: relPath });
  if (authToken) params.set('token', authToken);
  return `/api/raw?${params.toString()}`;
}

export interface DashboardPayload {
  latestDaily: { path: string; name: string; date: string; mtime: number } | null;
  latestMarket: { path: string; name: string; date: string; mtime: number } | null;
  recentNotes: { path: string; name: string; folder: string; mtime: number; wordCount: number }[];
  openListaTasks: TaskItem[];
  totalListaTasks: number;
  inProgressCount: number;
  openTotalTasks: number;
  backupsCount: number;
  lastBackupMtime: number | null;
  stats: VaultConfig['stats'];
}

export interface CalendarPayload {
  year: number;
  month: number;
  dailyNotes: Record<string, string>;
  marketNotes: Record<string, string>;
  tasksByDate: Record<string, TaskItem[]>;
}

export interface BackupListPayload {
  backups: { name: string; size: number; mtime: number }[];
  trash: { name: string; type: 'file' | 'folder'; size: number; mtime: number }[];
  backupDir: string;
}

export const api = {
  authStatus: () => apiFetch<{ required: boolean }>('/api/auth/status'),
  login: (password: string) =>
    apiFetch<{ ok: boolean }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  getConfig: async (): Promise<VaultConfig> => {
    try {
      return await apiFetch<VaultConfig>('/api/config');
    } catch (e) {
      if (e instanceof Error && e.message === 'UNAUTHORIZED') throw e;
      const cached = await offlineStore.getMeta<VaultConfig>('config');
      if (cached) return cached;
      throw e;
    }
  },

  patchConfig: (patch: Record<string, unknown>) =>
    apiFetch<{ ok: boolean }>('/api/config', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getNetworkQr: (url?: string) =>
    apiFetch<{ url: string; qrDataUrl: string }>(
      `/api/network/qr${url ? `?url=${encodeURIComponent(url)}` : ''}`,
    ),

  getTree: async (): Promise<{ tree: FileNode[]; stats: VaultConfig['stats'] }> => {
    try {
      return await apiFetch<{ tree: FileNode[]; stats: VaultConfig['stats'] }>('/api/tree');
    } catch (e) {
      const tree = await offlineStore.getMeta<FileNode[]>('tree');
      const cfg = await offlineStore.getMeta<VaultConfig>('config');
      if (tree) {
        return {
          tree,
          stats: cfg?.stats || {
            totalFiles: 0,
            markdownFiles: 0,
            totalWords: 0,
            totalTags: 0,
            totalTasks: 0,
            openTasks: 0,
          },
        };
      }
      throw e;
    }
  },

  readFile: async (
    relPath: string,
  ): Promise<{ path: string; content: string; mtime: number; size: number; meta: NoteMeta | null }> => {
    try {
      const res = await apiFetch<{
        path: string;
        content: string;
        mtime: number;
        size: number;
        meta: NoteMeta | null;
      }>(`/api/file?path=${encodeURIComponent(relPath)}`);
      offlineStore.putFile({
        path: res.path,
        content: res.content,
        mtime: res.mtime,
        meta: res.meta,
      });
      return res;
    } catch (e) {
      const cached = await offlineStore.getFile(relPath);
      if (cached) {
        return {
          path: cached.path,
          content: cached.content,
          mtime: cached.mtime,
          size: cached.content.length,
          meta: cached.meta,
        };
      }
      throw e;
    }
  },

  saveFile: async (relPath: string, content: string, baseMtime = 0) => {
    try {
      const res = await apiFetch<{ ok: boolean; path: string; mtime: number; meta: NoteMeta | null }>(
        '/api/file',
        {
          method: 'PUT',
          body: JSON.stringify({ path: relPath, content }),
        },
      );
      offlineStore.putFile({ path: relPath, content, mtime: res.mtime, meta: res.meta });
      return { ...res, offlineQueued: false };
    } catch (e) {
      if (e instanceof Error && e.message === 'UNAUTHORIZED') throw e;
      const existing = await offlineStore.getFile(relPath);
      const now = Date.now();
      await offlineStore.putFile({
        path: relPath,
        content,
        mtime: now,
        meta: existing?.meta || null,
      });
      await offlineStore.queueEdit({
        path: relPath,
        content,
        baseMtime: baseMtime || existing?.mtime || 0,
        updatedAt: now,
      });
      return { ok: true, path: relPath, mtime: now, meta: existing?.meta || null, offlineQueued: true };
    }
  },

  patchFile: (body: Record<string, unknown>) =>
    apiFetch<{ ok: boolean; path: string; mtime: number }>('/api/file', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  createFile: (relPath: string, content = '') =>
    apiFetch<{ ok: boolean; path: string; mtime: number }>('/api/file', {
      method: 'POST',
      body: JSON.stringify({ path: relPath, content }),
    }),

  createFolder: (relPath: string) =>
    apiFetch<{ ok: boolean; path: string }>('/api/folder', {
      method: 'POST',
      body: JSON.stringify({ path: relPath }),
    }),

  duplicateFile: (relPath: string) =>
    apiFetch<{ ok: boolean; path: string }>('/api/duplicate', {
      method: 'POST',
      body: JSON.stringify({ path: relPath }),
    }),

  rename: (oldPath: string, newPath: string) =>
    apiFetch<{ ok: boolean; oldPath: string; newPath: string; updatedLinks: string[] }>(
      '/api/rename',
      {
        method: 'POST',
        body: JSON.stringify({ oldPath, newPath }),
      },
    ),

  deleteFile: (relPath: string) =>
    apiFetch<{ ok: boolean }>(`/api/file?path=${encodeURIComponent(relPath)}`, {
      method: 'DELETE',
    }),

  resolveLink: (target: string, from?: string) =>
    apiFetch<{ target: string; resolved: string | null }>(
      `/api/resolve?target=${encodeURIComponent(target)}${
        from ? `&from=${encodeURIComponent(from)}` : ''
      }`,
    ),

  getLinks: (relPath: string) =>
    apiFetch<NoteLinksResponse>(`/api/links?path=${encodeURIComponent(relPath)}`),

  getTags: () => apiFetch<{ tags: TagCount[] }>('/api/tags'),

  quickSwitch: async (q: string) => {
    try {
      return await apiFetch<{
        items: { path: string; name: string; basename: string; folder: string; ext: string; mtime: number }[];
      }>(`/api/quick-switch?q=${encodeURIComponent(q)}`);
    } catch {
      const files = await offlineStore.getAllFiles();
      const needle = q.trim().toLowerCase();
      const items = files
        .filter((f) => !needle || f.path.toLowerCase().includes(needle))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 40)
        .map((f) => {
          const name = f.path.split('/').pop() || f.path;
          return {
            path: f.path,
            name,
            basename: name.replace(/\.md$/i, ''),
            folder: f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '',
            ext: name.split('.').pop() || 'md',
            mtime: f.mtime,
          };
        });
      return { items };
    }
  },

  search: async (q: string, opts: { caseSensitive?: boolean; regex?: boolean } = {}) => {
    try {
      return await apiFetch<{ query: string; results: SearchResult[] }>(
        `/api/search?q=${encodeURIComponent(q)}&caseSensitive=${Boolean(opts.caseSensitive)}&regex=${Boolean(opts.regex)}`,
      );
    } catch {
      // Offline local search across IndexedDB mirror!
      const files = await offlineStore.getAllFiles();
      const needle = q.trim().toLowerCase();
      if (!needle) return { query: q, results: [] };
      const results: SearchResult[] = [];
      for (const f of files) {
        const lines = f.content.split(/\r?\n/);
        const matches: SearchResult['matches'] = [];
        lines.forEach((line, i) => {
          const idx = line.toLowerCase().indexOf(needle);
          if (idx !== -1 && matches.length < 8) {
            matches.push({ line: i + 1, text: line.slice(0, 220), start: idx, end: idx + needle.length });
          }
        });
        if (matches.length > 0 || f.path.toLowerCase().includes(needle)) {
          const name = (f.path.split('/').pop() || f.path).replace(/\.md$/i, '');
          results.push({
            path: f.path,
            name,
            folder: f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '',
            score: matches.length + 1,
            matches,
          });
        }
      }
      return { query: q, results };
    }
  },

  // ---- Tasks, Kanban, Calendar, Dashboard ----
  queryTasks: async (query: string): Promise<{ tasks: TaskItem[] }> => {
    try {
      return await apiFetch<{ tasks: TaskItem[] }>('/api/tasks/query', {
        method: 'POST',
        body: JSON.stringify({ query }),
      });
    } catch {
      const cached = (await offlineStore.getMeta<TaskItem[]>('tasks')) || [];
      return { tasks: cached };
    }
  },

  toggleTask: (relPath: string, line: number, addDoneDate = true) =>
    apiFetch<{ ok: boolean; path: string; mtime: number }>('/api/tasks/toggle', {
      method: 'POST',
      body: JSON.stringify({ path: relPath, line, addDoneDate }),
    }),

  setTaskStatus: (relPath: string, line: number, status: TaskColumnStatus) =>
    apiFetch<{ ok: boolean; path: string; mtime: number }>('/api/tasks/status', {
      method: 'POST',
      body: JSON.stringify({ path: relPath, line, status }),
    }),

  addTask: (body: {
    path?: string;
    text: string;
    due?: string;
    priority?: TaskPriority;
    status?: TaskColumnStatus;
  }) =>
    apiFetch<{ ok: boolean; path: string; mtime: number }>('/api/tasks/add', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateTask: (body: {
    path: string;
    line: number;
    text?: string;
    due?: string | null;
    priority?: TaskPriority;
  }) =>
    apiFetch<{ ok: boolean; path: string; mtime: number }>('/api/tasks/update', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getDashboard: async (): Promise<DashboardPayload> => {
    try {
      return await apiFetch<DashboardPayload>('/api/dashboard');
    } catch {
      const files = await offlineStore.getAllFiles();
      const tasks = (await offlineStore.getMeta<TaskItem[]>('tasks')) || [];
      const cfg = await offlineStore.getMeta<VaultConfig>('config');
      const findLatest = (re: RegExp) => {
        const hits = files
          .map((f) => {
            const name = f.path.split('/').pop() || '';
            const m = name.match(re);
            return m ? { path: f.path, name: name.replace(/\.md$/i, ''), date: m[1], mtime: f.mtime } : null;
          })
          .filter((x): x is { path: string; name: string; date: string; mtime: number } => Boolean(x))
          .sort((a, b) => b.date.localeCompare(a.date));
        return hits[0] || null;
      };
      const lista = tasks.filter((t) => t.path.toLowerCase().includes('lista zadań.md'));
      return {
        latestDaily: findLatest(/Przegląd dnia (\d{4}-\d{2}-\d{2})\.md$/i),
        latestMarket: findLatest(/Przegląd rynku (\d{4}-\d{2}-\d{2})\.md$/i),
        recentNotes: [...files]
          .sort((a, b) => b.mtime - a.mtime)
          .slice(0, 8)
          .map((f) => ({
            path: f.path,
            name: (f.path.split('/').pop() || f.path).replace(/\.md$/i, ''),
            folder: f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '',
            mtime: f.mtime,
            wordCount: f.meta?.wordCount || 0,
          })),
        openListaTasks: lista.filter((t) => !t.done),
        totalListaTasks: lista.length,
        inProgressCount: tasks.filter((t) => t.status === 'in_progress').length,
        openTotalTasks: tasks.filter((t) => !t.done).length,
        backupsCount: 0,
        lastBackupMtime: null,
        stats: cfg?.stats || {
          totalFiles: files.length,
          markdownFiles: files.length,
          totalWords: 0,
          totalTags: 0,
          totalTasks: tasks.length,
          openTasks: tasks.filter((t) => !t.done).length,
        },
      };
    }
  },

  getCalendar: (year: number, month: number) =>
    apiFetch<CalendarPayload>(`/api/calendar?year=${year}&month=${month}`),

  openDailyNote: () =>
    apiFetch<{ path: string; created: boolean }>('/api/daily-note', { method: 'POST' }),

  openDailyNoteForDate: (date: string) =>
    apiFetch<{ path: string; created: boolean }>('/api/daily-note/date', {
      method: 'POST',
      body: JSON.stringify({ date }),
    }),

  // ---- AI Codex / ChatGPT ----
  getAiStatus: () =>
    apiFetch<{ available: boolean; provider: string; codexReady: boolean; openaiReady: boolean }>(
      '/api/ai/status',
    ),

  aiChat: (body: {
    prompt: string;
    activePath?: string;
    includeActiveNote?: boolean;
    includeVaultContext?: boolean;
    history?: { role: 'user' | 'assistant'; content: string }[];
  }) =>
    apiFetch<{ reply: string; provider: string; sources: string[] }>('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ---- Backups & Trash ----
  getBackups: () => apiFetch<BackupListPayload>('/api/backups'),

  createBackup: (label = 'manual') =>
    apiFetch<{ ok: boolean; backup: { name: string; size: number; mtime: number } }>(
      '/api/backups/create',
      { method: 'POST', body: JSON.stringify({ label }) },
    ),

  deleteBackup: (name: string) =>
    apiFetch<{ ok: boolean }>(`/api/backups/${encodeURIComponent(name)}`, {
      method: 'DELETE',
    }),

  backupDownloadUrl: (name: string) => {
    const params = new URLSearchParams();
    if (authToken) params.set('token', authToken);
    return `/api/backups/download/${encodeURIComponent(name)}${params.toString() ? `?${params}` : ''}`;
  },

  restoreTrash: (name: string, targetFolder = '') =>
    apiFetch<{ ok: boolean; path: string }>('/api/trash/restore', {
      method: 'POST',
      body: JSON.stringify({ name, targetFolder }),
    }),

  // ---- Offline Bundle & Outbox Flush ----
  syncBundle: async () => {
    const bundle = await apiFetch<{
      syncedAt: number;
      config: VaultConfig;
      tree: FileNode[];
      tasks: TaskItem[];
      files: Record<string, { content: string; mtime: number; meta: NoteMeta | null }>;
    }>('/api/sync/bundle');
    await offlineStore.saveBundle(bundle);
    return bundle;
  },

  flushOfflineOutbox: async (): Promise<{ synced: number; conflicts: number }> => {
    const outbox = await offlineStore.getOutbox();
    let synced = 0;
    let conflicts = 0;
    for (const item of outbox) {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers['x-vault-token'] = authToken;
      const res = await fetch('/api/sync/push', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          path: item.path,
          content: item.content,
          baseMtime: item.baseMtime,
        }),
      });
      if (res.ok) {
        await offlineStore.removeOutbox(item.path);
        synced++;
      } else if (res.status === 409) {
        const data = await res.json();
        await offlineStore.putConflict({
          path: item.path,
          serverContent: data.serverContent,
          serverMtime: data.serverMtime,
          localContent: item.content,
          patch: data.patch,
          detectedAt: Date.now(),
        });
        await offlineStore.removeOutbox(item.path);
        conflicts++;
      }
    }
    return { synced, conflicts };
  },

  forcePushFile: (relPath: string, content: string) =>
    apiFetch<{ status: string; path: string; mtime: number }>('/api/sync/push', {
      method: 'POST',
      body: JSON.stringify({ path: relPath, content, force: true }),
    }),

  // ---- Graph & History ----
  getGraph: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) sp.set(k, String(v));
    }
    return apiFetch<GraphData>(`/api/graph?${sp.toString()}`);
  },

  saveGraphSettings: (settings: Partial<GraphSettings>) =>
    apiFetch<GraphSettings>('/api/graph/settings', {
      method: 'PATCH',
      body: JSON.stringify(settings),
    }),

  getHistory: (relPath: string) =>
    apiFetch<{ snapshots: HistorySnapshot[] }>(
      `/api/history?path=${encodeURIComponent(relPath)}`,
    ),

  getHistoryDiff: (relPath: string, id: string) =>
    apiFetch<{ oldContent: string; currentContent: string; patch: string }>(
      `/api/history/diff?path=${encodeURIComponent(relPath)}&id=${encodeURIComponent(id)}`,
    ),

  restoreHistory: (relPath: string, id: string) =>
    apiFetch<{ ok: boolean; content: string; mtime: number }>('/api/history/restore', {
      method: 'POST',
      body: JSON.stringify({ path: relPath, id }),
    }),
};

export function connectVaultWs(
  onEvent: (event: WsEvent) => void,
  onStatus: (connected: boolean) => void,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let reconnectTimer: number | null = null;

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const tokenParam = authToken ? `?token=${encodeURIComponent(authToken)}` : '';
    ws = new WebSocket(`${proto}//${window.location.host}/ws${tokenParam}`);

    ws.onopen = () => onStatus(true);
    ws.onmessage = (ev) => {
      try {
        onEvent(JSON.parse(ev.data) as WsEvent);
      } catch {
        // ignore
      }
    };
    ws.onclose = () => {
      onStatus(false);
      if (!closed) {
        reconnectTimer = window.setTimeout(connect, 2500);
      }
    };
    ws.onerror = () => {
      ws?.close();
    };
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) window.clearTimeout(reconnectTimer);
    ws?.close();
  };
}
