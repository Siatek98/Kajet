import React, { useEffect, useMemo, useRef } from 'react';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  drawSelection,
  highlightActiveLine,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { syntaxHighlighting, HighlightStyle } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';
import {
  createLivePreviewExtension,
  refreshLivePreviewEffect,
} from './livePreviewPlugin';
import type { NoteMeta } from '../../../shared/types';

interface MarkdownEditorProps {
  path: string;
  value: string;
  mode: 'live' | 'source';
  theme: 'dark' | 'light';
  meta: NoteMeta | null;
  refreshKey: number;
  allNoteNames: { basename: string; path: string }[];
  allTags: string[];
  scrollToLine?: number | null;
  onChange: (next: string) => void;
  onOpenWikilink: (target: string) => void;
  onOpenFile: (path: string, line?: number) => void;
  onHoverLink: (target: string, rect: DOMRect) => void;
  onLeaveLink: () => void;
  onSearchTag: (tag: string) => void;
}

const obsidianHighlight = HighlightStyle.define([
  { tag: t.heading1, fontWeight: '700', color: 'var(--text-normal)' },
  { tag: t.heading2, fontWeight: '600', color: 'var(--text-normal)' },
  { tag: t.heading3, fontWeight: '600', color: 'var(--text-normal)' },
  { tag: t.strong, fontWeight: '700' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: 'var(--text-faint)' },
  { tag: t.link, color: 'var(--link-color)' },
  { tag: t.url, color: 'var(--link-color)' },
  { tag: t.monospace, fontFamily: 'var(--font-monospace)', color: 'var(--text-accent)' },
  { tag: t.quote, color: 'var(--text-muted)', fontStyle: 'italic' },
  { tag: t.meta, color: 'var(--text-faint)' },
  { tag: t.comment, color: 'var(--text-faint)' },
  { tag: t.keyword, color: '#c792ea' },
  { tag: t.number, color: '#f78c6c' },
]);

function wrapSelection(view: EditorView, before: string, after = before): boolean {
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to);
  view.dispatch({
    changes: { from, to, insert: `${before}${selected}${after}` },
    selection: EditorSelection.range(from + before.length, to + before.length),
  });
  return true;
}

function toggleCheckboxCommand(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const text = line.text;
  let nextText: string;
  if (/^\s*[-*+]\s+\[ \]\s/.test(text)) {
    nextText = text.replace(/^(\s*[-*+]\s+)\[ \]/, '$1[x]');
  } else if (/^\s*[-*+]\s+\[[xX]\]\s/.test(text)) {
    nextText = text.replace(/^(\s*[-*+]\s+)\[[xX]\]/, '$1[ ]');
  } else if (/^\s*[-*+]\s+/.test(text)) {
    nextText = text.replace(/^(\s*[-*+]\s+)/, '$1[ ] ');
  } else {
    nextText = `- [ ] ${text}`;
  }
  view.dispatch({
    changes: { from: line.from, to: line.to, insert: nextText },
  });
  return true;
}

function smartListEnter(view: EditorView): boolean {
  const { head, empty } = view.state.selection.main;
  if (!empty) return false;
  const line = view.state.doc.lineAt(head);
  if (head !== line.to) return false;

  const taskMatch = line.text.match(/^(\s*[-*+]\s+\[)[ xX](\]\s+)(.*)$/);
  if (taskMatch) {
    if (!taskMatch[3].trim()) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: '' } });
      return true;
    }
    const prefix = `\n${taskMatch[1]} ${taskMatch[2]}`;
    view.dispatch({
      changes: { from: head, to: head, insert: prefix },
      selection: EditorSelection.cursor(head + prefix.length),
    });
    return true;
  }

  const bulletMatch = line.text.match(/^(\s*[-*+]\s+)(.*)$/);
  if (bulletMatch) {
    if (!bulletMatch[2].trim()) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: '' } });
      return true;
    }
    const prefix = `\n${bulletMatch[1]}`;
    view.dispatch({
      changes: { from: head, to: head, insert: prefix },
      selection: EditorSelection.cursor(head + prefix.length),
    });
    return true;
  }

  const numMatch = line.text.match(/^(\s*)(\d+)(\.\s+)(.*)$/);
  if (numMatch) {
    if (!numMatch[4].trim()) {
      view.dispatch({ changes: { from: line.from, to: line.to, insert: '' } });
      return true;
    }
    const prefix = `\n${numMatch[1]}${Number(numMatch[2]) + 1}${numMatch[3]}`;
    view.dispatch({
      changes: { from: head, to: head, insert: prefix },
      selection: EditorSelection.cursor(head + prefix.length),
    });
    return true;
  }

  return false;
}

function findBodyStartOffset(text: string): number {
  const m = text.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
  return m ? m[0].length : 0;
}

export const MarkdownEditor: React.FC<MarkdownEditorProps> = ({
  path,
  value,
  mode,
  theme,
  meta,
  refreshKey,
  allNoteNames,
  allTags,
  scrollToLine,
  onChange,
  onOpenWikilink,
  onOpenFile,
  onHoverLink,
  onLeaveLink,
  onSearchTag,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const suppressChangeRef = useRef(false);

  const notesRef = useRef(allNoteNames);
  const tagsRef = useRef(allTags);
  const themeRef = useRef(theme);
  const pathRef = useRef(path);
  const onChangeRef = useRef(onChange);
  const onOpenWikilinkRef = useRef(onOpenWikilink);
  const onOpenFileRef = useRef(onOpenFile);
  const onHoverLinkRef = useRef(onHoverLink);
  const onLeaveLinkRef = useRef(onLeaveLink);
  const onSearchTagRef = useRef(onSearchTag);

  const resolvedMap = useMemo(() => {
    const map = new Map<string, string | null>();
    if (meta?.links) {
      for (const l of meta.links) map.set(l.target, l.resolvedPath);
    }
    return map;
  }, [meta]);
  const resolvedMapRef = useRef(resolvedMap);

  notesRef.current = allNoteNames;
  tagsRef.current = allTags;
  themeRef.current = theme;
  pathRef.current = path;
  resolvedMapRef.current = resolvedMap;
  onChangeRef.current = onChange;
  onOpenWikilinkRef.current = onOpenWikilink;
  onOpenFileRef.current = onOpenFile;
  onHoverLinkRef.current = onHoverLink;
  onLeaveLinkRef.current = onLeaveLink;
  onSearchTagRef.current = onSearchTag;

  useEffect(() => {
    if (!hostRef.current) return;

    const wikiCompletion = (context: CompletionContext): CompletionResult | null => {
      const before = context.matchBefore(/\[\[[^\]\n]*/);
      if (before) {
        const query = before.text.slice(2).toLowerCase();
        const options = notesRef.current
          .filter(
            (n) =>
              n.basename.toLowerCase().includes(query) ||
              n.path.toLowerCase().includes(query),
          )
          .slice(0, 25)
          .map((n) => ({
            label: n.basename,
            detail: n.path,
            apply: `${n.basename}]]`,
          }));
        return { from: before.from + 2, options, filter: false };
      }

      const tagMatch = context.matchBefore(/#[\p{L}\p{N}_/-]*/u);
      if (tagMatch) {
        const q = tagMatch.text.slice(1).toLowerCase();
        const options = tagsRef.current
          .filter((tg) => tg.toLowerCase().includes(q))
          .slice(0, 20)
          .map((tg) => ({ label: `#${tg}`, apply: `#${tg}` }));
        return { from: tagMatch.from, options, filter: false };
      }
      return null;
    };

    const formattingKeymap = keymap.of([
      { key: 'Mod-b', run: (v) => wrapSelection(v, '**') },
      { key: 'Mod-i', run: (v) => wrapSelection(v, '*') },
      { key: 'Mod-k', run: (v) => wrapSelection(v, '[', ']()') },
      { key: 'Mod-l', run: toggleCheckboxCommand },
      { key: 'Enter', run: smartListEnter },
    ]);

    const extensions: Extension[] = [
      history(),
      drawSelection(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      EditorView.lineWrapping,
      markdown({ base: markdownLanguage, codeLanguages: languages }),
      syntaxHighlighting(obsidianHighlight),
      autocompletion({ override: [wikiCompletion] }),
      formattingKeymap,
      keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap, ...searchKeymap]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !suppressChangeRef.current) {
          onChangeRef.current(update.state.doc.toString());
        }
      }),
    ];

    if (mode === 'live') {
      extensions.push(
        createLivePreviewExtension({
          getTheme: () => themeRef.current,
          getCurrentPath: () => pathRef.current,
          getResolvedMap: () => resolvedMapRef.current,
          onOpenWikilink: (href) => onOpenWikilinkRef.current(href),
          onOpenFile: (p, l) => onOpenFileRef.current(p, l),
          onHoverLink: (target, rect) => onHoverLinkRef.current(target, rect),
          onLeaveLink: () => onLeaveLinkRef.current(),
          onSearchTag: (tg) => onSearchTagRef.current(tg),
        }),
      );
    } else {
      extensions.push(lineNumbers());
    }

    const startOffset = mode === 'live' ? findBodyStartOffset(value) : 0;
    const state = EditorState.create({
      doc: value,
      selection: EditorSelection.cursor(Math.min(startOffset, value.length)),
      extensions,
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Rebuild cleanly when mode or file path switches
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, path]);

  // Sync external document changes without resetting user cursor when identical
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      suppressChangeRef.current = true;
      try {
        view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
      } finally {
        suppressChangeRef.current = false;
      }
    }
  }, [value]);

  // Refresh live widgets when theme, metadata, or external tasks change
  useEffect(() => {
    const view = viewRef.current;
    if (!view || mode !== 'live') return;
    view.dispatch({ effects: refreshLivePreviewEffect.of(Date.now()) });
  }, [theme, meta, refreshKey, mode]);

  // Scroll to target line (Outline / Search click)
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !scrollToLine) return;
    const clamped = Math.max(1, Math.min(scrollToLine, view.state.doc.lines));
    const line = view.state.doc.line(clamped);
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: 'center' }),
    });
    view.focus();
  }, [scrollToLine]);

  return (
    <div className={`markdown-source-view mod-cm6 ${mode === 'live' ? 'is-live-preview' : 'is-source-mode'}`}>
      <div className="cm-sizer">
        <div className="cm-contentContainer">
          <div ref={hostRef} className="editor-sizer" />
        </div>
      </div>
    </div>
  );
};
