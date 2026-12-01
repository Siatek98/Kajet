import fs from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import Fuse from 'fuse.js';
import type {
  BacklinkEntry,
  FileNode,
  GraphData,
  GraphEdge,
  GraphNode,
  GraphSettings,
  HeadingItem,
  NoteLinksResponse,
  NoteMeta,
  SearchMatch,
  SearchResult,
  TagCount,
  TaskItem,
  WikilinkItem,
} from '../../shared/types.js';
import { parseTasksFromMarkdown } from './tasksEngine.js';

const IGNORED_DIRS = new Set(['.obsidian', '.trash', '.git', 'node_modules']);

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

function stripFrontmatterAndCode(content: string): string {
  return content
    .replace(/^---[\s\S]*?---\r?\n?/, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`]+`/g, '');
}

export class VaultIndexer {
  private readonly vaultRoot: string;
  private tree: FileNode[] = [];
  private allFiles = new Map<string, { path: string; name: string; ext: string; size: number; mtime: number }>();
  private notes = new Map<string, NoteMeta>();
  private contents = new Map<string, string>();
  private tasksByFile = new Map<string, TaskItem[]>();
  private basenameIndex = new Map<string, string[]>(); // lowercase basename -> relPaths
  private fuse: Fuse<{ path: string; name: string; basename: string; aliases: string[] }> | null = null;

  constructor(vaultRoot: string) {
    this.vaultRoot = path.resolve(vaultRoot);
  }

  async rebuild(): Promise<void> {
    this.allFiles.clear();
    this.notes.clear();
    this.contents.clear();
    this.tasksByFile.clear();
    this.basenameIndex.clear();

    this.tree = await this.scanDir(this.vaultRoot, '');

    // Build basename resolution map first
    for (const [relPath, fileInfo] of this.allFiles) {
      const noExt = relPath.replace(/\.md$/i, '');
      const baseNoExt = path.basename(noExt).toLowerCase();
      const baseWithExt = fileInfo.name.toLowerCase();

      const list1 = this.basenameIndex.get(baseNoExt) || [];
      if (!list1.includes(relPath)) list1.push(relPath);
      this.basenameIndex.set(baseNoExt, list1);

      if (baseWithExt !== baseNoExt) {
        const list2 = this.basenameIndex.get(baseWithExt) || [];
        if (!list2.includes(relPath)) list2.push(relPath);
        this.basenameIndex.set(baseWithExt, list2);
      }
    }

    // Parse all markdown notes
    const mdPaths = Array.from(this.allFiles.keys()).filter((p) => p.toLowerCase().endsWith('.md'));
    await Promise.all(mdPaths.map((p) => this.indexMarkdownFile(p)));

    this.rebuildFuse();
  }

  private async scanDir(absDir: string, relDir: string): Promise<FileNode[]> {
    let entries;
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const nodes: FileNode[] = [];

    for (const entry of entries) {
      if (entry.name.startsWith('.') && IGNORED_DIRS.has(entry.name)) continue;
      if (entry.name === '.DS_Store') continue;

      const absPath = path.join(absDir, entry.name);
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue;
        const children = await this.scanDir(absPath, relPath);
        nodes.push({
          name: entry.name,
          path: relPath,
          type: 'folder',
          children,
        });
      } else if (entry.isFile()) {
        try {
          const stat = await fs.stat(absPath);
          const ext = path.extname(entry.name).toLowerCase().replace(/^\./, '');
          this.allFiles.set(relPath, {
            path: relPath,
            name: entry.name,
            ext,
            size: stat.size,
            mtime: stat.mtimeMs,
          });
          nodes.push({
            name: entry.name,
            path: relPath,
            type: 'file',
            ext,
            size: stat.size,
            mtime: stat.mtimeMs,
          });
        } catch {
          // skip unreadable file
        }
      }
    }

    // Sort folders first, then files alphabetically (Polish locale)
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, 'pl', { numeric: true, sensitivity: 'base' });
    });

    return nodes;
  }

  async updateSingleFile(relPath: string): Promise<void> {
    const absPath = path.join(this.vaultRoot, relPath);
    try {
      const stat = await fs.stat(absPath);
      if (!stat.isFile()) return;
      const ext = path.extname(relPath).toLowerCase().replace(/^\./, '');
      this.allFiles.set(relPath, {
        path: relPath,
        name: path.basename(relPath),
        ext,
        size: stat.size,
        mtime: stat.mtimeMs,
      });
      if (ext === 'md') {
        await this.indexMarkdownFile(relPath);
      }
      this.rebuildFuse();
    } catch {
      await this.rebuild();
    }
  }

  private async indexMarkdownFile(relPath: string): Promise<void> {
    const absPath = path.join(this.vaultRoot, relPath);
    const info = this.allFiles.get(relPath);
    if (!info) return;

    let raw: string;
    try {
      raw = await fs.readFile(absPath, 'utf8');
    } catch {
      return;
    }

    this.contents.set(relPath, raw);

    let frontmatter: Record<string, unknown> = {};
    let body = raw;
    try {
      const parsed = matter(raw);
      frontmatter = (parsed.data || {}) as Record<string, unknown>;
      body = parsed.content;
    } catch {
      // Malformed frontmatter — keep raw body
    }

    // Extract tags (frontmatter + inline)
    const tagSet = new Set<string>();
    const fmTags = frontmatter.tags ?? frontmatter.tag;
    if (Array.isArray(fmTags)) {
      for (const t of fmTags) {
        if (typeof t === 'string' && t.trim()) {
          tagSet.add(t.trim().replace(/^#/, ''));
        }
      }
    } else if (typeof fmTags === 'string') {
      for (const t of fmTags.split(/[,\s]+/)) {
        if (t.trim()) tagSet.add(t.trim().replace(/^#/, ''));
      }
    }

    const cleanForTags = stripFrontmatterAndCode(raw);
    for (const m of cleanForTags.matchAll(/(?:^|[\s(])#([\p{L}\p{N}_/-]+)/gu)) {
      const candidate = m[1];
      // Avoid hex color codes like #ffffff or pure numbers #123
      if (/^[0-9]+$/.test(candidate)) continue;
      if (/^[0-9a-fA-F]{6}$/.test(candidate)) continue;
      tagSet.add(candidate);
    }

    // Extract aliases
    const aliases: string[] = [];
    const fmAliases = frontmatter.aliases ?? frontmatter.alias;
    if (Array.isArray(fmAliases)) {
      for (const a of fmAliases) if (typeof a === 'string') aliases.push(a);
    } else if (typeof fmAliases === 'string') {
      aliases.push(fmAliases);
    }

    // Extract cssclasses
    const cssclasses: string[] = [];
    const fmCss = frontmatter.cssclasses ?? frontmatter.cssclass;
    if (Array.isArray(fmCss)) {
      for (const c of fmCss) if (typeof c === 'string') cssclasses.push(c);
    } else if (typeof fmCss === 'string') {
      cssclasses.push(...fmCss.split(/\s+/).filter(Boolean));
    }

    // Extract headings & wikilinks line by line
    const headings: HeadingItem[] = [];
    const links: WikilinkItem[] = [];
    const lines = raw.split(/\r?\n/);
    let inFence = false;
    let inFrontmatter = lines[0]?.trim() === '---';

    const wikiRe = /(!?)\[\[([^\]]+)\]\]/g;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (inFrontmatter) {
        if (i > 0 && line.trim() === '---') inFrontmatter = false;
        continue;
      }
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;

      const hMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (hMatch) {
        headings.push({
          level: hMatch[1].length,
          text: hMatch[2].trim(),
          slug: slugifyHeading(hMatch[2].trim()),
          line: i + 1,
        });
      }

      for (const m of line.matchAll(wikiRe)) {
        const embed = m[1] === '!';
        const inner = m[2];
        const [targetPart, aliasPart] = inner.split('|');
        const [rawTarget, subpath] = targetPart.split('#');
        const target = rawTarget.trim();
        const resolvedPath = this.resolveWikilink(target, relPath);
        links.push({
          raw: m[0],
          target,
          subpath: subpath?.trim() || undefined,
          alias: aliasPart?.trim() || undefined,
          embed,
          resolvedPath,
          line: i + 1,
        });
      }
    }

    const tasks = parseTasksFromMarkdown(relPath, raw);
    this.tasksByFile.set(relPath, tasks);

    const words = body
      .replace(/```[\s\S]*?```/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;

    const basename = info.name.replace(/\.md$/i, '');
    const folder = path.dirname(relPath) === '.' ? '' : path.dirname(relPath);

    this.notes.set(relPath, {
      path: relPath,
      name: info.name,
      basename,
      folder,
      ext: info.ext,
      size: info.size,
      mtime: info.mtime,
      frontmatter,
      tags: Array.from(tagSet).sort(),
      aliases,
      cssclasses,
      headings,
      links,
      wordCount: words,
      charCount: body.length,
      taskCount: tasks.length,
    });
  }

  resolveWikilink(target: string, fromPath?: string): string | null {
    if (!target) return fromPath || null;
    const cleaned = target.replace(/\\/g, '/').replace(/^\/+/, '').trim();

    // 1. Exact path match
    if (this.allFiles.has(cleaned)) return cleaned;
    if (this.allFiles.has(`${cleaned}.md`)) return `${cleaned}.md`;

    // 2. Case-insensitive path match
    const lowerClean = cleaned.toLowerCase();
    const lowerCleanMd = `${lowerClean}.md`;
    for (const p of this.allFiles.keys()) {
      const lp = p.toLowerCase();
      if (lp === lowerClean || lp === lowerCleanMd) return p;
    }

    // 3. Relative to source folder
    if (fromPath) {
      const dir = path.dirname(fromPath);
      if (dir && dir !== '.') {
        const relCandidate = `${dir}/${cleaned}`;
        if (this.allFiles.has(relCandidate)) return relCandidate;
        if (this.allFiles.has(`${relCandidate}.md`)) return `${relCandidate}.md`;
      }
    }

    // 4. Basename shortest-path match (Obsidian default behavior!)
    const base = path.basename(cleaned).replace(/\.md$/i, '').toLowerCase();
    const matches = this.basenameIndex.get(base) || this.basenameIndex.get(cleaned.toLowerCase());
    if (matches && matches.length > 0) {
      // Prefer same folder or shortest path
      if (fromPath) {
        const srcDir = path.dirname(fromPath);
        const sameFolder = matches.find((m) => path.dirname(m) === srcDir);
        if (sameFolder) return sameFolder;
      }
      return [...matches].sort((a, b) => a.length - b.length)[0];
    }

    return null;
  }

  private rebuildFuse(): void {
    const items = Array.from(this.allFiles.values()).map((f) => {
      const note = this.notes.get(f.path);
      return {
        path: f.path,
        name: f.name,
        basename: f.name.replace(/\.md$/i, ''),
        aliases: note?.aliases || [],
      };
    });
    this.fuse = new Fuse(items, {
      keys: [
        { name: 'basename', weight: 0.5 },
        { name: 'aliases', weight: 0.25 },
        { name: 'path', weight: 0.25 },
      ],
      threshold: 0.45,
      ignoreLocation: true,
    });
  }

  getTree(): FileNode[] {
    return this.tree;
  }

  getAllFiles() {
    return Array.from(this.allFiles.values());
  }

  getAllMarkdownPaths(): string[] {
    return Array.from(this.notes.keys());
  }

  getNoteMeta(relPath: string): NoteMeta | null {
    return this.notes.get(relPath) || null;
  }

  getCachedContent(relPath: string): string | null {
    return this.contents.get(relPath) ?? null;
  }

  getAllNotesMeta(): NoteMeta[] {
    return Array.from(this.notes.values());
  }

  getAllTasks(): TaskItem[] {
    const out: TaskItem[] = [];
    for (const list of this.tasksByFile.values()) {
      out.push(...list);
    }
    return out;
  }

  getTags(): TagCount[] {
    const map = new Map<string, Set<string>>();
    for (const note of this.notes.values()) {
      for (const tag of note.tags) {
        // Also index parent tags for nested #a/b/c
        const parts = tag.split('/');
        for (let i = 1; i <= parts.length; i++) {
          const prefix = parts.slice(0, i).join('/');
          const set = map.get(prefix) || new Set<string>();
          set.add(note.path);
          map.set(prefix, set);
        }
      }
    }
    return Array.from(map.entries())
      .map(([tag, paths]) => ({
        tag,
        count: paths.size,
        paths: Array.from(paths).sort(),
      }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'pl'));
  }

  getNoteLinks(targetPath: string): NoteLinksResponse {
    const targetMeta = this.notes.get(targetPath);
    const outgoingLinks = targetMeta?.links || [];
    const backlinks: BacklinkEntry[] = [];
    const unlinkedMentions: BacklinkEntry[] = [];

    const targetBasename = path.basename(targetPath).replace(/\.md$/i, '');
    const mentionNames = [targetBasename, ...(targetMeta?.aliases || [])]
      .filter((n) => n.length >= 3);

    const mentionRegex =
      mentionNames.length > 0
        ? new RegExp(
            `(?<![\\p{L}\\p{N}_])(${mentionNames
              .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
              .join('|')})(?![\\p{L}\\p{N}_])`,
            'giu',
          )
        : null;

    for (const [srcPath, meta] of this.notes.entries()) {
      if (srcPath === targetPath) continue;
      const content = this.contents.get(srcPath) || '';
      const lines = content.split(/\r?\n/);

      // Linked mentions
      const linkLines = new Set<number>();
      for (const l of meta.links) {
        if (l.resolvedPath === targetPath) {
          linkLines.add(l.line);
        }
      }
      if (linkLines.size > 0) {
        backlinks.push({
          sourcePath: srcPath,
          sourceName: meta.basename,
          matches: Array.from(linkLines)
            .sort((a, b) => a - b)
            .map((ln) => ({ line: ln, text: (lines[ln - 1] || '').trim() })),
        });
      }

      // Unlinked mentions
      if (mentionRegex) {
        const uMatches: { line: number; text: string }[] = [];
        for (let i = 0; i < lines.length && uMatches.length < 5; i++) {
          if (linkLines.has(i + 1)) continue;
          const line = lines[i];
          if (line.includes(`[[${targetBasename}`)) continue;
          mentionRegex.lastIndex = 0;
          if (mentionRegex.test(line)) {
            uMatches.push({ line: i + 1, text: line.trim() });
          }
        }
        if (uMatches.length > 0) {
          unlinkedMentions.push({
            sourcePath: srcPath,
            sourceName: meta.basename,
            matches: uMatches,
          });
        }
      }
    }

    backlinks.sort((a, b) => a.sourceName.localeCompare(b.sourceName, 'pl'));
    unlinkedMentions.sort((a, b) => a.sourceName.localeCompare(b.sourceName, 'pl'));

    return { backlinks, unlinkedMentions, outgoingLinks };
  }

  quickSwitch(query: string, limit = 30) {
    if (!query.trim()) {
      return Array.from(this.allFiles.values())
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, limit)
        .map((f) => ({
          path: f.path,
          name: f.name,
          basename: f.name.replace(/\.md$/i, ''),
          folder: path.dirname(f.path) === '.' ? '' : path.dirname(f.path),
          ext: f.ext,
          mtime: f.mtime,
        }));
    }
    if (!this.fuse) this.rebuildFuse();
    return this.fuse!.search(query, { limit }).map((r) => {
      const f = this.allFiles.get(r.item.path)!;
      return {
        path: f.path,
        name: f.name,
        basename: r.item.basename,
        folder: path.dirname(f.path) === '.' ? '' : path.dirname(f.path),
        ext: f.ext,
        mtime: f.mtime,
      };
    });
  }

  searchFullText(
    rawQuery: string,
    opts: { caseSensitive?: boolean; regex?: boolean; limit?: number } = {},
  ): SearchResult[] {
    const query = rawQuery.trim();
    if (!query) return [];

    // Parse Obsidian-like operators: path:foo tag:#bar
    let pathFilter = '';
    let tagFilter = '';
    const textTokens: string[] = [];

    for (const part of query.match(/(?:[^\s"]+|"[^"]*")+/g) || []) {
      const unquoted = part.replace(/^"|"$/g, '');
      if (unquoted.toLowerCase().startsWith('path:')) {
        pathFilter = unquoted.slice(5).replace(/^"|"$/g, '').toLowerCase();
      } else if (unquoted.toLowerCase().startsWith('tag:')) {
        tagFilter = unquoted.slice(4).replace(/^#/, '').toLowerCase();
      } else {
        textTokens.push(unquoted);
      }
    }

    const searchTerm = textTokens.join(' ');
    let matcher: RegExp | null = null;
    if (searchTerm) {
      try {
        const pattern = opts.regex
          ? searchTerm
          : searchTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        matcher = new RegExp(pattern, opts.caseSensitive ? 'g' : 'gi');
      } catch {
        return [];
      }
    }

    const results: SearchResult[] = [];

    for (const [relPath, meta] of this.notes.entries()) {
      if (pathFilter && !relPath.toLowerCase().includes(pathFilter)) continue;
      if (
        tagFilter &&
        !meta.tags.some((t) => t.toLowerCase() === tagFilter || t.toLowerCase().startsWith(`${tagFilter}/`))
      ) {
        continue;
      }

      const matches: SearchMatch[] = [];
      let score = 0;

      if (!matcher) {
        score = 1;
      } else {
        // Title boost
        matcher.lastIndex = 0;
        if (matcher.test(meta.basename)) {
          score += 10;
        }

        const content = this.contents.get(relPath) || '';
        const lines = content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          matcher.lastIndex = 0;
          const m = matcher.exec(line);
          if (m) {
            score += 1;
            if (matches.length < 15) {
              matches.push({
                line: i + 1,
                text: line.slice(0, 260),
                start: m.index,
                end: m.index + m[0].length,
              });
            }
          }
        }
      }

      if (score > 0) {
        results.push({
          path: relPath,
          name: meta.basename,
          folder: meta.folder,
          score,
          matches,
        });
      }
    }

    results.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'pl'));
    return results.slice(0, opts.limit || 100);
  }

  getGraph(settings: GraphSettings, localPath?: string, depth = 1): GraphData {
    const nodeMap = new Map<string, GraphNode>();
    const edges: GraphEdge[] = [];
    const edgeSet = new Set<string>();

    const addEdge = (source: string, target: string, type: 'link' | 'tag') => {
      if (source === target) return;
      const key = `${source}-->${target}:${type}`;
      if (edgeSet.has(key)) return;
      edgeSet.add(key);
      edges.push({ source, target, type });
    };

    for (const meta of this.notes.values()) {
      nodeMap.set(meta.path, {
        id: meta.path,
        label: meta.basename,
        path: meta.path,
        type: 'note',
        folder: meta.folder,
        tags: meta.tags,
        degree: 0,
      });
    }

    if (settings.showAttachments) {
      for (const f of this.allFiles.values()) {
        if (f.ext === 'md') continue;
        nodeMap.set(f.path, {
          id: f.path,
          label: f.name,
          path: f.path,
          type: 'attachment',
          folder: path.dirname(f.path) === '.' ? '' : path.dirname(f.path),
          tags: [],
          degree: 0,
        });
      }
    }

    for (const meta of this.notes.values()) {
      for (const link of meta.links) {
        if (link.resolvedPath) {
          if (nodeMap.has(link.resolvedPath)) {
            addEdge(meta.path, link.resolvedPath, 'link');
          }
        } else if (!settings.hideUnresolved && link.target) {
          const unresolvedId = `unresolved:${link.target}`;
          if (!nodeMap.has(unresolvedId)) {
            nodeMap.set(unresolvedId, {
              id: unresolvedId,
              label: link.target,
              path: null,
              type: 'unresolved',
              folder: '',
              tags: [],
              degree: 0,
            });
          }
          addEdge(meta.path, unresolvedId, 'link');
        }
      }

      if (settings.showTags) {
        for (const tag of meta.tags) {
          const tagId = `tag:#${tag}`;
          if (!nodeMap.has(tagId)) {
            nodeMap.set(tagId, {
              id: tagId,
              label: `#${tag}`,
              path: null,
              type: 'tag',
              folder: '',
              tags: [tag],
              degree: 0,
            });
          }
          addEdge(meta.path, tagId, 'tag');
        }
      }
    }

    // Calculate degrees
    for (const e of edges) {
      const s = nodeMap.get(e.source);
      const t = nodeMap.get(e.target);
      if (s) s.degree++;
      if (t) t.degree++;
    }

    let nodes = Array.from(nodeMap.values());
    let filteredEdges = edges;

    // Local graph filter (BFS up to depth)
    if (localPath && nodeMap.has(localPath)) {
      const visited = new Set<string>([localPath]);
      let frontier = new Set<string>([localPath]);
      for (let d = 0; d < depth; d++) {
        const next = new Set<string>();
        for (const e of edges) {
          if (frontier.has(e.source) && !visited.has(e.target)) {
            visited.add(e.target);
            next.add(e.target);
          }
          if (frontier.has(e.target) && !visited.has(e.source)) {
            visited.add(e.source);
            next.add(e.source);
          }
        }
        frontier = next;
      }
      nodes = nodes.filter((n) => visited.has(n.id));
      filteredEdges = edges.filter((e) => visited.has(e.source) && visited.has(e.target));
    } else {
      // Global graph filters
      if (!settings.showOrphans) {
        nodes = nodes.filter((n) => n.degree > 0);
      }
      if (settings.search.trim()) {
        const q = settings.search.trim().toLowerCase();
        nodes = nodes.filter(
          (n) =>
            n.label.toLowerCase().includes(q) ||
            (n.path && n.path.toLowerCase().includes(q)) ||
            n.tags.some((t) => `#${t}`.toLowerCase().includes(q)),
        );
      }
      const allowed = new Set(nodes.map((n) => n.id));
      filteredEdges = edges.filter((e) => allowed.has(e.source) && allowed.has(e.target));
    }

    return { nodes, edges: filteredEdges, settings };
  }

  getStats() {
    let totalWords = 0;
    let totalTasks = 0;
    let openTasks = 0;
    for (const n of this.notes.values()) totalWords += n.wordCount;
    for (const list of this.tasksByFile.values()) {
      totalTasks += list.length;
      openTasks += list.filter((t) => !t.done).length;
    }
    return {
      totalFiles: this.allFiles.size,
      markdownFiles: this.notes.size,
      totalWords,
      totalTags: this.getTags().length,
      totalTasks,
      openTasks,
    };
  }
}
