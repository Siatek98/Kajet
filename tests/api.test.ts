import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A write schedules a desktop sync unit; tests must never start real services.
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  execFile: vi.fn(),
}));

import { loadEnv, remoteUrl } from '../server/src/config.js';
import { BackupManager } from '../server/src/backupManager.js';
import { VaultIndexer } from '../server/src/indexer.js';
import { createApiRouter } from '../server/src/routes.js';
import { VaultFs } from '../server/src/vaultFs.js';

let dir: string;
let server: Server;
let base: string;

async function start(authPassword: string) {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kajet-api-'));
  const vaultPath = path.join(dir, 'vault');
  await fs.mkdir(vaultPath);
  const vaultFs = new VaultFs(vaultPath, path.join(dir, 'history'));
  const indexer = new VaultIndexer(vaultPath);
  await vaultFs.createFile('Home.md', '# Home\n');
  await indexer.rebuild();
  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter({
    env: { vaultPath, port: 0, bindHosts: [], authPassword, historyDir: path.join(dir, 'history'), appStateDir: path.join(dir, 'state') },
    vaultFs,
    indexer,
    backupManager: new BackupManager(vaultPath),
    broadcast: () => {},
    getClientCount: () => 0,
    getBoundUrls: () => [],
  }));
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}

const send = (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await fs.rm(dir, { recursive: true, force: true });
});

describe('with a password', () => {
  beforeEach(() => start('secret'));

  it('protects notes but leaves health and login open', async () => {
    expect((await send('GET', '/file?path=Home.md')).status).toBe(401);
    expect((await send('GET', '/file?path=Home.md', undefined, { 'x-vault-token': 'wrong' })).status).toBe(401);
    expect((await send('DELETE', '/file?path=Home.md')).status).toBe(401);
    expect((await send('GET', '/file?path=Home.md', undefined, { 'x-vault-token': 'secret' })).status).toBe(200);
    expect((await send('GET', '/health')).status).toBe(200);
    expect((await send('POST', '/auth/login', { password: 'wrong' })).status).toBe(401);
    expect((await send('POST', '/auth/login', { password: 'secret' })).status).toBe(200);
  });
});

describe('without a password', () => {
  beforeEach(() => start(''));

  it('edits a note in place under a heading', async () => {
    const res = await send('PATCH', '/file', { path: 'Home.md', mode: 'insert_under_heading', heading: 'Home', content: 'line' });
    expect(res.status).toBe(200);
    expect(await fs.readFile(path.join(dir, 'vault/Home.md'), 'utf8')).toContain('# Home\nline');
  });

  it('does not write outside the vault', async () => {
    await fs.writeFile(path.join(dir, 'secret.md'), 'private');
    expect((await send('GET', '/file?path=../secret.md')).ok).toBe(false);
    expect((await send('POST', '/file', { path: '../evil.md', content: 'x' })).ok).toBe(false);
    await expect(fs.access(path.join(dir, 'evil.md'))).rejects.toThrow();
  });
});

describe('configuration', () => {
  beforeEach(() => start(''));

  it('offers the first non-loopback address to other devices', () => {
    expect(remoteUrl(['http://127.0.0.1:3847', 'http://10.0.0.1:3847'])).toBe('http://10.0.0.1:3847');
    expect(remoteUrl(['http://127.0.0.1:3847'])).toBe('http://127.0.0.1:3847');
    expect(remoteUrl([])).toBeNull();
  });

  it('requires a vault and listens on loopback by default', () => {
    vi.stubEnv('VAULT_PATH', '');
    expect(() => loadEnv()).toThrow(/VAULT_PATH/);
    vi.stubEnv('VAULT_PATH', dir);
    vi.stubEnv('BIND_HOSTS', '');
    expect(loadEnv().bindHosts).toEqual(['127.0.0.1']);
    vi.unstubAllEnvs();
  });
});
