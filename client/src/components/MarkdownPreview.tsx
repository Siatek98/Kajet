import React, { useEffect, useMemo, useRef, useState } from 'react';
import MarkdownIt from 'markdown-it';
import hljs from 'highlight.js';
import katex from 'katex';
import mermaid from 'mermaid';
import {
  Info,
  Lightbulb,
  AlertTriangle,
  Flame,
  CheckCircle2,
  HelpCircle,
  Quote,
  FileText,
  ChevronDown,
  ChevronRight,
  ExternalLink,
} from 'lucide-react';
import { api, rawFileUrl } from '../api/client';
import { TasksBlock } from './TasksBlock';
import type { NoteMeta } from '../../../shared/types';

interface MarkdownPreviewProps {
  path: string;
  content: string;
  meta: NoteMeta | null;
  theme: 'dark' | 'light';
  refreshKey: number;
  allFilePaths: Set<string>;
  onOpenWikilink: (target: string, fromPath: string) => void;
  onOpenFile: (path: string, line?: number) => void;
  onSearchTag: (tag: string) => void;
  onHoverLink: (target: string, fromPath: string, rect: DOMRect) => void;
  onLeaveLink: () => void;
  onToggleCheckboxLine: (line: number) => void;
}

const FM_REGEX = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

type Segment =
  | { type: 'markdown'; text: string; startLine: number }
  | { type: 'tasks'; query: string }
  | { type: 'mermaid'; code: string }
  | { type: 'callout'; kind: string; title: string; fold: '' | '+' | '-'; body: string; startLine: number }
  | { type: 'embed'; target: string; alias?: string };

function splitSegments(rawContent: string): { bodyOffsetLines: number; segments: Segment[] } {
  let bodyOffsetLines = 0;
  let body = rawContent;
  const fmMatch = rawContent.match(FM_REGEX);
  if (fmMatch) {
    bodyOffsetLines = fmMatch[0].split(/\r?\n/).length - 1;
    body = rawContent.slice(fmMatch[0].length);
  }

  const lines = body.split(/\r?\n/);
  const segments: Segment[] = [];
  let mdBuffer: string[] = [];
  let mdStartLine = bodyOffsetLines + 1;

  const flushMd = () => {
    if (mdBuffer.length > 0) {
      segments.push({ type: 'markdown', text: mdBuffer.join('\n'), startLine: mdStartLine });
      mdBuffer = [];
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Fenced ```tasks or ```mermaid block
    const fenceMatch = line.match(/^```(tasks|mermaid)\s*$/i);
    if (fenceMatch) {
      flushMd();
      const lang = fenceMatch[1].toLowerCase();
      const blockLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        blockLines.push(lines[i]);
        i++;
      }
      i++; // consume closing ```
      if (lang === 'tasks') {
        segments.push({ type: 'tasks', query: blockLines.join('\n') });
      } else {
        segments.push({ type: 'mermaid', code: blockLines.join('\n') });
      }
      mdStartLine = bodyOffsetLines + i + 1;
      continue;
    }

    // Obsidian Callout: > [!type]+/- Title
    const calloutMatch = line.match(/^>\s*\[!([a-zA-Z0-9_-]+)\]([+-]?)\s*(.*)$/);
    if (calloutMatch) {
      flushMd();
      const kind = calloutMatch[1].toLowerCase();
      const fold = (calloutMatch[2] || '') as '' | '+' | '-';
      const title = calloutMatch[3].trim() || kind.charAt(0).toUpperCase() + kind.slice(1);
      const startLine = bodyOffsetLines + i + 2;
      const bodyLines: string[] = [];
      i++;
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        bodyLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      segments.push({
        type: 'callout',
        kind,
        title,
        fold,
        body: bodyLines.join('\n'),
        startLine,
      });
      mdStartLine = bodyOffsetLines + i + 1;
      continue;
    }

    // Standalone embed line ![[target]]
    const embedMatch = line.trim().match(/^!\[\[([^\]]+)\]\]$/);
    if (embedMatch) {
      flushMd();
      const [tPart, aPart] = embedMatch[1].split('|');
      segments.push({ type: 'embed', target: tPart.trim(), alias: aPart?.trim() });
      i++;
      mdStartLine = bodyOffsetLines + i + 1;
      continue;
    }

    if (mdBuffer.length === 0) mdStartLine = bodyOffsetLines + i + 1;
    mdBuffer.push(line);
    i++;
  }

  flushMd();
  return { bodyOffsetLines, segments };
}

function createMdRenderer() {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: false,
    breaks: false,
    highlight(str, lang) {
      if (lang && hljs.getLanguage(lang)) {
        try {
          return `<pre class="hljs"><button class="code-copy-btn" data-copy="1">Kopiuj</button><code>${
            hljs.highlight(str, { language: lang, ignoreIllegals: true }).value
          }</code></pre>`;
        } catch {
          // fallback
        }
      }
      return `<pre class="hljs"><button class="code-copy-btn" data-copy="1">Kopiuj</button><code>${escapeHtml(
        str,
      )}</code></pre>`;
    },
  });

  // Add heading IDs for outline navigation
  const defaultHeadingOpen =
    md.renderer.rules.heading_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const next = tokens[idx + 1];
    if (next && next.content) {
      tokens[idx].attrSet('id', slugify(next.content));
    }
    return defaultHeadingOpen(tokens, idx, options, env, self);
  };

  return md;
}

const mdInstance = createMdRenderer();

function renderMarkdownChunk(
  text: string,
  startLine: number,
  resolvedMap: Map<string, string | null>,
): string {
  // Pre-process math, checkboxes (with source line numbers), wikilinks, and inline tags
  // Protect code blocks first
  const placeholders: string[] = [];
  const stash = (html: string) => {
    const id = `@@OBSH_TOKEN_${placeholders.length}@@`;
    placeholders.push(html);
    return id;
  };

  let src = text;

  // Protect fenced code blocks
  src = src.replace(/```[\s\S]*?```/g, (m) => stash(m));
  // Protect inline code
  src = src.replace(/`[^`\n]+`/g, (m) => stash(m));

  // Display math $$...$$
  src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_m, expr: string) => {
    try {
      return stash(
        `<div class="katex-display-block">${katex.renderToString(expr.trim(), {
          displayMode: true,
          throwOnError: false,
        })}</div>`,
      );
    } catch {
      return stash(`<code>${escapeHtml(expr)}</code>`);
    }
  });

  // Inline math $...$
  src = src.replace(/(?<!\\)\$([^$\n]+?)\$/g, (_m, expr: string) => {
    if (/^\d/.test(expr.trim()) && /\s/.test(expr)) return `$${expr}$`;
    try {
      return stash(katex.renderToString(expr.trim(), { displayMode: false, throwOnError: false }));
    } catch {
      return `$${expr}$`;
    }
  });

  // Annotate task list lines with exact source line numbers
  const lines = src.split('\n');
  const processedLines = lines.map((line, idx) => {
    const taskMatch = line.match(/^(\s*[-*+]\s+)\[([ xX])\]\s+(.*)$/);
    if (!taskMatch) return line;
    const lineNo = startLine + idx;
    const checked = taskMatch[2].toLowerCase() === 'x';
    const boxHtml = stash(
      `<input type="checkbox" class="task-checkbox" data-task-line="${lineNo}" ${
        checked ? 'checked' : ''
      } />`,
    );
    return `${taskMatch[1]}${boxHtml} ${checked ? `<span class="task-done-text">${taskMatch[3]}</span>` : taskMatch[3]}`;
  });
  src = processedLines.join('\n');

  // Wikilinks [[target#sub|alias]]
  src = src.replace(/\[\[([^\]]+)\]\]/g, (_m, inner: string) => {
    const [targetPart, aliasPart] = inner.split('|');
    const [rawTarget] = targetPart.split('#');
    const target = rawTarget.trim();
    const label = (aliasPart || target).trim();
    const isResolved = resolvedMap.has(target) ? Boolean(resolvedMap.get(target)) : true;
    return stash(
      `<a class="internal-link ${isResolved ? '' : 'is-unresolved'}" data-href="${escapeHtml(
        targetPart.trim(),
      )}" href="#">${escapeHtml(label)}</a>`,
    );
  });

  // Inline #tags (avoiding URLs and hex colors)
  src = src.replace(/(^|[\s(>])#([\p{L}\p{N}_/-]+)/gu, (full, prefix: string, tag: string) => {
    if (/^[0-9]+$/.test(tag) || /^[0-9a-fA-F]{6}$/.test(tag)) return full;
    return `${prefix}${stash(
      `<a class="inline-tag" data-tag="${escapeHtml(tag)}" href="#">#${escapeHtml(tag)}</a>`,
    )}`;
  });

  // Restore code blocks before markdown-it runs, keep HTML tokens after
  const htmlOnlyPlaceholders = new Map<string, string>();
  let restoredForMd = src;
  placeholders.forEach((val, idx) => {
    const key = `@@OBSH_TOKEN_${idx}@@`;
    if (val.startsWith('```') || val.startsWith('`')) {
      restoredForMd = restoredForMd.replace(key, () => val);
    } else {
      htmlOnlyPlaceholders.set(key, val);
    }
  });

  let html = mdInstance.render(restoredForMd);

  for (const [key, val] of htmlOnlyPlaceholders.entries()) {
    html = html.replace(key, () => val);
  }

  // Mark task-list <li> items
  html = html.replace(/<li>\s*(<input type="checkbox" class="task-checkbox")/g, '<li class="task-list-item">$1');

  return html;
}

const MermaidDiagram: React.FC<{ code: string; theme: 'dark' | 'light' }> = ({ code, theme }) => {
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(`mmd_${Math.random().toString(36).slice(2, 10)}`);

  useEffect(() => {
    let active = true;
    mermaid.initialize({
      startOnLoad: false,
      theme: theme === 'dark' ? 'dark' : 'default',
      securityLevel: 'loose',
    });
    mermaid
      .render(idRef.current + '_' + Date.now(), code)
      .then((res) => {
        if (active) {
          setSvg(res.svg);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Błąd diagramu Mermaid');
      });
    return () => {
      active = false;
    };
  }, [code, theme]);

  if (error) {
    return (
      <div className="mermaid-block" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
        <div style={{ color: 'var(--text-warning)', fontSize: 12, marginBottom: 6 }}>
          Błąd renderowania Mermaid: {error}
        </div>
        <pre style={{ width: '100%', margin: 0 }}>
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  return <div className="mermaid-block" dangerouslySetInnerHTML={{ __html: svg }} />;
};

const EmbedBlock: React.FC<{
  target: string;
  fromPath: string;
  onOpenFile: (path: string) => void;
}> = ({ target, fromPath, onOpenFile }) => {
  const [resolved, setResolved] = useState<string | null>(null);
  const [noteText, setNoteText] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api.resolveLink(target, fromPath).then(async (res) => {
      if (!active) return;
      setResolved(res.resolved);
      if (res.resolved && res.resolved.toLowerCase().endsWith('.md')) {
        try {
          const file = await api.readFile(res.resolved);
          if (active) setNoteText(file.content.replace(FM_REGEX, '').slice(0, 1800));
        } catch {
          // ignore
        }
      }
    });
    return () => {
      active = false;
    };
  }, [target, fromPath]);

  if (!resolved) {
    return (
      <div className="internal-embed" style={{ color: 'var(--text-faint)' }}>
        Nie znaleziono osadzonego pliku: <code>{target}</code>
      </div>
    );
  }

  const ext = resolved.split('.').pop()?.toLowerCase() || '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) {
    return (
      <div style={{ margin: '1em 0' }}>
        <img src={rawFileUrl(resolved)} alt={target} />
      </div>
    );
  }
  if (ext === 'pdf') {
    return (
      <div className="internal-embed">
        <div className="internal-embed-header">
          <span>{resolved}</span>
          <button className="icon-btn" onClick={() => onOpenFile(resolved)} title="Otwórz PDF">
            <ExternalLink size={13} />
          </button>
        </div>
        <iframe
          src={rawFileUrl(resolved)}
          title={resolved}
          style={{ width: '100%', height: 480, border: 'none', borderRadius: 6 }}
        />
      </div>
    );
  }

  return (
    <div className="internal-embed">
      <div className="internal-embed-header">
        <span>{resolved.replace(/\.md$/i, '')}</span>
        <button className="icon-btn" onClick={() => onOpenFile(resolved)} title="Otwórz notatkę">
          <ExternalLink size={13} />
        </button>
      </div>
      <div style={{ whiteSpace: 'pre-wrap', fontSize: 13.5, color: 'var(--text-muted)' }}>
        {noteText || 'Ładowanie...'}
      </div>
    </div>
  );
};

function calloutIcon(kind: string) {
  switch (kind) {
    case 'summary':
    case 'abstract':
    case 'tldr':
      return <FileText size={15} />;
    case 'tip':
    case 'hint':
      return <Lightbulb size={15} />;
    case 'warning':
    case 'caution':
    case 'attention':
      return <AlertTriangle size={15} />;
    case 'danger':
    case 'error':
    case 'bug':
    case 'failure':
      return <Flame size={15} />;
    case 'success':
    case 'check':
    case 'done':
      return <CheckCircle2 size={15} />;
    case 'question':
    case 'faq':
      return <HelpCircle size={15} />;
    case 'quote':
    case 'cite':
      return <Quote size={15} />;
    default:
      return <Info size={15} />;
  }
}

const CalloutBox: React.FC<{
  kind: string;
  title: string;
  fold: '' | '+' | '-';
  html: string;
}> = ({ kind, title, fold, html }) => {
  const [open, setOpen] = useState(fold !== '-');
  const collapsible = fold === '+' || fold === '-';
  return (
    <div className="callout" data-callout={kind}>
      <div
        className={`callout-title ${collapsible ? 'collapsible' : ''}`}
        onClick={() => collapsible && setOpen((o) => !o)}
      >
        {calloutIcon(kind)}
        <span style={{ flex: 1 }}>{title}</span>
        {collapsible && (open ? <ChevronDown size={14} /> : <ChevronRight size={14} />)}
      </div>
      {open && <div className="callout-content" dangerouslySetInnerHTML={{ __html: html }} />}
    </div>
  );
};

export const MarkdownPreview: React.FC<MarkdownPreviewProps> = ({
  path,
  content,
  meta,
  theme,
  refreshKey,
  onOpenWikilink,
  onOpenFile,
  onSearchTag,
  onHoverLink,
  onLeaveLink,
  onToggleCheckboxLine,
}) => {
  const { segments } = useMemo(() => splitSegments(content), [content]);

  const resolvedMap = useMemo(() => {
    const map = new Map<string, string | null>();
    if (meta?.links) {
      for (const l of meta.links) {
        map.set(l.target, l.resolvedPath);
      }
    }
    return map;
  }, [meta]);

  const handleInteraction = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;

    // Copy button in code blocks
    const copyBtn = target.closest('[data-copy]') as HTMLElement | null;
    if (copyBtn) {
      const code = copyBtn.parentElement?.querySelector('code')?.textContent || '';
      navigator.clipboard?.writeText(code);
      copyBtn.textContent = 'Skopiowano!';
      setTimeout(() => {
        copyBtn.textContent = 'Kopiuj';
      }, 1200);
      return;
    }

    // Task checkbox click
    const cb = target.closest('input[data-task-line]') as HTMLInputElement | null;
    if (cb) {
      const line = Number(cb.getAttribute('data-task-line'));
      if (line > 0) {
        onToggleCheckboxLine(line);
      }
      return;
    }

    // Internal wikilink click
    const link = target.closest('a.internal-link') as HTMLAnchorElement | null;
    if (link) {
      e.preventDefault();
      const href = link.getAttribute('data-href');
      if (href) onOpenWikilink(href, path);
      return;
    }

    // Tag click
    const tagEl = target.closest('a.inline-tag') as HTMLAnchorElement | null;
    if (tagEl) {
      e.preventDefault();
      const tg = tagEl.getAttribute('data-tag');
      if (tg) onSearchTag(tg);
      return;
    }
  };

  const handleMouseOver = (e: React.MouseEvent<HTMLDivElement>) => {
    const link = (e.target as HTMLElement).closest('a.internal-link') as HTMLAnchorElement | null;
    if (link) {
      const href = link.getAttribute('data-href');
      if (href) {
        onHoverLink(href, path, link.getBoundingClientRect());
      }
    }
  };

  const handleMouseOut = (e: React.MouseEvent<HTMLDivElement>) => {
    const link = (e.target as HTMLElement).closest('a.internal-link');
    if (link) onLeaveLink();
  };

  return (
    <div
      className="markdown-preview-view markdown-preview-sizer"
      onClick={handleInteraction}
      onMouseOver={handleMouseOver}
      onMouseOut={handleMouseOut}
    >
      {segments.map((seg, idx) => {
        if (seg.type === 'tasks') {
          return (
            <TasksBlock
              key={`tasks-${idx}`}
              query={seg.query}
              refreshKey={refreshKey}
              onOpenFile={onOpenFile}
            />
          );
        }
        if (seg.type === 'mermaid') {
          return <MermaidDiagram key={`mmd-${idx}`} code={seg.code} theme={theme} />;
        }
        if (seg.type === 'callout') {
          const html = renderMarkdownChunk(seg.body, seg.startLine, resolvedMap);
          return (
            <CalloutBox
              key={`callout-${idx}`}
              kind={seg.kind}
              title={seg.title}
              fold={seg.fold}
              html={html}
            />
          );
        }
        if (seg.type === 'embed') {
          return (
            <EmbedBlock
              key={`embed-${idx}`}
              target={seg.target}
              fromPath={path}
              onOpenFile={onOpenFile}
            />
          );
        }
        const html = renderMarkdownChunk(seg.text, seg.startLine, resolvedMap);
        return <div key={`md-${idx}`} dangerouslySetInnerHTML={{ __html: html }} />;
      })}
    </div>
  );
};
