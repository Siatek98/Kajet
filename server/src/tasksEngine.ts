import type { TaskColumnStatus, TaskItem, TaskPriority } from '../../shared/types.js';

const PRIORITY_RANK: Record<TaskPriority, number> = {
  highest: 0,
  high: 1,
  medium: 2,
  normal: 3,
  low: 4,
  lowest: 5,
};

const PRIORITY_EMOJI: Record<TaskPriority, string> = {
  highest: '🔺',
  high: '⏫',
  medium: '🔼',
  normal: '',
  low: '🔽',
  lowest: '⏬',
};

const TASK_LINE_RE = /^(\s*[-*+]\s+\[)([ xX\-/>])(\]\s+)(.*)$/;

export function parseTasksFromMarkdown(filePath: string, content: string): TaskItem[] {
  const lines = content.split(/\r?\n/);
  const tasks: TaskItem[] = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = line.match(TASK_LINE_RE);
    if (!match) continue;

    const statusChar = match[2];
    const body = match[4];
    const done = statusChar.toLowerCase() === 'x';
    const status: TaskColumnStatus = done
      ? 'done'
      : statusChar === '/' || statusChar === '>'
        ? 'in_progress'
        : 'todo';

    let priority: TaskPriority = 'normal';
    if (body.includes('🔺')) priority = 'highest';
    else if (body.includes('⏫')) priority = 'high';
    else if (body.includes('🔼')) priority = 'medium';
    else if (body.includes('🔽')) priority = 'low';
    else if (body.includes('⏬')) priority = 'lowest';

    const due = body.match(/📅\s*(\d{4}-\d{2}-\d{2})/)?.[1];
    const scheduled = body.match(/⏳\s*(\d{4}-\d{2}-\d{2})/)?.[1];
    const start = body.match(/🛫\s*(\d{4}-\d{2}-\d{2})/)?.[1];
    const doneDate = body.match(/✅\s*(\d{4}-\d{2}-\d{2})/)?.[1];

    const tags = Array.from(body.matchAll(/(?:^|\s)(#[a-zA-Z0-9_\-/\p{L}]+)/gu)).map(
      (m) => m[1],
    );

    tasks.push({
      id: `${filePath}:${i + 1}`,
      path: filePath,
      line: i + 1,
      text: body.trim(),
      rawLine: line,
      done,
      status,
      statusChar,
      priority,
      due,
      scheduled,
      start,
      doneDate,
      tags,
    });
  }

  return tasks;
}

export function queryTasks(allTasks: TaskItem[], queryBlock: string): TaskItem[] {
  const directives = queryBlock
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  let filtered = [...allTasks];
  const sorts: { field: string; reverse: boolean }[] = [];
  let limit: number | null = null;
  const today = new Date().toISOString().slice(0, 10);

  for (const dir of directives) {
    const lower = dir.toLowerCase();

    if (lower === 'not done') {
      filtered = filtered.filter((t) => !t.done);
    } else if (lower === 'done') {
      filtered = filtered.filter((t) => t.done);
    } else if (lower.startsWith('path includes ')) {
      const needle = dir.slice('path includes '.length).trim().toLowerCase();
      filtered = filtered.filter((t) => t.path.toLowerCase().includes(needle));
    } else if (lower.startsWith('path does not include ')) {
      const needle = dir.slice('path does not include '.length).trim().toLowerCase();
      filtered = filtered.filter((t) => !t.path.toLowerCase().includes(needle));
    } else if (lower.startsWith('description includes ')) {
      const needle = dir.slice('description includes '.length).trim().toLowerCase();
      filtered = filtered.filter((t) => t.text.toLowerCase().includes(needle));
    } else if (lower.startsWith('description does not include ')) {
      const needle = dir.slice('description does not include '.length).trim().toLowerCase();
      filtered = filtered.filter((t) => !t.text.toLowerCase().includes(needle));
    } else if (lower.startsWith('tag includes ')) {
      const needle = dir.slice('tag includes '.length).trim().toLowerCase();
      filtered = filtered.filter((t) => t.tags.some((tg) => tg.toLowerCase().includes(needle)));
    } else if (lower === 'has due date') {
      filtered = filtered.filter((t) => Boolean(t.due));
    } else if (lower === 'no due date') {
      filtered = filtered.filter((t) => !t.due);
    } else if (lower === 'due today') {
      filtered = filtered.filter((t) => t.due === today);
    } else if (lower === 'due before today') {
      filtered = filtered.filter((t) => Boolean(t.due && t.due < today));
    } else if (lower.startsWith('limit ')) {
      const num = parseInt(lower.replace(/^limit\s+(to\s+)?/, ''), 10);
      if (!Number.isNaN(num)) limit = num;
    } else if (lower.startsWith('sort by ')) {
      const rest = lower.slice('sort by '.length).trim();
      const reverse = rest.endsWith(' reverse');
      const field = rest.replace(/\s+reverse$/, '').trim();
      sorts.push({ field, reverse });
    }
  }

  if (sorts.length > 0) {
    filtered.sort((a, b) => {
      for (const { field, reverse } of sorts) {
        let cmp = 0;
        if (field === 'due') {
          const da = a.due || '9999-99-99';
          const db = b.due || '9999-99-99';
          cmp = da.localeCompare(db);
        } else if (field === 'priority') {
          cmp = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        } else if (field === 'path') {
          cmp = a.path.localeCompare(b.path);
        } else if (field === 'description') {
          cmp = a.text.localeCompare(b.text);
        } else if (field === 'status') {
          cmp = Number(a.done) - Number(b.done);
        }
        if (cmp !== 0) return reverse ? -cmp : cmp;
      }
      return a.line - b.line;
    });
  }

  if (limit !== null) {
    filtered = filtered.slice(0, limit);
  }

  return filtered;
}

export function setTaskLineStatus(
  content: string,
  lineNumber: number,
  status: TaskColumnStatus,
  addDoneDate = true,
): string {
  const lines = content.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) {
    throw new Error(`Nieprawidłowy numer linii: ${lineNumber}`);
  }
  const match = lines[idx].match(TASK_LINE_RE);
  if (!match) {
    throw new Error(`Linia ${lineNumber} nie jest zadaniem`);
  }
  let body = match[4].replace(/\s*✅\s*\d{4}-\d{2}-\d{2}/, '').trimEnd();
  const today = new Date().toISOString().slice(0, 10);

  if (status === 'done') {
    if (addDoneDate) body = `${body} ✅ ${today}`;
    lines[idx] = `${match[1]}x${match[3]}${body}`;
  } else if (status === 'in_progress') {
    lines[idx] = `${match[1]}/${match[3]}${body}`;
  } else {
    lines[idx] = `${match[1]} ${match[3]}${body}`;
  }
  return lines.join('\n');
}

export function toggleTaskLine(content: string, lineNumber: number, addDoneDate = true): string {
  const lines = content.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) throw new Error(`Nieprawidłowy numer linii: ${lineNumber}`);
  const match = lines[idx].match(TASK_LINE_RE);
  if (!match) throw new Error(`Linia ${lineNumber} nie jest zadaniem`);
  const isDone = match[2].toLowerCase() === 'x';
  return setTaskLineStatus(content, lineNumber, isDone ? 'todo' : 'done', addDoneDate);
}

export function updateTaskLineMeta(
  content: string,
  lineNumber: number,
  patch: { text?: string; due?: string | null; priority?: TaskPriority },
): string {
  const lines = content.split(/\r?\n/);
  const idx = lineNumber - 1;
  if (idx < 0 || idx >= lines.length) throw new Error(`Nieprawidłowy numer linii: ${lineNumber}`);
  const match = lines[idx].match(TASK_LINE_RE);
  if (!match) throw new Error(`Linia ${lineNumber} nie jest zadaniem`);

  let body = patch.text !== undefined ? patch.text.trim() : match[4].trim();

  if (patch.due !== undefined) {
    body = body.replace(/\s*📅\s*\d{4}-\d{2}-\d{2}/g, '').trim();
    if (patch.due) {
      body = `${body} 📅 ${patch.due}`;
    }
  }

  if (patch.priority !== undefined) {
    body = body.replace(/\s*[🔺⏫🔼🔽⏬]/gu, '').trim();
    const emoji = PRIORITY_EMOJI[patch.priority];
    if (emoji) {
      body = `${body} ${emoji}`;
    }
  }

  lines[idx] = `${match[1]}${match[2]}${match[3]}${body}`;
  return lines.join('\n');
}

export function insertNewTaskLine(
  content: string,
  taskText: string,
  opts: { due?: string; priority?: TaskPriority; status?: TaskColumnStatus; heading?: string } = {},
): string {
  let body = taskText.trim();
  if (opts.due && !body.includes('📅')) body += ` 📅 ${opts.due}`;
  if (opts.priority && opts.priority !== 'normal') {
    const emoji = PRIORITY_EMOJI[opts.priority];
    if (emoji && !body.includes(emoji)) body += ` ${emoji}`;
  }
  const box = opts.status === 'done' ? 'x' : opts.status === 'in_progress' ? '/' : ' ';
  const newLine = `- [${box}] ${body}`;

  const lines = content.split(/\r?\n/);
  const targetHeading = (opts.heading || 'Aktywne').toLowerCase();

  let hIdx = -1;
  let hLevel = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (m && m[2].trim().toLowerCase() === targetHeading) {
      hIdx = i;
      hLevel = m[1].length;
      break;
    }
  }

  if (hIdx !== -1) {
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
    lines.splice(insertAt, 0, newLine);
    return lines.join('\n');
  }

  return `${content.trimEnd()}\n\n${newLine}\n`;
}
