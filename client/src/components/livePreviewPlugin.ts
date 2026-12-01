import {
  EditorSelection,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import mermaid from 'mermaid';
import { api, rawFileUrl } from '../api/client';

export interface LivePreviewCallbacks {
  getTheme: () => 'dark' | 'light';
  getCurrentPath: () => string;
  getResolvedMap: () => Map<string, string | null>;
  onOpenWikilink: (href: string) => void;
  onOpenFile: (path: string, line?: number) => void;
  onHoverLink: (target: string, rect: DOMRect) => void;
  onLeaveLink: () => void;
  onSearchTag: (tag: string) => void;
}

export const refreshLivePreviewEffect = StateEffect.define<number>();

// ---- Widgets ----

class HiddenWidget extends WidgetType {
  toDOM() {
    const span = document.createElement('span');
    span.style.display = 'none';
    return span;
  }
  eq() {
    return true;
  }
}

class BulletWidget extends WidgetType {
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-list-bullet-widget';
    span.textContent = '•';
    return span;
  }
  eq() {
    return true;
  }
}

class HrWidget extends WidgetType {
  toDOM() {
    const hr = document.createElement('hr');
    hr.className = 'cm-hr-widget';
    return hr;
  }
  eq() {
    return true;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly charPos: number,
  ) {
    super();
  }
  eq(other: CheckboxWidget) {
    return this.checked === other.checked && this.charPos === other.charPos;
  }
  toDOM(view: EditorView) {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'task-checkbox cm-task-checkbox';
    input.checked = this.checked;
    input.addEventListener('mousedown', (e) => e.preventDefault());
    input.addEventListener('click', (e) => {
      e.stopPropagation();
      const next = this.checked ? ' ' : 'x';
      view.dispatch({
        changes: { from: this.charPos, to: this.charPos + 1, insert: next },
      });
    });
    return input;
  }
  ignoreEvent() {
    return true;
  }
}

class WikilinkWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly href: string,
    readonly label: string,
    readonly resolved: boolean,
    readonly cb: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: WikilinkWidget) {
    return (
      this.href === other.href &&
      this.label === other.label &&
      this.resolved === other.resolved
    );
  }
  toDOM() {
    const a = document.createElement('a');
    a.className = `internal-link${this.resolved ? '' : ' is-unresolved'}`;
    a.href = '#';
    a.textContent = this.label;
    a.setAttribute('data-href', this.href);
    a.addEventListener('mousedown', (e) => {
      // Allow Alt+Click to place cursor for editing raw [[wikilink]]
      if (!e.altKey) {
        e.preventDefault();
        e.stopPropagation();
      }
    });
    a.addEventListener('click', (e) => {
      if (e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onOpenWikilink(this.href);
    });
    a.addEventListener('mouseenter', () => {
      this.cb.onHoverLink(this.href, a.getBoundingClientRect());
    });
    a.addEventListener('mouseleave', () => {
      this.cb.onLeaveLink();
    });
    return a;
  }
  ignoreEvent(e: Event) {
    return e.type === 'mousedown' || e.type === 'click';
  }
}

class ExternalLinkWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly url: string,
  ) {
    super();
  }
  eq(other: ExternalLinkWidget) {
    return this.label === other.label && this.url === other.url;
  }
  toDOM() {
    const a = document.createElement('a');
    a.className = 'external-link';
    a.href = this.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = this.label;
    a.addEventListener('click', (e) => {
      if (e.altKey) {
        e.preventDefault();
      }
    });
    return a;
  }
}

class TagWidget extends WidgetType {
  constructor(
    readonly tag: string,
    readonly cb: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: TagWidget) {
    return this.tag === other.tag;
  }
  toDOM() {
    const a = document.createElement('a');
    a.className = 'inline-tag';
    a.href = '#';
    a.textContent = `#${this.tag}`;
    a.addEventListener('mousedown', (e) => {
      if (!e.altKey) {
        e.preventDefault();
        e.stopPropagation();
      }
    });
    a.addEventListener('click', (e) => {
      if (e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      this.cb.onSearchTag(this.tag);
    });
    return a;
  }
  ignoreEvent() {
    return true;
  }
}

class EmbedImageWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly resolvedPath: string | null,
  ) {
    super();
  }
  eq(other: EmbedImageWidget) {
    return this.target === other.target && this.resolvedPath === other.resolvedPath;
  }
  toDOM() {
    const wrap = document.createElement('div');
    wrap.className = 'cm-embed-widget';
    if (this.resolvedPath) {
      const img = document.createElement('img');
      img.src = rawFileUrl(this.resolvedPath);
      img.alt = this.target;
      img.style.maxWidth = '100%';
      img.style.borderRadius = '8px';
      wrap.appendChild(img);
    } else {
      wrap.textContent = `![[${this.target}]]`;
      wrap.style.color = 'var(--text-faint)';
    }
    return wrap;
  }
}

function renderInlineFragment(
  text: string,
  resolvedMap: Map<string, string | null>,
  cb: LivePreviewCallbacks,
): DocumentFragment {
  const frag = document.createDocumentFragment();
  const tokenRe =
    /(\[\[([^\]]+)\]\]|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\))/g;
  let lastIdx = 0;

  for (const m of text.matchAll(tokenRe)) {
    const idx = m.index ?? 0;
    if (idx > lastIdx) {
      frag.appendChild(document.createTextNode(text.slice(lastIdx, idx)));
    }

    if (m[2]) {
      // Wikilink
      const [targetPart, aliasPart] = m[2].split('|');
      const target = targetPart.split('#')[0].trim();
      const label = (aliasPart || target).trim();
      const isResolved = resolvedMap.has(target) ? Boolean(resolvedMap.get(target)) : true;
      const a = document.createElement('a');
      a.className = `internal-link${isResolved ? '' : ' is-unresolved'}`;
      a.href = '#';
      a.textContent = label;
      a.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      a.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        cb.onOpenWikilink(targetPart.trim());
      });
      a.addEventListener('mouseenter', () => cb.onHoverLink(targetPart.trim(), a.getBoundingClientRect()));
      a.addEventListener('mouseleave', () => cb.onLeaveLink());
      frag.appendChild(a);
    } else if (m[3]) {
      const strong = document.createElement('strong');
      strong.textContent = m[3];
      frag.appendChild(strong);
    } else if (m[4]) {
      const em = document.createElement('em');
      em.textContent = m[4];
      frag.appendChild(em);
    } else if (m[5]) {
      const code = document.createElement('code');
      code.textContent = m[5];
      frag.appendChild(code);
    } else if (m[6] && m[7]) {
      const a = document.createElement('a');
      a.href = m[7];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = m[6];
      frag.appendChild(a);
    }

    lastIdx = idx + m[0].length;
  }

  if (lastIdx < text.length) {
    frag.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
  return frag;
}

const CALLOUT_EMOJI: Record<string, string> = {
  summary: '📋',
  abstract: '📋',
  tldr: '📋',
  tip: '💡',
  hint: '💡',
  info: 'ℹ️',
  note: '📝',
  warning: '⚠️',
  caution: '⚠️',
  danger: '🔥',
  error: '❌',
  bug: '🐛',
  success: '✅',
  check: '✅',
  done: '✅',
  question: '❓',
  faq: '❓',
  quote: '❝',
  example: '🟣',
};

class CalloutLiveWidget extends WidgetType {
  constructor(
    readonly kind: string,
    readonly title: string,
    readonly bodyLines: string[],
    readonly blockFrom: number,
    readonly cb: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: CalloutLiveWidget) {
    return (
      this.kind === other.kind &&
      this.title === other.title &&
      this.bodyLines.join('\n') === other.bodyLines.join('\n')
    );
  }
  toDOM(view: EditorView) {
    const box = document.createElement('div');
    box.className = 'callout cm-live-block-widget';
    box.setAttribute('data-callout', this.kind);

    const header = document.createElement('div');
    header.className = 'callout-title';
    const iconSpan = document.createElement('span');
    iconSpan.textContent = CALLOUT_EMOJI[this.kind] || 'ℹ️';
    iconSpan.style.fontSize = '14px';
    const titleSpan = document.createElement('span');
    titleSpan.style.flex = '1';
    titleSpan.textContent = this.title;

    const editBtn = document.createElement('button');
    editBtn.className = 'cm-block-edit-btn';
    editBtn.textContent = 'Edytuj';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: EditorSelection.cursor(this.blockFrom) });
      view.focus();
    });

    header.append(iconSpan, titleSpan, editBtn);
    box.appendChild(header);

    const content = document.createElement('div');
    content.className = 'callout-content';
    const resolvedMap = this.cb.getResolvedMap();

    for (const line of this.bodyLines) {
      const p = document.createElement('p');
      p.style.margin = '0.25em 0';
      p.appendChild(renderInlineFragment(line, resolvedMap, this.cb));
      content.appendChild(p);
    }
    box.appendChild(content);

    // Clicking empty area in callout enters editing cleanly
    box.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('a, button')) return;
      view.dispatch({ selection: EditorSelection.cursor(this.blockFrom) });
      view.focus();
    });

    return box;
  }
  ignoreEvent(e: Event) {
    return e.type === 'mousedown' || e.type === 'click';
  }
}

class TasksLiveWidget extends WidgetType {
  constructor(
    readonly query: string,
    readonly blockFrom: number,
    readonly nonce: number,
    readonly cb: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: TasksLiveWidget) {
    return this.query === other.query && this.nonce === other.nonce;
  }
  toDOM(view: EditorView) {
    const box = document.createElement('div');
    box.className = 'tasks-block cm-live-block-widget';

    const editBtn = document.createElement('button');
    editBtn.className = 'cm-block-edit-btn cm-block-edit-float';
    editBtn.textContent = 'Edytuj zapytanie';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: EditorSelection.cursor(this.blockFrom) });
      view.focus();
    });
    box.appendChild(editBtn);

    const listEl = document.createElement('div');
    listEl.style.color = 'var(--text-faint)';
    listEl.style.fontSize = '13px';
    listEl.textContent = 'Ładowanie zadań...';
    box.appendChild(listEl);

    const queryExplicitlyWantsDone = /^\s*done\s*$/im.test(this.query);
    let showDone = queryExplicitlyWantsDone;
    let lastTasks: { id: string; path: string; line: number; text: string; done: boolean }[] = [];

    const renderList = () => {
      listEl.innerHTML = '';
      listEl.style.color = '';
      const doneCount = lastTasks.filter((t) => t.done).length;
      const visible = showDone ? lastTasks : lastTasks.filter((t) => !t.done);
      if (visible.length === 0) {
        const empty = document.createElement('div');
        empty.style.color = 'var(--text-faint)';
        empty.textContent = 'Brak aktywnych zadań.';
        listEl.appendChild(empty);
      } else {
        for (const task of visible) {
          const row = document.createElement('div');
          row.className = 'tasks-block-item';

          const cbInput = document.createElement('input');
          cbInput.type = 'checkbox';
          cbInput.className = 'task-checkbox';
          cbInput.checked = task.done;
          cbInput.addEventListener('mousedown', (e) => e.stopPropagation());
          cbInput.addEventListener('click', (e) => {
            e.stopPropagation();
            api.toggleTask(task.path, task.line, true).then(load);
          });

          const txt = document.createElement('span');
          txt.className = `tasks-block-text${task.done ? ' task-done-text' : ''}`;
          txt.textContent = task.text;

          const backlink = document.createElement('a');
          backlink.className = 'tasks-block-backlink';
          const shortName = task.path.split('/').pop()?.replace(/\.md$/i, '') || task.path;
          backlink.textContent = shortName;
          backlink.title = `${task.path}:${task.line}`;
          backlink.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
          });
          backlink.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.cb.onOpenFile(task.path, task.line);
          });

          row.append(cbInput, txt, backlink);
          listEl.appendChild(row);
        }
      }

      const footer = document.createElement('div');
      footer.className = 'tasks-block-footer';
      footer.style.display = 'flex';
      footer.style.justifyContent = 'space-between';
      footer.style.alignItems = 'center';
      const countSpan = document.createElement('span');
      countSpan.textContent = `${visible.length} zadań`;
      footer.appendChild(countSpan);

      if (!queryExplicitlyWantsDone && doneCount > 0) {
        const lbl = document.createElement('label');
        lbl.style.display = 'inline-flex';
        lbl.style.alignItems = 'center';
        lbl.style.gap = '5px';
        lbl.style.cursor = 'pointer';
        lbl.style.userSelect = 'none';
        const toggleCb = document.createElement('input');
        toggleCb.type = 'checkbox';
        toggleCb.checked = showDone;
        toggleCb.addEventListener('mousedown', (e) => e.stopPropagation());
        toggleCb.addEventListener('change', (e) => {
          e.stopPropagation();
          showDone = toggleCb.checked;
          renderList();
        });
        lbl.append(toggleCb, `Pokaż zrobione (${doneCount})`);
        footer.appendChild(lbl);
      }

      listEl.appendChild(footer);
    };

    const load = () => {
      api
        .queryTasks(this.query)
        .then((res) => {
          lastTasks = res.tasks;
          renderList();
        })
        .catch(() => {
          listEl.textContent = 'Nie udało się załadować zadań.';
        });
    };
    load();

    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class MermaidLiveWidget extends WidgetType {
  constructor(
    readonly code: string,
    readonly theme: 'dark' | 'light',
    readonly blockFrom: number,
  ) {
    super();
  }
  eq(other: MermaidLiveWidget) {
    return this.code === other.code && this.theme === other.theme;
  }
  toDOM(view: EditorView) {
    const box = document.createElement('div');
    box.className = 'mermaid-block cm-live-block-widget';

    const editBtn = document.createElement('button');
    editBtn.className = 'cm-block-edit-btn cm-block-edit-float';
    editBtn.textContent = 'Edytuj diagram';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: EditorSelection.cursor(this.blockFrom) });
      view.focus();
    });
    box.appendChild(editBtn);

    const inner = document.createElement('div');
    inner.style.width = '100%';
    inner.style.display = 'flex';
    inner.style.justifyContent = 'center';
    inner.textContent = 'Renderowanie diagramu...';
    box.appendChild(inner);

    mermaid.initialize({
      startOnLoad: false,
      theme: this.theme === 'dark' ? 'dark' : 'default',
      securityLevel: 'loose',
    });
    const id = `cm_mmd_${Math.random().toString(36).slice(2, 10)}`;
    mermaid
      .render(id, this.code)
      .then((res) => {
        inner.innerHTML = res.svg;
      })
      .catch(() => {
        inner.textContent = 'Błąd składni Mermaid — kliknij „Edytuj diagram”.';
        inner.style.color = 'var(--text-warning)';
      });

    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class TableLiveWidget extends WidgetType {
  constructor(
    readonly rows: string[][],
    readonly blockFrom: number,
    readonly cb: LivePreviewCallbacks,
  ) {
    super();
  }
  eq(other: TableLiveWidget) {
    return JSON.stringify(this.rows) === JSON.stringify(other.rows);
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement('div');
    wrap.className = 'cm-table-widget cm-live-block-widget';

    const editBtn = document.createElement('button');
    editBtn.className = 'cm-block-edit-btn cm-block-edit-float';
    editBtn.textContent = 'Edytuj tabelę';
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: EditorSelection.cursor(this.blockFrom) });
      view.focus();
    });
    wrap.appendChild(editBtn);

    const table = document.createElement('table');
    const resolvedMap = this.cb.getResolvedMap();

    if (this.rows.length > 0) {
      const thead = document.createElement('thead');
      const tr = document.createElement('tr');
      for (const cell of this.rows[0]) {
        const th = document.createElement('th');
        th.appendChild(renderInlineFragment(cell, resolvedMap, this.cb));
        tr.appendChild(th);
      }
      thead.appendChild(tr);
      table.appendChild(thead);
    }

    if (this.rows.length > 1) {
      const tbody = document.createElement('tbody');
      for (let r = 1; r < this.rows.length; r++) {
        const tr = document.createElement('tr');
        for (const cell of this.rows[r]) {
          const td = document.createElement('td');
          td.appendChild(renderInlineFragment(cell, resolvedMap, this.cb));
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
    }

    wrap.appendChild(table);
    wrap.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('a, button')) return;
      view.dispatch({ selection: EditorSelection.cursor(this.blockFrom) });
      view.focus();
    });

    return wrap;
  }
  ignoreEvent(e: Event) {
    return e.type === 'mousedown' || e.type === 'click';
  }
}

// ---- Core Live Preview Builder ----

function selectionTouches(state: EditorState, from: number, to: number): boolean {
  for (const r of state.selection.ranges) {
    if (r.from <= to && r.to >= from) return true;
  }
  return false;
}

function selectionOnLine(state: EditorState, lineFrom: number, lineTo: number): boolean {
  return selectionTouches(state, lineFrom, lineTo);
}

interface DecoEntry {
  from: number;
  to: number;
  deco: Decoration;
  order: number; // tie-breaker for same from
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function buildLivePreviewDecorations(
  state: EditorState,
  cb: LivePreviewCallbacks,
  nonce: number,
): DecorationSet {
  const doc = state.doc;
  const totalLines = doc.lines;
  const entries: DecoEntry[] = [];
  const hidden = new HiddenWidget();
  const resolvedMap = cb.getResolvedMap();

  let lineNo = 1;

  // 1. Hide YAML frontmatter block in Live Preview (PropertiesEditor renders it above!)
  if (totalLines >= 3 && doc.line(1).text.trim() === '---') {
    let endLine = -1;
    for (let i = 2; i <= Math.min(totalLines, 120); i++) {
      if (doc.line(i).text.trim() === '---') {
        endLine = i;
        break;
      }
    }
    if (endLine > 1) {
      const fmFrom = doc.line(1).from;
      const fmTo = endLine < totalLines ? doc.line(endLine + 1).from : doc.line(endLine).to;
      // Always hide raw YAML in Live Preview (edited via PropertiesEditor above, raw in Source Mode)
      entries.push({
        from: fmFrom,
        to: fmTo,
        deco: Decoration.replace({ block: true }),
        order: 0,
      });
      lineNo = endLine + 1;
    }
  }

  while (lineNo <= totalLines) {
    const line = doc.line(lineNo);
    const text = line.text;

    // 2. Fenced code blocks (```tasks, ```mermaid, or general code)
    const fenceOpen = text.match(/^```([a-zA-Z0-9_-]*)\s*$/);
    if (fenceOpen) {
      const lang = fenceOpen[1].toLowerCase();
      let endLine = lineNo + 1;
      while (endLine <= totalLines && !/^```\s*$/.test(doc.line(endLine).text)) {
        endLine++;
      }
      if (endLine <= totalLines) {
        const blockFrom = line.from;
        const blockTo = doc.line(endLine).to;
        const innerLines: string[] = [];
        for (let k = lineNo + 1; k < endLine; k++) innerLines.push(doc.line(k).text);
        const innerCode = innerLines.join('\n');

        if ((lang === 'tasks' || lang === 'mermaid') && !selectionTouches(state, blockFrom, blockTo)) {
          const widget =
            lang === 'tasks'
              ? new TasksLiveWidget(innerCode, blockFrom, nonce, cb)
              : new MermaidLiveWidget(innerCode, cb.getTheme(), blockFrom);
          entries.push({
            from: blockFrom,
            to: blockTo,
            deco: Decoration.replace({ widget, block: true }),
            order: 0,
          });
          lineNo = endLine + 1;
          continue;
        }

        // Regular code block styling
        for (let k = lineNo; k <= endLine; k++) {
          const cl = doc.line(k);
          const isEdge = k === lineNo || k === endLine;
          entries.push({
            from: cl.from,
            to: cl.from,
            deco: Decoration.line({
              class: isEdge ? 'cm-codeblock-line cm-codeblock-fence' : 'cm-codeblock-line',
            }),
            order: 0,
          });
        }
        lineNo = endLine + 1;
        continue;
      }
    }

    // 3. Obsidian Callout block: > [!type] Title
    const calloutStart = text.match(/^>\s*\[!([a-zA-Z0-9_-]+)\]([+-]?)\s*(.*)$/);
    if (calloutStart) {
      let endLine = lineNo;
      const bodyLines: string[] = [];
      while (endLine + 1 <= totalLines && /^>\s?/.test(doc.line(endLine + 1).text)) {
        endLine++;
        bodyLines.push(doc.line(endLine).text.replace(/^>\s?/, ''));
      }
      const blockFrom = line.from;
      const blockTo = doc.line(endLine).to;
      if (!selectionTouches(state, blockFrom, blockTo)) {
        const kind = calloutStart[1].toLowerCase();
        const title =
          calloutStart[3].trim() || kind.charAt(0).toUpperCase() + kind.slice(1);
        entries.push({
          from: blockFrom,
          to: blockTo,
          deco: Decoration.replace({
            widget: new CalloutLiveWidget(kind, title, bodyLines, blockFrom, cb),
            block: true,
          }),
          order: 0,
        });
        lineNo = endLine + 1;
        continue;
      }
    }

    // 4. Markdown Table block
    if (
      text.includes('|') &&
      lineNo + 1 <= totalLines &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(doc.line(lineNo + 1).text)
    ) {
      let endLine = lineNo + 1;
      const rows: string[][] = [parseTableRow(text)];
      while (endLine + 1 <= totalLines && doc.line(endLine + 1).text.includes('|')) {
        endLine++;
        rows.push(parseTableRow(doc.line(endLine).text));
      }
      const blockFrom = line.from;
      const blockTo = doc.line(endLine).to;
      if (!selectionTouches(state, blockFrom, blockTo)) {
        entries.push({
          from: blockFrom,
          to: blockTo,
          deco: Decoration.replace({
            widget: new TableLiveWidget(rows, blockFrom, cb),
            block: true,
          }),
          order: 0,
        });
        lineNo = endLine + 1;
        continue;
      }
    }

    // 5. Horizontal rule --- / ***
    const onActiveLine = selectionOnLine(state, line.from, line.to);
    if (!onActiveLine && /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(text)) {
      entries.push({
        from: line.from,
        to: line.to,
        deco: Decoration.replace({ widget: new HrWidget() }),
        order: 0,
      });
      lineNo++;
      continue;
    }

    // 6. Standalone image embed ![[file.png]]
    const embedLine = text.trim().match(/^!\[\[([^\]]+)\]\]$/);
    if (embedLine && !onActiveLine) {
      const target = embedLine[1].split('|')[0].trim();
      const ext = target.split('.').pop()?.toLowerCase() || '';
      if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) {
        entries.push({
          from: line.from,
          to: line.to,
          deco: Decoration.replace({
            widget: new EmbedImageWidget(target, resolvedMap.get(target) || null),
            block: true,
          }),
          order: 0,
        });
        lineNo++;
        continue;
      }
    }

    // ---- Line-level styling ----
    let contentStartOffset = 0;

    // Headings
    const hMatch = text.match(/^(#{1,6})\s+/);
    if (hMatch) {
      const level = hMatch[1].length;
      entries.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: `cm-h${level}` }),
        order: 0,
      });
      if (!onActiveLine) {
        entries.push({
          from: line.from,
          to: line.from + hMatch[0].length,
          deco: Decoration.replace({ widget: hidden }),
          order: 1,
        });
      } else {
        entries.push({
          from: line.from,
          to: line.from + hMatch[0].length,
          deco: Decoration.mark({ class: 'cm-syntax-muted' }),
          order: 1,
        });
      }
      contentStartOffset = hMatch[0].length;
    }

    // Blockquote line
    const qMatch = text.match(/^(>\s?)/);
    if (qMatch && !hMatch) {
      entries.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: 'cm-quote-line' }),
        order: 0,
      });
      if (!onActiveLine) {
        entries.push({
          from: line.from,
          to: line.from + qMatch[0].length,
          deco: Decoration.replace({ widget: hidden }),
          order: 1,
        });
      }
      contentStartOffset = qMatch[0].length;
    }

    // Task checkbox list item: - [ ] / - [x]
    const taskMatch = text.match(/^(\s*)([-*+]\s+\[)([ xX])(\]\s+)/);
    if (taskMatch && !hMatch) {
      const indentLen = taskMatch[1].length;
      const prefixEnd = taskMatch[0].length;
      const charPos = line.from + indentLen + taskMatch[2].length;
      const checked = taskMatch[3].toLowerCase() === 'x';
      const markerFrom = line.from + indentLen;
      const markerTo = line.from + prefixEnd;

      entries.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: 'cm-task-line' }),
        order: 0,
      });

      if (!selectionTouches(state, markerFrom, markerTo - 1)) {
        entries.push({
          from: markerFrom,
          to: markerTo,
          deco: Decoration.replace({ widget: new CheckboxWidget(checked, charPos) }),
          order: 1,
        });
      }
      if (checked && line.from + prefixEnd < line.to) {
        entries.push({
          from: line.from + prefixEnd,
          to: line.to,
          deco: Decoration.mark({ class: 'task-done-text' }),
          order: 2,
        });
      }
      contentStartOffset = prefixEnd;
    } else {
      // Regular unordered bullet list item: - text
      const bulletMatch = text.match(/^(\s*)([-*+])(\s+)/);
      if (bulletMatch && !hMatch && !qMatch) {
        const markerFrom = line.from + bulletMatch[1].length;
        const markerTo = markerFrom + bulletMatch[2].length;
        entries.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: 'cm-list-line' }),
          order: 0,
        });
        if (!selectionTouches(state, markerFrom, markerTo)) {
          entries.push({
            from: markerFrom,
            to: markerTo,
            deco: Decoration.replace({ widget: new BulletWidget() }),
            order: 1,
          });
        }
        contentStartOffset = bulletMatch[0].length;
      }
    }

    // ---- Inline Live Preview tokens ----
    // Track claimed inline ranges so overlapping regex matches never crash CM6 RangeSetBuilder
    const claimed: [number, number][] = [];
    const overlapsClaimed = (a: number, b: number) =>
      claimed.some(([ca, cb2]) => a < cb2 && b > ca);

    // 1. Wikilinks [[target#sub|alias]]
    for (const m of text.matchAll(/\[\[([^\]]+)\]\]/g)) {
      if (m.index === undefined || m.index < contentStartOffset) continue;
      // skip embeds ![[...]]
      if (m.index > 0 && text[m.index - 1] === '!') continue;
      const from = line.from + m.index;
      const to = from + m[0].length;
      if (overlapsClaimed(from, to)) continue;
      claimed.push([from, to]);

      const [targetPart, aliasPart] = m[1].split('|');
      const target = targetPart.split('#')[0].trim();
      const label = (aliasPart || target).trim();
      const resolved = resolvedMap.has(target) ? Boolean(resolvedMap.get(target)) : true;

      if (!selectionTouches(state, from, to)) {
        entries.push({
          from,
          to,
          deco: Decoration.replace({
            widget: new WikilinkWidget(target, targetPart.trim(), label, resolved, cb),
          }),
          order: 3,
        });
      } else {
        entries.push({
          from,
          to,
          deco: Decoration.mark({ class: 'cm-wikilink' }),
          order: 3,
        });
      }
    }

    // 2. Inline code `code`
    for (const m of text.matchAll(/`([^`\n]+)`/g)) {
      if (m.index === undefined || m.index < contentStartOffset) continue;
      const from = line.from + m.index;
      const to = from + m[0].length;
      if (overlapsClaimed(from, to)) continue;
      claimed.push([from, to]);

      if (!selectionTouches(state, from, to)) {
        entries.push({ from, to: from + 1, deco: Decoration.replace({ widget: hidden }), order: 3 });
        entries.push({
          from: from + 1,
          to: to - 1,
          deco: Decoration.mark({ class: 'cm-inline-code' }),
          order: 3,
        });
        entries.push({ from: to - 1, to, deco: Decoration.replace({ widget: hidden }), order: 3 });
      } else {
        entries.push({ from, to, deco: Decoration.mark({ class: 'cm-inline-code' }), order: 3 });
      }
    }

    // 3. External markdown links [label](url)
    for (const m of text.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g)) {
      if (m.index === undefined || m.index < contentStartOffset) continue;
      const from = line.from + m.index;
      const to = from + m[0].length;
      if (overlapsClaimed(from, to)) continue;
      claimed.push([from, to]);

      if (!selectionTouches(state, from, to)) {
        entries.push({
          from,
          to,
          deco: Decoration.replace({ widget: new ExternalLinkWidget(m[1], m[2]) }),
          order: 3,
        });
      }
    }

    // 4. Bold **text**
    for (const m of text.matchAll(/\*\*([^*\n]+)\*\*/g)) {
      if (m.index === undefined || m.index < contentStartOffset) continue;
      const from = line.from + m.index;
      const to = from + m[0].length;
      if (overlapsClaimed(from, to)) continue;
      claimed.push([from, to]);

      if (!selectionTouches(state, from, to)) {
        entries.push({ from, to: from + 2, deco: Decoration.replace({ widget: hidden }), order: 3 });
        entries.push({
          from: from + 2,
          to: to - 2,
          deco: Decoration.mark({ class: 'cm-strong-live' }),
          order: 3,
        });
        entries.push({ from: to - 2, to, deco: Decoration.replace({ widget: hidden }), order: 3 });
      } else {
        entries.push({ from, to, deco: Decoration.mark({ class: 'cm-strong-live' }), order: 3 });
      }
    }

    // 5. Italic *text*
    for (const m of text.matchAll(/(?<!\*)\*([^*\n]+)\*(?!\*)/g)) {
      if (m.index === undefined || m.index < contentStartOffset) continue;
      const from = line.from + m.index;
      const to = from + m[0].length;
      if (overlapsClaimed(from, to)) continue;
      claimed.push([from, to]);

      if (!selectionTouches(state, from, to)) {
        entries.push({ from, to: from + 1, deco: Decoration.replace({ widget: hidden }), order: 3 });
        entries.push({
          from: from + 1,
          to: to - 1,
          deco: Decoration.mark({ class: 'cm-em-live' }),
          order: 3,
        });
        entries.push({ from: to - 1, to, deco: Decoration.replace({ widget: hidden }), order: 3 });
      } else {
        entries.push({ from, to, deco: Decoration.mark({ class: 'cm-em-live' }), order: 3 });
      }
    }

    // 6. Strikethrough ~~text~~
    for (const m of text.matchAll(/~~([^~\n]+)~~/g)) {
      if (m.index === undefined || m.index < contentStartOffset) continue;
      const from = line.from + m.index;
      const to = from + m[0].length;
      if (overlapsClaimed(from, to)) continue;
      claimed.push([from, to]);

      if (!selectionTouches(state, from, to)) {
        entries.push({ from, to: from + 2, deco: Decoration.replace({ widget: hidden }), order: 3 });
        entries.push({
          from: from + 2,
          to: to - 2,
          deco: Decoration.mark({ class: 'cm-strike-live' }),
          order: 3,
        });
        entries.push({ from: to - 2, to, deco: Decoration.replace({ widget: hidden }), order: 3 });
      }
    }

    // 7. Highlight ==text==
    for (const m of text.matchAll(/==([^=\n]+)==/g)) {
      if (m.index === undefined || m.index < contentStartOffset) continue;
      const from = line.from + m.index;
      const to = from + m[0].length;
      if (overlapsClaimed(from, to)) continue;
      claimed.push([from, to]);

      if (!selectionTouches(state, from, to)) {
        entries.push({ from, to: from + 2, deco: Decoration.replace({ widget: hidden }), order: 3 });
        entries.push({
          from: from + 2,
          to: to - 2,
          deco: Decoration.mark({ class: 'cm-highlight-live' }),
          order: 3,
        });
        entries.push({ from: to - 2, to, deco: Decoration.replace({ widget: hidden }), order: 3 });
      }
    }

    // 8. Inline #tags
    for (const m of text.matchAll(/(?:^|[\s(>])#([\p{L}\p{N}_/-]+)/gu)) {
      if (m.index === undefined) continue;
      const hashOffset = m[0].indexOf('#');
      const idx = m.index + hashOffset;
      if (idx < contentStartOffset) continue;
      const tag = m[1];
      if (/^[0-9]+$/.test(tag) || /^[0-9a-fA-F]{6}$/.test(tag)) continue;
      const from = line.from + idx;
      const to = from + tag.length + 1;
      if (overlapsClaimed(from, to)) continue;
      claimed.push([from, to]);

      if (!selectionTouches(state, from, to)) {
        entries.push({
          from,
          to,
          deco: Decoration.replace({ widget: new TagWidget(tag, cb) }),
          order: 3,
        });
      } else {
        entries.push({ from, to, deco: Decoration.mark({ class: 'cm-tag-token' }), order: 3 });
      }
    }

    lineNo++;
  }

  // Strictly sort by from, then startSide / order, then to
  entries.sort((a, b) => a.from - b.from || a.order - b.order || a.to - b.to);

  const builder = new RangeSetBuilder<Decoration>();
  let lastReplaceTo = -1;
  for (const e of entries) {
    // Guard against any accidental overlap with a prior replacement range
    if (e.from < lastReplaceTo && e.to > e.from) continue;
    builder.add(e.from, e.to, e.deco);
    if (e.deco.spec.widget !== undefined || e.deco.spec.block) {
      if (e.to > lastReplaceTo) lastReplaceTo = e.to;
    }
  }
  return builder.finish();
}

export function createLivePreviewExtension(cb: LivePreviewCallbacks): Extension {
  let nonce = 0;

  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildLivePreviewDecorations(state, cb, nonce);
    },
    update(deco, tr) {
      let force = false;
      for (const eff of tr.effects) {
        if (eff.is(refreshLivePreviewEffect)) {
          nonce = eff.value;
          force = true;
        }
      }
      if (force || tr.docChanged || tr.selection) {
        return buildLivePreviewDecorations(tr.state, cb, nonce);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  return field;
}
