import React, { useEffect, useState, useCallback } from 'react';
import { api } from '../api/client';
import type { TaskItem } from '../../../shared/types';

interface TasksBlockProps {
  query: string;
  refreshKey: number;
  onOpenFile: (path: string, line?: number) => void;
}

export const TasksBlock: React.FC<TasksBlockProps> = ({ query, refreshKey, onOpenFile }) => {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const queryExplicitlyWantsDone = /^\s*done\s*$/im.test(query);
  const [showDone, setShowDone] = useState(queryExplicitlyWantsDone);

  const load = useCallback(async () => {
    try {
      const res = await api.queryTasks(query);
      setTasks(res.tasks);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Błąd zapytania tasks');
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const handleToggle = async (task: TaskItem) => {
    // Optimistic update
    setTasks((prev) =>
      prev.map((t) => (t.id === task.id ? { ...t, done: !t.done } : t)),
    );
    try {
      await api.toggleTask(task.path, task.line, true);
      await load();
    } catch {
      await load();
    }
  };

  if (loading) {
    return <div className="tasks-block" style={{ color: 'var(--text-faint)' }}>Ładowanie zadań...</div>;
  }

  if (error) {
    return <div className="tasks-block" style={{ color: 'var(--text-error)' }}>Błąd: {error}</div>;
  }

  const doneCount = tasks.filter((t) => t.done).length;
  const visibleTasks = showDone ? tasks : tasks.filter((t) => !t.done);

  return (
    <div className="tasks-block">
      {visibleTasks.length === 0 ? (
        <div style={{ color: 'var(--text-faint)', fontSize: 13 }}>Brak aktywnych zadań.</div>
      ) : (
        visibleTasks.map((task) => {
          const shortName = task.path.split('/').pop()?.replace(/\.md$/i, '') || task.path;
          return (
            <div className="tasks-block-item" key={task.id}>
              <input
                type="checkbox"
                className="task-checkbox"
                checked={task.done}
                onChange={() => handleToggle(task)}
              />
              <span className={`tasks-block-text ${task.done ? 'task-done-text' : ''}`}>
                {task.text}
              </span>
              <a
                className="tasks-block-backlink"
                onClick={(e) => {
                  e.preventDefault();
                  onOpenFile(task.path, task.line);
                }}
                title={`${task.path}:${task.line}`}
              >
                {shortName}
              </a>
            </div>
          );
        })
      )}
      <div
        className="tasks-block-footer"
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
      >
        <span>{visibleTasks.length} zadań</span>
        {!queryExplicitlyWantsDone && doneCount > 0 && (
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              cursor: 'pointer',
              userSelect: 'none',
            }}
          >
            <input
              type="checkbox"
              checked={showDone}
              onChange={(e) => setShowDone(e.target.checked)}
            />
            Pokaż zrobione ({doneCount})
          </label>
        )}
      </div>
    </div>
  );
};
