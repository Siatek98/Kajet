import { describe, expect, it } from 'vitest';
import {
  insertNewTaskLine,
  parseTasksFromMarkdown,
  queryTasks,
  setTaskLineStatus,
  toggleTaskLine,
  updateTaskLineMeta,
} from '../server/src/tasksEngine.js';

const NOTE = [
  '- [ ] low 🔽 📅 2030-02-01 #home',
  '- [x] finished ✅ 2030-01-01',
  '- [/] started ⏫ 📅 2030-01-01',
  '```',
  '- [ ] in code',
  '```',
].join('\n');

describe('tasks', () => {
  it('parses status, priority, dates and tags, skipping code blocks', () => {
    const tasks = parseTasksFromMarkdown('n.md', NOTE);
    expect(tasks.map((t) => [t.line, t.status, t.priority, t.due])).toEqual([
      [1, 'todo', 'low', '2030-02-01'],
      [2, 'done', 'normal', undefined],
      [3, 'in_progress', 'high', '2030-01-01'],
    ]);
    expect(tasks[0].tags).toEqual(['#home']);
  });

  it('filters, sorts and limits', () => {
    const tasks = parseTasksFromMarkdown('n.md', NOTE);
    const lines = (q: string) => queryTasks(tasks, q).map((t) => t.line);
    expect(lines('not done\nsort by due')).toEqual([3, 1]);
    expect(lines('not done\nsort by due reverse\nlimit to 1')).toEqual([1]);
    expect(lines('path does not include n.md')).toEqual([]);
    expect(lines('tag includes home')).toEqual([1]);
  });

  it('toggles there and back without changing other lines', () => {
    const done = toggleTaskLine(NOTE, 1);
    expect(done.split('\n')[0]).toMatch(/^- \[x\] low 🔽 📅 2030-02-01 #home ✅ \d{4}-\d{2}-\d{2}$/);
    expect(toggleTaskLine(done, 1)).toBe(NOTE);
  });

  it('refuses lines that are not tasks', () => {
    expect(() => setTaskLineStatus('text', 1, 'done')).toThrow();
    expect(() => setTaskLineStatus('- [ ] a', 2, 'done')).toThrow();
  });

  it('replaces and removes the due date', () => {
    expect(updateTaskLineMeta('- [ ] a 📅 2030-01-01', 1, { due: '2030-02-02' })).toBe('- [ ] a 📅 2030-02-02');
    expect(updateTaskLineMeta('- [ ] a 📅 2030-01-01', 1, { due: null })).toBe('- [ ] a');
  });

  it('inserts under the heading, before the next section', () => {
    expect(insertNewTaskLine('# Aktywne\n- [ ] a\n\n# Inne\n', 'b', { due: '2030-01-01' })).toBe(
      '# Aktywne\n- [ ] a\n- [ ] b 📅 2030-01-01\n\n# Inne\n',
    );
  });

  it('changing priority keeps the due date', () => {
    expect(updateTaskLineMeta('- [ ] a 📅 2030-01-01 🔼', 1, { priority: 'high' })).toBe('- [ ] a 📅 2030-01-01 ⏫');
  });
});
