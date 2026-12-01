import type { FileNode, NoteMeta, TaskItem, VaultConfig } from '../../../shared/types';

export interface CachedFile {
  path: string;
  content: string;
  mtime: number;
  meta: NoteMeta | null;
}

export interface OutboxEntry {
  path: string;
  content: string;
  baseMtime: number;
  updatedAt: number;
}

export interface ConflictEntry {
  path: string;
  serverContent: string;
  serverMtime: number;
  localContent: string;
  patch: string;
  detectedAt: number;
}

export interface OfflineStatus {
  cachedFilesCount: number;
  lastSyncedAt: number | null;
  pendingCount: number;
  conflictsCount: number;
}

const DB_NAME = 'kajet_offline_v1';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'path' });
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'path' });
      if (!db.objectStoreNames.contains('conflicts')) db.createObjectStore('conflicts', { keyPath: 'path' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const offlineStore = {
  async saveBundle(bundle: {
    syncedAt: number;
    config: VaultConfig;
    tree: FileNode[];
    tasks: TaskItem[];
    files: Record<string, { content: string; mtime: number; meta: NoteMeta | null }>;
  }): Promise<void> {
    const db = await openDb();
    const tx = db.transaction(['meta', 'files'], 'readwrite');
    const metaStore = tx.objectStore('meta');
    const fileStore = tx.objectStore('files');

    metaStore.put(bundle.config, 'config');
    metaStore.put(bundle.tree, 'tree');
    metaStore.put(bundle.tasks, 'tasks');
    metaStore.put(bundle.syncedAt, 'syncedAt');

    for (const [path, info] of Object.entries(bundle.files)) {
      fileStore.put({ path, content: info.content, mtime: info.mtime, meta: info.meta });
    }

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async getMeta<T>(key: 'config' | 'tree' | 'tasks' | 'syncedAt'): Promise<T | null> {
    try {
      const db = await openDb();
      const tx = db.transaction('meta', 'readonly');
      const val = await idbReq<T | undefined>(tx.objectStore('meta').get(key));
      return val ?? null;
    } catch {
      return null;
    }
  },

  async getFile(path: string): Promise<CachedFile | null> {
    try {
      const db = await openDb();
      const tx = db.transaction('files', 'readonly');
      const val = await idbReq<CachedFile | undefined>(tx.objectStore('files').get(path));
      return val ?? null;
    } catch {
      return null;
    }
  },

  async putFile(entry: CachedFile): Promise<void> {
    try {
      const db = await openDb();
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put(entry);
      await new Promise<void>((resolve) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore
    }
  },

  async getAllFiles(): Promise<CachedFile[]> {
    try {
      const db = await openDb();
      const tx = db.transaction('files', 'readonly');
      return await idbReq<CachedFile[]>(tx.objectStore('files').getAll());
    } catch {
      return [];
    }
  },

  async queueEdit(entry: OutboxEntry): Promise<void> {
    const db = await openDb();
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').put(entry);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async getOutbox(): Promise<OutboxEntry[]> {
    try {
      const db = await openDb();
      const tx = db.transaction('outbox', 'readonly');
      return await idbReq<OutboxEntry[]>(tx.objectStore('outbox').getAll());
    } catch {
      return [];
    }
  },

  async removeOutbox(path: string): Promise<void> {
    const db = await openDb();
    const tx = db.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').delete(path);
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  },

  async putConflict(entry: ConflictEntry): Promise<void> {
    const db = await openDb();
    const tx = db.transaction('conflicts', 'readwrite');
    tx.objectStore('conflicts').put(entry);
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  },

  async getConflicts(): Promise<ConflictEntry[]> {
    try {
      const db = await openDb();
      const tx = db.transaction('conflicts', 'readonly');
      return await idbReq<ConflictEntry[]>(tx.objectStore('conflicts').getAll());
    } catch {
      return [];
    }
  },

  async removeConflict(path: string): Promise<void> {
    const db = await openDb();
    const tx = db.transaction('conflicts', 'readwrite');
    tx.objectStore('conflicts').delete(path);
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  },

  async getStatus(): Promise<OfflineStatus> {
    try {
      const db = await openDb();
      const tx = db.transaction(['meta', 'files', 'outbox', 'conflicts'], 'readonly');
      const [syncedAt, filesCount, outboxCount, conflictsCount] = await Promise.all([
        idbReq<number | undefined>(tx.objectStore('meta').get('syncedAt')),
        idbReq<number>(tx.objectStore('files').count()),
        idbReq<number>(tx.objectStore('outbox').count()),
        idbReq<number>(tx.objectStore('conflicts').count()),
      ]);
      return {
        cachedFilesCount: filesCount || 0,
        lastSyncedAt: syncedAt ?? null,
        pendingCount: outboxCount || 0,
        conflictsCount: conflictsCount || 0,
      };
    } catch {
      return { cachedFilesCount: 0, lastSyncedAt: null, pendingCount: 0, conflictsCount: 0 };
    }
  },
};
