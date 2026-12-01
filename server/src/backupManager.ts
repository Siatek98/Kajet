import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface BackupEntry {
  name: string;
  size: number;
  mtime: number;
}

export interface TrashEntry {
  name: string;
  type: 'file' | 'folder';
  size: number;
  mtime: number;
}

export class BackupManager {
  readonly backupDir: string;
  readonly vaultRoot: string;

  constructor(vaultRoot: string) {
    this.vaultRoot = path.resolve(vaultRoot);
    this.backupDir = path.join(os.homedir(), '.local/share/kajet/backups');
  }

  async ensureDir(): Promise<void> {
    await fs.mkdir(this.backupDir, { recursive: true });
  }

  async listBackups(): Promise<BackupEntry[]> {
    await this.ensureDir();
    const files = await fs.readdir(this.backupDir);
    const entries: BackupEntry[] = [];
    for (const name of files) {
      if (!name.endsWith('.zip')) continue;
      try {
        const stat = await fs.stat(path.join(this.backupDir, name));
        entries.push({ name, size: stat.size, mtime: stat.mtimeMs });
      } catch {
        // ignore
      }
    }
    return entries.sort((a, b) => b.mtime - a.mtime);
  }

  async createBackup(label = 'manual'): Promise<BackupEntry> {
    await this.ensureDir();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(
      now.getHours(),
    )}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '') || 'manual';
    const name = `kajet-backup-${stamp}-${safeLabel}.zip`;
    const outPath = path.join(this.backupDir, name);

    await execFileAsync(
      'zip',
      [
        '-rq',
        outPath,
        '.',
        '-x',
        '.git/*',
        '.trash/*',
        'node_modules/*',
        '*.conflict*',
      ],
      { cwd: this.vaultRoot, timeout: 60_000 },
    );

    const stat = await fs.stat(outPath);
    await this.pruneOldAutoBackups(14);
    return { name, size: stat.size, mtime: stat.mtimeMs };
  }

  async pruneOldAutoBackups(keepMax = 14): Promise<void> {
    const all = await this.listBackups();
    const auto = all.filter((b) => b.name.includes('-auto.zip'));
    if (auto.length > keepMax) {
      const toDelete = auto.slice(keepMax);
      await Promise.all(
        toDelete.map((b) => fs.unlink(path.join(this.backupDir, b.name)).catch(() => {})),
      );
    }
  }

  async maybeCreateDailyBackup(): Promise<void> {
    try {
      const existing = await this.listBackups();
      const todayPrefix = `kajet-backup-${new Date().toISOString().slice(0, 10)}`;
      if (!existing.some((b) => b.name.startsWith(todayPrefix))) {
        await this.createBackup('auto');
        console.log('[Backup] Utworzono automatyczną dzienną kopię sejfu.');
      }
    } catch (err) {
      console.warn('[Backup] Nie udało się utworzyć automatycznej kopii:', err);
    }
  }

  resolveBackupPath(name: string): string {
    if (!/^[a-zA-Z0-9._-]+\.zip$/.test(name)) {
      throw new Error('Nieprawidłowa nazwa kopii');
    }
    return path.join(this.backupDir, name);
  }

  async deleteBackup(name: string): Promise<void> {
    await fs.unlink(this.resolveBackupPath(name));
  }

  // ---- .trash/ inspection & restore ----

  async listTrash(): Promise<TrashEntry[]> {
    const trashDir = path.join(this.vaultRoot, '.trash');
    try {
      const names = await fs.readdir(trashDir);
      const out: TrashEntry[] = [];
      for (const name of names) {
        try {
          const stat = await fs.stat(path.join(trashDir, name));
          out.push({
            name,
            type: stat.isDirectory() ? 'folder' : 'file',
            size: stat.size,
            mtime: stat.mtimeMs,
          });
        } catch {
          // ignore
        }
      }
      return out.sort((a, b) => b.mtime - a.mtime);
    } catch {
      return [];
    }
  }

  async restoreFromTrash(name: string, targetFolder = ''): Promise<string> {
    if (!name || name.includes('/') || name.includes('..')) {
      throw new Error('Nieprawidłowa nazwa elementu w koszu');
    }
    const src = path.join(this.vaultRoot, '.trash', name);
    const cleanFolder = targetFolder.replace(/^\/+|\/+$/g, '');
    const destRel = cleanFolder ? `${cleanFolder}/${name}` : name;
    const destAbs = path.resolve(this.vaultRoot, destRel);
    if (!destAbs.startsWith(this.vaultRoot + path.sep)) {
      throw new Error('Nieprawidłowa ścieżka docelowa');
    }
    await fs.mkdir(path.dirname(destAbs), { recursive: true });
    let finalAbs = destAbs;
    try {
      await fs.access(finalAbs);
      const ext = path.extname(name);
      const stem = name.slice(0, name.length - ext.length);
      finalAbs = path.join(path.dirname(destAbs), `${stem} (przywrócony)${ext}`);
    } catch {
      // does not exist, good
    }
    await fs.rename(src, finalAbs);
    return path.relative(this.vaultRoot, finalAbs).replace(/\\/g, '/');
  }
}
