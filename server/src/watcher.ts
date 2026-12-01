import chokidar from 'chokidar';
import path from 'node:path';
import type { WsEvent } from '../../shared/types.js';
import type { VaultIndexer } from './indexer.js';

export function startVaultWatcher(
  vaultRoot: string,
  indexer: VaultIndexer,
  broadcast: (event: WsEvent) => void,
) {
  let treeTimer: NodeJS.Timeout | null = null;
  const pendingChanged = new Set<string>();

  const scheduleTreeRefresh = (reason: string, relPath?: string) => {
    if (treeTimer) clearTimeout(treeTimer);
    treeTimer = setTimeout(async () => {
      await indexer.rebuild();
      broadcast({ type: 'vault:tree', reason, path: relPath });
    }, 250);
  };

  const watcher = chokidar.watch(vaultRoot, {
    ignored: (filePath: string) => {
      const rel = path.relative(vaultRoot, filePath).replace(/\\/g, '/');
      if (!rel) return false;
      const top = rel.split('/')[0];
      if (top === '.trash' || top === '.git' || top === 'node_modules') return true;
      if (top === '.obsidian' && !rel.startsWith('.obsidian/snippets')) return true;
      return false;
    },
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 150,
      pollInterval: 50,
    },
  });

  const toRel = (abs: string) => path.relative(vaultRoot, abs).replace(/\\/g, '/');

  watcher.on('add', (abs) => {
    const rel = toRel(abs);
    if (rel.startsWith('.obsidian/snippets')) {
      broadcast({ type: 'config:changed' });
      return;
    }
    scheduleTreeRefresh('add', rel);
  });

  watcher.on('addDir', (abs) => {
    scheduleTreeRefresh('addDir', toRel(abs));
  });

  watcher.on('unlink', (abs) => {
    const rel = toRel(abs);
    broadcast({ type: 'file:deleted', path: rel });
    scheduleTreeRefresh('unlink', rel);
  });

  watcher.on('unlinkDir', (abs) => {
    scheduleTreeRefresh('unlinkDir', toRel(abs));
  });

  watcher.on('change', async (abs) => {
    const rel = toRel(abs);
    if (rel.startsWith('.obsidian/snippets')) {
      broadcast({ type: 'config:changed' });
      return;
    }
    if (pendingChanged.has(rel)) return;
    pendingChanged.add(rel);
    setTimeout(async () => {
      pendingChanged.delete(rel);
      await indexer.updateSingleFile(rel);
      broadcast({ type: 'file:changed', path: rel, mtime: Date.now() });
    }, 120);
  });

  return watcher;
}
