import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import dotenv from 'dotenv';
import type { BookmarkItem, GraphSettings } from '../../shared/types.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export interface ServerEnv {
  vaultPath: string;
  port: number;
  bindHosts: string[];
  authPassword: string;
  historyDir: string;
  appStateDir: string;
}

export function loadEnv(): ServerEnv {
  if (!process.env.VAULT_PATH) {
    throw new Error('Ustaw VAULT_PATH w pliku .env (wzór: .env.example)');
  }
  const vaultPath = path.resolve(process.env.VAULT_PATH);
  const port = Number(process.env.PORT || 3847);
  const bindHosts = (process.env.BIND_HOSTS || '127.0.0.1')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  const authPassword = (process.env.AUTH_PASSWORD || '').trim();
  const baseDataDir = path.join(os.homedir(), '.local/share/obsidian-selfhosted');
  const historyDir = path.resolve(process.env.HISTORY_DIR || path.join(baseDataDir, 'history'));
  const appStateDir = path.resolve(path.join(baseDataDir, 'state'));

  return {
    vaultPath,
    port,
    bindHosts,
    authPassword,
    historyDir,
    appStateDir,
  };
}

/** Address for other devices: the first bound URL that is not loopback. */
export function remoteUrl(urls: string[]): string | null {
  return urls.find((u) => !/^https?:\/\/(127\.|localhost|\[::1\])/.test(u)) ?? urls[0] ?? null;
}

async function readJsonSafe<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export interface LocalUiSettings {
  theme: 'dark' | 'light';
  themeId: string;
  accentColor: string;
  baseFontSize: number;
  readableLineLength: boolean;
  showRibbon: boolean;
  showAllFiles: boolean;
  enabledCssSnippets?: string[];
  bookmarks: BookmarkItem[];
}

const DEFAULT_UI_SETTINGS: LocalUiSettings = {
  theme: 'dark',
  themeId: 'obsidian-dark',
  accentColor: '#7f6df2',
  baseFontSize: 15,
  readableLineLength: false,
  showRibbon: true,
  showAllFiles: false,
  bookmarks: [],
};

export async function loadObsidianVaultConfig(env: ServerEnv) {
  const obsDir = path.join(env.vaultPath, '.obsidian');
  const appearance = await readJsonSafe<Record<string, unknown>>(
    path.join(obsDir, 'appearance.json'),
    {},
  );
  const appJson = await readJsonSafe<Record<string, unknown>>(
    path.join(obsDir, 'app.json'),
    {},
  );
  const dailyNotes = await readJsonSafe<Record<string, string>>(
    path.join(obsDir, 'daily-notes.json'),
    {},
  );
  const homepagePlugin = await readJsonSafe<Record<string, unknown>>(
    path.join(obsDir, 'plugins/homepage/data.json'),
    {},
  );
  const uiSettings = await readJsonSafe<LocalUiSettings>(
    path.join(env.appStateDir, 'ui-settings.json'),
    DEFAULT_UI_SETTINGS,
  );

  // Detect homepage
  let homepage = 'Home.md';
  const hpMap = homepagePlugin.homepages as Record<string, { value?: string }> | undefined;
  if (hpMap) {
    const first = hpMap['Main Homepage'] || Object.values(hpMap)[0];
    if (first?.value) homepage = first.value;
  }

  // Discover CSS snippets
  const snippetsDir = path.join(obsDir, 'snippets');
  let availableSnippets: string[] = [];
  try {
    const entries = await fs.readdir(snippetsDir);
    availableSnippets = entries
      .filter((f) => f.endsWith('.css'))
      .map((f) => f.replace(/\.css$/, ''))
      .sort();
  } catch {
    availableSnippets = [];
  }

  const enabledCssSnippets =
    uiSettings.enabledCssSnippets ??
    (Array.isArray(appearance.enabledCssSnippets)
      ? (appearance.enabledCssSnippets as string[])
      : []);

  return {
    vaultName: path.basename(env.vaultPath),
    vaultPath: env.vaultPath,
    homepage,
    dailyNotes: {
      folder: dailyNotes.folder || 'Notatki dzienne',
      format: dailyNotes.format || 'YYYY-MM-DD',
      template: dailyNotes.template || '',
    },
    appearance: {
      theme: uiSettings.theme || 'dark',
      themeId: uiSettings.themeId || (uiSettings.theme === 'light' ? 'obsidian-light' : 'obsidian-dark'),
      accentColor: uiSettings.accentColor || '#7f6df2',
      baseFontSize:
        uiSettings.baseFontSize ||
        (typeof appearance.baseFontSize === 'number' ? appearance.baseFontSize : 15),
      readableLineLength:
        typeof uiSettings.readableLineLength === 'boolean'
          ? uiSettings.readableLineLength
          : Boolean(appJson.readableLineLength),
      showRibbon:
        typeof uiSettings.showRibbon === 'boolean'
          ? uiSettings.showRibbon
          : appearance.showRibbon !== false,
      showAllFiles: Boolean(uiSettings.showAllFiles),
      enabledCssSnippets,
    },
    availableSnippets,
    app: {
      alwaysUpdateLinks: appJson.alwaysUpdateLinks !== false,
      promptDelete: Boolean(appJson.promptDelete),
    },
    bookmarks: Array.isArray(uiSettings.bookmarks) ? uiSettings.bookmarks : [],
  };
}

export async function saveLocalUiSettings(
  env: ServerEnv,
  patch: Partial<LocalUiSettings>,
): Promise<LocalUiSettings> {
  await fs.mkdir(env.appStateDir, { recursive: true });
  const filePath = path.join(env.appStateDir, 'ui-settings.json');
  const current = await readJsonSafe<LocalUiSettings>(filePath, DEFAULT_UI_SETTINGS);
  const next: LocalUiSettings = { ...current, ...patch };
  await fs.writeFile(filePath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export async function loadGraphSettings(env: ServerEnv): Promise<GraphSettings> {
  const obsGraph = await readJsonSafe<Record<string, unknown>>(
    path.join(env.vaultPath, '.obsidian/graph.json'),
    {},
  );
  const localGraph = await readJsonSafe<Partial<GraphSettings>>(
    path.join(env.appStateDir, 'graph-settings.json'),
    {},
  );

  const rawGroups = Array.isArray(obsGraph.colorGroups) ? obsGraph.colorGroups : [];
  const parsedGroups = rawGroups
    .map((g: unknown) => {
      const obj = g as { query?: string; color?: { rgb?: number } | string };
      if (!obj.query) return null;
      let color = '#7f6df2';
      if (typeof obj.color === 'string') {
        color = obj.color;
      } else if (obj.color && typeof obj.color.rgb === 'number') {
        color = '#' + obj.color.rgb.toString(16).padStart(6, '0');
      }
      return { query: obj.query, color };
    })
    .filter((x): x is { query: string; color: string } => Boolean(x));

  const defaults: GraphSettings = {
    search: typeof obsGraph.search === 'string' ? obsGraph.search : '',
    showTags: Boolean(obsGraph.showTags),
    showAttachments: Boolean(obsGraph.showAttachments),
    hideUnresolved: Boolean(obsGraph.hideUnresolved),
    showOrphans: obsGraph.showOrphans !== false,
    showArrow: Boolean(obsGraph.showArrow),
    textFadeMultiplier: 0,
    nodeSizeMultiplier: 1.0,
    lineSizeMultiplier: 1.0,
    centerStrength: 0.22,
    repelStrength: 12,
    linkStrength: 0.45,
    linkDistance: 125,
    colorGroups: parsedGroups,
  };

  return { ...defaults, ...localGraph };
}

export async function saveGraphSettings(
  env: ServerEnv,
  settings: Partial<GraphSettings>,
): Promise<GraphSettings> {
  await fs.mkdir(env.appStateDir, { recursive: true });
  const current = await loadGraphSettings(env);
  const next = { ...current, ...settings };
  await fs.writeFile(
    path.join(env.appStateDir, 'graph-settings.json'),
    JSON.stringify(next, null, 2),
    'utf8',
  );
  return next;
}

export async function loadCssSnippets(env: ServerEnv, enabledNames: string[]): Promise<string> {
  const chunks: string[] = [];
  for (const name of enabledNames) {
    if (!/^[a-zA-Z0-9 _.-]+$/.test(name)) continue;
    const snippetPath = path.join(env.vaultPath, '.obsidian/snippets', `${name}.css`);
    try {
      const css = await fs.readFile(snippetPath, 'utf8');
      chunks.push(`/* Snippet: ${name} */\n${css}`);
    } catch {
      // ignore missing snippet
    }
  }
  return chunks.join('\n\n');
}
