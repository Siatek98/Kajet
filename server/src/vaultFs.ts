import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { HistorySnapshot } from '../../shared/types.js';

export class VaultFs {
  readonly vaultRoot: string;
  readonly historyDir: string;

  constructor(vaultRoot: string, historyDir: string) {
    this.vaultRoot = path.resolve(vaultRoot);
    this.historyDir = path.resolve(historyDir);
  }

  /**
   * Resolve a vault-relative path strictly inside vaultRoot (prevents path traversal).
   */
  resolveSafe(relPath: string): string {
    const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const full = path.resolve(this.vaultRoot, cleaned);
    if (full !== this.vaultRoot && !full.startsWith(this.vaultRoot + path.sep)) {
      throw new Error(`Access denied outside vault: ${relPath}`);
    }
    return full;
  }

  toRelative(absPath: string): string {
    return path.relative(this.vaultRoot, absPath).replace(/\\/g, '/');
  }

  async readText(relPath: string): Promise<{ content: string; mtime: number; size: number }> {
    const full = this.resolveSafe(relPath);
    const [content, stat] = await Promise.all([fs.readFile(full, 'utf8'), fs.stat(full)]);
    return { content, mtime: stat.mtimeMs, size: stat.size };
  }

  async writeText(relPath: string, content: string, saveSnapshot = true): Promise<{ mtime: number; size: number }> {
    const full = this.resolveSafe(relPath);
    await fs.mkdir(path.dirname(full), { recursive: true });

    if (saveSnapshot) {
      try {
        const existing = await fs.readFile(full, 'utf8');
        if (existing !== content) {
          await this.saveHistorySnapshot(relPath, existing);
        }
      } catch {
        // File did not exist yet
      }
    }

    await fs.writeFile(full, content, 'utf8');
    const stat = await fs.stat(full);
    return { mtime: stat.mtimeMs, size: stat.size };
  }

  async createFile(relPath: string, initialContent = ''): Promise<{ path: string; mtime: number }> {
    const full = this.resolveSafe(relPath);
    try {
      await fs.access(full);
      throw new Error(`Plik już istnieje: ${relPath}`);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, initialContent, 'utf8');
    const stat = await fs.stat(full);
    return { path: this.toRelative(full), mtime: stat.mtimeMs };
  }

  async createFolder(relPath: string): Promise<string> {
    const full = this.resolveSafe(relPath);
    await fs.mkdir(full, { recursive: true });
    return this.toRelative(full);
  }

  async duplicateFile(relPath: string): Promise<string> {
    const full = this.resolveSafe(relPath);
    const ext = path.extname(full);
    const base = full.slice(0, full.length - ext.length);
    let candidate = `${base} (kopia)${ext}`;
    let counter = 2;
    while (true) {
      try {
        await fs.access(candidate);
        candidate = `${base} (kopia ${counter})${ext}`;
        counter++;
      } catch {
        break;
      }
    }
    await fs.copyFile(full, candidate);
    return this.toRelative(candidate);
  }

  /**
   * Soft-delete to .trash/ just like Obsidian!
   */
  async trash(relPath: string): Promise<void> {
    const full = this.resolveSafe(relPath);
    const trashDir = path.join(this.vaultRoot, '.trash');
    await fs.mkdir(trashDir, { recursive: true });
    const baseName = path.basename(full);
    const ext = path.extname(baseName);
    const stem = baseName.slice(0, baseName.length - ext.length);

    let target = path.join(trashDir, baseName);
    let counter = 1;
    while (true) {
      try {
        await fs.access(target);
        target = path.join(trashDir, `${stem} ${counter}${ext}`);
        counter++;
      } catch {
        break;
      }
    }
    await fs.rename(full, target);
  }

  async rename(oldRelPath: string, newRelPath: string): Promise<{ oldPath: string; newPath: string }> {
    const oldFull = this.resolveSafe(oldRelPath);
    const newFull = this.resolveSafe(newRelPath);
    if (oldFull === newFull) return { oldPath: oldRelPath, newPath: newRelPath };

    try {
      await fs.access(newFull);
      throw new Error(`Cel już istnieje: ${newRelPath}`);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }

    await fs.mkdir(path.dirname(newFull), { recursive: true });
    await fs.rename(oldFull, newFull);
    return {
      oldPath: this.toRelative(oldFull),
      newPath: this.toRelative(newFull),
    };
  }

  /**
   * Update [[wikilinks]] across markdown files when a note is renamed or moved.
   */
  async updateWikilinksOnRename(
    oldRelPath: string,
    newRelPath: string,
    allMarkdownPaths: string[],
  ): Promise<string[]> {
    if (!oldRelPath.endsWith('.md') || !newRelPath.endsWith('.md')) return [];

    const oldNoExt = oldRelPath.replace(/\.md$/i, '');
    const newNoExt = newRelPath.replace(/\.md$/i, '');
    const oldBase = path.basename(oldNoExt);
    const newBase = path.basename(newNoExt);

    const updatedFiles: string[] = [];
    const wikiRe = /(!?\[\[)([^\]|#]+)((?:#[^\]|]*)?)((?:\|[^\]]*)?)(\]\])/g;

    for (const mdPath of allMarkdownPaths) {
      const targetFile = mdPath === oldRelPath ? newRelPath : mdPath;
      let content: string;
      try {
        content = await fs.readFile(this.resolveSafe(targetFile), 'utf8');
      } catch {
        continue;
      }

      let changed = false;
      const replaced = content.replace(
        wikiRe,
        (full, open: string, linkTarget: string, subpath: string, alias: string, close: string) => {
          const trimmed = linkTarget.trim();
          const norm = trimmed.replace(/\.md$/i, '');
          if (norm.toLowerCase() === oldNoExt.toLowerCase()) {
            changed = true;
            return `${open}${newNoExt}${subpath}${alias}${close}`;
          }
          if (norm.toLowerCase() === oldBase.toLowerCase()) {
            changed = true;
            return `${open}${newBase}${subpath}${alias}${close}`;
          }
          return full;
        },
      );

      if (changed) {
        await fs.writeFile(this.resolveSafe(targetFile), replaced, 'utf8');
        updatedFiles.push(targetFile);
      }
    }

    return updatedFiles;
  }

  // ---- Local File Recovery Snapshots (stored outside vault) ----

  private historyFolderFor(relPath: string): string {
    const hash = crypto.createHash('sha1').update(relPath).digest('hex');
    return path.join(this.historyDir, hash);
  }

  async saveHistorySnapshot(relPath: string, content: string): Promise<void> {
    try {
      const dir = this.historyFolderFor(relPath);
      await fs.mkdir(dir, { recursive: true });
      const ts = Date.now();
      // Throttle: avoid saving more than 1 snapshot every 30s for the same file
      const existing = (await fs.readdir(dir)).filter((f) => f.endsWith('.snap')).sort();
      if (existing.length > 0) {
        const lastTs = Number(existing[existing.length - 1].replace('.snap', ''));
        if (ts - lastTs < 30_000) return;
      }
      await fs.writeFile(path.join(dir, `${ts}.snap`), content, 'utf8');
      // Keep max 30 snapshots per file
      if (existing.length >= 30) {
        const toRemove = existing.slice(0, existing.length - 29);
        await Promise.all(toRemove.map((f) => fs.unlink(path.join(dir, f)).catch(() => {})));
      }
    } catch {
      // Non-fatal
    }
  }

  async listSnapshots(relPath: string): Promise<HistorySnapshot[]> {
    const dir = this.historyFolderFor(relPath);
    try {
      const entries = (await fs.readdir(dir))
        .filter((f) => f.endsWith('.snap'))
        .sort()
        .reverse();
      const results: HistorySnapshot[] = [];
      for (const file of entries) {
        const stat = await fs.stat(path.join(dir, file));
        const ts = Number(file.replace('.snap', ''));
        results.push({ id: file.replace('.snap', ''), timestamp: ts, size: stat.size });
      }
      return results;
    } catch {
      return [];
    }
  }

  async readSnapshot(relPath: string, id: string): Promise<string> {
    if (!/^\d+$/.test(id)) throw new Error('Invalid snapshot id');
    const file = path.join(this.historyFolderFor(relPath), `${id}.snap`);
    return fs.readFile(file, 'utf8');
  }
}
