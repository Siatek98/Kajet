export interface FileNode {
  name: string;
  path: string;
  type: 'file' | 'folder';
  ext?: string;
  size?: number;
  mtime?: number;
  children?: FileNode[];
}

export interface HeadingItem {
  level: number;
  text: string;
  slug: string;
  line: number;
}

export interface WikilinkItem {
  raw: string;
  target: string;
  subpath?: string;
  alias?: string;
  embed: boolean;
  resolvedPath: string | null;
  line: number;
}

export type TaskPriority = 'highest' | 'high' | 'medium' | 'normal' | 'low' | 'lowest';
export type TaskColumnStatus = 'todo' | 'in_progress' | 'done';

export interface TaskItem {
  id: string;
  path: string;
  line: number;
  text: string;
  rawLine: string;
  done: boolean;
  status: TaskColumnStatus;
  statusChar: string;
  priority: TaskPriority;
  due?: string;
  scheduled?: string;
  start?: string;
  doneDate?: string;
  tags: string[];
}

export interface NoteMeta {
  path: string;
  name: string;
  basename: string;
  folder: string;
  ext: string;
  size: number;
  mtime: number;
  frontmatter: Record<string, unknown>;
  tags: string[];
  aliases: string[];
  cssclasses: string[];
  headings: HeadingItem[];
  links: WikilinkItem[];
  wordCount: number;
  charCount: number;
  taskCount: number;
}

export interface BacklinkMatch {
  line: number;
  text: string;
}

export interface BacklinkEntry {
  sourcePath: string;
  sourceName: string;
  matches: BacklinkMatch[];
}

export interface NoteLinksResponse {
  backlinks: BacklinkEntry[];
  unlinkedMentions: BacklinkEntry[];
  outgoingLinks: WikilinkItem[];
}

export interface GraphColorGroup {
  query: string;
  color: string;
}

export interface GraphSettings {
  search: string;
  showTags: boolean;
  showAttachments: boolean;
  hideUnresolved: boolean;
  showOrphans: boolean;
  showArrow: boolean;
  textFadeMultiplier: number;
  nodeSizeMultiplier: number;
  lineSizeMultiplier: number;
  centerStrength: number;
  repelStrength: number;
  linkStrength: number;
  linkDistance: number;
  colorGroups: GraphColorGroup[];
}

export interface GraphNode {
  id: string;
  label: string;
  path: string | null;
  type: 'note' | 'unresolved' | 'tag' | 'attachment';
  folder: string;
  tags: string[];
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  type: 'link' | 'tag';
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
  settings: GraphSettings;
}

export interface BookmarkItem {
  id: string;
  type: 'file' | 'folder' | 'search';
  path: string;
  title?: string;
}

export interface VaultConfig {
  vaultName: string;
  vaultPath: string;
  homepage: string;
  dailyNotes: {
    folder: string;
    format: string;
    template: string;
  };
  appearance: {
    theme: 'dark' | 'light';
    themeId: string;
    accentColor: string;
    baseFontSize: number;
    readableLineLength: boolean;
    showRibbon: boolean;
    showAllFiles: boolean;
    enabledCssSnippets: string[];
  };
  availableSnippets: string[];
  app: {
    alwaysUpdateLinks: boolean;
    promptDelete: boolean;
  };
  bookmarks: BookmarkItem[];
  network: {
    port: number;
    bindHosts: string[];
    urls: string[];
    wireguardUrl: string | null;
    connectedClients: number;
    authRequired: boolean;
  };
  stats: {
    totalFiles: number;
    markdownFiles: number;
    totalWords: number;
    totalTags: number;
    totalTasks: number;
    openTasks: number;
  };
}

export interface SearchMatch {
  line: number;
  text: string;
  start: number;
  end: number;
}

export interface SearchResult {
  path: string;
  name: string;
  folder: string;
  score: number;
  matches: SearchMatch[];
}

export interface HistorySnapshot {
  id: string;
  timestamp: number;
  size: number;
}

export interface TagCount {
  tag: string;
  count: number;
  paths: string[];
}

export interface CanvasNode {
  id: string;
  type: 'text' | 'file' | 'link' | 'group';
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
}

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: 'top' | 'right' | 'bottom' | 'left';
  fromEnd?: 'none' | 'arrow';
  toNode: string;
  toSide?: 'top' | 'right' | 'bottom' | 'left';
  toEnd?: 'none' | 'arrow';
  color?: string;
  label?: string;
}

export interface CanvasData {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export type WsEvent =
  | { type: 'vault:tree'; reason: string; path?: string }
  | { type: 'file:changed'; path: string; mtime: number }
  | { type: 'file:deleted'; path: string }
  | { type: 'file:renamed'; oldPath: string; newPath: string }
  | { type: 'clients:count'; count: number }
  | { type: 'config:changed' };
