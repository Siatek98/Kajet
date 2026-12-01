import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type { WsEvent } from '../../shared/types.js';
import { loadEnv } from './config.js';
import { VaultFs } from './vaultFs.js';
import { VaultIndexer } from './indexer.js';
import { createApiRouter } from './routes.js';
import { startVaultWatcher } from './watcher.js';
import { BackupManager } from './backupManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  const env = loadEnv();
  const vaultFs = new VaultFs(env.vaultPath, env.historyDir);
  const indexer = new VaultIndexer(env.vaultPath);
  const backupManager = new BackupManager(env.vaultPath);

  console.log(`[Vault] Indeksowanie sejfu: ${env.vaultPath}`);
  const t0 = Date.now();
  await indexer.rebuild();
  const stats = indexer.getStats();
  console.log(
    `[Vault] Zaindeksowano ${stats.totalFiles} plików (${stats.markdownFiles} notatek .md, ${stats.totalTags} tagów, ${stats.totalTasks} zadań) w ${Date.now() - t0}ms`,
  );

  // Automatic daily rolling backup (non-blocking)
  backupManager.maybeCreateDailyBackup();
  const backupTimer = setInterval(() => {
    backupManager.maybeCreateDailyBackup();
  }, 12 * 60 * 60 * 1000);

  const app = express();
  app.use(express.json({ limit: '20mb' }));

  // WebSocket Hub
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();

  const broadcast = (event: WsEvent) => {
    const payload = JSON.stringify(event);
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  };

  wss.on('connection', (ws) => {
    clients.add(ws);
    broadcast({ type: 'clients:count', count: clients.size });

    ws.on('close', () => {
      clients.delete(ws);
      broadcast({ type: 'clients:count', count: clients.size });
    });
  });

  const boundUrls: string[] = [];

  app.use(
    '/api',
    createApiRouter({
      env,
      vaultFs,
      indexer,
      backupManager,
      broadcast,
      getClientCount: () => clients.size,
      getBoundUrls: () => [...boundUrls],
    }),
  );

  // Serve compiled frontend static bundle
  const candidateDistDirs = [
    path.resolve(process.cwd(), 'dist/client'),
    path.resolve(__dirname, '../../../client'),
    path.resolve(__dirname, '../../client'),
  ];
  const clientDistDir = candidateDistDirs.find((d) => fs.existsSync(path.join(d, 'index.html')));

  if (clientDistDir) {
    app.use(express.static(clientDistDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.send('Obsidian Self-Hosted API działa. Zbuduj frontend przez npm run build:client.');
    });
  }

  // Start file watcher
  const watcher = startVaultWatcher(env.vaultPath, indexer, broadcast);

  // Bind HTTP + WS server on each requested host (e.g. loopback and a VPN address)
  const servers: http.Server[] = [];

  for (const host of env.bindHosts) {
    const server = http.createServer(app);

    server.on('upgrade', (req, socket, head) => {
      if (!req.url?.startsWith('/ws')) {
        socket.destroy();
        return;
      }
      if (env.authPassword) {
        const urlObj = new URL(req.url, 'http://localhost');
        if (urlObj.searchParams.get('token') !== env.authPassword) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    });

    await new Promise<void>((resolve) => {
      server.on('error', (err: NodeJS.ErrnoException) => {
        console.warn(`[Network] Nie udało się zbindować ${host}:${env.port} (${err.code || err.message})`);
        resolve();
      });
      server.listen(env.port, host, () => {
        const url = `http://${host}:${env.port}`;
        boundUrls.push(url);
        console.log(`[Server] Nasłuchuje na ${url}`);
        servers.push(server);
        resolve();
      });
    });
  }

  if (servers.length === 0) {
    console.error('[Server] Nie udało się uruchomić na żadnym interfejsie!');
    process.exit(1);
  }

  const shutdown = async () => {
    console.log('\n[Server] Zamykanie...');
    clearInterval(backupTimer);
    await watcher.close();
    wss.close();
    for (const s of servers) s.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
