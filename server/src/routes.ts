import express, { type Request, type Response, type NextFunction } from 'express';
import { execFile } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import QRCode from 'qrcode';
import { createTwoFilesPatch } from 'diff';
import type { WsEvent } from '../../shared/types.js';
import {
  loadCssSnippets,
  loadGraphSettings,
  loadObsidianVaultConfig,
  remoteUrl,
  saveGraphSettings,
  saveLocalUiSettings,
  type ServerEnv,
} from './config.js';
import type { VaultFs } from './vaultFs.js';
import type { VaultIndexer } from './indexer.js';
import {
  insertNewTaskLine,
  queryTasks,
  setTaskLineStatus,
  toggleTaskLine,
  updateTaskLineMeta,
} from './tasksEngine.js';
import { getAiStatus, runAiChat } from './aiCodex.js';
import type { BackupManager } from './backupManager.js';
import type { TaskColumnStatus, TaskPriority } from '../../shared/types.js';

export interface RouteContext {
  env: ServerEnv;
  vaultFs: VaultFs;
  indexer: VaultIndexer;
  backupManager: BackupManager;
  broadcast: (event: WsEvent) => void;
  getClientCount: () => number;
  getBoundUrls: () => string[];
}

function formatDatePattern(pattern: string, date = new Date()): string {
  const yyyy = String(date.getFullYear());
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return pattern
    .replace(/YYYY/g, yyyy)
    .replace(/MM/g, mm)
    .replace(/DD/g, dd)
    .replace(/HH/g, hh)
    .replace(/mm/g, min);
}

export function createApiRouter(ctx: RouteContext) {
  const router = express.Router();

  // Debounced trigger for existing systemd rclone-bisync.service -> near-instant Google Drive sync!
  let gdriveTimer: NodeJS.Timeout | null = null;
  const scheduleGoogleDriveSync = () => {
    if (gdriveTimer) clearTimeout(gdriveTimer);
    gdriveTimer = setTimeout(() => {
      gdriveTimer = null;
      execFile('systemctl', ['--user', 'start', '--no-block', 'rclone-bisync.service'], () => {
        // Non-fatal if rclone-bisync.service is unavailable
      });
    }, 10_000);
  };

  // Trigger debounced Google Drive sync automatically after any mutating API call
  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && !req.path.startsWith('/ai/') && !req.path.startsWith('/auth/') && !req.path.startsWith('/tasks/query')) {
      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          scheduleGoogleDriveSync();
        }
      });
    }
    next();
  });

  // Optional password authentication (if AUTH_PASSWORD is set in .env)
  const authMiddleware = (req: Request, res: Response, next: NextFunction) => {
    if (!ctx.env.authPassword) return next();
    if (req.path === '/auth/status' || req.path === '/auth/login' || req.path === '/health') {
      return next();
    }
    const token =
      req.headers['x-vault-token'] ||
      (typeof req.query.token === 'string' ? req.query.token : '');
    if (token !== ctx.env.authPassword) {
      res.status(401).json({ error: 'Wymagane hasło dostępu' });
      return;
    }
    next();
  };

  router.use(authMiddleware);

  router.get('/health', (_req, res) => {
    res.json({ ok: true, clients: ctx.getClientCount() });
  });

  router.get('/auth/status', (_req, res) => {
    res.json({ required: Boolean(ctx.env.authPassword) });
  });

  router.post('/auth/login', (req, res) => {
    const pw = String(req.body?.password || '');
    if (!ctx.env.authPassword || pw === ctx.env.authPassword) {
      res.json({ ok: true });
    } else {
      res.status(401).json({ error: 'Nieprawidłowe hasło' });
    }
  });

  // ---- Config & Snippets ----
  router.get('/config', async (_req, res, next) => {
    try {
      const cfg = await loadObsidianVaultConfig(ctx.env);
      const urls = ctx.getBoundUrls();
      const wireguardUrl = remoteUrl(urls);
      res.json({
        ...cfg,
        network: {
          port: ctx.env.port,
          bindHosts: ctx.env.bindHosts,
          urls,
          wireguardUrl,
          connectedClients: ctx.getClientCount(),
          authRequired: Boolean(ctx.env.authPassword),
        },
        stats: ctx.indexer.getStats(),
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/config', async (req, res, next) => {
    try {
      const allowed = [
        'theme',
        'themeId',
        'accentColor',
        'baseFontSize',
        'readableLineLength',
        'showRibbon',
        'showAllFiles',
        'enabledCssSnippets',
        'bookmarks',
      ] as const;
      const patch: Record<string, unknown> = {};
      for (const k of allowed) {
        if (k in (req.body || {})) patch[k] = req.body[k];
      }
      await saveLocalUiSettings(ctx.env, patch);
      ctx.broadcast({ type: 'config:changed' });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/snippets.css', async (_req, res, next) => {
    try {
      const cfg = await loadObsidianVaultConfig(ctx.env);
      const css = await loadCssSnippets(ctx.env, cfg.appearance.enabledCssSnippets);
      res.type('text/css').send(css);
    } catch (err) {
      next(err);
    }
  });

  router.get('/network/qr', async (req, res, next) => {
    try {
      const urls = ctx.getBoundUrls();
      const targetUrl =
        (typeof req.query.url === 'string' && req.query.url) ||
        remoteUrl(urls) ||
        `http://127.0.0.1:${ctx.env.port}`;
      const dataUrl = await QRCode.toDataURL(targetUrl, {
        width: 240,
        margin: 1,
        color: { dark: '#e2e2e2', light: '#1e1e1e' },
      });
      res.json({ url: targetUrl, qrDataUrl: dataUrl });
    } catch (err) {
      next(err);
    }
  });

  // ---- File Tree & File Operations ----
  router.get('/tree', (_req, res) => {
    res.json({ tree: ctx.indexer.getTree(), stats: ctx.indexer.getStats() });
  });

  router.get('/file', async (req, res, next) => {
    try {
      const relPath = String(req.query.path || '');
      if (!relPath) {
        res.status(400).json({ error: 'Brak parametru path' });
        return;
      }
      const data = await ctx.vaultFs.readText(relPath);
      const meta = ctx.indexer.getNoteMeta(relPath);
      res.json({
        path: relPath,
        content: data.content,
        mtime: data.mtime,
        size: data.size,
        meta,
      });
    } catch (err) {
      next(err);
    }
  });

  // Serve raw binary files (PDF, PNG, JPG, HTML, EPUB, etc.)
  router.get('/raw', async (req, res, next) => {
    try {
      const relPath = String(req.query.path || '');
      if (!relPath) {
        res.status(400).json({ error: 'Brak parametru path' });
        return;
      }
      const full = ctx.vaultFs.resolveSafe(relPath);
      res.sendFile(full);
    } catch (err) {
      next(err);
    }
  });

  router.put('/file', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      if (!relPath) {
        res.status(400).json({ error: 'Brak parametru path' });
        return;
      }
      const stat = await ctx.vaultFs.writeText(relPath, content, true);
      await ctx.indexer.updateSingleFile(relPath);
      const meta = ctx.indexer.getNoteMeta(relPath);
      ctx.broadcast({ type: 'file:changed', path: relPath, mtime: stat.mtime });
      res.json({ ok: true, path: relPath, mtime: stat.mtime, meta });
    } catch (err) {
      next(err);
    }
  });

  // Surgical AI-friendly edits: append, prepend, replace, insert_under_heading
  router.patch('/file', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      const mode = String(req.body?.mode || '');
      if (!relPath || !mode) {
        res.status(400).json({ error: 'Wymagane parametry path oraz mode (append|prepend|replace|insert_under_heading)' });
        return;
      }
      const { content: existing } = await ctx.vaultFs.readText(relPath);
      let updated = existing;

      if (mode === 'append') {
        const chunk = String(req.body?.content ?? '');
        const sep = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
        updated = existing + sep + chunk;
      } else if (mode === 'prepend') {
        const chunk = String(req.body?.content ?? '');
        const fmMatch = existing.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
        if (fmMatch) {
          const fm = fmMatch[0];
          const rest = existing.slice(fm.length);
          updated = fm + chunk + (chunk.endsWith('\n') ? '' : '\n') + rest;
        } else {
          updated = chunk + (chunk.endsWith('\n') ? '' : '\n') + existing;
        }
      } else if (mode === 'replace') {
        const target = String(req.body?.target ?? '');
        const replacement = String(req.body?.replacement ?? '');
        const replaceAll = Boolean(req.body?.replaceAll);
        if (!target) {
          res.status(400).json({ error: 'Parametr target nie może być pusty' });
          return;
        }
        if (!existing.includes(target)) {
          res.status(404).json({ error: 'Nie znaleziono wskazanego fragmentu target w pliku' });
          return;
        }
        updated = replaceAll
          ? existing.split(target).join(replacement)
          : existing.replace(target, () => replacement);
      } else if (mode === 'insert_under_heading') {
        const heading = String(req.body?.heading ?? '').trim().replace(/^#+\s*/, '');
        const chunk = String(req.body?.content ?? '');
        if (!heading) {
          res.status(400).json({ error: 'Wymagany parametr heading' });
          return;
        }
        const lines = existing.split(/\r?\n/);
        let hIdx = -1;
        let hLevel = 0;
        for (let i = 0; i < lines.length; i++) {
          const m = lines[i].match(/^(#{1,6})\s+(.+?)\s*#*$/);
          if (m && m[2].trim().toLowerCase() === heading.toLowerCase()) {
            hIdx = i;
            hLevel = m[1].length;
            break;
          }
        }
        if (hIdx === -1) {
          res.status(404).json({ error: `Nie znaleziono nagłówka: ${heading}` });
          return;
        }
        let insertAt = lines.length;
        for (let i = hIdx + 1; i < lines.length; i++) {
          const m = lines[i].match(/^(#{1,6})\s+/);
          if (m && m[1].length <= hLevel) {
            insertAt = i;
            break;
          }
        }
        while (insertAt > hIdx + 1 && lines[insertAt - 1].trim() === '') {
          insertAt--;
        }
        lines.splice(insertAt, 0, chunk);
        updated = lines.join('\n');
      } else {
        res.status(400).json({ error: `Nieznany tryb mode: ${mode}` });
        return;
      }

      const stat = await ctx.vaultFs.writeText(relPath, updated, true);
      await ctx.indexer.updateSingleFile(relPath);
      const meta = ctx.indexer.getNoteMeta(relPath);
      ctx.broadcast({ type: 'file:changed', path: relPath, mtime: stat.mtime });
      res.json({ ok: true, path: relPath, mtime: stat.mtime, meta });
    } catch (err) {
      next(err);
    }
  });

  router.post('/file', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      if (!relPath) {
        res.status(400).json({ error: 'Brak parametru path' });
        return;
      }
      const created = await ctx.vaultFs.createFile(relPath, content);
      await ctx.indexer.rebuild();
      ctx.broadcast({ type: 'vault:tree', reason: 'create', path: created.path });
      res.json({ ok: true, path: created.path, mtime: created.mtime });
    } catch (err) {
      next(err);
    }
  });

  router.post('/folder', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      if (!relPath) {
        res.status(400).json({ error: 'Brak parametru path' });
        return;
      }
      const created = await ctx.vaultFs.createFolder(relPath);
      await ctx.indexer.rebuild();
      ctx.broadcast({ type: 'vault:tree', reason: 'mkdir', path: created });
      res.json({ ok: true, path: created });
    } catch (err) {
      next(err);
    }
  });

  router.post('/duplicate', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      const copyPath = await ctx.vaultFs.duplicateFile(relPath);
      await ctx.indexer.rebuild();
      ctx.broadcast({ type: 'vault:tree', reason: 'duplicate', path: copyPath });
      res.json({ ok: true, path: copyPath });
    } catch (err) {
      next(err);
    }
  });

  router.post('/rename', async (req, res, next) => {
    try {
      const oldPath = String(req.body?.oldPath || '');
      const newPath = String(req.body?.newPath || '');
      if (!oldPath || !newPath) {
        res.status(400).json({ error: 'Wymagane oldPath i newPath' });
        return;
      }
      const cfg = await loadObsidianVaultConfig(ctx.env);
      const mdPaths = ctx.indexer.getAllMarkdownPaths();
      const moved = await ctx.vaultFs.rename(oldPath, newPath);

      let updatedLinks: string[] = [];
      if (cfg.app.alwaysUpdateLinks) {
        updatedLinks = await ctx.vaultFs.updateWikilinksOnRename(
          moved.oldPath,
          moved.newPath,
          mdPaths,
        );
      }

      await ctx.indexer.rebuild();
      ctx.broadcast({ type: 'file:renamed', oldPath: moved.oldPath, newPath: moved.newPath });
      ctx.broadcast({ type: 'vault:tree', reason: 'rename', path: moved.newPath });
      res.json({ ok: true, ...moved, updatedLinks });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/file', async (req, res, next) => {
    try {
      const relPath = String(req.query.path || '');
      if (!relPath) {
        res.status(400).json({ error: 'Brak parametru path' });
        return;
      }
      await ctx.vaultFs.trash(relPath);
      await ctx.indexer.rebuild();
      ctx.broadcast({ type: 'file:deleted', path: relPath });
      ctx.broadcast({ type: 'vault:tree', reason: 'delete', path: relPath });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // ---- Wikilink Resolution, Backlinks, Tags, Search, Quick Switcher ----
  router.get('/resolve', (req, res) => {
    const target = String(req.query.target || '');
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const resolved = ctx.indexer.resolveWikilink(target, from);
    res.json({ target, resolved });
  });

  router.get('/links', (req, res) => {
    const relPath = String(req.query.path || '');
    if (!relPath) {
      res.status(400).json({ error: 'Brak parametru path' });
      return;
    }
    res.json(ctx.indexer.getNoteLinks(relPath));
  });

  router.get('/tags', (_req, res) => {
    res.json({ tags: ctx.indexer.getTags() });
  });

  router.get('/quick-switch', (req, res) => {
    const q = String(req.query.q || '');
    res.json({ items: ctx.indexer.quickSwitch(q, 40) });
  });

  router.get('/search', (req, res) => {
    const q = String(req.query.q || '');
    const caseSensitive = req.query.caseSensitive === 'true';
    const regex = req.query.regex === 'true';
    res.json({
      query: q,
      results: ctx.indexer.searchFullText(q, { caseSensitive, regex, limit: 150 }),
    });
  });

  // ---- Tasks Engine (```tasks blocks + direct checkbox toggle) ----
  router.post('/tasks/query', (req, res) => {
    const query = String(req.body?.query || '');
    const tasks = queryTasks(ctx.indexer.getAllTasks(), query);
    res.json({ tasks });
  });

  router.post('/tasks/toggle', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      const line = Number(req.body?.line || 0);
      const addDoneDate = req.body?.addDoneDate !== false;
      const { content } = await ctx.vaultFs.readText(relPath);
      const updated = toggleTaskLine(content, line, addDoneDate);
      const stat = await ctx.vaultFs.writeText(relPath, updated, true);
      await ctx.indexer.updateSingleFile(relPath);
      ctx.broadcast({ type: 'file:changed', path: relPath, mtime: stat.mtime });
      res.json({ ok: true, path: relPath, mtime: stat.mtime });
    } catch (err) {
      next(err);
    }
  });

  // Kanban: move task between todo / in_progress / done
  router.post('/tasks/status', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      const line = Number(req.body?.line || 0);
      const status = String(req.body?.status || 'todo') as TaskColumnStatus;
      const { content } = await ctx.vaultFs.readText(relPath);
      const updated = setTaskLineStatus(content, line, status, true);
      const stat = await ctx.vaultFs.writeText(relPath, updated, true);
      await ctx.indexer.updateSingleFile(relPath);
      ctx.broadcast({ type: 'file:changed', path: relPath, mtime: stat.mtime });
      res.json({ ok: true, path: relPath, mtime: stat.mtime });
    } catch (err) {
      next(err);
    }
  });

  // Kanban & Calendar: add new task to Lista Zadań.md (or chosen note)
  router.post('/tasks/add', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || 'Notatki dzienne/Lista Zadań.md');
      const text = String(req.body?.text || '').trim();
      const due = typeof req.body?.due === 'string' && req.body.due.trim() ? req.body.due.trim() : undefined;
      const priority = (req.body?.priority || 'normal') as TaskPriority;
      const status = (req.body?.status || 'todo') as TaskColumnStatus;
      if (!text) {
        res.status(400).json({ error: 'Treść zadania nie może być pusta' });
        return;
      }
      let existing = '# Lista zadań\n\n## Aktywne\n';
      try {
        existing = (await ctx.vaultFs.readText(relPath)).content;
      } catch {
        // will create
      }
      const updated = insertNewTaskLine(existing, text, { due, priority, status });
      const stat = await ctx.vaultFs.writeText(relPath, updated, true);
      await ctx.indexer.updateSingleFile(relPath);
      ctx.broadcast({ type: 'file:changed', path: relPath, mtime: stat.mtime });
      res.json({ ok: true, path: relPath, mtime: stat.mtime });
    } catch (err) {
      next(err);
    }
  });

  // Kanban & Calendar: update task due date / priority / text
  router.post('/tasks/update', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      const line = Number(req.body?.line || 0);
      const { content } = await ctx.vaultFs.readText(relPath);
      const updated = updateTaskLineMeta(content, line, {
        text: typeof req.body?.text === 'string' ? req.body.text : undefined,
        due: req.body?.due === null ? null : typeof req.body?.due === 'string' ? req.body.due : undefined,
        priority: req.body?.priority as TaskPriority | undefined,
      });
      const stat = await ctx.vaultFs.writeText(relPath, updated, true);
      await ctx.indexer.updateSingleFile(relPath);
      ctx.broadcast({ type: 'file:changed', path: relPath, mtime: stat.mtime });
      res.json({ ok: true, path: relPath, mtime: stat.mtime });
    } catch (err) {
      next(err);
    }
  });

  // ---- Interactive Dashboard Payload ----
  router.get('/dashboard', async (_req, res, next) => {
    try {
      const notes = ctx.indexer.getAllNotesMeta();
      const allTasks = ctx.indexer.getAllTasks();

      const findLatestByPattern = (re: RegExp) => {
        const matches = notes
          .map((n) => {
            const m = n.name.match(re);
            return m ? { path: n.path, name: n.basename, date: m[1], mtime: n.mtime } : null;
          })
          .filter((x): x is { path: string; name: string; date: string; mtime: number } => Boolean(x))
          .sort((a, b) => b.date.localeCompare(a.date));
        return matches[0] || null;
      };

      const latestDaily = findLatestByPattern(/Przegląd dnia (\d{4}-\d{2}-\d{2})\.md$/i);
      const latestMarket = findLatestByPattern(/Przegląd rynku (\d{4}-\d{2}-\d{2})\.md$/i);

      const recentNotes = [...notes]
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 8)
        .map((n) => ({
          path: n.path,
          name: n.basename,
          folder: n.folder,
          mtime: n.mtime,
          wordCount: n.wordCount,
        }));

      const listaTasks = allTasks.filter((t) =>
        t.path.toLowerCase().includes('lista zadań.md'),
      );
      const backups = await ctx.backupManager.listBackups();

      res.json({
        latestDaily,
        latestMarket,
        recentNotes,
        openListaTasks: listaTasks.filter((t) => !t.done),
        totalListaTasks: listaTasks.length,
        inProgressCount: allTasks.filter((t) => t.status === 'in_progress').length,
        openTotalTasks: allTasks.filter((t) => !t.done).length,
        backupsCount: backups.length,
        lastBackupMtime: backups[0]?.mtime || null,
        stats: ctx.indexer.getStats(),
      });
    } catch (err) {
      next(err);
    }
  });

  // ---- Calendar Data (Daily Notes + Market Reviews + Dated Tasks) ----
  router.get('/calendar', (req, res) => {
    const year = Number(req.query.year || new Date().getFullYear());
    const month = Number(req.query.month || new Date().getMonth() + 1); // 1..12
    const prefix = `${year}-${String(month).padStart(2, '0')}`;

    const notes = ctx.indexer.getAllNotesMeta();
    const dailyNotes: Record<string, string> = {};
    const marketNotes: Record<string, string> = {};

    for (const n of notes) {
      const dm = n.name.match(/Przegląd dnia (\d{4}-\d{2}-\d{2})\.md$/i);
      if (dm && dm[1].startsWith(prefix)) dailyNotes[dm[1]] = n.path;
      const mm = n.name.match(/Przegląd rynku (\d{4}-\d{2}-\d{2})\.md$/i);
      if (mm && mm[1].startsWith(prefix)) marketNotes[mm[1]] = n.path;
    }

    const allTasks = ctx.indexer.getAllTasks();
    const tasksByDate: Record<string, typeof allTasks> = {};
    for (const t of allTasks) {
      const d = t.due || t.scheduled || t.doneDate;
      if (d && d.startsWith(prefix)) {
        if (!tasksByDate[d]) tasksByDate[d] = [];
        tasksByDate[d].push(t);
      }
    }

    res.json({ year, month, dailyNotes, marketNotes, tasksByDate });
  });

  // Create or open daily note for any specific date YYYY-MM-DD
  router.post('/daily-note/date', async (req, res, next) => {
    try {
      const dateStr = String(req.body?.date || new Date().toISOString().slice(0, 10));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
        res.status(400).json({ error: 'Format daty musi być YYYY-MM-DD' });
        return;
      }
      const cfg = await loadObsidianVaultConfig(ctx.env);
      const [yyyy, mm, dd] = dateStr.split('-');
      const fileName = `${cfg.dailyNotes.format
        .replace(/YYYY/g, yyyy)
        .replace(/MM/g, mm)
        .replace(/DD/g, dd)}.md`;
      const relPath = cfg.dailyNotes.folder
        ? `${cfg.dailyNotes.folder.replace(/\/+$/, '')}/${fileName}`
        : fileName;

      let exists = true;
      try {
        await fs.access(ctx.vaultFs.resolveSafe(relPath));
      } catch {
        exists = false;
      }

      if (!exists) {
        const content = `# ${fileName.replace(/\.md$/, '')}\n\n## ✅ Lista zadań na dziś\n\n`;
        await ctx.vaultFs.createFile(relPath, content);
        await ctx.indexer.rebuild();
        ctx.broadcast({ type: 'vault:tree', reason: 'daily-note', path: relPath });
      }
      res.json({ path: relPath, created: !exists });
    } catch (err) {
      next(err);
    }
  });

  // ---- Built-in AI Codex / ChatGPT Assistant ----
  router.get('/ai/status', async (_req, res, next) => {
    try {
      res.json(await getAiStatus());
    } catch (err) {
      next(err);
    }
  });

  router.post('/ai/chat', async (req, res, next) => {
    try {
      const prompt = String(req.body?.prompt || '').trim();
      if (!prompt) {
        res.status(400).json({ error: 'Wpisz pytanie dla asystenta AI' });
        return;
      }
      const result = await runAiChat(
        {
          prompt,
          activePath: typeof req.body?.activePath === 'string' ? req.body.activePath : undefined,
          includeActiveNote: req.body?.includeActiveNote !== false,
          includeVaultContext: req.body?.includeVaultContext !== false,
          history: Array.isArray(req.body?.history) ? req.body.history : [],
        },
        ctx.vaultFs,
        ctx.indexer,
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // ---- Full Vault Backups (ZIP) & Trash Manager ----
  router.get('/backups', async (_req, res, next) => {
    try {
      const [backups, trash] = await Promise.all([
        ctx.backupManager.listBackups(),
        ctx.backupManager.listTrash(),
      ]);
      res.json({ backups, trash, backupDir: ctx.backupManager.backupDir });
    } catch (err) {
      next(err);
    }
  });

  router.post('/backups/create', async (req, res, next) => {
    try {
      const label = typeof req.body?.label === 'string' ? req.body.label : 'manual';
      const entry = await ctx.backupManager.createBackup(label);
      res.json({ ok: true, backup: entry });
    } catch (err) {
      next(err);
    }
  });

  router.get('/backups/download/:name', (req, res, next) => {
    try {
      const abs = ctx.backupManager.resolveBackupPath(req.params.name);
      res.download(abs, req.params.name);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/backups/:name', async (req, res, next) => {
    try {
      await ctx.backupManager.deleteBackup(req.params.name);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/trash/restore', async (req, res, next) => {
    try {
      const name = String(req.body?.name || '');
      const targetFolder = typeof req.body?.targetFolder === 'string' ? req.body.targetFolder : '';
      const restoredPath = await ctx.backupManager.restoreFromTrash(name, targetFolder);
      await ctx.indexer.rebuild();
      ctx.broadcast({ type: 'vault:tree', reason: 'trash-restore', path: restoredPath });
      res.json({ ok: true, path: restoredPath });
    } catch (err) {
      next(err);
    }
  });

  // ---- Offline Sync Bundle & Conflict-Safe Push ----
  router.get('/sync/bundle', async (_req, res, next) => {
    try {
      const cfg = await loadObsidianVaultConfig(ctx.env);
      const urls = ctx.getBoundUrls();
      const wireguardUrl = remoteUrl(urls);
      const notes = ctx.indexer.getAllNotesMeta();
      const files: Record<string, { content: string; mtime: number; meta: typeof notes[number] }> = {};
      for (const n of notes) {
        const content = ctx.indexer.getCachedContent(n.path);
        if (content !== null) {
          files[n.path] = { content, mtime: n.mtime, meta: n };
        }
      }
      res.json({
        syncedAt: Date.now(),
        config: {
          ...cfg,
          network: {
            port: ctx.env.port,
            bindHosts: ctx.env.bindHosts,
            urls,
            wireguardUrl,
            connectedClients: ctx.getClientCount(),
            authRequired: Boolean(ctx.env.authPassword),
          },
          stats: ctx.indexer.getStats(),
        },
        tree: ctx.indexer.getTree(),
        tasks: ctx.indexer.getAllTasks(),
        files,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/sync/push', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const baseMtime = Number(req.body?.baseMtime || 0);
      const force = Boolean(req.body?.force);

      if (!relPath) {
        res.status(400).json({ error: 'Brak path' });
        return;
      }

      // Check for server-side concurrent edit while device was offline
      if (!force && baseMtime > 0) {
        try {
          const current = await ctx.vaultFs.readText(relPath);
          if (current.mtime > baseMtime + 2500 && current.content !== content) {
            const patch = createTwoFilesPatch(
              `${path.basename(relPath)} (serwer)`,
              `${path.basename(relPath)} (offline z urządzenia)`,
              current.content,
              content,
            );
            res.status(409).json({
              status: 'conflict',
              path: relPath,
              serverContent: current.content,
              serverMtime: current.mtime,
              localContent: content,
              patch,
            });
            return;
          }
        } catch {
          // File doesn't exist on server yet — safe to create
        }
      }

      const stat = await ctx.vaultFs.writeText(relPath, content, true);
      await ctx.indexer.updateSingleFile(relPath);
      ctx.broadcast({ type: 'file:changed', path: relPath, mtime: stat.mtime });
      res.json({ status: 'ok', path: relPath, mtime: stat.mtime });
    } catch (err) {
      next(err);
    }
  });

  // ---- Daily Note & Templates ----
  router.post('/daily-note', async (_req, res, next) => {
    try {
      const cfg = await loadObsidianVaultConfig(ctx.env);
      const fileName = `${formatDatePattern(cfg.dailyNotes.format)}.md`;
      const relPath = cfg.dailyNotes.folder
        ? `${cfg.dailyNotes.folder.replace(/\/+$/, '')}/${fileName}`
        : fileName;

      let exists = true;
      try {
        await fs.access(ctx.vaultFs.resolveSafe(relPath));
      } catch {
        exists = false;
      }

      if (!exists) {
        let content = `# ${fileName.replace(/\.md$/, '')}\n\n`;
        if (cfg.dailyNotes.template) {
          const tplPath = ctx.indexer.resolveWikilink(cfg.dailyNotes.template);
          if (tplPath) {
            try {
              const tpl = await ctx.vaultFs.readText(tplPath);
              content = tpl.content
                .replace(/\{\{date\}\}/g, formatDatePattern('YYYY-MM-DD'))
                .replace(/\{\{time\}\}/g, formatDatePattern('HH:mm'))
                .replace(/\{\{title\}\}/g, fileName.replace(/\.md$/, ''));
            } catch {
              // fallback
            }
          }
        }
        await ctx.vaultFs.createFile(relPath, content);
        await ctx.indexer.rebuild();
        ctx.broadcast({ type: 'vault:tree', reason: 'daily-note', path: relPath });
      }

      res.json({ path: relPath, created: !exists });
    } catch (err) {
      next(err);
    }
  });

  router.get('/templates', (_req, res) => {
    const files = ctx.indexer
      .getAllFiles()
      .filter((f) => f.ext === 'md' && /template|szablon/i.test(f.path));
    res.json({ templates: files });
  });

  router.post('/templates/render', async (req, res, next) => {
    try {
      const tplPath = String(req.body?.path || '');
      const title = String(req.body?.title || 'Nowa notatka');
      const { content } = await ctx.vaultFs.readText(tplPath);
      const rendered = content
        .replace(/\{\{date\}\}/g, formatDatePattern('YYYY-MM-DD'))
        .replace(/\{\{time\}\}/g, formatDatePattern('HH:mm'))
        .replace(/\{\{title\}\}/g, title);
      res.json({ content: rendered });
    } catch (err) {
      next(err);
    }
  });

  // ---- Graph View ----
  router.get('/graph', async (req, res, next) => {
    try {
      const baseSettings = await loadGraphSettings(ctx.env);
      const localPath = typeof req.query.local === 'string' ? req.query.local : undefined;
      const depth = Number(req.query.depth || 1);
      const override: Record<string, unknown> = {};
      if (req.query.showTags !== undefined) override.showTags = req.query.showTags === 'true';
      if (req.query.showAttachments !== undefined)
        override.showAttachments = req.query.showAttachments === 'true';
      if (req.query.hideUnresolved !== undefined)
        override.hideUnresolved = req.query.hideUnresolved === 'true';
      if (req.query.showOrphans !== undefined)
        override.showOrphans = req.query.showOrphans === 'true';
      if (typeof req.query.search === 'string') override.search = req.query.search;

      const merged = { ...baseSettings, ...override };
      res.json(ctx.indexer.getGraph(merged, localPath, depth));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/graph/settings', async (req, res, next) => {
    try {
      const saved = await saveGraphSettings(ctx.env, req.body || {});
      res.json(saved);
    } catch (err) {
      next(err);
    }
  });

  // ---- Version History & Diff ----
  router.get('/history', async (req, res, next) => {
    try {
      const relPath = String(req.query.path || '');
      const snapshots = await ctx.vaultFs.listSnapshots(relPath);
      res.json({ snapshots });
    } catch (err) {
      next(err);
    }
  });

  router.get('/history/diff', async (req, res, next) => {
    try {
      const relPath = String(req.query.path || '');
      const id = String(req.query.id || '');
      const [oldContent, current] = await Promise.all([
        ctx.vaultFs.readSnapshot(relPath, id),
        ctx.vaultFs.readText(relPath),
      ]);
      const patch = createTwoFilesPatch(
        `${path.basename(relPath)} (wersja)`,
        `${path.basename(relPath)} (obecna)`,
        oldContent,
        current.content,
      );
      res.json({ oldContent, currentContent: current.content, patch });
    } catch (err) {
      next(err);
    }
  });

  router.post('/history/restore', async (req, res, next) => {
    try {
      const relPath = String(req.body?.path || '');
      const id = String(req.body?.id || '');
      const oldContent = await ctx.vaultFs.readSnapshot(relPath, id);
      const stat = await ctx.vaultFs.writeText(relPath, oldContent, true);
      await ctx.indexer.updateSingleFile(relPath);
      ctx.broadcast({ type: 'file:changed', path: relPath, mtime: stat.mtime });
      res.json({ ok: true, content: oldContent, mtime: stat.mtime });
    } catch (err) {
      next(err);
    }
  });

  // Error handler
  router.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      res.status(404).json({ error: 'Nie znaleziono pliku' });
      return;
    }
    res.status(400).json({ error: err.message || 'Błąd serwera' });
  });

  return router;
}
